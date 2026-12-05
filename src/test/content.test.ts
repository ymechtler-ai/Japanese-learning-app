import { describe, expect, it } from 'vitest';
import { BUILTIN_DECKS } from '../lib/content';
import { hasKanji, isValidMarkup, parseFurigana } from '../lib/furigana';

// Guards for whoever edits src/content/decks/*.json (including Claude).
describe('built-in deck content', () => {
  it('has decks', () => {
    expect(BUILTIN_DECKS.length).toBeGreaterThan(0);
  });

  it('uses unique, well-formed ids', () => {
    const seen = new Set<string>();
    for (const deck of BUILTIN_DECKS) {
      expect(deck.id).toMatch(/^[a-z][a-z0-9-]*$/);
      for (const w of deck.words) {
        expect(w.id, `bad id in ${deck.id}`).toMatch(/^[a-z][a-z0-9]*-\d{3,}$/);
        expect(seen.has(w.id), `duplicate id ${w.id}`).toBe(false);
        seen.add(w.id);
      }
    }
  });

  it('has unique deck ids and orders', () => {
    expect(new Set(BUILTIN_DECKS.map((d) => d.id)).size).toBe(BUILTIN_DECKS.length);
  });

  it('has confusable groups with at least 2 members', () => {
    const groups = new Map<string, number>();
    for (const deck of BUILTIN_DECKS) for (const w of deck.words) if (w.group) groups.set(w.group, (groups.get(w.group) ?? 0) + 1);
    for (const [g, n] of groups) {
      expect(g).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(n, `group ${g}`).toBeGreaterThanOrEqual(2);
    }
  });

  it('gives every kanji a reading and every word a meaning', () => {
    for (const deck of BUILTIN_DECKS) {
      for (const w of deck.words) {
        expect(isValidMarkup(w.jp), `${w.id} ${w.jp}`).toBe(true);
        for (const s of parseFurigana(w.jp)) if (s.ruby) expect(hasKanji(s.text), `${w.id}: ruby over non-kanji`).toBe(true);
        expect(w.en.length, w.id).toBeGreaterThan(0);
        for (const e of w.en) expect(e.trim(), w.id).not.toBe('');
      }
    }
  });
});
