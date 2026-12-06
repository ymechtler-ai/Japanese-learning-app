import { describe, expect, it } from 'vitest';
import { BUILTIN_DECKS } from '../lib/content';
import { hasKanji, isValidMarkup, parseFurigana } from '../lib/furigana';
import { fillScene, placeholders, SCENES, SENTENCE_DECKS, SENTENCES, sentenceJp, splitGap } from '../lib/practiceContent';

// Guards for whoever edits src/content/sentences/*.json and src/content/conversations/*.json.
const wordIds = new Set(BUILTIN_DECKS.flatMap((d) => d.words.map((w) => w.id)));
const markupOk = (m: string) => isValidMarkup(m) && parseFurigana(m).every((s) => !s.ruby || hasKanji(s.text));

describe('sentence content', () => {
  it('has sentences with unique ids', () => {
    expect(SENTENCES.length).toBeGreaterThan(50);
    expect(new Set(SENTENCE_DECKS.map((d) => d.id)).size).toBe(SENTENCE_DECKS.length);
    const ids = new Set<string>();
    for (const s of SENTENCES) {
      expect(s.id, s.id).toMatch(/^[a-z][a-z0-9]*-s\d{2,}$/);
      expect(ids.has(s.id), `duplicate ${s.id}`).toBe(false);
      ids.add(s.id);
    }
  });

  it('has valid furigana in the sentence and in every tile', () => {
    for (const s of SENTENCES) {
      expect(markupOk(sentenceJp(s)), `${s.id}: ${sentenceJp(s)}`).toBe(true);
      for (const p of s.parts) expect(markupOk(p), `${s.id} tile "${p}"`).toBe(true);
      expect(s.en.trim(), s.id).not.toBe('');
    }
  });

  it('only refers to words that exist', () => {
    for (const s of SENTENCES) for (const w of s.words) expect(wordIds.has(w), `${s.id} -> ${w}`).toBe(true);
  });

  it('has gaps that appear in the sentence, split on whole ruby groups, with [the meaning] marked', () => {
    for (const s of SENTENCES) {
      if (!s.gap) {
        expect(s.en, `${s.id}: [..] without a gap`).not.toMatch(/\[/);
        continue;
      }
      const split = splitGap(s);
      expect(split, `${s.id}: gap not in sentence`).not.toBeNull();
      const [before, gap, after] = split!;
      for (const part of [before, gap, after]) if (part) expect(markupOk(part), `${s.id}: gap splits a ruby group`).toBe(true);
      expect(s.en, `${s.id}: mark the gap's meaning with [..]`).toMatch(/\[[^\]]+\]/);
    }
  });
});

describe('conversation content', () => {
  it('has scenes with unique ids and both speakers', () => {
    expect(SCENES.length).toBeGreaterThan(5);
    expect(new Set(SCENES.map((s) => s.id)).size).toBe(SCENES.length);
    for (const s of SCENES) {
      expect(s.turns.some((t) => t.who === 'you') && s.turns.some((t) => t.who === 'them'), s.id).toBe(true);
      for (const w of s.words) expect(wordIds.has(w), `${s.id} -> ${w}`).toBe(true);
    }
  });

  it('fills every placeholder in every variant, with valid furigana', () => {
    for (const s of SCENES) {
      const used = new Set(s.turns.flatMap((t) => [...placeholders(t.jp), ...placeholders(t.en)]));
      const variants = s.variants?.length ? s.variants : [{}];
      variants.forEach((v, i) => {
        for (const p of used) expect(v[p], `${s.id} variant ${i} lacks [[${p}]]`).toBeDefined();
        for (const t of fillScene(s, i)) {
          expect(markupOk(t.jp), `${s.id} v${i}: ${t.jp}`).toBe(true);
          expect(t.jp + t.en, `${s.id} v${i}`).not.toMatch(/\[\[/);
        }
      });
    }
  });
});
