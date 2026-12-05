import { createEmptyCard, fsrs, generatorParameters, Rating, State, type Card, type Grade } from 'ts-fsrs';
import type { CardRow, Direction, Settings, WordRow } from './types';
import { DIRECTIONS } from './types';

export { Rating, State };
export type { Grade };

const DAY = 86_400_000;
/** A study "day" rolls over at 4am local time, so late-night sessions count for the same day. */
export function dayKey(ts: number): string {
  const d = new Date(ts - 4 * 3_600_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function daysUntil(dateStr: string, now = Date.now()): number | null {
  if (!dateStr) return null;
  const t = new Date(`${dateStr}T00:00:00`).getTime();
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - now) / DAY);
}

/**
 * Trip mode: before the trip, cap intervals at half the time left so every word you know gets
 * at least one more check before you fly.
 */
export function maxIntervalFor(settings: Settings, now = Date.now()): number {
  const left = daysUntil(settings.tripDate, now);
  if (left === null || left <= 0) return 36500;
  return Math.max(1, Math.ceil(left / 2));
}

export function makeScheduler(settings: Settings, now = Date.now()) {
  return fsrs(
    generatorParameters({
      request_retention: settings.retention,
      maximum_interval: maxIntervalFor(settings, now),
      enable_fuzz: true,
    }),
  );
}

export function cardId(wordId: string, dir: Direction) {
  return `${wordId}|${dir}`;
}

export function newCardRow(wordId: string, dir: Direction, now: number, viaTriage = false): CardRow {
  const c = createEmptyCard(new Date(now));
  return { id: cardId(wordId, dir), wordId, dir, fsrs: c, due: c.due.getTime(), introducedAt: now, viaTriage: viaTriage ? 1 : 0 };
}

export function applyRating(row: CardRow, grade: Grade, settings: Settings, now = Date.now()): CardRow {
  const f = makeScheduler(settings, now);
  const { card } = f.next(reviveCard(row.fsrs), new Date(now), grade);
  // A wrong answer is already the stronger signal, so it clears the slow flag.
  return { ...row, fsrs: card, due: card.due.getTime(), lastCorrect: grade === Rating.Again ? 0 : 1, slow: grade === Rating.Again ? 0 : row.slow };
}

/** IndexedDB returns Dates fine, but backups (JSON) turn them into strings. */
export function reviveCard(c: Card): Card {
  return {
    ...c,
    due: new Date(c.due),
    last_review: c.last_review ? new Date(c.last_review) : undefined,
  };
}

export function retrievability(row: CardRow, now = Date.now()): number {
  if (row.fsrs.state === State.New) return 0;
  const f = fsrs();
  return f.get_retrievability(reviveCard(row.fsrs), new Date(now), false);
}

/**
 * How much a card needs attention. Higher = sooner. Combines how likely you are to have forgotten
 * it, how often you have forgotten it before, and whether you got it wrong last time.
 */
export function weakness(row: CardRow, now = Date.now()): number {
  return (
    (1 - retrievability(row, now)) +
    0.4 * Math.min(row.fsrs.lapses, 6) +
    (row.lastCorrect === 0 ? 0.6 : 0) +
    (row.slow ? 0.5 : 0) // right, but only after a long hesitation (flip cards)
  );
}

/** Stable pseudo-random number in [0,1) per id and study day, used to break ties. */
export function dailyJitter(id: string, now: number): number {
  let h = 2166136261;
  for (const ch of id + dayKey(now)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 2 ** 32;
}

/**
 * Review order: weakest first, with a small daily shuffle so cards of near-equal weakness (e.g.
 * words learned or sorted together) don't come up in deck order. Stable within a day, so the
 * counts on the home screen match the session.
 */
export function priority(row: CardRow, now = Date.now()): number {
  return weakness(row, now) + 0.15 * dailyJitter(row.id, now);
}

export const LEECH_LAPSES = 4;
export function isLeech(row: CardRow) {
  return row.fsrs.lapses >= LEECH_LAPSES;
}

export interface StudyItem {
  wordId: string;
  dir: Direction;
  isNew: boolean;
}

export interface BuildInput {
  words: WordRow[];
  cards: CardRow[];
  settings: Settings;
  now: number;
}

function activeDirections(settings: Settings): Direction[] {
  const dirs = DIRECTIONS.filter((d) => settings.directions[d]);
  return dirs.length ? dirs : ['recognition'];
}

function studyableWords(words: WordRow[], settings: Settings) {
  const disabled = new Set(settings.disabledDecks);
  return words.filter((w) => !w.retired && !w.suspended && !disabled.has(w.deck));
}

export function countIntroducedToday(cards: CardRow[], now: number) {
  const today = dayKey(now);
  const ids = new Set<string>();
  for (const c of cards) if (!c.viaTriage && dayKey(c.introducedAt) === today) ids.add(c.wordId);
  return ids.size;
}

/** Words that have no cards yet, in deck order, interleaved across decks for variety. */
export function unseenWords(words: WordRow[], cards: CardRow[], settings: Settings, deckOrder: string[]): WordRow[] {
  const started = new Set(cards.map((c) => c.wordId));
  const byDeck = new Map<string, WordRow[]>();
  for (const w of studyableWords(words, settings)) {
    if (started.has(w.id)) continue;
    if (!byDeck.has(w.deck)) byDeck.set(w.deck, []);
    byDeck.get(w.deck)!.push(w);
  }
  const lists = [...byDeck.entries()]
    .sort(([a], [b]) => idx(deckOrder, a) - idx(deckOrder, b))
    .map(([, l]) => l.sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id, undefined, { numeric: true })));
  const out: WordRow[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

function idx(order: string[], id: string) {
  const i = order.indexOf(id);
  return i === -1 ? order.length : i;
}

/** Minimum number of cards between two cards of the same word, where the session allows it. */
export const SIBLING_GAP = 4;
/** Minimum number of cards between two words of the same confusable group (ここ/そこ/あそこ...). */
export const GROUP_GAP = 3;

export type GroupOf = (wordId: string) => string | undefined;
const noGroups: GroupOf = () => undefined;

export function groupLookup(words: WordRow[]): GroupOf {
  const m = new Map(words.map((w) => [w.id, w.group]));
  return (id) => m.get(id);
}

/**
 * Space out cards that would give each other away or blur together:
 * - a word's own cards (one per direction): at least `gap` cards apart, Japanese → English first
 * - words of the same confusable group: at least GROUP_GAP cards apart
 * Otherwise keeps the given priority order.
 */
export function spreadSiblings(items: StudyItem[], gap = SIBLING_GAP, groupOf: GroupOf = noGroups): StudyItem[] {
  // Within each word, hand its slots to its directions in DIRECTIONS order (recognition first).
  const slots = new Map<string, number[]>();
  items.forEach((it, i) => {
    if (!slots.has(it.wordId)) slots.set(it.wordId, []);
    slots.get(it.wordId)!.push(i);
  });
  const ordered = [...items];
  for (const idxs of slots.values()) {
    if (idxs.length < 2) continue;
    const byDir = idxs.map((i) => items[i]).sort((a, b) => DIRECTIONS.indexOf(a.dir) - DIRECTIONS.indexOf(b.dir));
    idxs.forEach((pos, k) => (ordered[pos] = byDir[k]));
  }
  // Take the highest-priority card that is far enough from its word and its group. If there is
  // none (e.g. a tiny session), take the one with the most room.
  const pending = ordered;
  const out: StudyItem[] = [];
  const wordAt = new Map<string, number>();
  const groupAt = new Map<string, number>();
  const room = (it: StudyItem) => {
    const w = out.length - (wordAt.get(it.wordId) ?? -Infinity) - gap;
    const g = groupOf(it.wordId);
    const gr = g ? out.length - (groupAt.get(g) ?? -Infinity) - GROUP_GAP : Infinity;
    return Math.min(w, gr);
  };
  while (pending.length) {
    let pick = pending.findIndex((it) => room(it) > 0);
    if (pick === -1) pick = pending.reduce((best, it, i) => (room(it) > room(pending[best]) ? i : best), 0);
    const [it] = pending.splice(pick, 1);
    wordAt.set(it.wordId, out.length);
    const g = groupOf(it.wordId);
    if (g) groupAt.set(g, out.length);
    out.push(it);
  }
  return repairSpacing(out, gap, groupOf);
}

/** Lower is better: same word too close (3 each), same group too close (1 each), wrong direction order (100). */
function spacingProblems(list: StudyItem[], gap: number, groupOf: GroupOf): number {
  let n = 0;
  const lastDir = new Map<string, number>();
  for (let i = 0; i < list.length; i++) {
    const { wordId, dir } = list[i];
    const g = groupOf(wordId);
    for (let j = Math.max(0, i - Math.max(gap, GROUP_GAP)); j < i; j++) {
      if (list[j].wordId === wordId) {
        if (i - j <= gap) n += 3;
      } else if (g && i - j <= GROUP_GAP && groupOf(list[j].wordId) === g) n += 1;
    }
    const d = DIRECTIONS.indexOf(dir);
    if ((lastDir.get(wordId) ?? -1) > d) n += 100;
    lastDir.set(wordId, Math.max(d, lastDir.get(wordId) ?? -1));
  }
  return n;
}

/** The greedy pass can strand cards near the end; move them to the nearest spot that helps. */
function repairSpacing(list: StudyItem[], gap: number, groupOf: GroupOf): StudyItem[] {
  let cur = list;
  let score = spacingProblems(cur, gap, groupOf);
  for (let round = 0; round < cur.length && score > 0; round++) {
    let best: { list: StudyItem[]; score: number; dist: number } | null = null;
    for (let i = 0; i < cur.length; i++) {
      const rest = [...cur.slice(0, i), ...cur.slice(i + 1)];
      for (let k = 0; k <= rest.length; k++) {
        if (k === i) continue;
        const cand = [...rest.slice(0, k), cur[i], ...rest.slice(k)];
        const sc = spacingProblems(cand, gap, groupOf);
        const dist = Math.abs(k - i);
        if (sc < score && (!best || sc < best.score || (sc === best.score && dist < best.dist))) best = { list: cand, score: sc, dist };
      }
    }
    if (!best) break;
    cur = best.list;
    score = best.score;
  }
  return cur;
}

/**
 * Where to put a missed card back into the session queue: about `after` cards later, nudged
 * further back so it doesn't sit within `gap` cards of another card of the same word.
 */
export function reinsertPosition(queue: StudyItem[], current: number, wordId: string, after = 4, gap = 2): number {
  for (let i = Math.min(current + 1 + after, queue.length); i <= queue.length; i++) {
    let clash = false;
    for (let j = Math.max(current + 1, i - gap); j < Math.min(queue.length, i + gap); j++) {
      if (queue[j].wordId === wordId) clash = true;
    }
    if (!clash) return i;
  }
  return queue.length;
}

/** New words introduced per confusable group per day, so e.g. ここ/そこ/あそこ arrive on different days. */
export const NEW_PER_GROUP_PER_DAY = 2;

/** The next `limit` unseen words, taking at most NEW_PER_GROUP_PER_DAY from any confusable group today. */
export function pickNewWords(words: WordRow[], cards: CardRow[], settings: Settings, deckOrder: string[], limit: number, now: number): WordRow[] {
  if (limit <= 0) return [];
  const groupOf = groupLookup(words);
  const today = dayKey(now);
  const perGroup = new Map<string, Set<string>>();
  for (const c of cards) {
    const g = groupOf(c.wordId);
    if (!g || c.viaTriage || dayKey(c.introducedAt) !== today) continue;
    if (!perGroup.has(g)) perGroup.set(g, new Set());
    perGroup.get(g)!.add(c.wordId);
  }
  const out: WordRow[] = [];
  for (const w of unseenWords(words, cards, settings, deckOrder)) {
    if (out.length >= limit) break;
    if (w.group) {
      const taken = perGroup.get(w.group) ?? new Set<string>();
      if (taken.size >= NEW_PER_GROUP_PER_DAY) continue;
      taken.add(w.id);
      perGroup.set(w.group, taken);
    }
    out.push(w);
  }
  return out;
}

export interface SessionPlan {
  items: StudyItem[];
  dueCount: number;
  newCount: number;
}

/** Due cards first (weakest first), then new words if there is room and daily allowance left. */
export function buildReviewSession({ words, cards, settings, now }: BuildInput, deckOrder: string[]): SessionPlan {
  const dirs = new Set(activeDirections(settings));
  const ok = new Set(studyableWords(words, settings).map((w) => w.id));
  const due = cards
    .filter((c) => ok.has(c.wordId) && dirs.has(c.dir) && c.due <= now)
    .sort((a, b) => priority(b, now) - priority(a, now));
  const items: StudyItem[] = due.slice(0, settings.sessionSize).map((c) => ({ wordId: c.wordId, dir: c.dir, isNew: false }));

  // Directions newly switched on in settings: give already-started words the missing card.
  const missing = missingCards(words, cards, settings).slice(0, Math.max(0, settings.sessionSize - items.length));
  items.push(...missing);
  const roomForNew = Math.max(0, settings.sessionSize - items.length);
  const allowance = Math.max(0, settings.newPerDay - countIntroducedToday(cards, now));
  const newWords = pickNewWords(words, cards, settings, deckOrder, Math.min(allowance, Math.ceil(roomForNew / dirs.size)), now);
  const newItems: StudyItem[] = [];
  for (const w of newWords) for (const d of activeDirections(settings)) newItems.push({ wordId: w.id, dir: d, isNew: true });
  // All recognition cards of the new words before the recall/listening ones; within that, a
  // daily shuffle rather than deck order.
  newItems.sort((a, b) => DIRECTIONS.indexOf(a.dir) - DIRECTIONS.indexOf(b.dir) || dailyJitter(a.wordId, now) - dailyJitter(b.wordId, now));

  return { items: spreadSiblings([...items, ...newItems], SIBLING_GAP, groupLookup(words)), dueCount: due.length, newCount: newWords.length };
}

/** Practise the weakest started cards regardless of due date. */
export function buildWeakSession({ words, cards, settings, now }: BuildInput): StudyItem[] {
  const dirs = new Set(activeDirections(settings));
  const ok = new Set(studyableWords(words, settings).map((w) => w.id));
  const groupOf = groupLookup(words);
  return spreadSiblings(
    cards
      .filter((c) => ok.has(c.wordId) && dirs.has(c.dir) && c.fsrs.state !== State.New)
      .map((c) => ({ c, w: weakness(c, now), p: priority(c, now) }))
      .filter(({ w }) => w > 0.25)
      .sort((a, b) => b.p - a.p)
      .slice(0, settings.sessionSize)
      .map(({ c }) => ({ wordId: c.wordId, dir: c.dir, isNew: false })),
    SIBLING_GAP,
    groupOf,
  );
}

/** Started words that have no card yet for a direction switched on later in settings. */
export function missingCards(words: WordRow[], cards: CardRow[], settings: Settings): StudyItem[] {
  const have = new Set(cards.map((c) => c.id));
  const started = new Set(cards.map((c) => c.wordId));
  const out: StudyItem[] = [];
  for (const w of studyableWords(words, settings)) {
    if (!started.has(w.id)) continue;
    for (const d of activeDirections(settings)) if (!have.has(cardId(w.id, d))) out.push({ wordId: w.id, dir: d, isNew: true });
  }
  return out;
}

export type WordStatus = 'new' | 'learning' | 'known' | 'mastered' | 'struggling';

export function wordStatus(wordCards: CardRow[]): WordStatus {
  if (!wordCards.length) return 'new';
  // Struggling: forgotten many times, or got wrong the last time it was asked.
  if (wordCards.some((c) => isLeech(c) || c.lastCorrect === 0)) return 'struggling';
  if (wordCards.some((c) => c.fsrs.state !== State.Review)) return 'learning';
  if (wordCards.every((c) => c.fsrs.stability >= 21)) return 'mastered';
  return 'known';
}
