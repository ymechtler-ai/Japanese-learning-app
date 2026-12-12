import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { AppDB } from '../lib/db';
import { buildSentenceSession, exerciseFor, exercisesFor, isUnlocked, newPracticeCard, applyPracticeRating, sceneGrade, sentenceCardId, orderScenes } from '../lib/practice';
import type { SentenceRow } from '../lib/practiceContent';
import { Rating } from '../lib/srs';
import { DEFAULT_SETTINGS, type SceneDef, type Settings } from '../lib/types';

const DAY = 86_400_000;
const now = new Date('2026-12-15T12:00:00').getTime();
const S = (id: string, words: string[], deck = 'a', extra: Partial<SentenceRow> = {}): SentenceRow => ({
  id, deck, parts: ['これは', '{駅|えき}', 'です。'], en: 'This is the [station].', words, gap: '{駅|えき}', ...extra,
});

describe('sentence exercises', () => {
  it('starts new sentences on read & understand, then rotates through the rest', () => {
    const s = S('a-s01', []);
    let card = newPracticeCard(sentenceCardId(s.id), 'sentence', now);
    const seen = [exerciseFor(s, undefined, DEFAULT_SETTINGS)];
    for (let i = 0; i < 4; i++) {
      card = applyPracticeRating(card, Rating.Good, DEFAULT_SETTINGS, now + i * DAY);
      seen.push(exerciseFor(s, card, DEFAULT_SETTINGS));
    }
    expect(seen).toEqual(['read', 'gap', 'build', 'say', 'read']);
  });

  it('skips exercises a sentence can\'t do, and ones switched off', () => {
    expect(exercisesFor(S('x', [], 'a', { gap: undefined, parts: ['はい', 'どうぞ'] }), DEFAULT_SETTINGS)).toEqual(['read', 'say']);
    const onlyBuild: Settings = { ...DEFAULT_SETTINGS, sentenceExercises: { read: false, gap: false, build: true, say: false } };
    expect(exercisesFor(S('x', []), onlyBuild)).toEqual(['build']);
    expect(exercisesFor(S('x', [], 'a', { parts: ['はい'] }), onlyBuild)).toEqual(['read']); // fallback
  });
});

describe('sentence sessions', () => {
  const sentences = [S('a-s01', ['w1']), S('a-s02', ['w1', 'w2']), S('b-s01', ['w1'], 'b'), S('b-s02', [], 'b'), S('a-s03', ['w9'])];

  it('only offers sentences whose words you have started, alternating situations', () => {
    expect(isUnlocked(sentences[1], new Set(['w1']))).toBe(false);
    const plan = buildSentenceSession([], new Set(['w1']), DEFAULT_SETTINGS, now, sentences);
    expect(plan.items.map((i) => i.id)).toEqual(['a-s01', 'b-s01', 'b-s02']);
    expect(plan.locked).toBe(2);
  });

  it('respects the new-sentences-per-day limit and puts weak due sentences first', () => {
    const s: Settings = { ...DEFAULT_SETTINGS, newSentencesPerDay: 1 };
    const good = applyPracticeRating(newPracticeCard('s:a-s01', 'sentence', now - 10 * DAY), Rating.Good, s, now - 10 * DAY);
    const bad = applyPracticeRating(newPracticeCard('s:b-s01', 'sentence', now - 10 * DAY), Rating.Again, s, now - 10 * DAY);
    const plan = buildSentenceSession([good, bad], new Set(['w1', 'w2']), s, now, sentences);
    expect(plan.items).toEqual([
      { id: 'b-s01', isNew: false },
      { id: 'a-s01', isNew: false },
      { id: 'a-s02', isNew: true },
    ]);
  });
});

describe('conversations', () => {
  it('grades a run from your turns', () => {
    expect(sceneGrade(5, 5)).toBe(Rating.Good);
    expect(sceneGrade(4, 5)).toBe(Rating.Hard);
    expect(sceneGrade(2, 5)).toBe(Rating.Again);
  });
  it('suggests due scenes first, then new ones by readiness', () => {
    const sc = (id: string, words: string[], order: number): SceneDef => ({ id, title: id, icon: '', order, setting: '', words, turns: [] });
    const scenes = [sc('a', ['w1', 'w2'], 1), sc('b', ['w1'], 2), sc('c', [], 3)];
    const done = { ...newPracticeCard('c:c', 'scene', now - DAY), due: now - 1 };
    expect(orderScenes([done], new Set(['w1']), now, scenes).map((x) => x.scene.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('database upgrade', () => {
  it('keeps all word progress when the v1 database is upgraded to v2', async () => {
    const name = 'upgrade-test';
    const v1 = new Dexie(name);
    v1.version(1).stores({ words: 'id, deck, source, retired', cards: 'id, wordId, dir, due', logs: '++id, cardId, wordId, at', kv: 'key' });
    await v1.table('cards').put({ id: 'food-001|recall', wordId: 'food-001', dir: 'recall', due: 5 });
    await v1.table('logs').add({ cardId: 'food-001|recall', wordId: 'food-001', at: 1 });
    await v1.table('kv').put({ key: 'settings', value: { tripDate: '2027-01-10' } });
    v1.close();
    const v2 = new AppDB(name);
    expect(await v2.cards.count()).toBe(1);
    expect(await v2.logs.count()).toBe(1);
    expect(((await v2.kv.get('settings'))!.value as { tripDate: string }).tripDate).toBe('2027-01-10');
    await v2.practice.put(newPracticeCard('s:x', 'sentence', now));
    expect(await v2.practice.count()).toBe(1);
  });
});

describe('ignored words and sentences', () => {
  it('counts ignored words as known for unlocking, so they never lock a sentence', async () => {
    const { startedWordIds } = await import('../lib/practice');
    const started = startedWordIds([], [{ id: 'w1', suspended: 1 }, { id: 'w2' }]);
    expect(isUnlocked({ words: ['w1'] }, started)).toBe(true);
    expect(isUnlocked({ words: ['w1', 'w2'] }, started)).toBe(false);
  });
});
