import { db, getSettings } from './db';
import { applyRating, cardId, dailyJitter, newCardRow, Rating, type Grade } from './srs';
import type { Direction, ReviewLogRow, Settings } from './types';
import { DIRECTIONS } from './types';

/** Record one answer: create the card if it is the word's first time, reschedule it, log it. */
export async function recordAnswer(opts: {
  wordId: string;
  dir: Direction;
  grade: Grade;
  ms: number;
  /** Time to "Show answer"/"Check". */
  thinkMs?: number;
  /** Flip cards only: whether that was a long hesitation for you (null = unknown, keep as is). */
  hesitation?: 'slow' | 'normal' | null;
  mode: ReviewLogRow['mode'];
  settings: Settings;
  now?: number;
}) {
  const now = opts.now ?? Date.now();
  await db.transaction('rw', db.cards, db.logs, async () => {
    const id = cardId(opts.wordId, opts.dir);
    const existing = (await db.cards.get(id)) ?? newCardRow(opts.wordId, opts.dir, now);
    const updated = applyRating(existing, opts.grade, opts.settings, now);
    if (opts.grade !== Rating.Again && opts.hesitation) updated.slow = opts.hesitation === 'slow' ? 1 : 0;
    await db.cards.put(updated);
    await db.logs.add({
      cardId: id,
      wordId: opts.wordId,
      dir: opts.dir,
      rating: opts.grade,
      correct: opts.grade === Rating.Again ? 0 : 1,
      ms: opts.ms,
      thinkMs: opts.thinkMs,
      at: now,
      mode: opts.mode,
    });
  });
}

export type TriageChoice = 'know' | 'shaky' | 'new';

/**
 * Quick sort of a not-yet-studied word. Scheduled in days (no minutes-long learning steps):
 * know  -> every direction rated Easy: first check in about a week (sooner near the trip)
 * shaky -> every direction rated Hard: back in 2-3 days, spread out so a sorted batch doesn't all
 *          return at once, and treated as hard cards until reviewed
 * new   -> left for normal new-word study
 */
export async function triageWord(wordId: string, choice: TriageChoice, settings: Settings, now = Date.now()) {
  await db.transaction('rw', db.cards, db.logs, db.words, async () => {
    await db.words.update(wordId, { triaged: 1 });
    if (choice === 'new') return;
    for (const dir of DIRECTIONS.filter((d) => settings.directions[d])) {
      const grade: Grade = choice === 'know' ? Rating.Easy : Rating.Hard;
      const row = applyRating(newCardRow(wordId, dir, now, true), grade, settings, now, false);
      if (choice === 'shaky') {
        const spread = Math.floor(dailyJitter(wordId, now) * 2) * 86_400_000;
        row.due += spread;
        row.fsrs = { ...row.fsrs, due: new Date(row.due) };
        row.shaky = 1;
      }
      await db.cards.put(row);
      await db.logs.add({ cardId: row.id, wordId, dir, rating: grade, correct: 1, ms: 0, at: now, mode: 'triage' });
    }
  });
}

export async function resetWordProgress(wordId: string) {
  await db.transaction('rw', db.cards, db.logs, db.words, async () => {
    await db.cards.where('wordId').equals(wordId).delete();
    await db.logs.where('wordId').equals(wordId).delete();
    await db.words.update(wordId, { triaged: 0 });
  });
}

export async function loadAll() {
  const [words, cards, settings] = await Promise.all([db.words.toArray(), db.cards.toArray(), getSettings()]);
  return { words, cards, settings };
}
