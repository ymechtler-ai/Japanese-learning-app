import { describe, expect, it } from 'vitest';
import { checkEn, checkJp } from '../lib/answer';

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
