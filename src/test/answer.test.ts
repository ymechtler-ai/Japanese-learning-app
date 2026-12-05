import { describe, expect, it } from 'vitest';
import { checkEn, checkJp, kanaPreview, synonymTyped } from '../lib/answer';
import type { WordRow } from '../lib/types';

describe('Japanese answers', () => {
  it('accepts kana, kanji, katakana and romaji', () => {
    const accepted = ['えき', '駅'];
    expect(checkJp('えき', accepted)).toBe(true);
    expect(checkJp('駅', accepted)).toBe(true);
    expect(checkJp('エキ', accepted)).toBe(true);
    expect(checkJp('eki', accepted)).toBe(true);
    expect(checkJp(' えき。', accepted)).toBe(true);
    expect(checkJp('えく', accepted)).toBe(false);
    expect(checkJp('', accepted)).toBe(false);
  });
  it('handles long vowels and tildes', () => {
    expect(checkJp('こーひー', ['コーヒー'])).toBe(true);
    expect(checkJp('ko-hi-', ['コーヒー'])).toBe(true);
    expect(checkJp('kōhī', ['コーヒー'])).toBe(true);
    expect(checkJp('らーめん', ['ラーメン'])).toBe(true);
    expect(checkJp('ryokan', ['りょかん'])).toBe(true);
    expect(checkJp('kippu', ['きっぷ'])).toBe(true);
    expect(checkJp('ゆき', ['〜ゆき'])).toBe(true);
  });
});

describe('English answers', () => {
  const m = ['to look for', 'to search'];
  it('ignores "to", case and punctuation', () => {
    expect(checkEn('look for', m)).toBe(true);
    expect(checkEn('To Search!', m)).toBe(true);
  });
  it('tolerates small typos on longer words', () => {
    expect(checkEn('serch', m)).toBe(true);
    expect(checkEn('restarant', ['restaurant'])).toBe(true);
    expect(checkEn('cat', ['car'])).toBe(false);
  });
  it('accepts with or without the parenthetical', () => {
    expect(checkEn('hot', ['hot (weather)'])).toBe(true);
    expect(checkEn('hot weather', ['hot (weather)'])).toBe(true);
  });
  it('accepts digits listed as meanings', () => {
    expect(checkEn('4', ['four', '4'])).toBe(true);
  });
});

describe('romaji preview', () => {
  it('uses katakana for katakana words', () => {
    expect(kanaPreview('doresu', 'ドレス')).toBe('ドレス');
    expect(kanaPreview('ko-hi-', 'コーヒー')).toBe('コーヒー');
    expect(kanaPreview('dore', 'ドレス')).toBe('ドレ');
  });
  it('uses hiragana for hiragana words', () => {
    expect(kanaPreview('taberu', 'たべる')).toBe('たべる');
    expect(kanaPreview('kippu', 'きっぷ')).toBe('きっぷ');
  });
  it('follows the expected script part by part in mixed words', () => {
    expect(kanaPreview('suki-jou', 'スキーじょう')).toBe('スキーじょう');
    expect(kanaPreview('mantan', 'まんタン')).toBe('まんタン');
  });
  it('continues in the main script when the answer is longer than expected', () => {
    expect(kanaPreview('doresuga', 'ドレス')).toBe('ドレスガ');
  });
});

describe('typing a synonym', () => {
  const w = (id: string, jp: string, en: string[]): WordRow => ({ id, jp, en, deck: 'x', source: 'builtin', retired: 0, addedAt: 0 });
  const words = [w('a', '{朝食|ちょうしょく}', ['breakfast (formal)']), w('b', '{朝|あさ}ご{飯|はん}', ['breakfast']), w('c', '{水|みず}', ['water'])];
  it('recognises another word with the same meaning', () => {
    expect(synonymTyped('asagohan', words[0], words)?.id).toBe('b');
    expect(synonymTyped('朝ご飯', words[0], words)?.id).toBe('b');
  });
  it('ignores unrelated words and wrong answers', () => {
    expect(synonymTyped('mizu', words[0], words)).toBeUndefined();
    expect(synonymTyped('zzz', words[0], words)).toBeUndefined();
  });
});
