import { toHiragana, toKatakana, toRomaji } from 'wanakana';
import { toPlain, toReading } from './furigana';
import type { WordRow } from './types';

const JP_STRIP = /[\s　、。，．,.!！?？・〜～「」『』（）()]/g;

const vowelOf = (ch: string) => toRomaji(ch).slice(-1);

/**
 * Long vowels are written many ways (コーヒー, こーひー, こうひい, kōhī...). For comparison, drop ー
 * and any vowel that only lengthens the one before it (ああ, いい, うう, ええ/えい, おお/おう).
 */
function collapseLongVowels(s: string): string {
  const out: string[] = [];
  for (const ch of s) {
    if (ch === 'ー') continue;
    const prev = out[out.length - 1];
    if (prev && 'あいうえお'.includes(ch)) {
      const pv = vowelOf(prev);
      const v = vowelOf(ch);
      if (pv === v || (pv === 'o' && v === 'u') || (pv === 'e' && v === 'i')) continue;
    }
    out.push(ch);
  }
  return out.join('');
}

/** Normalise a Japanese answer: full-width -> half-width, katakana/romaji -> hiragana, drop punctuation. */
export function normalizeJp(s: string): string {
  const cleaned = s.normalize('NFKC').toLowerCase().replace(/[āēīōū]/g, (m) => ({ ā: 'aa', ē: 'ee', ī: 'ii', ō: 'ou', ū: 'uu' })[m]!);
  return collapseLongVowels(toHiragana(cleaned.replace(JP_STRIP, ''), { passRomaji: false }));
}

export function checkJp(input: string, accepted: string[]): boolean {
  const got = normalizeJp(input);
  if (!got) return false;
  return accepted.some((a) => normalizeJp(a) === got);
}

export function normalizeEn(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(to|a|an|the) /, '')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** Every accepted English form: each meaning, its "/" alternatives, with and without parentheticals. */
export function englishForms(meanings: string[]): string[] {
  const forms = new Set<string>();
  for (const m of meanings) {
    for (const part of m.split(/[\/;]/)) {
      const n = normalizeEn(part);
      if (n) forms.add(n);
      const withParens = normalizeEn(part.replace(/[()]/g, ' '));
      if (withParens) forms.add(withParens);
    }
  }
  return [...forms];
}

export function checkEn(input: string, meanings: string[]): boolean {
  const got = normalizeEn(input);
  if (!got) return false;
  return englishForms(meanings).some((form) => {
    const allowed = form.length >= 8 ? 2 : form.length >= 5 ? 1 : 0;
    return levenshtein(got, form) <= allowed;
  });
}

const isKatakanaChar = (c: string) => /[\u30a0-\u30ff]/.test(c);
const isHiraganaChar = (c: string) => /[\u3040-\u309f]/.test(c);

/**
 * Live kana preview for a romaji answer, written in the same script as the expected answer:
 * "doresu" for ドレス -> ドレス, "taberu" for たべる -> たべる, "suki-jou" for スキーじょう -> スキーじょう.
 * Romaji converts to hiragana and katakana character for character, so each position takes
 * the script of the expected reading at that position (the majority script past its end).
 */
export function kanaPreview(typed: string, expectedReading: string): string {
  const hira = [...toHiragana(typed)];
  const kata = [...toKatakana(typed)];
  if (hira.length !== kata.length) return hira.join('');
  const exp = [...expectedReading];
  const mostlyKatakana = exp.filter(isKatakanaChar).length > exp.filter(isHiraganaChar).length;
  return hira
    .map((h, i) => {
      const e = exp[i];
      const useKatakana = e !== undefined && isKatakanaChar(e) ? true : e !== undefined && isHiraganaChar(e) ? false : mostlyKatakana;
      return useKatakana ? kata[i] : h;
    })
    .join('');
}

/** Every Japanese answer accepted for a word: reading, written form, alternatives. */
export function acceptedJp(w: Pick<WordRow, 'jp' | 'alt'>): string[] {
  return [toReading(w.jp), toPlain(w.jp), ...(w.alt ?? [])];
}

/**
 * English → Japanese: the typed answer is a different word that shares a meaning with this
 * one (e.g. 朝ご飯 for 朝食 "breakfast"). That's not wrong, just not the word being asked
 * for, so the learner is told and can try again.
 */
export function synonymTyped(typed: string, word: WordRow, words: WordRow[]): WordRow | undefined {
  const forms = new Set(englishForms(word.en));
  return words.find(
    (w) => w.id !== word.id && !w.retired && checkJp(typed, acceptedJp(w)) && englishForms(w.en).some((f) => forms.has(f)),
  );
}
