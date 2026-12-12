import { useEffect, useMemo, useRef, useState } from 'react';
import { Ruby } from '../components/Ruby';
import { toReading } from '../lib/furigana';
import { orderScenes, recordPractice, sceneCardId, sceneGrade, startedWordIds } from '../lib/practice';
import { fillScene, SCENES_BY_ID } from '../lib/practiceContent';
import { speak } from '../lib/speech';
import type { PracticeCard, SceneDef } from '../lib/types';
import { useApp } from '../state';

const DAY = 86_400_000;

function when(card: PracticeCard | undefined, now: number) {
  if (!card) return { label: 'New', cls: 'pill-new' };
  if (card.due <= now) return { label: 'Due', cls: 'pill-retry' };
  const days = Math.max(1, Math.round((card.due - now) / DAY));
  return { label: days === 1 ? 'Tomorrow' : `In ${days} days`, cls: '' };
}

export function Conversations({ onExit }: { onExit: () => void }) {
  const { cards, practice, words } = useApp();
  const [playing, setPlaying] = useState<string | null>(null);
  const now = Date.now();
  const list = useMemo(() => orderScenes(practice, startedWordIds(cards, words), now), [practice, cards, words]); // eslint-disable-line react-hooks/exhaustive-deps

  if (playing) return <ScenePlayer scene={SCENES_BY_ID.get(playing)!} onExit={() => setPlaying(null)} />;

  return (
    <div className="screen">
      <div className="row space">
        <h1>Conversations</h1>
        <button className="btn small" onClick={onExit}>Back</button>
      </div>
      <p className="muted small">
        Play through real situations. When it's your turn, say your line out loud, then compare with the model answer.
        Scenes come back for practice on a schedule, with small changes each time.
      </p>
      {list.map(({ scene, card, ready }) => {
        const w = when(card, now);
        return (
          <div className="card scene" key={scene.id}>
            <div className="deck-head">
              <span className="deck-icon">{scene.icon}</span>
              <div className="grow">
                <b>{scene.title}</b>
                <div className="muted small">{scene.setting}</div>
              </div>
              <span className={`pill ${w.cls}`}>{w.label}</span>
            </div>
            <div className="bar" title="Key words you've started">
              <div className="seg known" style={{ width: `${ready * 100}%` }} />
            </div>
            <div className="row space">
              <span className="muted small">
                {ready >= 1 ? 'You know all the key words' : `You've started ${Math.round(ready * 100)}% of the key words`}
              </span>
              <button className="btn small primary" onClick={() => setPlaying(scene.id)}>Practise</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

type TurnResult = 'got' | 'close' | 'missed';

export function ScenePlayer({ scene, onExit }: { scene: SceneDef; onExit: () => void }) {
  const { settings, refresh } = useApp();
  const [variant, setVariant] = useState(() => Math.floor(Math.random() * Math.max(1, scene.variants?.length ?? 1)));
  const [run, setRun] = useState(0);
  const turns = useMemo(() => fillScene(scene, variant), [scene, variant]);
  const [started, setStarted] = useState(false);
  const [idx, setIdx] = useState(0);
  const [compared, setCompared] = useState(false);
  const [showText, setShowText] = useState<Record<number, boolean>>({});
  const [showEn, setShowEn] = useState<Record<number, boolean>>({});
  const [results, setResults] = useState<Record<number, TurnResult>>({});
  const [saved, setSaved] = useState<PracticeCard | null>(null);
  const [t0] = useState(() => Date.now());
  const chat = useRef<HTMLDivElement>(null);
  // Show the newest line: the chat scrolls inside the screen, the buttons stay put.
  const toBottom = () => requestAnimationFrame(() => chat.current && (chat.current.scrollTop = chat.current.scrollHeight));

  const turn = turns[idx];
  const done = started && idx >= turns.length;
  const yours = turns.map((t, i) => (t.who === 'you' ? i : -1)).filter((i) => i >= 0);
  const say = (i: number) => speak(toReading(turns[i].jp), settings.speechRate);

  useEffect(() => {
    if (!started || !turn) return;
    if (turn.who === 'them') say(idx);
    toBottom();
  }, [idx, started, run]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (compared && turn?.who === 'you') {
      if (settings.autoPlayAudio) say(idx);
      toBottom();
    }
  }, [compared]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!done || saved) return;
    const got = yours.reduce((n, i) => n + (results[i] === 'got' ? 1 : results[i] === 'close' ? 0.5 : 0), 0);
    recordPractice({
      id: sceneCardId(scene.id),
      kind: 'scene',
      mode: 'say',
      grade: sceneGrade(got, yours.length),
      ms: Date.now() - t0,
      settings,
      score: [got, yours.length],
    }).then(setSaved);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  function next() {
    setCompared(false);
    setIdx((i) => i + 1);
  }

  function restart() {
    setVariant((v) => ((scene.variants?.length ?? 1) > 1 ? (v + 1) % scene.variants!.length : v));
    setRun((r) => r + 1);
    setIdx(0);
    setCompared(false);
    setShowText({});
    setShowEn({});
    setResults({});
    setSaved(null);
  }

  const exit = async () => {
    await refresh();
    onExit();
  };

  if (!started) {
    return (
      <div className="screen">
        <div className="row space">
          <h1>{scene.icon} {scene.title}</h1>
          <button className="icon-btn" onClick={onExit} aria-label="Back">✕</button>
        </div>
        <div className="card">
          <p>{scene.setting}</p>
          <p className="muted small">
            {yours.length} of the {turns.length} lines are yours. On your turn you'll see what you want to say in English: say it
            in Japanese out loud, then tap <b>Compare</b>.
          </p>
        </div>
        <button className="btn primary wide" onClick={() => setStarted(true)}>Start</button>
      </div>
    );
  }

  const furi = settings.furigana === 'never' ? 'never' : 'always';
  const got = yours.filter((i) => results[i] === 'got').length;
  const close = yours.filter((i) => results[i] === 'close').length;

  return (
    <div className="review convo">
      <div className="review-top">
        <button className="icon-btn" onClick={exit} aria-label="End conversation">✕</button>
        <div className="progress"><div style={{ width: `${(Math.min(idx, turns.length) / turns.length) * 100}%` }} /></div>
        <span className="muted small">{scene.icon}</span>
      </div>

      <div className="chat" ref={chat}>
        {turns.slice(0, Math.min(idx + 1, turns.length)).map((t, i) => {
          const current = i === idx;
          if (t.who === 'them') {
            const textShown = settings.showTheirText || showText[i] || !current;
            return (
              <div key={`${run}-${i}`} className="bubble them">
                {textShown ? <Ruby jp={t.jp} mode={furi} /> : <span className="muted">🎧 Listen…</span>}
                <div className="bubble-tools">
                  <button className="link" onClick={() => say(i)}>🔊 Replay</button>
                  {!textShown && <button className="link" onClick={() => setShowText({ ...showText, [i]: true })}>Show text</button>}
                  {showEn[i] ? (
                    <span className="muted small">{t.en}</span>
                  ) : (
                    <button className="link" onClick={() => setShowEn({ ...showEn, [i]: true })}>What did they say?</button>
                  )}
                </div>
              </div>
            );
          }
          const revealed = !current || compared;
          return (
            <div key={`${run}-${i}`} className={`bubble you ${results[i] ?? ''}`}>
              <div className="you-prompt">
                <span className="muted small">You want to say</span>
                <div>{t.en}</div>
                {t.note && current && !compared && <div className="muted small">💡 {t.note}</div>}
              </div>
              {revealed && (
                <div className="you-model">
                  <Ruby jp={t.jp} mode={furi} />
                  <button className="link" onClick={() => say(i)}>🔊</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {!done && turn.who === 'them' && <button className="btn primary wide" onClick={next}>Continue</button>}
      {!done && turn.who === 'you' && !compared && (
        <div className="grade-area">
          <p className="muted small center">Say it out loud in Japanese, then compare.</p>
          <button className="btn primary wide" onClick={() => setCompared(true)}>Compare</button>
        </div>
      )}
      {!done && turn.who === 'you' && compared && (
        <div className="grade-area">
          <p className="muted small center">How did you do?</p>
          <div className="grade-row three">
            {(['missed', 'close', 'got'] as const).map((r) => (
              <button
                key={r}
                className={`btn grade ${r === 'missed' ? 'again' : r === 'close' ? 'hard' : 'good'}`}
                onClick={() => {
                  setResults({ ...results, [idx]: r });
                  next();
                }}
              >
                {r === 'missed' ? 'Missed it' : r === 'close' ? 'Close' : 'Got it'}
              </button>
            ))}
          </div>
        </div>
      )}
      {done && (
        <div className="card">
          <h3>Scene complete</h3>
          <p>
            {got} got it{close ? `, ${close} close` : ''} out of {yours.length} lines.
          </p>
          {saved && (
            <p className="muted small">
              Next practice: {Math.max(1, Math.round((saved.due - Date.now()) / DAY)) <= 1 ? 'tomorrow or sooner' : `in about ${Math.round((saved.due - Date.now()) / DAY)} days`}.
            </p>
          )}
          <div className="row">
            <button className="btn" onClick={restart}>Practise again</button>
            <button className="btn primary grow" onClick={exit}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
