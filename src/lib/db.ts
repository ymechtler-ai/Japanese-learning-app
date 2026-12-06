import Dexie, { type Table } from 'dexie';
import type { CardRow, PracticeCard, PracticeLog, ReviewLogRow, Settings, WordRow } from './types';
import { withDefaults } from './types';

/**
 * Local database on the phone (IndexedDB).
 *
 * BACKWARDS COMPATIBILITY RULES
 * - Never edit an existing `.version(n)` block. To change the schema add `.version(n + 1)`
 *   with an `.upgrade()` that migrates old rows. Dexie runs upgrades in order on the phone.
 * - Progress lives in `cards` and `logs`, keyed by word id. Content updates only touch `words`.
 */
export class AppDB extends Dexie {
  words!: Table<WordRow, string>;
  cards!: Table<CardRow, string>;
  logs!: Table<ReviewLogRow, number>;
  kv!: Table<{ key: string; value: unknown }, string>;
  practice!: Table<PracticeCard, string>;
  practiceLogs!: Table<PracticeLog, number>;

  constructor(name = 'tango') {
    super(name);
    this.version(1).stores({
      words: 'id, deck, source, retired',
      cards: 'id, wordId, dir, due',
      logs: '++id, cardId, wordId, at',
      kv: 'key',
    });
    // v2: sentence and conversation progress. Adds tables only; v1 data is untouched.
    this.version(2).stores({
      practice: 'id, kind, due',
      practiceLogs: '++id, cardId, at',
    });
  }
}

export const db = new AppDB();

export async function getSettings(d: AppDB = db): Promise<Settings> {
  const row = await d.kv.get('settings');
  return withDefaults(row?.value as Partial<Settings> | undefined);
}

export async function saveSettings(s: Settings, d: AppDB = db): Promise<void> {
  await d.kv.put({ key: 'settings', value: s });
}
