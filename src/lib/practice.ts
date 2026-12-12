import { createEmptyCard, fsrs, Rating, State, type Grade } from 'ts-fsrs';
import { db } from './db';
import { SCENES, SENTENCES, type SentenceRow } from './practiceContent';
import { dailyJitter, dayKey, makeScheduler, NEW_SHARE, reviveCard } from './srs';
import { toPlain } from './furigana';
import type { CardRow, Exercise, PracticeCard, SceneDef, Settings, WordRow } from './types';
import { EXERCISES } from './types';

export const sentenceCardId = (id: string) => `s:${id}`;
export const sceneCardId = (id: string) => `c:${id}`;

// ---------- exercises ----------

/** Exercises a sentence supports, among those switched on (in ladder order: read, gap, build, say). */
export function exercisesFor(s: SentenceRow, settings: Settings): Exercise[] {
  const on = EXERCISES.filter((e) => settings.sentenceExercises[e]);
  const usable = on.filter((e) => (e === 'gap' ? !!s.gap : e === 'build' ? s.parts.length >= 3 : true));
  return usable.length ? usable : ['read'];
}

/**
 * Which exercise to use this time. A new sentence starts with the first one (read & understand
 * when on); after that they rotate, so each sentence is met from every angle.
 */
export function exerciseFor(s: SentenceRow, card: PracticeCard | undefined, settings: Settings, attempt = 0): Exercise {
  const list = exercisesFor(s, settings);
  const reps = card?.fsrs.reps ?? 0;
  return list[(reps + attempt) % list.length];
}

// ---------- unlocking ----------

/** A sentence unlocks once every deck word it uses has been started. */
export function isUnlocked(s: { words: string[] }, startedWords: Set<string>): boolean {
  return s.words.every((w) => startedWords.has(w));
}

/**
 * Words that count as known for unlocking sentences and scenes: started ones, plus ignored ones
 * (ignoring a word keeps it out of word reviews but shouldn't lock every sentence that uses it).
 */
export function startedWordIds(cards: CardRow[], words: Pick<WordRow, 'id' | 'suspended'>[] = []): Set<string> {
  const s = new Set(cards.map((c) => c.wordId));
  for (const w of words) if (w.suspended) s.add(w.id);
  return s;
}

/** Share of a scene's words you've started (0-1). */
export function readiness(scene: SceneDef, startedWords: Set<string>): number {
  if (!scene.words.length) return 1;
  return scene.words.filter((w) => startedWords.has(w)).length / scene.words.length;
}

// ---------- scheduling ----------

function retrievability(c: PracticeCard, now: number): number {
  if (c.fsrs.state === State.New) return 0;
  return fsrs().get_retrievability(reviveCard(c.fsrs), new Date(now), false);
}

export function practicePriority(c: PracticeCard, now: number): number {
  return 1 - retrievability(c, now) + 0.4 * Math.min(c.fsrs.lapses, 6) + (c.lastCorrect === 0 ? 0.6 : 0) + 0.15 * dailyJitter(c.id, now);
}

export function countNewSentencesToday(cards: PracticeCard[], now: number): number {
  const today = dayKey(now);
  return cards.filter((c) => c.kind === 'sentence' && dayKey(c.introducedAt) === today).length;
}

export interface SentenceItem {
  id: string;
  isNew: boolean;
}

export interface SentencePlan {
  items: SentenceItem[];
  dueCount: number;
  newCount: number;
  /** Unlocked sentences not started yet. */
  available: number;
  locked: number;
}

/**
 * A sentence session: due sentences (weakest first), then new unlocked sentences within the
 * daily allowance. As with words, new ones keep ~30% of the session when reviews are backed up.
 * New sentences alternate between situations rather than going through one file in order.
 */
export function buildSentenceSession(
  cards: PracticeCard[],
  startedWords: Set<string>,
  settings: Settings,
  now: number,
  sentences: SentenceRow[] = SENTENCES,
): SentencePlan {
  const size = settings.sentenceSessionSize;
  const known = new Set(sentences.map((s) => sentenceCardId(s.id)));
  const sCards = cards.filter((c) => c.kind === 'sentence' && known.has(c.id));
  const started = new Set(sCards.map((c) => c.id));
  const due = sCards.filter((c) => c.due <= now).sort((a, b) => practicePriority(b, now) - practicePriority(a, now));

  const unlocked = sentences.filter((s) => !started.has(sentenceCardId(s.id)) && isUnlocked(s, startedWords));
  const byDeck = new Map<string, SentenceRow[]>();
  for (const s of unlocked) byDeck.set(s.deck, [...(byDeck.get(s.deck) ?? []), s]);
  const lists = [...byDeck.values()];
  const fresh: SentenceRow[] = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) fresh.push(l[i]);

  const allowance = Math.max(0, settings.newSentencesPerDay - countNewSentencesToday(cards, now));
  const budget = due.length >= size ? Math.ceil(size * NEW_SHARE) : size - due.length;
  const newOnes = fresh.slice(0, Math.min(allowance, budget));
  const dueItems = due.slice(0, size - newOnes.length).map((c) => ({ id: c.id.slice(2), isNew: false }));
  const lockedCount = sentences.filter((s) => !started.has(sentenceCardId(s.id)) && !isUnlocked(s, startedWords)).length;
  return {
    items: [...dueItems, ...newOnes.map((s) => ({ id: s.id, isNew: true }))],
    dueCount: due.length,
    newCount: newOnes.length,
    available: unlocked.length,
    locked: lockedCount,
  };
}

/** Grade for a whole conversation run from your turns: all/nearly all -> Good, most -> Hard, else Again. */
export function sceneGrade(got: number, total: number): Grade {
  if (!total) return Rating.Good;
  const r = got / total;
  return r >= 0.9 ? Rating.Good : r >= 0.6 ? Rating.Hard : Rating.Again;
}

export function applyPracticeRating(card: PracticeCard, grade: Grade, settings: Settings, now: number): PracticeCard {
  const { card: next } = makeScheduler(settings, now).next(reviveCard(card.fsrs), new Date(now), grade);
  return { ...card, fsrs: next, due: next.due.getTime(), lastCorrect: grade === Rating.Again ? 0 : 1 };
}

export function newPracticeCard(id: string, kind: PracticeCard['kind'], now: number): PracticeCard {
  const c = createEmptyCard(new Date(now));
  return { id, kind, fsrs: c, due: c.due.getTime(), introducedAt: now };
}

export async function recordPractice(opts: {
  id: string;
  kind: PracticeCard['kind'];
  mode: Exercise;
  grade: Grade;
  ms: number;
  settings: Settings;
  score?: [number, number];
  now?: number;
}): Promise<PracticeCard> {
  const now = opts.now ?? Date.now();
  let saved!: PracticeCard;
  await db.transaction('rw', db.practice, db.practiceLogs, async () => {
    const existing = (await db.practice.get(opts.id)) ?? newPracticeCard(opts.id, opts.kind, now);
    saved = applyPracticeRating(existing, opts.grade, opts.settings, now);
    await db.practice.put(saved);
    await db.practiceLogs.add({
      cardId: opts.id,
      kind: opts.kind,
      mode: opts.mode,
      rating: opts.grade,
      correct: opts.grade === Rating.Again ? 0 : 1,
      ms: opts.ms,
      at: now,
      score: opts.score,
    });
  });
  return saved;
}

/**
 * Missing the gap word in a sentence says you couldn't produce that word: flag its
 * English → Japanese card as weak (no change to its schedule), like a wrong answer would.
 */
export async function flagGapWordWeak(s: SentenceRow) {
  if (!s.gap) return;
  const gapPlain = toPlain(s.gap);
  const words = await db.words.bulkGet(s.words);
  const hit = words.find((w) => w && (gapPlain.includes(toPlain(w.jp)) || toPlain(w.jp).includes(gapPlain)));
  if (!hit) return;
  await db.cards.update(`${hit.id}|recall`, { lastCorrect: 0 });
}

/** Scenes in the order to suggest them: due first, then ones never done (most ready first), then the rest by due date. */
export function orderScenes(cards: PracticeCard[], startedWords: Set<string>, now: number, scenes: SceneDef[] = SCENES) {
  const byId = new Map(cards.filter((c) => c.kind === 'scene').map((c) => [c.id, c]));
  return scenes
    .map((s) => ({ scene: s, card: byId.get(sceneCardId(s.id)), ready: readiness(s, startedWords) }))
    .sort((a, b) => {
      const rank = (x: typeof a) => (x.card ? (x.card.due <= now ? 0 : 2) : 1);
      return rank(a) - rank(b) || (a.card && b.card ? a.card.due - b.card.due : b.ready - a.ready) || a.scene.order - b.scene.order;
    });
}

export { Rating };
export type { Grade };
