import { describe, expect, it } from 'vitest';
import { applyRating, buildReviewSession, buildWeakSession, maxIntervalFor, newCardRow, Rating, reinsertPosition, spreadSiblings, wordStatus, countIntroducedToday, countAddedDirectionsToday, type StudyItem } from '../lib/srs';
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

describe('same word in both directions', () => {
  const both: Settings = { ...DEFAULT_SETTINGS, newPerDay: 0 };
  // 6 words studied together a while ago: each word's two cards end up with near-identical weakness
  const words = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => word(id));
  const cards = words.flatMap((w, i) =>
    (['recall', 'recognition'] as const).map((dir) =>
      applyRating(newCardRow(w.id, dir, now - 20 * DAY), i % 2 ? Rating.Good : Rating.Again, both, now - 20 * DAY),
    ),
  );

  it('never puts a word right after itself and shows recognition before recall', () => {
    const items = buildReviewSession({ words, cards, settings: both, now }, ['food']).items;
    expect(items).toHaveLength(12);
    for (let i = 1; i < items.length; i++) expect(items[i].wordId, `position ${i}`).not.toBe(items[i - 1].wordId);
    for (const w of words) {
      const rec = items.findIndex((it) => it.wordId === w.id && it.dir === 'recognition');
      const rcl = items.findIndex((it) => it.wordId === w.id && it.dir === 'recall');
      expect(rec).toBeLessThan(rcl);
      expect(rcl - rec, `gap for ${w.id}`).toBeGreaterThanOrEqual(4);
    }
  });
});

describe('spacing helpers', () => {
  const it_ = (wordId: string, dir: StudyItem['dir'] = 'recognition'): StudyItem => ({ wordId, dir, isNew: false });

  it('does its best when a session is too small to space fully', () => {
    const out = spreadSiblings([it_('a', 'recall'), it_('a'), it_('b')]);
    expect(out.map((i) => `${i.wordId}:${i.dir}`)).toEqual(['a:recognition', 'b:recognition', 'a:recall']);
  });

  it('keeps priority order when there are no siblings', () => {
    const items = ['a', 'b', 'c'].map((w) => it_(w));
    expect(spreadSiblings(items)).toEqual(items);
  });

  it('re-queues a missed card away from its twin', () => {
    // just answered a (pos 0); a's recall card sits at index 5, where a plain "+4" would land next to it
    const q = ['a', 'b', 'c', 'd', 'e', 'a', 'f', 'g', 'h'].map((w) => it_(w));
    const at = reinsertPosition(q, 0, 'a');
    expect(at).toBeGreaterThanOrEqual(7);
    expect(reinsertPosition(['a', 'b'].map((w) => it_(w)), 0, 'a')).toBe(2);
  });
});

describe('confusable groups', () => {
  const now2 = new Date('2026-12-12T12:00:00').getTime();
  const gw = (id: string, group?: string): WordRow => ({ ...word(id, 'directions'), group });
  // ここ/そこ/あそこ/どこ + 12 unrelated words, all sorted "shaky" together so they tie
  const words = [gw('d-009', 'here'), gw('d-010', 'here'), gw('d-011', 'here'), gw('d-001', 'here'), ...'abcdefghijkl'.split('').map((x) => gw(`x-${x}`))];
  const s1: Settings = { ...settings, newPerDay: 0 };
  const cards = words.map((w) => applyRating(newCardRow(w.id, 'recognition', now2 - 3 * DAY, true), Rating.Hard, s1, now2 - 3 * DAY));

  it('keeps group members at least 3 cards apart', () => {
    const items = buildReviewSession({ words, cards, settings: s1, now: now2 }, ['directions']).items;
    expect(items).toHaveLength(16);
    const pos = items.map((it, i) => (it.wordId.startsWith('d-') ? i : -1)).filter((i) => i >= 0);
    for (let i = 1; i < pos.length; i++) expect(pos[i] - pos[i - 1], `positions ${pos}`).toBeGreaterThan(3);
  });

  it('does not review tied cards in deck order', () => {
    const ids = buildReviewSession({ words, cards, settings: s1, now: now2 }, ['directions']).items.map((i) => i.wordId);
    expect(ids).not.toEqual([...ids].sort());
  });

  it('introduces at most 2 new words per group per day', () => {
    const s2: Settings = { ...settings, newPerDay: 10 };
    const plan = buildReviewSession({ words, cards: [], settings: s2, now: now2 }, ['directions']);
    expect(plan.items.filter((i) => i.wordId.startsWith('d-'))).toHaveLength(2);
    expect(plan.newCount).toBe(10); // the other slots go to words outside the group
    // later the same day, the group is full; tomorrow two more come in
    const introduced = plan.items.map((i) => newCardRow(i.wordId, i.dir, now2));
    const later = buildReviewSession({ words, cards: introduced, settings: s2, now: now2 + 3_600_000 }, ['directions']);
    expect(later.items.filter((i) => i.isNew && i.wordId.startsWith('d-'))).toHaveLength(0);
    const tomorrow = buildReviewSession({ words, cards: introduced, settings: s2, now: now2 + DAY }, ['directions']);
    expect(tomorrow.items.filter((i) => i.isNew && i.wordId.startsWith('d-'))).toHaveLength(2);
  });
});

describe('turning on listening (or any direction) later', () => {
  const now3 = new Date('2026-12-14T12:00:00').getTime();
  const s0: Settings = { ...DEFAULT_SETTINGS, directions: { recognition: true, recall: true, listening: false } };
  const sOn: Settings = { ...DEFAULT_SETTINGS, newPerDay: 15, directions: { recognition: true, recall: true, listening: true } };
  // 30 started words, both directions due: a backlog bigger than a session
  const words = Array.from({ length: 40 }, (_, i) => word(`w-${String(i).padStart(2, '0')}`));
  const cards = words.slice(0, 30).flatMap((w) =>
    (['recognition', 'recall'] as const).map((dir) => applyRating(newCardRow(w.id, dir, now3 - 5 * DAY), Rating.Good, s0, now3 - 5 * DAY)),
  );

  it('still mixes some listening cards and new words in when reviews are backed up', () => {
    const plan = buildReviewSession({ words, cards, settings: sOn, now: now3 }, ['food']);
    expect(plan.dueCount).toBeGreaterThan(sOn.sessionSize);
    expect(plan.items).toHaveLength(sOn.sessionSize);
    const started = new Set(cards.map((c) => c.wordId));
    const listeningForStarted = plan.items.filter((i) => i.dir === 'listening' && started.has(i.wordId));
    expect(listeningForStarted.length).toBe(3);
    expect(plan.newCount).toBe(1); // 1 new word x 3 directions
    expect(plan.items.filter((i) => !i.isNew)).toHaveLength(14); // 70% still reviews
  });

  it('adds listening to the best-known words first', () => {
    const strong = cards.map((c) => (c.wordId === 'w-17' ? { ...c, fsrs: { ...c.fsrs, stability: 50 } } : c));
    const plan = buildReviewSession({ words, cards: strong, settings: sOn, now: now3 }, ['food']);
    expect(plan.items.some((i) => i.wordId === 'w-17' && i.dir === 'listening')).toBe(true);
  });

  it('uses all the room for listening when reviews are caught up and no new words are left', () => {
    const caughtUp = cards.map((c) => ({ ...c, due: now3 + DAY }));
    const plan = buildReviewSession({ words: words.slice(0, 30), cards: caughtUp, settings: sOn, now: now3 }, ['food']);
    expect(plan.items.filter((i) => i.dir === 'listening')).toHaveLength(15); // daily limit = newPerDay
  });

  it("doesn't count a listening card on an old word as a new word today", () => {
    const withListening = [...cards, newCardRow('w-00', 'listening', now3)];
    expect(countIntroducedToday(withListening, now3)).toBe(0);
    expect(countAddedDirectionsToday(withListening, now3)).toBe(1);
  });
});
