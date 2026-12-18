import { useEffect, useMemo, useRef, useState } from 'react';
import { isRomaji } from 'wanakana';
import { Related } from '../components/Related';
import { Ruby } from '../components/Ruby';
import { acceptedJp, checkEn, checkJp, kanaPreview, synonymTyped } from '../lib/answer';
import { hasKanji, toReading } from '../lib/furigana';
import { speak } from '../lib/speech';
import { Rating, reinsertPosition, type Grade } from '../lib/srs';
import { recordAnswer } from '../lib/study';
import { db } from '../lib/db';
import { DEFAULT_THINK_MS, hesitation, thinkBaseline, type Baseline } from '../lib/hesitation';
import type { StudyItem } from '../lib/srs';
import type { WordRow } from '../lib/types';
import { DIFFICULTY } from '../lib/types';
import { useApp } from '../state';

interface QueueItem extends StudyItem {
  attempt: number;
  /** The card was brand new when the session started (gets one more retry). */
  wasNew?: boolean;
}


export function Review({ items, title, onExit }: { items: StudyItem[]; title: string; onExit: () => void }) {
  const { wordsById, words, settings, refresh } = useApp();
  const [queue, setQueue] = useState<QueueItem[]>(() => items.map((i) => ({ ...i, attempt: 0, wasNew: i.isNew })));
  const [pos, setPos] = useState(0);
  const [phase, setPhase] = useState<'question' | 'answer'>('question');
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<boolean | null>(null);
  const [started, setStarted] = useState(() => Date.now());
  const [thinkMs, setThinkMs] = useState<number | null>(null);
  const [baseline, setBaseline] = useState<Baseline>(DEFAULT_THINK_MS);
  const [tally, setTally] = useState({ right: 0, wrong: 0 });
  const [missed, setMissed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [synonym, setSynonym] = useState<WordRow | null>(null);
  const [ignored, setIgnored] = useState<WordRow | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);

  const item = queue[pos];
  const word = item ? wordsById.get(item.wordId) : undefined;
  const mode = item ? settings.answerMode[item.dir] : 'self';

  useEffect(() => {
    db.logs.where('at').above(Date.now() - 60 * 86_400_000).toArray().then((logs) => setBaseline(thinkBaseline(logs)));
  }, []);

  useEffect(() => {
    if (!item || !word) return;
    const say = () => speak(toReading(word.jp), settings.speechRate);
    if (phase === 'question') {
      // Listening: hear only. Japanese → English: read and hear at the same time.
      if (item.dir === 'listening' || (item.dir === 'recognition' && settings.readAloudOnShow)) say();
    } else if (settings.autoPlayAudio && item.dir !== 'listening' && !(item.dir === 'recognition' && settings.readAloudOnShow)) {
      say(); // not already heard on this card
    }
    if (phase === 'question' && mode === 'type') setTimeout(() => inputRef.current?.focus(), 50);
  }, [pos, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // Skip items whose word no longer exists (e.g. deleted mid-session).
  useEffect(() => {
    if (item && !word) setPos((p) => p + 1);
  }, [item, word]);

  const undoBar = ignored && (
    <div className="undo-bar" role="status">
      <span>
        Ignored <Ruby jp={ignored.jp} mode="never" />
      </span>
      <button className="link" onClick={undoIgnore}>Undo</button>
    </div>
  );

  if (!item) {
    return <>{undoBar}<Summary tally={tally} missed={missed} onDone={async () => { await refresh(); onExit(); }} /></>;
  }
  if (!word) return null;

  function reveal() {
    setThinkMs(Date.now() - started);
    setPhase('answer');
  }

  // Flip cards only: a long hesitation before "Show answer" (never changes the grade you pick).
  const hes = item && mode === 'self' && phase === 'answer' && thinkMs !== null ? hesitation(thinkMs, baseline[item.dir]) : undefined;

  function submitTyped() {
    if (!word || !item) return;
    const ok = item.dir === 'recall' ? checkJp(typed, acceptedJp(word)) : checkEn(typed, word.en);
    if (!ok && item.dir === 'recall') {
      const other = synonymTyped(typed, word, words);
      if (other) {
        setSynonym(other);
        return;
      }
    }
    setResult(ok);
    reveal();
  }

  /** Put the word on the ignore list: it leaves this session now and future sessions until un-ignored. */
  async function ignoreWord() {
    if (!item || !word || busy) return;
    await db.words.update(word.id, { suspended: 1 });
    setQueue((q) => [...q.slice(0, pos), ...q.slice(pos + 1).filter((i) => i.wordId !== word.id)]);
    setPhase('question');
    setTyped('');
    setResult(null);
    setSynonym(null);
    setThinkMs(null);
    setStarted(Date.now());
    setIgnored(word);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setIgnored(null), 6000);
  }

  async function undoIgnore() {
    if (!ignored) return;
    await db.words.update(ignored.id, { suspended: 0 });
    clearTimeout(undoTimer.current);
    setIgnored(null);
  }

  async function grade(g: Grade, countedCorrect = g !== Rating.Again) {
    if (!item || !word || busy) return;
    setBusy(true);
    await recordAnswer({
      wordId: item.wordId,
      dir: item.dir,
      grade: g,
      ms: Date.now() - started,
      thinkMs: thinkMs ?? undefined,
      hesitation: hes,
      mode: mode === 'type' ? 'typed' : 'self',
      settings,
    });
    setTally((t) => ({ right: t.right + (countedCorrect ? 1 : 0), wrong: t.wrong + (countedCorrect ? 0 : 1) }));
    if (!countedCorrect) {
      if (!missed.includes(word.id)) setMissed((m) => [...m, word.id]);
      // Retry later in this session, but only if other cards come first: a retry straight after
      // seeing the answer tests nothing. Otherwise it stays due for the next session and the drill.
      // Gentle retries: one (two for a brand-new card), well behind, and none once the session has
      // had a run of misses: those come back next session and in the weak-words drill instead.
      const prof = DIFFICULTY[settings.difficulty] ?? DIFFICULTY.balanced;
      const allowed = item.wasNew ? prof.retriesNew : prof.retriesReview;
      const othersLeft = queue.slice(pos + 1).filter((q) => q.wordId !== item.wordId).length;
      if (item.attempt < allowed && tally.wrong + 1 < prof.missBrake && othersLeft >= 2) {
        setQueue((q) => {
          const next = [...q];
          next.splice(reinsertPosition(next, pos, item.wordId, 6), 0, { ...item, attempt: item.attempt + 1, isNew: false });
          return next;
        });
      }
    }
    setPos((p) => p + 1);
    setPhase('question');
    setTyped('');
    setResult(null);
    setSynonym(null);
    setThinkMs(null);
    setStarted(Date.now());
    setBusy(false);
  }

  const progress = Math.round((pos / queue.length) * 100);
  const converted = item.dir === 'recall' && typed && isRomaji(typed.replace(/[\s-]/g, '')) ? kanaPreview(typed, toReading(word.jp)) : '';
  const romajiPreview = converted && !/[a-z]/i.test(converted) ? converted : '';

  return (
    <div className="review">
      <div className="review-top">
        <button className="icon-btn" onClick={async () => { await refresh(); onExit(); }} aria-label="End session">✕</button>
        <div className="progress"><div style={{ width: `${progress}%` }} /></div>
        <span className="muted small">{pos + 1}/{queue.length}</span>
      </div>
      <div className="muted small center">{title}</div>
      {undoBar}

      <div className="card big-card">
        <div className="card-tags">
          {item.isNew && item.attempt === 0 && <span className="pill pill-new">{item.dir === 'listening' ? 'First listen' : 'New'}</span>}
          {item.attempt > 0 && <span className="pill pill-retry">Again</span>}
          {item.extra && item.attempt === 0 && <span className="pill">Extra practice</span>}
          <span className="pill">{dirLabel(item.dir)}</span>
          <button className="link ignore-btn" onClick={ignoreWord} aria-label="Ignore this word">🚫 Ignore</button>
        </div>

        <Prompt key={`${pos}-${word.id}`} word={word} dir={item.dir} reveal={phase === 'answer'} />

        {phase === 'answer' && <Answer word={word} dir={item.dir} />}
      </div>

      {phase === 'question' && mode === 'type' && (
        <form className="answer-form" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) submitTyped(); }}>
          <input
            ref={inputRef}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setSynonym(null);
            }}
            placeholder={item.dir === 'recall' ? 'Type in Japanese (kana or romaji)' : 'Type the meaning in English'}
            lang={item.dir === 'recall' ? 'ja' : 'en'}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="done"
          />
          {romajiPreview && <div className="muted small" lang="ja">→ {romajiPreview}</div>}
          {synonym && (
            <div className="hint small">
              <Ruby jp={synonym.jp} mode="always" /> also means “{synonym.en[0]}”, but this card is a different word. Try again.
            </div>
          )}
          <div className="row">
            <button type="button" className="btn ghost" onClick={() => { setResult(false); reveal(); }}>I don't know</button>
            <button type="submit" className="btn primary" disabled={!typed.trim()}>Check</button>
          </div>
        </form>
      )}

      {phase === 'question' && mode === 'self' && (
        <button className="btn primary wide" onClick={reveal}>Show answer</button>
      )}

      {phase === 'answer' && mode === 'type' && (
        <div className="grade-area">
          <div className={`verdict ${result ? 'ok' : 'bad'}`}>
            {result ? '✓ Correct' : typed ? `✗ Not quite — you typed “${typed}”` : '✗ Study this one'}
          </div>
          {result ? (
            <div className="row">
              <button className="btn" onClick={() => grade(Rating.Hard)}>Hard</button>
              <button className="btn primary grow" onClick={() => grade(Rating.Good)}>Next</button>
              <button className="btn" onClick={() => grade(Rating.Easy)}>Easy</button>
            </div>
          ) : (
            <div className="row">
              {typed && <button className="btn ghost" onClick={() => grade(Rating.Good, true)}>I was right</button>}
              <button className="btn primary grow" onClick={() => grade(Rating.Again)}>Next</button>
            </div>
          )}
        </div>
      )}

      {phase === 'answer' && mode === 'self' && (
        <div className="grade-area">
          <div className="grade-row">
            <button className="btn grade again" onClick={() => grade(Rating.Again)}>Forgot</button>
            <button className="btn grade hard" onClick={() => grade(Rating.Hard)}>Hard</button>
            <button className="btn grade good" onClick={() => grade(Rating.Good)}>Got it</button>
            <button className="btn grade easy" onClick={() => grade(Rating.Easy)}>Easy</button>
          </div>
          {hes === 'slow' && (
            <p className="muted small center">⏱ That took a while. If you got it, grade it as usual: it'll still get a little extra practice.</p>
          )}
        </div>
      )}
    </div>
  );
}

function dirLabel(d: StudyItem['dir']) {
  return d === 'recognition' ? 'JP → EN' : d === 'recall' ? 'EN → JP' : '👂 Listen';
}

function Prompt({ word, dir, reveal }: { word: WordRow; dir: StudyItem['dir']; reveal: boolean }) {
  const { settings } = useApp();
  if (dir === 'recognition') {
    return (
      <div className="prompt">
        <Ruby jp={word.jp} mode={settings.furigana} className="jp-xl" />
        {!reveal && (
          <button className="icon-btn" onClick={() => speak(toReading(word.jp), settings.speechRate)} aria-label="Read aloud">🔊</button>
        )}
      </div>
    );
  }
  if (dir === 'recall') {
    return (
      <div className="prompt">
        <div className="en-prompt">{word.en.join(' · ')}</div>
        {word.note && !reveal && <div className="muted small">{word.note}</div>}
      </div>
    );
  }
  return (
    <div className="prompt">
      <button className="speak-big" onClick={() => speak(toReading(word.jp), settings.speechRate)} aria-label="Play again">🔊</button>
      <div className="muted small">Tap to replay</div>
    </div>
  );
}

function Answer({ word, dir }: { word: WordRow; dir: StudyItem['dir'] }) {
  const { settings } = useApp();
  const reading = toReading(word.jp);
  return (
    <div className="answer">
      <hr />
      {dir !== 'recognition' && <Ruby jp={word.jp} mode={settings.furigana === 'never' ? 'never' : 'always'} className="jp-xl" />}
      {(settings.furigana === 'never' || dir === 'recognition') && hasKanji(word.jp) && (
        <div className="reading" lang="ja">{reading}</div>
      )}
      {dir !== 'recall' && <div className="meaning">{word.en.join(' · ')}</div>}
      {word.alt?.length ? <div className="muted small" lang="ja">Also: {word.alt.join('、')}</div> : null}
      {word.note && <div className="note">💡 {word.note}</div>}
      {word.myNote && <div className="note mine">📝 {word.myNote}</div>}
      <Related word={word} />
      <button className="icon-btn speak" onClick={() => speak(reading, settings.speechRate)} aria-label="Play audio">🔊</button>
    </div>
  );
}

function Summary({ tally, missed, onDone }: { tally: { right: number; wrong: number }; missed: string[]; onDone: () => void }) {
  const { wordsById, settings } = useApp();
  const total = tally.right + tally.wrong;
  const pct = total ? Math.round((tally.right / total) * 100) : 0;
  const missedWords = useMemo(() => missed.map((id) => wordsById.get(id)).filter(Boolean) as WordRow[], [missed, wordsById]);
  return (
    <div className="review summary">
      <h1>Session done 🎉</h1>
      <div className="stat-grid">
        <div className="stat"><b>{total}</b><span>answers</span></div>
        <div className="stat"><b>{pct}%</b><span>correct</span></div>
        <div className="stat"><b>{missedWords.length}</b><span>to work on</span></div>
      </div>
      {missedWords.length > 0 && (
        <div className="card">
          <h3>Words you missed</h3>
          <p className="muted small">These will come back sooner, and in “Drill weak words”.</p>
          <ul className="word-list">
            {missedWords.map((w) => (
              <li key={w.id}>
                <Ruby jp={w.jp} mode={settings.furigana === 'never' ? 'never' : 'always'} />
                <span className="muted">{w.en.join(' · ')}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <button className="btn primary wide" onClick={onDone}>Done</button>
    </div>
  );
}
