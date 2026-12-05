import { describe, expect, it } from 'vitest';
import { DEFAULT_THINK_MS, hesitation, thinkBaseline } from '../lib/hesitation';
import { applyRating, newCardRow, Rating, weakness } from '../lib/srs';
import { DEFAULT_SETTINGS, type ReviewLogRow } from '../lib/types';

const log = (dir: ReviewLogRow['dir'], thinkMs: number, extra: Partial<ReviewLogRow> = {}): ReviewLogRow => ({
  cardId: 'x', wordId: 'x', dir, rating: 3, correct: 1, ms: thinkMs + 1000, thinkMs, at: 0, mode: 'self', ...extra,
});

describe('hesitation on flip cards', () => {
  it('uses defaults until there are enough answers', () => {
    expect(thinkBaseline([log('recognition', 9000)])).toEqual(DEFAULT_THINK_MS);
  });

  it('learns your typical time per direction from correct flip answers only', () => {
    const logs = [
      ...Array.from({ length: 20 }, (_, i) => log('recognition', 2000 + i * 10, { at: i })),
      ...Array.from({ length: 20 }, () => log('recognition', 30000, { mode: 'typed' })), // typed: ignored
      ...Array.from({ length: 20 }, () => log('recognition', 30000, { correct: 0 })), // wrong: ignored
      ...Array.from({ length: 20 }, () => log('recognition', 90000)), // distracted: ignored
    ];
    const b = thinkBaseline(logs);
    expect(b.recognition).toBe(2100);
    expect(b.recall).toBe(DEFAULT_THINK_MS.recall);
  });

  it('flags only clearly long hesitations, and ignores distractions', () => {
    expect(hesitation(3000, 4000)).toBe('normal');
    expect(hesitation(7900, 4000)).toBe('normal');
    expect(hesitation(8000, 4000)).toBe('slow'); // 2x usual
    expect(hesitation(3500, 1000)).toBe('normal'); // 3.5x but only +2.5s
    expect(hesitation(4000, 1000)).toBe('slow');
    expect(hesitation(61000, 4000)).toBeNull();
  });

  it('raises priority without touching the schedule', () => {
    const c = applyRating(newCardRow('a', 'recognition', 0), Rating.Good, DEFAULT_SETTINGS, 0);
    const slow = { ...c, slow: 1 as const };
    expect(slow.due).toBe(c.due);
    expect(weakness(slow, c.due) - weakness(c, c.due)).toBeCloseTo(0.5);
    // a wrong answer clears the flag (it's the stronger signal)
    expect(applyRating(slow, Rating.Again, DEFAULT_SETTINGS, c.due).slow).toBe(0);
    expect(applyRating(slow, Rating.Good, DEFAULT_SETTINGS, c.due).slow).toBe(1);
  });
});
