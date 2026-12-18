import { describe, expect, it } from 'vitest';
import { applyRating, buildReviewSession, buildWeakSession, maxIntervalFor, newCardRow, Rating, reinsertPosition, spreadSiblings, wordStatus, countIntroducedToday, countAddedDirectionsToday, interleave, isHardCard, pickNewWords, State, type StudyItem } from '../lib/srs';
import type { CardRow, Direction } from '../lib/types';
import { DEFAULT_SETTINGS, type Settings, type WordRow } from '../lib/types';

const DAY = 86_400_000;
const now = new Date('2026-12-10T12:00:00').getTime();
const word = (id: string, deck = 'food'): WordRow => ({ id, jp: id, en: [id], deck, source: 'builtin', retired: 0, addedAt: 0 });
const settings: Settings = { ...DEFAULT_SETTINGS, directions: { recognition: true, recall: false, listening: false } };
/** A card you know well (high stability, reviewed), due at `due`. */
const known = (wordId: string, dir: Direction, due: number, at = due - 10 * DAY): CardRow => {
  const c = applyRating(newCardRow(wordId, dir, at - 30 * DAY), Rating.Easy, DEFAULT_SETTINGS, at - 30 * DAY, false);
  return { ...c, fsrs: { ...c.fsrs, stability: 200, state: State.Review, last_review: new Date(at), due: new Date(due) }, due };
};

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

  it('introduces new words with Japanese -> English only, within the daily allowance', () => {
    const words = ['a', 'b', 'c', 'd'].map((id) => word(id));
    const s: Settings = { ...DEFAULT_SETTINGS, newPerDay: 2 };
    const plan = buildReviewSession({ words, cards: [], settings: s, now }, ['food']);
    expect(plan.newCount).toBe(2);
    expect(plan.items.map((i) => `${i.wordId}:${i.dir}`)).toEqual(['a:recognition', 'b:recognition']);
  });

  it('adds English -> Japanese once the word was recognised on an earlier day, not the same day', () => {
    const words = [word('a'), word('b')]; // both already started, so no brand-new words compete
    const s: Settings = { ...DEFAULT_SETTINGS, newPerDay: 5 };
    const yesterday = { ...known('a', 'recognition', now + DAY), introducedAt: now - DAY };
    const today = { ...known('b', 'recognition', now + DAY), introducedAt: now - 3_600_000 };
    const items = buildReviewSession({ words, cards: [yesterday, today], settings: s, now }, ['food'], { fill: false }).items;
    expect(items.map((i) => `${i.wordId}:${i.dir}`)).toEqual(['a:recall']);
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
  // 6 well-known words, both directions due together
  const words = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => word(id));
  const cards = words.flatMap((w) => (['recall', 'recognition'] as const).map((dir) => known(w.id, dir, now - DAY)));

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
  // ここ/そこ/あそこ/どこ + 12 unrelated words, all due together so they tie
  const words = [gw('d-009', 'here'), gw('d-010', 'here'), gw('d-011', 'here'), gw('d-001', 'here'), ...'abcdefghijkl'.split('').map((x) => gw(`x-${x}`))];
  const s1: Settings = { ...settings, newPerDay: 0 };
  const cards = words.map((w) => known(w.id, 'recognition', now2 - DAY));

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
    const picked = pickNewWords(words, [], s2, ['directions'], 10, now2);
    expect(picked.filter((w) => w.id.startsWith('d-'))).toHaveLength(2);
    expect(picked).toHaveLength(10); // the other slots go to words outside the group
    // later the same day, the group is full; tomorrow two more come in
    const introduced = picked.map((w) => newCardRow(w.id, 'recognition', now2));
    expect(pickNewWords(words, introduced, s2, ['directions'], 10, now2 + 3_600_000).filter((w) => w.id.startsWith('d-'))).toHaveLength(0);
    expect(pickNewWords(words, introduced, s2, ['directions'], 10, now2 + DAY).filter((w) => w.id.startsWith('d-'))).toHaveLength(2);
  });
});

describe('a comfortable mix of cards', () => {
  const now4 = new Date('2026-12-20T12:00:00').getTime();
  const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => word(`${prefix}${String(i).padStart(2, '0')}`));
  const easyWords = many('e', 30);
  const hardWords = many('h', 30);
  const newWords = many('n', 10);
  const all = [...easyWords, ...hardWords, ...newWords];
  const s: Settings = { ...settings }; // balanced, 20 cards
  const easyCards = easyWords.map((w, i) => known(w.id, 'recognition', now4 - (30 - i) * 3_600_000));
  const hardCards = hardWords.map((w) => ({ ...known(w.id, 'recognition', now4 - DAY), lastCorrect: 0 as const }));

  it('caps hard cards (8 of 20 on Balanced) and fills the rest with familiar cards, oldest first', () => {
    const plan = buildReviewSession({ words: all, cards: [...easyCards, ...hardCards], settings: s, now: now4 }, ['food']);
    expect(plan.items).toHaveLength(20);
    const hard = plan.items.filter((i) => i.wordId.startsWith('h'));
    expect(hard).toHaveLength(8);
    expect(plan.hardCount).toBe(8);
    const easyPicked = plan.items.filter((i) => i.wordId.startsWith('e')).map((i) => i.wordId).sort();
    expect(easyPicked).toEqual(easyWords.slice(0, 12).map((w) => w.id)); // the 12 most overdue
  });

  it('warms up with easy cards and never puts two hard cards in a row', () => {
    const items = buildReviewSession({ words: all, cards: [...easyCards, ...hardCards], settings: s, now: now4 }, ['food']).items;
    const isHard = items.map((i) => i.wordId.startsWith('h'));
    expect(isHard.slice(0, 3)).toEqual([false, false, false]);
    for (let i = 1; i < isHard.length; i++) expect(isHard[i] && isHard[i - 1], `positions ${i - 1},${i}`).toBe(false);
  });

  it('pauses new words while more reviews are due than fit in a session', () => {
    const plan = buildReviewSession({ words: all, cards: [...easyCards, ...hardCards], settings: s, now: now4 }, ['food']);
    expect(plan.newPaused).toBe('backlog');
    expect(plan.items.some((i) => i.isNew)).toBe(false);
    // "Learn more" overrides it
    const forced = buildReviewSession({ words: all, cards: [...easyCards.slice(0, 5)], settings: s, now: now4 }, ['food'], { forceNew: true });
    expect(forced.newCount).toBeGreaterThan(0);
  });

  it('pauses new words while many cards are still being learned', () => {
    const learning = hardWords.slice(0, 18).map((w) => applyRating(newCardRow(w.id, 'recognition', now4 - 600_000), Rating.Good, s, now4 - 600_000));
    expect(learning.every((c) => c.fsrs.state === State.Learning)).toBe(true);
    const plan = buildReviewSession({ words: all, cards: learning, settings: s, now: now4 }, ['food']);
    expect(plan.newPaused).toBe('learning');
  });

  it('adds at most a few new words per session when keeping up', () => {
    const plan = buildReviewSession({ words: all, cards: easyCards.slice(0, 10), settings: { ...s, newPerDay: 50 }, now: now4 }, ['food']);
    expect(plan.newCount).toBe(7); // balanced
    const gentle = buildReviewSession({ words: all, cards: easyCards.slice(0, 10), settings: { ...s, newPerDay: 50, difficulty: 'gentle' }, now: now4 }, ['food']);
    expect(gentle.newCount).toBe(5);
  });

  it('treats sorted-as-shaky words as hard until reviewed', () => {
    const c = { ...known('x', 'recognition', now4), shaky: 1 as const };
    expect(isHardCard(c, now4)).toBe(true);
    expect(isHardCard(applyRating(c, Rating.Good, s, now4), now4 + 60_000)).toBe(false);
  });

  it('interleaves hard cards evenly after a warm-up', () => {
    const e = (n: number) => Array.from({ length: n }, (_, i) => ({ wordId: `e${i}`, dir: 'recognition' as const, isNew: false }));
    const h = (n: number) => Array.from({ length: n }, (_, i) => ({ wordId: `h${i}`, dir: 'recognition' as const, isNew: false }));
    const out = interleave(e(14), h(6)).map((i) => (i.wordId[0] === 'h' ? 'H' : '.')).join('');
    expect(out).toMatch(/^\.\.\./);
    expect(out).not.toMatch(/HH/);
    expect(out.replace(/\./g, '')).toHaveLength(6);
  });
});

describe('turning on listening (or any direction) later', () => {
  const now3 = new Date('2026-12-14T12:00:00').getTime();
  const sOn: Settings = { ...DEFAULT_SETTINGS, newPerDay: 15, directions: { recognition: true, recall: true, listening: true } };
  const words = Array.from({ length: 40 }, (_, i) => word(`w-${String(i).padStart(2, '0')}`));
  // 30 well-known words in both directions, not due yet: you're caught up
  const cards = words.slice(0, 30).flatMap((w) => (['recognition', 'recall'] as const).map((dir) => known(w.id, dir, now3 + DAY)));

  it('adds listening cards for words you already know as familiar cards, best-known first, filling the session', () => {
    const strong = cards.map((c) => (c.wordId === 'w-17' ? { ...c, fsrs: { ...c.fsrs, stability: 500 } } : c));
    const plan = buildReviewSession({ words: words.slice(0, 30), cards: strong, settings: sOn, now: now3 }, ['food']);
    const listening = plan.items.filter((i) => i.dir === 'listening');
    expect(listening).toHaveLength(20); // familiar words aren't limited to the hard-card room
    expect(listening.some((i) => i.wordId === 'w-17')).toBe(true);
  });

  it('listening only: your started words by ear, no brand-new words', () => {
    const only: Settings = { ...sOn, directions: { recognition: false, recall: false, listening: true } };
    const someDue = cards.map((c, i) => (i < 8 ? { ...c, due: now3 - DAY } : c));
    const plan = buildReviewSession({ words, cards: someDue, settings: only, now: now3 }, ['food']);
    expect(plan.items).toHaveLength(20);
    expect(plan.items.every((i) => i.dir === 'listening')).toBe(true);
    expect(plan.items.some((i) => Number(i.wordId.slice(2)) >= 30)).toBe(false); // w-30..w-39 were never started
    expect(plan.newCount).toBe(0);
    expect(plan.newPaused).toBe('needs-reading');
  });

  it('pauses them too while reviews are backed up', () => {
    const backlog = cards.map((c) => ({ ...c, due: now3 - DAY }));
    const plan = buildReviewSession({ words, cards: backlog, settings: sOn, now: now3 }, ['food']);
    expect(plan.newPaused).toBe('backlog');
    expect(plan.items.some((i) => i.dir === 'listening')).toBe(false);
  });

  it("doesn't count a listening card on an old word as a new word today", () => {
    const withListening = [...cards, newCardRow('w-00', 'listening', now3)];
    expect(countIntroducedToday(withListening, now3)).toBe(0);
    expect(countAddedDirectionsToday(withListening, now3)).toBe(1);
  });
});

describe('filling sessions up', () => {
  const now5 = new Date('2026-12-22T12:00:00').getTime();
  const ws = Array.from({ length: 40 }, (_, i) => word(`k${String(i).padStart(2, '0')}`));
  const s: Settings = { ...settings, newPerDay: 0 };
  // 3 due, 25 known and not due (due in 1..25 days), 6 problem words not due
  const dueNow = ws.slice(0, 3).map((w) => known(w.id, 'recognition', now5 - 3_600_000));
  const past = now5 - 2 * DAY; // last reviewed two days ago
  const later = ws.slice(3, 28).map((w, i) => known(w.id, 'recognition', now5 + (i + 1) * DAY, past));
  const problems = ws.slice(28, 34).map((w) => ({ ...known(w.id, 'recognition', now5 + 5 * DAY, past), lastCorrect: 0 as const }));
  const cards = [...dueNow, ...later, ...problems];

  it('tops the session up to its full size', () => {
    const plan = buildReviewSession({ words: ws, cards, settings: s, now: now5 }, ['food']);
    expect(plan.items).toHaveLength(20);
    expect(plan.extraCount).toBe(17);
    expect(plan.items.filter((i) => !i.extra).map((i) => i.wordId).sort()).toEqual(['k00', 'k01', 'k02']);
  });

  it('puts your problem words in first, then the words coming due soonest', () => {
    const ids = buildReviewSession({ words: ws, cards, settings: s, now: now5 }, ['food']).items.map((i) => i.wordId);
    for (const p of problems) expect(ids).toContain(p.wordId);
    const aheadPicked = ids.filter((id) => later.some((c) => c.wordId === id)).sort();
    expect(aheadPicked).toEqual(later.slice(0, 11).map((c) => c.wordId)); // soonest due first
  });

  it('keeps problem words to half the session when there are other words to mix in', () => {
    const manyProblems = ws.map((w) => ({ ...known(w.id, 'recognition', now5 + 5 * DAY, past), lastCorrect: 0 as const }));
    const mixed = [...manyProblems.slice(0, 30), ...later.slice(0, 10).map((c) => ({ ...c, wordId: `z${c.wordId}`, id: `z${c.id}` }))];
    const words2 = [...ws, ...later.slice(0, 10).map((c) => word(`z${c.wordId}`))];
    const plan = buildReviewSession({ words: words2, cards: mixed, settings: s, now: now5 }, ['food']);
    expect(plan.items).toHaveLength(20);
    expect(plan.items.filter((i) => !i.wordId.startsWith('z'))).toHaveLength(10);
  });

  it("doesn't bring back cards answered in the last 10 minutes", () => {
    const justDone = later.map((c) => ({ ...c, fsrs: { ...c.fsrs, last_review: new Date(now5 - 120_000) } }));
    const plan = buildReviewSession({ words: ws, cards: [...dueNow, ...justDone], settings: s, now: now5 }, ['food']);
    expect(plan.items).toHaveLength(3);
  });
});
