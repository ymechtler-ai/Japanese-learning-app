import type { AppDB } from './db';
import { syncBuiltinContent } from './content';
import { reviveCard } from './srs';
import type { CardRow, PracticeCard, PracticeLog, ReviewLogRow, WordRow } from './types';

export const BACKUP_FORMAT = 'tango-backup';
/** 2: adds sentence/conversation progress. Version 1 backups still import. */
export const BACKUP_VERSION = 2;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  words: WordRow[];
  cards: CardRow[];
  logs: ReviewLogRow[];
  kv: { key: string; value: unknown }[];
  practice?: PracticeCard[];
  practiceLogs?: PracticeLog[];
}

export async function exportBackup(d: AppDB): Promise<Backup> {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    words: await d.words.toArray(),
    cards: await d.cards.toArray(),
    logs: await d.logs.toArray(),
    kv: await d.kv.toArray(),
    practice: await d.practice.toArray(),
    practiceLogs: await d.practiceLogs.toArray(),
  };
}

/** Replace everything on this device with the backup, then re-apply the current built-in decks. */
export async function importBackup(d: AppDB, data: unknown): Promise<void> {
  const b = data as Backup;
  if (!b || b.format !== BACKUP_FORMAT) throw new Error('This file is not a Tango backup.');
  if (b.version > BACKUP_VERSION) throw new Error('This backup is from a newer version of the app. Update the app first.');
  await d.transaction('rw', [d.words, d.cards, d.logs, d.kv, d.practice, d.practiceLogs], async () => {
    await Promise.all([d.words.clear(), d.cards.clear(), d.logs.clear(), d.kv.clear(), d.practice.clear(), d.practiceLogs.clear()]);
    await d.words.bulkAdd(b.words);
    await d.cards.bulkAdd(b.cards.map((c) => ({ ...c, fsrs: reviveCard(c.fsrs) })));
    await d.logs.bulkAdd(b.logs);
    await d.kv.bulkAdd(b.kv);
    await d.practice.bulkAdd((b.practice ?? []).map((c) => ({ ...c, fsrs: reviveCard(c.fsrs) })));
    await d.practiceLogs.bulkAdd(b.practiceLogs ?? []);
  });
  await syncBuiltinContent(d);
}
