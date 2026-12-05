import { toHiragana } from 'wanakana';

/**
 * Furigana markup used throughout the app and in the deck JSON files:
 *   {漢字|かんじ}  — kanji with its reading shown above it
 *   {乗|の}り{場|ば} — okurigana stays outside the braces
 * Text outside braces is shown as-is (kana, punctuation, latin).
 */
export interface Segment {
  text: string;
  ruby?: string;
}

const RUBY_RE = /\{([^|{}]+)\|([^{}]+)\}/g;
const KANJI_RE = /[㐀-䶿一-鿿豈-﫿々〆ヶ]/;
const KANJI_RUN_RE = /[㐀-䶿一-鿿豈-﫿々〆ヶ]+|[^㐀-䶿一-鿿豈-﫿々〆ヶ]+/g;

export function hasKanji(s: string): boolean {
  return KANJI_RE.test(s);
}

export function parseFurigana(markup: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of markup.matchAll(RUBY_RE)) {
    if (m.index! > last) out.push({ text: markup.slice(last, m.index) });
    out.push({ text: m[1], ruby: m[2] });
    last = m.index! + m[0].length;
  }
  if (last < markup.length) out.push({ text: markup.slice(last) });
  return out;
}

/** 乗り場 */
export function toPlain(markup: string): string {
  return parseFurigana(markup).map((s) => s.text).join('');
}

/** のりば (katakana in the source is kept as katakana) */
export function toReading(markup: string): string {
  return parseFurigana(markup).map((s) => s.ruby ?? s.text).join('');
}

/** True when the markup is well formed and every kanji has a reading attached. */
export function isValidMarkup(markup: string): boolean {
  if (!markup.trim()) return false;
  const segs = parseFurigana(markup);
  for (const s of segs) {
    if (s.ruby === undefined) {
      if (/[{}|]/.test(s.text)) return false;
      if (hasKanji(s.text)) return false;
    } else if (hasKanji(s.ruby)) {
      return false;
    }
  }
  return true;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Build furigana markup from a written form and its reading, e.g.
 *   ("乗り場", "のりば") -> "{乗|の}り{場|ば}"
 * Falls back to one ruby over the whole word when the okurigana can't be aligned.
 */
export function makeFurigana(written: string, reading: string): string {
  written = written.trim();
  reading = reading.trim();
  if (!hasKanji(written) || !reading) return written;
  const segs = written.match(KANJI_RUN_RE) ?? [written];
  const pattern = segs
    .map((s) => (hasKanji(s) ? '(.+?)' : escapeRe(toHiragana(s, { passRomaji: true }))))
    .join('');
  const m = toHiragana(reading, { passRomaji: true }).match(new RegExp(`^${pattern}$`));
  if (!m) return `{${written}|${reading}}`;
  let i = 1;
  return segs.map((s) => (hasKanji(s) ? `{${s}|${m[i++]}}` : s)).join('');
}
