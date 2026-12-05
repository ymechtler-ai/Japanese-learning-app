import { describe, expect, it } from 'vitest';
import { parseBulk } from '../lib/importText';

describe('bulk add parsing', () => {
  it('reads the full 4-column format', () => {
    expect(parseBulk('食べる | たべる | to eat; eat | food, verbs')).toEqual([
      { line: 1, jp: '{食|た}べる', en: ['to eat', 'eat'], tags: ['food', 'verbs'] },
    ]);
  });
  it('reads 2 columns as Japanese and English, with tabs or pipes', () => {
    expect(parseBulk('ジャケット\tjacket')[0]).toMatchObject({ jp: 'ジャケット', en: ['jacket'] });
    expect(parseBulk('コーヒー | coffee')[0]).toMatchObject({ jp: 'コーヒー', en: ['coffee'] });
  });
  it('converts romaji readings to hiragana', () => {
    expect(parseBulk('寿司屋 | sushiya | sushi restaurant')[0]).toMatchObject({ jp: '{寿司屋|すしや}' });
    expect(parseBulk('食べ放題\ttabehoudai\tall-you-can-eat')[0]).toMatchObject({ jp: '{食|た}べ{放題|ほうだい}' });
  });
  it('explains problems instead of saving bad words', () => {
    expect(parseBulk('漢字だけ | | no reading')[0].error).toMatch(/reading/);
    expect(parseBulk('駅 | station')[0].error).toMatch(/reading/);
    expect(parseBulk('駅 | えき')[0].error).toMatch(/meaning/);
    expect(parseBulk('駅 | 漢字 | station')[0].error).toMatch(/hiragana/);
  });
  it('skips blank lines and # comments', () => {
    expect(parseBulk('\n# my list\n  \nいぬ | dog\n')).toHaveLength(1);
  });
});
