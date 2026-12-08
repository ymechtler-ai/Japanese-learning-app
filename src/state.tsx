import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { db, getSettings, saveSettings } from './lib/db';
import { allDecks, syncBuiltinContent, type DeckMeta } from './lib/content';
import { configureSpeech } from './lib/speech';
import type { CardRow, PracticeCard, Settings, WordRow } from './lib/types';

interface AppData {
  words: WordRow[];
  wordsById: Map<string, WordRow>;
  cards: CardRow[];
  cardsByWord: Map<string, CardRow[]>;
  settings: Settings;
  /** Sentence and conversation progress. */
  practice: PracticeCard[];
  practiceById: Map<string, PracticeCard>;
  decks: DeckMeta[];
  deckOrder: string[];
  refresh: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
}

const Ctx = createContext<AppData | null>(null);

export function useApp(): AppData {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside provider');
  return v;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ words: WordRow[]; cards: CardRow[]; settings: Settings; practice: PracticeCard[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [words, cards, settings, practice] = await Promise.all([db.words.toArray(), db.cards.toArray(), getSettings(), db.practice.toArray()]);
    setState({ words, cards, settings, practice });
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await syncBuiltinContent(db);
        // Ask Android not to clear our data when space runs low.
        await navigator.storage?.persist?.().catch(() => false);
        await refresh();
      } catch (e) {
        setError(String(e));
      }
    })();
  }, [refresh]);

  // Coming back to the app (e.g. the next morning): reload so due counts are current.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      const next = { ...(await getSettings()), ...patch };
      await saveSettings(next);
      await refresh();
    },
    [refresh],
  );

  useEffect(() => {
    if (state) configureSpeech({ wakeBluetooth: state.settings.wakeBluetooth });
  }, [state?.settings.wakeBluetooth]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = useMemo<AppData | null>(() => {
    if (!state) return null;
    const wordsById = new Map(state.words.map((w) => [w.id, w]));
    const cardsByWord = new Map<string, CardRow[]>();
    for (const c of state.cards) {
      if (!cardsByWord.has(c.wordId)) cardsByWord.set(c.wordId, []);
      cardsByWord.get(c.wordId)!.push(c);
    }
    const decks = allDecks(state.settings);
    const practiceById = new Map(state.practice.map((c) => [c.id, c]));
    return { ...state, wordsById, cardsByWord, practiceById, decks, deckOrder: decks.map((d) => d.id), refresh, updateSettings };
  }, [state, refresh, updateSettings]);

  if (error) return <div className="center-msg">Something went wrong loading your data: {error}</div>;
  if (!value) return <div className="center-msg">Loading…</div>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
