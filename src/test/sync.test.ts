import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppDB } from '../lib/db';
import { syncBuiltinContent } from '../lib/content';
import { applyRating, newCardRow, Rating } from '../lib/srs';
import { DEFAULT_SETTINGS, type DeckDef } from '../lib/types';

let n = 0;
let d: AppDB;
beforeEach(() => {
  d = new AppDB(`test-${n++}`);
});

const v1: DeckDef[] = [
  { id: 'food', name: 'Food', icon: '🍜', order: 1, words: [
    { id: 'food-001', jp: '{水|みず}', en: ['water'] },
    { id: 'food-002', jp: '{肉|にく}', en: ['meat'] },
  ] },
];

describe('content updates keep progress', () => {
  it('adds, updates and retires words without touching progress', async () => {
    await syncBuiltinContent(d, v1, 1000);
    // the learner studies food-001 and adds a personal note + suspends food-002
    const card = applyRating(newCardRow('food-001', 'recognition', 1000), Rating.Good, DEFAULT_SETTINGS, 1000);
    await d.cards.put(card);
    await d.logs.add({ cardId: card.id, wordId: 'food-001', dir: 'recognition', rating: 3, correct: 1, ms: 900, at: 1000, mode: 'self' });
    await d.words.update('food-001', { myNote: 'mizu!' });
    await d.words.update('food-002', { suspended: 1 });
    await d.words.add({ id: 'user:abc', jp: 'すごい', en: ['amazing'], deck: 'mine', source: 'user', retired: 0, addedAt: 1 });

    // v2 of the content: fixes a meaning, removes a word, adds new ones, adds a new deck
    const v2: DeckDef[] = [
      { id: 'food', name: 'Food & Drink', icon: '🍜', order: 1, words: [
        { id: 'food-001', jp: 'お{水|みず}', en: ['water', 'cold water'], group: 'drinks' },
        { id: 'food-003', jp: '{魚|さかな}', en: ['fish'] },
      ] },
      { id: 'transport', name: 'Transport', icon: '🚄', order: 2, words: [{ id: 'transport-001', jp: '{駅|えき}', en: ['station'] }] },
    ];
    const res = await syncBuiltinContent(d, v2, 2000);
    expect(res).toEqual({ added: 2, updated: 1, retired: 1 });

    const w1 = (await d.words.get('food-001'))!;
    expect(w1.jp).toBe('お{水|みず}');
    expect(w1.en).toEqual(['water', 'cold water']);
    expect(w1.myNote).toBe('mizu!');
    expect(w1.group).toBe('drinks');
    expect(w1.addedAt).toBe(1000);

    const w2 = (await d.words.get('food-002'))!;
    expect(w2.retired).toBe(1);
    expect(w2.suspended).toBe(1);

    expect(await d.cards.get(card.id)).toBeTruthy();
    expect(await d.logs.count()).toBe(1);
    expect(await d.words.get('user:abc')).toBeTruthy();
    expect((await d.words.get('transport-001'))!.deck).toBe('transport');

    // a word that comes back is un-retired with its user state intact
    await syncBuiltinContent(d, v1, 3000);
    expect((await d.words.get('food-002'))!.retired).toBe(0);
    expect((await d.words.get('food-002'))!.suspended).toBe(1);
  });

  it('is a no-op when nothing changed', async () => {
    await syncBuiltinContent(d, v1, 1000);
    expect(await syncBuiltinContent(d, v1, 2000)).toEqual({ added: 0, updated: 0, retired: 0 });
  });
});
