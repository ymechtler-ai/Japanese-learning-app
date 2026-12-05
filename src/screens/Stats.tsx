import { useEffect, useMemo, useState } from 'react';
import { Ruby } from '../components/Ruby';
import { db } from '../lib/db';
import { dayKey, isLeech, wordStatus, type WordStatus } from '../lib/srs';
import type { ReviewLogRow } from '../lib/types';
import { useApp } from '../state';

const DAY = 86_400_000;

/** Start of the study day (4am) containing ts. */
function studyDayStart(ts: number) {
  const d = new Date(ts - 4 * 3_600_000);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function Stats() {
  const { words, cards, cardsByWord, settings, wordsById } = useApp();
  const [logs, setLogs] = useState<ReviewLogRow[] | null>(null);

  useEffect(() => {
    db.logs.where('at').above(Date.now() - 60 * DAY).toArray().then(setLogs);
  }, [cards]);

  const counts = useMemo(() => {
    const c: Record<WordStatus, number> = { new: 0, learning: 0, known: 0, mastered: 0, struggling: 0 };
    for (const w of words) if (!w.retired && !w.suspended) c[wordStatus(cardsByWord.get(w.id) ?? [])]++;
    return c;
  }, [words, cardsByWord]);

  const forecast = useMemo(() => {
    const now = Date.now();
    const days = Array.from({ length: 7 }, (_, i) => ({ label: i === 0 ? 'Today' : new Date(now + i * DAY).toLocaleDateString(undefined, { weekday: 'short' }), n: 0 }));
    for (const c of cards) {
      const w = wordsById.get(c.wordId);
      if (!w || w.retired || w.suspended || !settings.directions[c.dir]) continue;
      const d = c.due <= now ? 0 : Math.round((studyDayStart(c.due) - studyDayStart(now)) / DAY);
      if (d < 7) days[d].n++;
    }
    return days;
  }, [cards, wordsById, settings]);

  const struggling = useMemo(() => {
    const score = new Map<string, number>();
    for (const c of cards) {
      const s = c.fsrs.lapses * 2 + (c.lastCorrect === 0 ? 3 : 0) + (c.slow ? 1 : 0);
      if (s > 0) score.set(c.wordId, (score.get(c.wordId) ?? 0) + s);
    }
    return [...score.entries()]
      .filter(([id]) => wordsById.get(id) && !wordsById.get(id)!.retired)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([id]) => ({ w: wordsById.get(id)!, leech: (cardsByWord.get(id) ?? []).some(isLeech) }));
  }, [cards, wordsById, cardsByWord]);

  const activity = useMemo(() => {
    if (!logs) return null;
    const real = logs.filter((l) => l.mode !== 'triage');
    const byDay = new Map<string, { n: number; right: number }>();
    for (const l of real) {
      const k = dayKey(l.at);
      const v = byDay.get(k) ?? { n: 0, right: 0 };
      v.n++;
      v.right += l.correct;
      byDay.set(k, v);
    }
    // Not having studied yet today doesn't break the streak.
    let streak = 0;
    let t = byDay.has(dayKey(Date.now())) ? Date.now() : Date.now() - DAY;
    while (byDay.has(dayKey(t))) {
      streak++;
      t -= DAY;
    }
    const week = real.filter((l) => l.at > Date.now() - 7 * DAY);
    const acc = week.length ? Math.round((week.reduce((s, l) => s + l.correct, 0) / week.length) * 100) : null;
    const last14 = Array.from({ length: 14 }, (_, i) => {
      const t = Date.now() - (13 - i) * DAY;
      return { label: new Date(t).getDate(), ...(byDay.get(dayKey(t)) ?? { n: 0, right: 0 }) };
    });
    return { streak, acc, weekCount: week.length, last14 };
  }, [logs]);

  const maxF = Math.max(1, ...forecast.map((f) => f.n));
  const maxA = Math.max(1, ...(activity?.last14.map((d) => d.n) ?? [1]));

  return (
    <div className="screen">
      <h1>Progress</h1>
      <div className="stat-grid">
        <div className="stat"><b>{activity?.streak ?? '–'}</b><span>day streak</span></div>
        <div className="stat"><b>{activity?.acc ?? '–'}{activity?.acc != null ? '%' : ''}</b><span>right (7 days)</span></div>
        <div className="stat"><b>{activity?.weekCount ?? '–'}</b><span>answers (7 days)</span></div>
      </div>

      <div className="card">
        <h3>Words</h3>
        <div className="stat-grid five">
          <div className="stat st-mastered"><b>{counts.mastered}</b><span>mastered</span></div>
          <div className="stat st-known"><b>{counts.known}</b><span>known</span></div>
          <div className="stat st-learning"><b>{counts.learning}</b><span>learning</span></div>
          <div className="stat st-struggling"><b>{counts.struggling}</b><span>struggling</span></div>
          <div className="stat"><b>{counts.new}</b><span>new</span></div>
        </div>
        <p className="muted small">Known = remembered at last review. Mastered = you'll likely remember it for 3+ weeks.</p>
      </div>

      {activity && (
        <div className="card">
          <h3>Last 14 days</h3>
          <div className="bars">
            {activity.last14.map((d, i) => (
              <div key={i} className="bar-col" title={`${d.n} answers`}>
                <div className="bar-track">
                  <div className="bar-total" style={{ height: `${(d.n / maxA) * 100}%` }}>
                    <div className="bar-v-ok" style={{ height: d.n ? `${(d.right / d.n) * 100}%` : 0 }} />
                  </div>
                </div>
                <span>{d.label}</span>
              </div>
            ))}
          </div>
          <p className="muted small">Bar height = answers; darker part = correct.</p>
        </div>
      )}

      <div className="card">
        <h3>Coming up</h3>
        <div className="bars">
          {forecast.map((d, i) => (
            <div key={i} className="bar-col">
              <small>{d.n || ''}</small>
              <div className="bar-track"><div className="bar-v-ok" style={{ height: `${(d.n / maxF) * 100}%` }} /></div>
              <span>{d.label}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h3>Words you struggle with</h3>
        {struggling.length === 0 ? (
          <p className="muted small">Nothing yet. Words you forget will show up here.</p>
        ) : (
          <ul className="word-list">
            {struggling.map(({ w, leech }) => (
              <li key={w.id}>
                <Ruby jp={w.jp} mode={settings.furigana === 'never' ? 'never' : 'always'} />
                <span className="grow muted">{w.en.join(' · ')}</span>
                {leech && <span className="pill st-struggling" title="Forgotten 4+ times">tricky</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
