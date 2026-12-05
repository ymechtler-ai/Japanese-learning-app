import type { AppDB } from './db';
import type { DeckDef, Settings, WordRow } from './types';

const modules = import.meta.glob<DeckDef>('../content/decks/*.json', { eager: true, import: 'default' });

export const BUILTIN_DECKS: DeckDef[] = Object.values(modules).sort((a, b) => a.order - b.order);

export interface DeckMeta {
  id: string;
  name: string;
  icon: string;
  builtin: boolean;
}

export function allDecks(settings: Settings): DeckMeta[] {
  return [
    ...BUILTIN_DECKS.map((d) => ({ id: d.id, name: d.name, icon: d.icon, builtin: true })),
    ...settings.customDecks.map((d) => ({ ...d, builtin: false })),
  ];
}

export interface SyncResult {
  added: number;
  updated: number;
  retired: number;
}

/**
 * Bring the built-in words in the local database in line with the deck files shipped in this
 * build. Safe to run on every start:
 * - new words are added (unseen, no progress yet)
 * - changed words get their new content; progress and user fields (suspended, notes...) are kept
 * - words removed from the decks are marked retired, never deleted, so their history survives
 * User-added words and all review progress (cards/logs tables) are never touched.
 */
export async function syncBuiltinContent(
  d: AppDB,
  decks: DeckDef[] = BUILTIN_DECKS,
  now = Date.now(),
): Promise<SyncResult> {
  const result: SyncResult = { added: 0, updated: 0, retired: 0 };
  await d.transaction('rw', d.words, async () => {
    const existing = new Map((await d.words.where('source').equals('builtin').toArray()).map((w) => [w.id, w]));
    const seen = new Set<string>();
    const rows: WordRow[] = [];
    for (const deck of decks) {
      for (const w of deck.words) {
        seen.add(w.id);
        const old = existing.get(w.id);
        const row: WordRow = {
          // user state carried over
          suspended: old?.suspended,
          triaged: old?.triaged,
          myNote: old?.myNote,
          addedAt: old?.addedAt ?? now,
          // content from the deck file
          id: w.id,
          jp: w.jp,
          en: w.en,
          alt: w.alt,
          note: w.note,
          tags: w.tags,
          group: w.group,
          deck: deck.id,
          source: 'builtin',
          retired: 0,
        };
        if (!old) result.added++;
        else if (contentChanged(old, row)) result.updated++;
        else continue;
        rows.push(row);
      }
    }
    for (const [id, old] of existing) {
      if (!seen.has(id) && !old.retired) {
        rows.push({ ...old, retired: 1 });
        result.retired++;
      }
    }
    if (rows.length) await d.words.bulkPut(rows);
  });
  return result;
}

function contentChanged(a: WordRow, b: WordRow): boolean {
  const pick = (w: WordRow) => JSON.stringify([w.jp, w.en, w.alt, w.note, w.tags, w.group, w.deck, w.retired]);
  return pick(a) !== pick(b);
}
