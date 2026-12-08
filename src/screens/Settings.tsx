import { useEffect, useRef, useState } from 'react';
import { db } from '../lib/db';
import { exportBackup, importBackup } from '../lib/backup';
import { hasJapaneseVoice, soundCheck, speak, speechAvailable, type SoundCheckStep } from '../lib/speech';
import { DIRECTIONS, DIRECTION_LABEL, EXERCISES, EXERCISE_LABEL, type AnswerMode, type Settings as S } from '../lib/types';
import { useApp } from '../state';

declare const __BUILD_TIME__: string;

export function Settings() {
  const { settings, updateSettings, refresh, words } = useApp();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [msg, setMsg] = useState('');
  const [check, setCheck] = useState<SoundCheckStep[] | null>(null);
  const [checking, setChecking] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, []);

  const set = <K extends keyof S>(k: K, v: S[K]) => updateSettings({ [k]: v } as Partial<S>);

  async function doExport() {
    const data = await exportBackup(db);
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tango-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    await db.kv.put({ key: 'lastBackup', value: Date.now() });
    setMsg('Backup saved to your Downloads.');
  }

  async function doImport(file: File) {
    try {
      const data = JSON.parse(await file.text());
      if (!confirm('Replace everything on this phone with this backup?')) return;
      await importBackup(db, data);
      await refresh();
      setMsg('Backup restored ✓');
    } catch (e) {
      setMsg(`Couldn't restore: ${(e as Error).message}`);
    }
  }

  async function doExportMyWords() {
    const mine = words.filter((w) => w.source === 'user');
    const blob = new Blob([JSON.stringify(mine, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tango-my-words-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="screen settings">
      <h1>Settings</h1>

      <section className="card">
        <h3>Trip</h3>
        <label>
          Departure date
          <input type="date" value={settings.tripDate} onChange={(e) => set('tripDate', e.target.value)} />
        </label>
        <p className="muted small">Before this date, reviews are spaced so every word you know is checked again before you go.</p>
      </section>

      <section className="card">
        <h3>What to practise</h3>
        {DIRECTIONS.map((d) => (
          <div className="setting-row" key={d}>
            <label className="check">
              <input
                type="checkbox"
                checked={settings.directions[d]}
                disabled={settings.directions[d] && DIRECTIONS.filter((x) => settings.directions[x]).length === 1}
                onChange={(e) => set('directions', { ...settings.directions, [d]: e.target.checked })}
              />
              {DIRECTION_LABEL[d]}
            </label>
            <select
              value={settings.answerMode[d]}
              disabled={!settings.directions[d]}
              onChange={(e) => set('answerMode', { ...settings.answerMode, [d]: e.target.value as AnswerMode })}
              aria-label={`Answer mode for ${DIRECTION_LABEL[d]}`}
            >
              <option value="self">Flip & self-grade</option>
              <option value="type">Type the answer</option>
            </select>
          </div>
        ))}
        <p className="muted small">
          Typing Japanese: use the Japanese keyboard in Gboard, or just type romaji (e.g. “taberu”) and it's converted.
        </p>
        <p className="muted small">
          Switching on a direction for words you've already started adds its cards gradually: a few per session (up to your
          new-words-per-day number each day), starting with the words you know best. New words get all ticked directions.
        </p>
      </section>

      <section className="card">
        <h3>Display</h3>
        <label>
          Furigana (hiragana above kanji)
          <select value={settings.furigana} onChange={(e) => set('furigana', e.target.value as S['furigana'])}>
            <option value="always">Always show</option>
            <option value="tap">Hidden until I tap the word</option>
            <option value="never">Never (reading shown with the answer)</option>
          </select>
        </label>
      </section>

      <section className="card">
        <h3>Sessions</h3>
        <label>
          Cards per session: <b>{settings.sessionSize}</b>
          <input type="range" min={5} max={60} step={5} value={settings.sessionSize} onChange={(e) => set('sessionSize', +e.target.value)} />
        </label>
        <label>
          New words per day: <b>{settings.newPerDay}</b>
          <input type="range" min={0} max={50} step={1} value={settings.newPerDay} onChange={(e) => set('newPerDay', +e.target.value)} />
        </label>
        <label>
          Memory target
          <select value={settings.retention} onChange={(e) => set('retention', +e.target.value)}>
            <option value={0.85}>Relaxed (85%) — fewer reviews</option>
            <option value={0.9}>Balanced (90%)</option>
            <option value={0.95}>Intense (95%) — more reviews</option>
          </select>
        </label>
      </section>

      <section className="card">
        <h3>Sentences</h3>
        {EXERCISES.map((e) => (
          <label className="check" key={e}>
            <input
              type="checkbox"
              checked={settings.sentenceExercises[e]}
              disabled={settings.sentenceExercises[e] && EXERCISES.filter((x) => settings.sentenceExercises[x]).length === 1}
              onChange={(ev) => set('sentenceExercises', { ...settings.sentenceExercises, [e]: ev.target.checked })}
            />
            {EXERCISE_LABEL[e]}
          </label>
        ))}
        <p className="muted small">Each sentence cycles through the ticked exercises, starting with reading it.</p>
        <label>
          New sentences per day: <b>{settings.newSentencesPerDay}</b>
          <input type="range" min={0} max={20} step={1} value={settings.newSentencesPerDay} onChange={(e) => set('newSentencesPerDay', +e.target.value)} />
        </label>
        <label>
          Sentences per session: <b>{settings.sentenceSessionSize}</b>
          <input type="range" min={5} max={30} step={5} value={settings.sentenceSessionSize} onChange={(e) => set('sentenceSessionSize', +e.target.value)} />
        </label>
      </section>

      <section className="card">
        <h3>Conversations</h3>
        <label className="check">
          <input type="checkbox" checked={settings.showTheirText} onChange={(e) => set('showTheirText', e.target.checked)} />
          Show the other person's words as text
        </label>
        <p className="muted small">Untick for listening practice: you hear them first and can tap to show the text.</p>
      </section>

      <section className="card">
        <h3>Audio</h3>
        <label className="check">
          <input type="checkbox" checked={settings.readAloudOnShow} onChange={(e) => set('readAloudOnShow', e.target.checked)} />
          Japanese → English: read the word aloud when the card appears
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.autoPlayAudio} onChange={(e) => set('autoPlayAudio', e.target.checked)} />
          Read words aloud when the answer is shown
        </label>
        <label>
          Speed: <b>{settings.speechRate.toFixed(1)}×</b>
          <input type="range" min={0.5} max={1.3} step={0.1} value={settings.speechRate} onChange={(e) => set('speechRate', +e.target.value)} />
        </label>
        <div className="row wrap">
          <button className="btn small" onClick={() => speak('えき', settings.speechRate)}>Test: one word</button>
          <button className="btn small" onClick={() => speak('こんにちは、よろしくおねがいします', settings.speechRate)}>Test: sentence</button>
          <button
            className="btn small"
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              setCheck(null);
              setCheck(await soundCheck(settings.speechRate));
              setChecking(false);
            }}
          >
            {checking ? 'Checking…' : 'Sound check'}
          </button>
        </div>
        {check && (
          <ul className="sound-check small">
            {check.map((c) => (
              <li key={c.label}>
                {c.ok ? '✅' : '❌'} <b>{c.label}:</b> {c.result}
              </li>
            ))}
          </ul>
        )}
        {speechAvailable() && !hasJapaneseVoice() && (
          <p className="warn small">No Japanese voice found. On Android: Settings → Text-to-speech → Google → install Japanese voice data.</p>
        )}
      </section>

      <section className="card">
        <h3>Your data</h3>
        <p className="muted small">
          Your progress is stored on this phone. App updates and new words never reset it.{' '}
          {persisted === true ? 'Storage is protected from automatic clean-up ✓' : persisted === false ? 'Install the app to your home screen to protect it from clean-up.' : ''}
        </p>
        <div className="row wrap">
          <button className="btn small" onClick={doExport}>Back up progress</button>
          <button className="btn small" onClick={() => fileRef.current?.click()}>Restore backup</button>
          <button className="btn small" onClick={doExportMyWords}>Export my added words</button>
        </div>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
        {msg && <p className="ok small">{msg}</p>}
      </section>

      <section className="card">
        <h3>Danger zone</h3>
        <button
          className="btn small danger"
          onClick={async () => {
            if (!confirm('Erase ALL progress? Your added words are kept. Consider backing up first.')) return;
            await db.transaction('rw', [db.cards, db.logs, db.words, db.practice, db.practiceLogs], async () => {
              await db.cards.clear();
              await db.logs.clear();
              await db.practice.clear();
              await db.practiceLogs.clear();
              await db.words.toCollection().modify({ triaged: 0 });
            });
            await refresh();
          }}
        >
          Reset all progress
        </button>
      </section>

      <p className="muted small center">Tango · built {new Date(__BUILD_TIME__).toLocaleString()}</p>
    </div>
  );
}
