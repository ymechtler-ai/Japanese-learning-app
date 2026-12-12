import type { Card } from 'ts-fsrs';

export type Direction = 'recognition' | 'recall' | 'listening';
export const DIRECTIONS: Direction[] = ['recognition', 'recall', 'listening'];

export const DIRECTION_LABEL: Record<Direction, string> = {
  recognition: 'Japanese → English',
  recall: 'English → Japanese',
  listening: 'Listening → English',
};

/** A word as written in a deck JSON file (src/content/decks/*.json). */
export interface DeckWord {
  /** Permanent id. Never change or reuse it: progress is keyed on it. */
  id: string;
  /** Furigana markup, e.g. "{乗|の}り{場|ば}" */
  jp: string;
  /** English meanings; the first is shown as the prompt. */
  en: string[];
  /** Extra accepted Japanese answers (alternative readings), e.g. ["し"] for 四. */
  alt?: string[];
  note?: string;
  tags?: string[];
  /**
   * Confusable-set id shared by words that are easy to mix up when learned together
   * (ここ/そこ/あそこ, 右/左, weekdays...). Members are kept apart in sessions, introduced at most
   * 2 per day, and shown side by side after answering. Any lowercase id; must have 2+ members.
   */
  group?: string;
}

export interface DeckDef {
  id: string;
  name: string;
  icon: string;
  order: number;
  words: DeckWord[];
}

/** Content fields are replaced on every content sync; user fields are always preserved. */
export interface WordRow extends DeckWord {
  deck: string;
  source: 'builtin' | 'user';
  /** 1 when a built-in word was removed from the decks. Kept so its history survives. */
  retired: 0 | 1;
  addedAt: number;
  // ---- user state (never overwritten by content sync) ----
  /** 1 = on the ignore list: never shown in word reviews until un-ignored (progress kept). */
  suspended?: 0 | 1;
  triaged?: 0 | 1;
  myNote?: string;
}

export interface CardRow {
  /** `${wordId}|${dir}` */
  id: string;
  wordId: string;
  dir: Direction;
  fsrs: Card;
  /** fsrs.due as epoch ms, for indexing */
  due: number;
  introducedAt: number;
  viaTriage?: 0 | 1;
  lastCorrect?: 0 | 1;
  /** 1 when the last flip-card answer was right but took much longer than usual to recall. */
  slow?: 0 | 1;
  /** 1 when sorted as "Shaky" and not reviewed since: treated as a hard card until then. */
  shaky?: 0 | 1;
}

export interface ReviewLogRow {
  id?: number;
  cardId: string;
  wordId: string;
  dir: Direction;
  rating: number;
  correct: 0 | 1;
  /** Total time on the card, including reading the answer. */
  ms: number;
  /** Time from the card appearing to "Show answer" / "Check" (absent in older logs). */
  thinkMs?: number;
  at: number;
  mode: 'self' | 'typed' | 'triage';
}

// ---------- Sentences & conversations ----------

/** A practice sentence as written in src/content/sentences/*.json. */
export interface SentenceDef {
  /** Permanent id, e.g. "hotel-s03". Never change or reuse: progress is keyed on it. */
  id: string;
  /** The sentence in furigana markup, split into natural chunks (used as tiles). Joined = the sentence. */
  parts: string[];
  /** English meaning. Square brackets mark the gap word's meaning: "Where is the [station]?" */
  en: string;
  /** Deck word ids used in the sentence. The sentence unlocks once all of them are started. */
  words: string[];
  /** Fill the gap: a markup substring of the sentence to blank out (whole ruby groups). */
  gap?: string;
  note?: string;
}

export interface SentenceDeckDef {
  id: string;
  name: string;
  icon: string;
  order: number;
  sentences: SentenceDef[];
}

/** One line of a conversation. [[name]] placeholders are filled from one of the scene's variants. */
export interface TurnDef {
  who: 'them' | 'you';
  jp: string;
  en: string;
  note?: string;
}

export interface SceneDef {
  /** Permanent id, e.g. "hotel-checkin". */
  id: string;
  title: string;
  icon: string;
  order: number;
  /** The situation, shown before starting (English). */
  setting: string;
  /** Deck word ids the scene uses (for the readiness meter). */
  words: string[];
  /** Each variant: placeholder name -> [Japanese markup, English]. One is picked per run. */
  variants?: Record<string, [string, string]>[];
  turns: TurnDef[];
}

export type Exercise = 'read' | 'gap' | 'build' | 'say';
export const EXERCISES: Exercise[] = ['read', 'gap', 'build', 'say'];
export const EXERCISE_LABEL: Record<Exercise, string> = {
  read: 'Read & understand',
  gap: 'Fill the gap',
  build: 'Build the sentence',
  say: 'Say it aloud',
};

/** Spaced-repetition card for a sentence ("s:<id>") or a conversation scene ("c:<id>"). */
export interface PracticeCard {
  id: string;
  kind: 'sentence' | 'scene';
  fsrs: Card;
  due: number;
  introducedAt: number;
  lastCorrect?: 0 | 1;
}

export interface PracticeLog {
  id?: number;
  cardId: string;
  kind: 'sentence' | 'scene';
  /** Exercise for sentences; for scenes, "say". */
  mode: Exercise;
  rating: number;
  correct: 0 | 1;
  ms: number;
  at: number;
  /** Scenes: turns you got / your turns. */
  score?: [number, number];
}

export interface CustomDeck {
  id: string;
  name: string;
  icon: string;
}

export type AnswerMode = 'self' | 'type';

export type Difficulty = 'gentle' | 'balanced' | 'challenging';

/**
 * How demanding word sessions are. Hard cards = new, still being learned, wrong last time, or
 * likely forgotten; the rest of a session is cards you're likely to know.
 */
export interface DifficultyProfile {
  label: string;
  description: string;
  /** Max share of a session's cards that are hard. */
  hardShare: number;
  /** Max new words introduced in one session. */
  newWordsPerSession: number;
  /** No new words while this many cards are still being learned. */
  maxLearning: number;
  /** In-session retries for a missed card: brand-new card / review. */
  retriesNew: number;
  retriesReview: number;
  /** Stop retrying once a session has had this many misses. */
  missBrake: number;
}

export const DIFFICULTY: Record<Difficulty, DifficultyProfile> = {
  // Tuned with a 2-week simulation (see docs/PLAN.md): ~80% right first time and no growing backlog.
  gentle: { label: 'Gentle', description: 'up to 6 in 20 cards new or hard, new words slowly', hardShare: 0.3, newWordsPerSession: 5, maxLearning: 12, retriesNew: 1, retriesReview: 1, missBrake: 4 },
  balanced: { label: 'Balanced', description: 'up to 8 in 20 cards new or hard', hardShare: 0.4, newWordsPerSession: 7, maxLearning: 18, retriesNew: 2, retriesReview: 1, missBrake: 6 },
  challenging: { label: 'Challenging', description: 'up to 10 in 20 cards new or hard, faster progress', hardShare: 0.5, newWordsPerSession: 10, maxLearning: 25, retriesNew: 2, retriesReview: 2, missBrake: 8 },
};

export interface Settings {
  directions: Record<Direction, boolean>;
  answerMode: Record<Direction, AnswerMode>;
  furigana: 'always' | 'tap' | 'never';
  sessionSize: number;
  newPerDay: number;
  retention: number;
  tripDate: string; // yyyy-mm-dd or ''
  autoPlayAudio: boolean;
  /** Japanese → English: read the word aloud as soon as the card appears (read + hear). */
  readAloudOnShow: boolean;
  speechRate: number;
  disabledDecks: string[];
  customDecks: CustomDeck[];
  /** Sentence exercise types in use (at least one). */
  sentenceExercises: Record<Exercise, boolean>;
  newSentencesPerDay: number;
  sentenceSessionSize: number;
  /** Conversations: show the other person's words as text (off = listen only). */
  showTheirText: boolean;
  /** How demanding word sessions are (see DIFFICULTY). */
  difficulty: Difficulty;
}

export const DEFAULT_SETTINGS: Settings = {
  directions: { recognition: true, recall: true, listening: false },
  answerMode: { recognition: 'self', recall: 'type', listening: 'self' },
  furigana: 'always',
  sessionSize: 20,
  newPerDay: 15,
  retention: 0.9,
  tripDate: '',
  autoPlayAudio: true,
  readAloudOnShow: true,
  speechRate: 0.9,
  disabledDecks: [],
  customDecks: [{ id: 'mine', name: 'My Words', icon: '✏️' }],
  sentenceExercises: { read: true, gap: true, build: true, say: true },
  newSentencesPerDay: 5,
  sentenceSessionSize: 10,
  showTheirText: true,
  difficulty: 'balanced',
};

/** Merge stored settings over the defaults so settings added in later versions get sensible values. */
export function withDefaults(stored: Partial<Settings> | undefined): Settings {
  const s = stored ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    directions: { ...DEFAULT_SETTINGS.directions, ...s.directions },
    answerMode: { ...DEFAULT_SETTINGS.answerMode, ...s.answerMode },
    sentenceExercises: { ...DEFAULT_SETTINGS.sentenceExercises, ...s.sentenceExercises },
    customDecks: s.customDecks?.length ? s.customDecks : DEFAULT_SETTINGS.customDecks,
    disabledDecks: s.disabledDecks ?? [],
  };
}
