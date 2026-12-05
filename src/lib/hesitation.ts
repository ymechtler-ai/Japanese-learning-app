import type { Direction, ReviewLogRow } from './types';
import { DIRECTIONS } from './types';

/**
 * Hesitation on flip (self-graded) cards: how long you looked at the question before tapping
 * "Show answer". It never changes the grade you choose. A correct answer that took much longer
 * than your usual time marks the card as slow, which moves it up the review order and into the
 * weak-words drill (see weakness() in srs.ts). Typed answers are not timed this way, since
 * typing speed says little about recall.
 */

/** Starting assumptions until there are enough of your own answers to measure. */
export const DEFAULT_THINK_MS: Record<Direction, number> = { recognition: 4000, recall: 6000, listening: 5000 };
/** Longer than this and you were probably distracted: the answer says nothing either way. */
export const MAX_THINK_MS = 60_000;
const MIN_SAMPLES = 15;
const RECENT_SAMPLES = 200;

export type Baseline = Record<Direction, number>;

/** Your typical (median) time to recall, per direction, from recent correct flip-card answers. */
export function thinkBaseline(logs: ReviewLogRow[]): Baseline {
  const out = { ...DEFAULT_THINK_MS };
  for (const dir of DIRECTIONS) {
    const times = logs
      .filter((l) => l.mode === 'self' && l.dir === dir && l.correct && l.thinkMs && l.thinkMs <= MAX_THINK_MS)
      .sort((a, b) => a.at - b.at)
      .slice(-RECENT_SAMPLES)
      .map((l) => l.thinkMs!)
      .sort((a, b) => a - b);
    if (times.length >= MIN_SAMPLES) out[dir] = times[Math.floor(times.length / 2)];
  }
  return out;
}

/**
 * slow  = at least twice your usual time and at least 3 seconds more than it
 * normal = anything quicker
 * null  = over a minute (probably distracted): leave the card's flag as it was
 */
export function hesitation(thinkMs: number, baseline: number): 'slow' | 'normal' | null {
  if (thinkMs > MAX_THINK_MS) return null;
  return thinkMs >= Math.max(2 * baseline, baseline + 3000) ? 'slow' : 'normal';
}
