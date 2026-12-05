import { describe, expect, it } from 'vitest';
import { applyRating, buildReviewSession, buildWeakSession, maxIntervalFor, newCardRow, Rating, wordStatus } from '../lib/srs';
import { DEFAULT_SETTINGS, type Settings, type WordRow } from '../lib/types';

const DAY = 86_400_000;
const now = new Date('2026-12-10T12:00:00').getTime();
const word = (id: string, deck = 'food'): WordRow => ({ id, jp: id, en: [id], deck, source: 'builtin', retired: 0, addedAt: 0 });
const settings: Settings = { ...DEFAULT_SETTINGS, directions: { recognition: true, recall: false, listening: false } };

describe('session building', () => {
  it('puts weak due cards first and never shows cards that are not due', () => {
    const words = ['a', 'b', 'c'].map((id) => word(id));
    let a = newCardRow('a', 'recognition', now - 30 * DAY);
    a = applyRating(a, Rating.Good, settings, now - 30 * DAY);
    let b = newCardRow('b', 'recognition', now - 30 * DAY);
    b = applyRating(b, Rating.Again, settings, now - 30 * DAY);
    let c = newCardRow('c', 'recognition', now);
    c = applyRating(c, Rating.Easy, settings, now); // due in days: known word must not show
    const plan = buildReviewSession({ words, cards: [a, b, c], settings: { ...settings, newPerDay: 0 }, now }, ['food']);
    expect(plan.items.map((i) => i.wordId)).toEqual(['b', 'a']);
  });

  it('adds new words up to the daily allowance, recognition before recall', () => {
    const words = ['a', 'b', 'c', 'd'].map((id) => word(id));
    const s: Settings = { ...DEFAULT_SETTINGS, newPerDay: 2 };
    const plan = buildReviewSession({ words, cards: [], settings: s, now }, ['food']);
    expect(plan.newCount).toBe(2);
    expect(plan.items.map((i) => `${i.wordId}:${i.dir}`)).toEqual(['a:recognition', 'b:recognition', 'a:recall', 'b:recall']);
  });

  it('skips suspended, retired and disabled-deck words', () => {
    const words = [{ ...word('a'), suspended: 1 as const }, { ...word('b'), retired: 1 as const }, word('c', 'off'), word('d')];
    const plan = buildReviewSession({ words, cards: [], settings: { ...settings, disabledDecks: ['off'] }, now }, ['food']);
    expect(plan.items.map((i) => i.wordId)).toEqual(['d']);
  });

  it('weak drill picks forgotten cards and ignores solid ones', () => {
    const words = ['a', 'b'].map((id) => word(id));
    const a = applyRating(newCardRow('a', 'recognition', now - DAY), Rating.Easy, settings, now - DAY);
    let b = applyRating(newCardRow('b', 'recognition', now - DAY), Rating.Good, settings, now - DAY);
    b = applyRating({ ...b }, Rating.Again, settings, now - 1000);
    expect(buildWeakSession({ words, cards: [a, b], settings, now }).map((i) => i.wordId)).toEqual(['b']);
    expect(wordStatus([b])).toBe('struggling');
    expect(wordStatus([a])).toBe('known');
  });
});

describe('trip mode', () => {
  it('caps intervals before the trip and lifts the cap after', () => {
    expect(maxIntervalFor({ ...settings, tripDate: '2026-12-30' }, now)).toBe(10);
    expect(maxIntervalFor({ ...settings, tripDate: '2026-12-01' }, now)).toBe(36500);
    expect(maxIntervalFor({ ...settings, tripDate: '' }, now)).toBe(36500);
  });
  it('keeps easy cards inside the cap', () => {
    const s = { ...settings, tripDate: '2026-12-20' };
    let c = newCardRow('a', 'recognition', now);
    for (let i = 0; i < 5; i++) c = applyRating(c, Rating.Easy, s, c.due);
    expect(c.fsrs.scheduled_days).toBeLessThanOrEqual(maxIntervalFor(s, c.due) + 1);
  });
});
