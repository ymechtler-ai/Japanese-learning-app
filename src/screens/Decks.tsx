import { useMemo, useState } from 'react';
import { Ruby } from '../components/Ruby';
import { wordStatus, type WordStatus } from '../lib/srs';
import { triageWord, type TriageChoice } from '../lib/study';
import { useApp } from '../state';

export function Decks({ browse }: { browse: (deck: string) => void }) {
  const { decks, words, cardsByWord, settings, updateSettings } = useApp();
  const [triage, setTriage] = useState<string | null>(null);

  const counts = useMemo(() => {
    const m = new Map<string, Record<WordStatus | 'total' | 'unsorted' | 'ignored', number>>();
    for (const d of decks) m.set(d.id, { total: 0, new: 0, learning: 0, known: 0, mastered: 0, struggling: 0, unsorted: 0, ignored: 0 });
    for (const w of words) {
      if (w.retired) continue;
      const c = m.get(w.deck);
      if (!c) continue;
      if (w.suspended) {
        c.ignored++;
        continue;
      }
      const cs = cardsByWord.get(w.id) ?? [];
      c.total++;
      c[wordStatus(cs)]++;
      if (!cs.length && !w.triaged) c.unsorted++;
    }
    return m;
  }, [decks, words, cardsByWord]);

  if (triage) return <Triage deck={triage} onExit={() => setTriage(null)} />;

  const disabled = new Set(settings.disabledDecks);
  const toggle = (id: string) =>
    updateSettings({ disabledDecks: disabled.has(id) ? settings.disabledDecks.filter((d) => d !== id) : [...settings.disabledDecks, id] });

  return (
    <div className="screen">
      <h1>Decks</h1>
      <p className="muted small">Turn decks on or off for study. Use <b>Sort</b> to skip words you already know.</p>
      {decks.map((d) => {
        const c = counts.get(d.id)!;
        if (!d.builtin && c.total === 0 && d.id !== 'mine') return null;
        const on = !disabled.has(d.id);
        const pct = (n: number) => `${c.total ? (n / c.total) * 100 : 0}%`;
        return (
          <div className={`card deck ${on ? '' : 'off'}`} key={d.id}>
            <div className="deck-head">
              <span className="deck-icon">{d.icon}</span>
              <div className="grow">
                <b>{d.name}</b>
                <div className="muted small">
                  {c.total} words · {c.mastered + c.known} known · {c.learning + c.struggling} learning · {c.new} new
                  {c.ignored ? ` · ${c.ignored} ignored` : ''}
                </div>
              </div>
              <label className="switch">
                <input type="checkbox" checked={on} onChange={() => toggle(d.id)} aria-label={`Study ${d.name}`} />
                <span />
              </label>
            </div>
            <div className="bar">
              <div className="seg mastered" style={{ width: pct(c.mastered) }} />
              <div className="seg known" style={{ width: pct(c.known) }} />
              <div className="seg learning" style={{ width: pct(c.learning) }} />
              <div className="seg struggling" style={{ width: pct(c.struggling) }} />
            </div>
            <div className="row">
              <button className="btn small" onClick={() => browse(d.id)}>Browse</button>
              <button className="btn small" disabled={!c.unsorted} onClick={() => setTriage(d.id)}>
                Sort {c.unsorted ? `(${c.unsorted})` : ''}
              </button>
            </div>
          </div>
        );
      })}
      <div className="legend muted small">
        <span><i className="seg mastered" /> mastered</span>
        <span><i className="seg known" /> known</span>
        <span><i className="seg learning" /> learning</span>
        <span><i className="seg struggling" /> struggling</span>
      </div>
    </div>
  );
}

function Triage({ deck, onExit }: { deck: string; onExit: () => void }) {
  const { words, cardsByWord, settings, refresh, decks } = useApp();
  // Snapshot the list once so it doesn't reshuffle as we sort.
  const [list] = useState(() => words.filter((w) => w.deck === deck && !w.retired && !w.suspended && !w.triaged && !cardsByWord.has(w.id)));
  const [i, setI] = useState(0);
  const [showMeaning, setShowMeaning] = useState(false);
  const [sorted, setSorted] = useState({ know: 0, shaky: 0, new: 0 });
  const meta = decks.find((d) => d.id === deck);
  const w = list[i];

  async function choose(c: TriageChoice) {
    await triageWord(w.id, c, settings);
    setSorted((s) => ({ ...s, [c]: s[c] + 1 }));
    setShowMeaning(false);
    setI(i + 1);
  }

  async function exit() {
    await refresh();
    onExit();
  }

  if (!w) {
    return (
      <div className="screen">
        <h1>Sorted ✅</h1>
        <div className="card">
          <p>{sorted.know} know it · {sorted.shaky} shaky · {sorted.new} new</p>
          <p className="muted small">“Know it” words come back for a quick check in about a week. Shaky ones come back over the next 2–3 days. New ones are introduced in your daily reviews.</p>
        </div>
        <button className="btn primary wide" onClick={exit}>Done</button>
      </div>
    );
  }

  return (
    <div className="review">
      <div className="review-top">
        <button className="icon-btn" onClick={exit} aria-label="Stop sorting">✕</button>
        <div className="progress"><div style={{ width: `${(i / list.length) * 100}%` }} /></div>
        <span className="muted small">{list.length - i} left</span>
      </div>
      <div className="muted small center">Sorting {meta?.icon} {meta?.name}</div>
      <div className="card big-card">
        <div className="prompt">
          <Ruby jp={w.jp} mode="always" className="jp-xl" />
        </div>
        {showMeaning ? (
          <div className="meaning">{w.en.join(' · ')}</div>
        ) : (
          <button className="link center" onClick={() => setShowMeaning(true)}>Check meaning</button>
        )}
      </div>
      <p className="muted small center">Do you know this word?</p>
      <div className="grade-row three">
        <button className="btn grade again" onClick={() => choose('new')}>New to me</button>
        <button className="btn grade hard" onClick={() => choose('shaky')}>Shaky</button>
        <button className="btn grade good" onClick={() => choose('know')}>Know it</button>
      </div>
    </div>
  );
}
