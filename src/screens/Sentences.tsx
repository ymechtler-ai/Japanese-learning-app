import { useEffect, useMemo, useRef, useState } from 'react';
import { isRomaji } from 'wanakana';
import { Ruby } from '../components/Ruby';
import { checkJp, kanaPreview, normalizeJp } from '../lib/answer';
import { toPlain, toReading } from '../lib/furigana';
import {
  exerciseFor,
  flagGapWordWeak,
  recordPractice,
  Rating,
  sentenceCardId,
  type Grade,
  type SentenceItem,
} from '../lib/practice';
import { plainEn, SENTENCES_BY_ID, sentenceJp, splitGap, type SentenceRow } from '../lib/practiceContent';
import { dailyJitter } from '../lib/srs';
import { speak } from '../lib/speech';
import { EXERCISE_LABEL, type Exercise, type PracticeCard } from '../lib/types';
import { useApp } from '../state';

interface QueueItem extends SentenceItem {
  attempt: number;
}

const MAX_RETRIES = 2;

/** "Where is the [station]?" with the bracketed part in bold. */
function EnWithGap({ en }: { en: string }) {
  const parts = en.split(/\[([^\]]*)\]/);
  return (
    <span>
      {parts.map((p, i) => (i % 2 ? <b key={i} className="gap-en">{p}</b> : <span key={i}>{p}</span>))}
    </span>
  );
}

/** The deck words used in the sentence, with meanings. */
function Glossary({ s }: { s: SentenceRow }) {
  const { wordsById, settings } = useApp();
  const words = s.words.map((id) => wordsById.get(id)).filter(Boolean);
  if (!words.length) return null;
  return (
    <div className="related">
      <div className="muted small">Words</div>
      <ul>
        {words.map((w) => (
          <li key={w!.id}>
            <Ruby jp={w!.jp} mode={settings.furigana === 'never' ? 'never' : 'always'} />
            <span className="muted">{w!.en[0]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const stripEnd = (t: string) => t.replace(/[。！？!?]+$/, '');
const tileKey = (t: string) => normalizeJp(toPlain(stripEnd(t)));

/** Tile order for "build": a stable shuffle that is never the answer itself. */
function shuffledTiles(s: SentenceRow, seed: string): number[] {
  const idx = s.parts.map((_, i) => i);
  const order = [...idx].sort((a, b) => dailyJitter(`${seed}:${a}`, 0) - dailyJitter(`${seed}:${b}`, 0));
  if (order.every((v, i) => v === i)) order.push(order.shift()!);
  return order;
}

export function SentenceSession({ items, onExit }: { items: SentenceItem[]; onExit: () => void }) {
  const { settings, practiceById, refresh } = useApp();
  const [queue, setQueue] = useState<QueueItem[]>(() => items.map((i) => ({ ...i, attempt: 0 })));
  const [pos, setPos] = useState(0);
  const [phase, setPhase] = useState<'question' | 'answer'>('question');
  const [typed, setTyped] = useState('');
  const [built, setBuilt] = useState<number[]>([]);
  const [result, setResult] = useState<boolean | null>(null);
  const [started, setStarted] = useState(() => Date.now());
  const [cards, setCards] = useState<Map<string, PracticeCard>>(() => new Map());
  const [tally, setTally] = useState({ right: 0, wrong: 0 });
  const [missed, setMissed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const item = queue[pos];
  const s = item ? SENTENCES_BY_ID.get(item.id) : undefined;
  const card = s ? cards.get(sentenceCardId(s.id)) ?? practiceById.get(sentenceCardId(s.id)) : undefined;
  // Fixed for the card while it's on screen (the card's reps change once it's graded).
  const ex: Exercise = useMemo(() => (s ? exerciseFor(s, card, settings) : 'read'), [pos, s?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const tiles = useMemo(() => (s ? shuffledTiles(s, `${s.id}:${card?.fsrs.reps ?? 0}:${item.attempt}`) : []), [pos, s?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const say = () => s && speak(toReading(sentenceJp(s)), settings.speechRate);

  useEffect(() => {
    if (!s) return;
    if (phase === 'question' && ex === 'read' && settings.readAloudOnShow) say();
    if (phase === 'answer' && ex !== 'read' && settings.autoPlayAudio) say();
    if (phase === 'question' && ex === 'gap') setTimeout(() => inputRef.current?.focus(), 50);
  }, [pos, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (item && !s) setPos((p) => p + 1); // sentence removed from the content
  }, [item, s]);

  if (!item) return <Summary tally={tally} missed={missed} onDone={async () => { await refresh(); onExit(); }} />;
  if (!s) return null;

  const reveal = () => setPhase('answer');

  function checkGap() {
    if (!s?.gap) return;
    setResult(checkJp(typed, [toReading(s.gap), toPlain(s.gap)]));
    reveal();
  }

  function checkBuild() {
    if (!s) return;
    const got = built.map((i) => tileKey(s.parts[i])).join('');
    const want = s.parts.map(tileKey).join('');
    setResult(got === want);
    reveal();
  }

  async function grade(g: Grade, countedCorrect = g !== Rating.Again) {
    if (!item || !s || busy) return;
    setBusy(true);
    const saved = await recordPractice({ id: sentenceCardId(s.id), kind: 'sentence', mode: ex, grade: g, ms: Date.now() - started, settings });
    setCards((m) => new Map(m).set(saved.id, saved));
    if (ex === 'gap' && !countedCorrect) await flagGapWordWeak(s);
    setTally((t) => ({ right: t.right + (countedCorrect ? 1 : 0), wrong: t.wrong + (countedCorrect ? 0 : 1) }));
    if (!countedCorrect) {
      if (!missed.includes(s.id)) setMissed((m) => [...m, s.id]);
      const othersLeft = queue.slice(pos + 1).filter((q) => q.id !== item.id).length;
      if (item.attempt < MAX_RETRIES && othersLeft >= 2) {
        setQueue((q) => {
          const next = [...q];
          next.splice(Math.min(pos + 4, next.length), 0, { ...item, attempt: item.attempt + 1, isNew: false });
          return next;
        });
      }
    }
    setPos((p) => p + 1);
    setPhase('question');
    setTyped('');
    setBuilt([]);
    setResult(null);
    setStarted(Date.now());
    setBusy(false);
  }

  const jp = sentenceJp(s);
  const furi = settings.furigana;
  const gapSplit = splitGap(s);
  const preview = ex === 'gap' && typed && isRomaji(typed.replace(/[\s-]/g, '')) && s.gap ? kanaPreview(typed, toReading(s.gap)) : '';

  return (
    <div className="review">
      <div className="review-top">
        <button className="icon-btn" onClick={async () => { await refresh(); onExit(); }} aria-label="End session">✕</button>
        <div className="progress"><div style={{ width: `${(pos / queue.length) * 100}%` }} /></div>
        <span className="muted small">{pos + 1}/{queue.length}</span>
      </div>
      <div className="muted small center">Sentences</div>

      <div className="card big-card sentence-card">
        <div className="card-tags">
          {item.isNew && item.attempt === 0 && <span className="pill pill-new">New</span>}
          {item.attempt > 0 && <span className="pill pill-retry">Again</span>}
          <span className="pill">{EXERCISE_LABEL[ex]}</span>
        </div>

        {/* ---- question side ---- */}
        {ex === 'read' && (
          <div className="prompt">
            <Ruby key={pos} jp={jp} mode={furi} className="jp-sentence" />
            {phase === 'question' && <button className="icon-btn" onClick={say} aria-label="Read aloud">🔊</button>}
          </div>
        )}
        {ex === 'gap' && gapSplit && (
          <div className="prompt">
            <div className="jp-sentence">
              <Ruby jp={gapSplit[0]} mode={furi} />
              {phase === 'answer' ? (
                <span className={`gap-fill ${result ? 'ok' : 'bad'}`}><Ruby jp={gapSplit[1]} mode="always" /></span>
              ) : (
                <span className="gap-blank" lang="ja">{preview || typed || '＿＿＿'}</span>
              )}
              <Ruby jp={gapSplit[2]} mode={furi} />
            </div>
            <div className="en-sentence"><EnWithGap en={s.en} /></div>
          </div>
        )}
        {(ex === 'build' || ex === 'say') && (
          <div className="prompt">
            <div className="en-prompt">{plainEn(s.en)}</div>
            {ex === 'say' && phase === 'question' && <p className="muted small">Say it out loud in Japanese, then compare.</p>}
          </div>
        )}
        {ex === 'build' && phase === 'question' && (
          <div className="build">
            <div className="build-answer" aria-label="Your sentence">
              {built.length === 0 && <span className="muted small">Tap the pieces in order</span>}
              {built.map((i, k) => (
                <button key={k} className="tile" onClick={() => setBuilt(built.filter((_, j) => j !== k))}>
                  <Ruby jp={stripEnd(s.parts[i])} mode={furi === 'never' ? 'never' : 'always'} />
                </button>
              ))}
            </div>
            <div className="build-pool">
              {tiles.map((i) =>
                built.includes(i) ? (
                  <span key={i} className="tile used" />
                ) : (
                  <button key={i} className="tile" onClick={() => setBuilt([...built, i])}>
                    <Ruby jp={stripEnd(s.parts[i])} mode={furi === 'never' ? 'never' : 'always'} />
                  </button>
                ),
              )}
            </div>
          </div>
        )}

        {/* ---- answer side ---- */}
        {phase === 'answer' && (
          <div className="answer">
            <hr />
            {ex === 'read' && <div className="meaning">{plainEn(s.en)}</div>}
            {ex !== 'read' && ex !== 'gap' && <Ruby jp={jp} mode={furi === 'never' ? 'never' : 'always'} className="jp-sentence" />}
            {ex === 'build' && result === false && built.length > 0 && (
              <div className="muted small">
                You built: <span lang="ja">{built.map((i) => toPlain(stripEnd(s.parts[i]))).join(' ')}</span>
              </div>
            )}
            {s.note && <div className="note">💡 {s.note}</div>}
            <Glossary s={s} />
            <button className="icon-btn speak" onClick={say} aria-label="Play audio">🔊</button>
          </div>
        )}
      </div>

      {/* ---- controls ---- */}
      {phase === 'question' && ex === 'gap' && (
        <form className="answer-form" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) checkGap(); }}>
          <input
            ref={inputRef}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Type the missing word (kana or romaji)"
            lang="ja"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="done"
          />
          <div className="row">
            <button type="button" className="btn ghost" onClick={() => { setResult(false); reveal(); }}>I don't know</button>
            <button type="submit" className="btn primary" disabled={!typed.trim()}>Check</button>
          </div>
        </form>
      )}
      {phase === 'question' && ex === 'build' && (
        <div className="row">
          <button className="btn ghost" onClick={() => { setResult(false); reveal(); }}>I don't know</button>
          <button className="btn primary grow" disabled={built.length !== s.parts.length} onClick={checkBuild}>Check</button>
        </div>
      )}
      {phase === 'question' && (ex === 'read' || ex === 'say') && (
        <button className="btn primary wide" onClick={reveal}>{ex === 'read' ? 'Show meaning' : 'Compare'}</button>
      )}

      {phase === 'answer' && (ex === 'gap' || ex === 'build') && (
        <div className="grade-area">
          <div className={`verdict ${result ? 'ok' : 'bad'}`}>{result ? '✓ Correct' : '✗ Not quite: here is the sentence'}</div>
          {result ? (
            <div className="row">
              <button className="btn" onClick={() => grade(Rating.Hard)}>Hard</button>
              <button className="btn primary grow" onClick={() => grade(Rating.Good)}>Next</button>
              <button className="btn" onClick={() => grade(Rating.Easy)}>Easy</button>
            </div>
          ) : (
            <div className="row">
              {(typed || built.length > 0) && <button className="btn ghost" onClick={() => grade(Rating.Good, true)}>I was right</button>}
              <button className="btn primary grow" onClick={() => grade(Rating.Again)}>Next</button>
            </div>
          )}
        </div>
      )}
      {phase === 'answer' && (ex === 'read' || ex === 'say') && (
        <div className="grade-area">
          <div className="grade-row">
            <button className="btn grade again" onClick={() => grade(Rating.Again)}>Forgot</button>
            <button className="btn grade hard" onClick={() => grade(Rating.Hard)}>Hard</button>
            <button className="btn grade good" onClick={() => grade(Rating.Good)}>Got it</button>
            <button className="btn grade easy" onClick={() => grade(Rating.Easy)}>Easy</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Summary({ tally, missed, onDone }: { tally: { right: number; wrong: number }; missed: string[]; onDone: () => void }) {
  const { settings } = useApp();
  const total = tally.right + tally.wrong;
  return (
    <div className="review summary">
      <h1>Sentences done 🎉</h1>
      <div className="stat-grid">
        <div className="stat"><b>{total}</b><span>answers</span></div>
        <div className="stat"><b>{total ? Math.round((tally.right / total) * 100) : 0}%</b><span>correct</span></div>
        <div className="stat"><b>{missed.length}</b><span>to work on</span></div>
      </div>
      {missed.length > 0 && (
        <div className="card">
          <h3>Sentences to work on</h3>
          <ul className="sentence-list">
            {missed.map((id) => {
              const s = SENTENCES_BY_ID.get(id)!;
              return (
                <li key={id}>
                  <Ruby jp={sentenceJp(s)} mode={settings.furigana === 'never' ? 'never' : 'always'} />
                  <span className="muted small">{plainEn(s.en)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <button className="btn primary wide" onClick={onDone}>Done</button>
    </div>
  );
}
