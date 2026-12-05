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

  return { items: [...items, ...newItems], dueCount: due.length, newCount: newWords.length };
}

/** Practise the weakest started cards regardless of due date. */
export function buildWeakSession({ words, cards, settings, now }: BuildInput): StudyItem[] {
  const dirs = new Set(activeDirections(settings));
  const ok = new Set(studyableWords(words, settings).map((w) => w.id));
  return cards
    .filter((c) => ok.has(c.wordId) && dirs.has(c.dir) && c.fsrs.state !== State.New)
    .map((c) => ({ c, w: weakness(c, now) }))
    .filter(({ w }) => w > 0.25)
    .sort((a, b) => b.w - a.w)
    .slice(0, settings.sessionSize)
    .map(({ c }) => ({ wordId: c.wordId, dir: c.dir, isNew: false }));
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
