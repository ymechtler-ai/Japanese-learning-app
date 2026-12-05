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
  return { ...row, fsrs: card, due: card.due.getTime(), lastCorrect: grade === Rating.Again ? 0 : 1 };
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
  return (1 - retrievability(row, now)) + 0.4 * Math.min(row.fsrs.lapses, 6) + (row.lastCorrect === 0 ? 0.6 : 0);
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

/**
 * Space out a word's cards (one per direction) so one doesn't give away the other, and show
 * Japanese → English before English → Japanese. Otherwise keeps the given priority order.
 */
export function spreadSiblings(items: StudyItem[], gap = SIBLING_GAP): StudyItem[] {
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
  // Take the highest-priority card whose word hasn't been shown in the last `gap` cards. If there
  // is none (e.g. a tiny session), take the one whose word was shown longest ago.
  const pending = ordered;
  const out: StudyItem[] = [];
  const lastAt = new Map<string, number>();
  const since = (it: StudyItem) => out.length - (lastAt.get(it.wordId) ?? -Infinity);
  while (pending.length) {
    let pick = pending.findIndex((it) => since(it) > gap);
    if (pick === -1) pick = pending.reduce((best, it, i) => (since(it) > since(pending[best]) ? i : best), 0);
    const [it] = pending.splice(pick, 1);
    lastAt.set(it.wordId, out.length);
    out.push(it);
  }
  return repairSpacing(out, gap);
}

/** Pairs of the same word that are `gap` or fewer cards apart, plus pairs in the wrong direction order. */
function spacingProblems(list: StudyItem[], gap: number): number {
  let n = 0;
  const lastDir = new Map<string, number>();
  for (let i = 0; i < list.length; i++) {
    const { wordId, dir } = list[i];
    for (let j = Math.max(0, i - gap); j < i; j++) if (list[j].wordId === wordId) n++;
    const d = DIRECTIONS.indexOf(dir);
    if ((lastDir.get(wordId) ?? -1) > d) n += 100;
    lastDir.set(wordId, Math.max(d, lastDir.get(wordId) ?? -1));
  }
  return n;
}

/** The greedy pass can strand a pair near the end; move such cards to the nearest spot that fixes it. */
function repairSpacing(list: StudyItem[], gap: number): StudyItem[] {
  let cur = list;
  let score = spacingProblems(cur, gap);
  for (let round = 0; round < cur.length && score > 0; round++) {
    let best: { list: StudyItem[]; score: number; dist: number } | null = null;
    for (let i = 0; i < cur.length; i++) {
      const rest = [...cur.slice(0, i), ...cur.slice(i + 1)];
      for (let k = 0; k <= rest.length; k++) {
        if (k === i) continue;
        const cand = [...rest.slice(0, k), cur[i], ...rest.slice(k)];
        const sc = spacingProblems(cand, gap);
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
    .sort((a, b) => weakness(b, now) - weakness(a, now));
  const items: StudyItem[] = due.slice(0, settings.sessionSize).map((c) => ({ wordId: c.wordId, dir: c.dir, isNew: false }));

  // Directions newly switched on in settings: give already-started words the missing card.
  const missing = missingCards(words, cards, settings).slice(0, Math.max(0, settings.sessionSize - items.length));
  items.push(...missing);
  const roomForNew = Math.max(0, settings.sessionSize - items.length);
  const allowance = Math.max(0, settings.newPerDay - countIntroducedToday(cards, now));
  const newWords = unseenWords(words, cards, settings, deckOrder).slice(0, Math.min(allowance, Math.ceil(roomForNew / dirs.size)));
  const newItems: StudyItem[] = [];
  for (const w of newWords) for (const d of activeDirections(settings)) newItems.push({ wordId: w.id, dir: d, isNew: true });
  // Show all recognition cards of the new words before the recall/listening ones.
  newItems.sort((a, b) => DIRECTIONS.indexOf(a.dir) - DIRECTIONS.indexOf(b.dir));

  return { items: spreadSiblings([...items, ...newItems]), dueCount: due.length, newCount: newWords.length };
}

/** Practise the weakest started cards regardless of due date. */
export function buildWeakSession({ words, cards, settings, now }: BuildInput): StudyItem[] {
  const dirs = new Set(activeDirections(settings));
  const ok = new Set(studyableWords(words, settings).map((w) => w.id));
  return spreadSiblings(
    cards
      .filter((c) => ok.has(c.wordId) && dirs.has(c.dir) && c.fsrs.state !== State.New)
      .map((c) => ({ c, w: weakness(c, now) }))
      .filter(({ w }) => w > 0.25)
      .sort((a, b) => b.w - a.w)
      .slice(0, settings.sessionSize)
      .map(({ c }) => ({ wordId: c.wordId, dir: c.dir, isNew: false })),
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
