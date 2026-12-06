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

export interface CustomDeck {
  id: string;
  name: string;
  icon: string;
}

export type AnswerMode = 'self' | 'type';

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
};

/** Merge stored settings over the defaults so settings added in later versions get sensible values. */
export function withDefaults(stored: Partial<Settings> | undefined): Settings {
  const s = stored ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    directions: { ...DEFAULT_SETTINGS.directions, ...s.directions },
    answerMode: { ...DEFAULT_SETTINGS.answerMode, ...s.answerMode },
    customDecks: s.customDecks?.length ? s.customDecks : DEFAULT_SETTINGS.customDecks,
    disabledDecks: s.disabledDecks ?? [],
  };
}
