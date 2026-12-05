import { describe, expect, it } from 'vitest';
import { isValidMarkup, makeFurigana, parseFurigana, toPlain, toReading } from '../lib/furigana';

describe('furigana', () => {
  it('parses markup', () => {
    expect(parseFurigana('{乗|の}り{場|ば}')).toEqual([{ text: '乗', ruby: 'の' }, { text: 'り' }, { text: '場', ruby: 'ば' }]);
    expect(toPlain('{乗|の}り{場|ば}')).toBe('乗り場');
    expect(toReading('{乗|の}り{場|ば}')).toBe('のりば');
    expect(toReading('ICカード')).toBe('ICカード');
  });

  it('aligns okurigana when building markup', () => {
    expect(makeFurigana('乗り場', 'のりば')).toBe('{乗|の}り{場|ば}');
    expect(makeFurigana('食べる', 'たべる')).toBe('{食|た}べる');
    expect(makeFurigana('新幹線', 'しんかんせん')).toBe('{新幹線|しんかんせん}');
    expect(makeFurigana('お茶', 'おちゃ')).toBe('お{茶|ちゃ}');
    expect(makeFurigana('コーヒー', '')).toBe('コーヒー');
    // reading typed in katakana still aligns
    expect(makeFurigana('食べる', 'タベル')).toBe('{食|た}べる');
    // falls back to a single ruby when it can't align
    expect(makeFurigana('食べる', 'のむ')).toBe('{食べる|のむ}');
  });

  it('validates markup', () => {
    expect(isValidMarkup('{駅|えき}')).toBe(true);
    expect(isValidMarkup('駅')).toBe(false);
    expect(isValidMarkup('{駅|えき')).toBe(false);
    expect(isValidMarkup('')).toBe(false);
  });
});
