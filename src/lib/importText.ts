import { hasKanji, isValidMarkup, makeFurigana } from './furigana';

export interface ParsedLine {
  line: number;
  jp?: string;
  en?: string[];
  tags?: string[];
  error?: string;
}

/**
 * Parse pasted vocab, one word per line. Columns separated by tabs (copied from a spreadsheet)
 * or "|":
 *   食べる | たべる | to eat; eat | food, verbs
 *   コーヒー | | coffee
 * Column 1 may also already be furigana markup like {食|た}べる, in which case the reading
 * column can be left empty.
 */
export function parseBulk(text: string): ParsedLine[] {
  const out: ParsedLine[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const cols = (line.includes('\t') ? line.split('\t') : line.split('|')).map((c) => c.trim());
    const [written = '', reading = '', meanings = '', tags = ''] = cols;
    const res = buildWord(written, reading, meanings);
    out.push({ line: i + 1, ...res, tags: tags ? tags.split(/[,;]/).map((t) => t.trim()).filter(Boolean) : undefined });
  });
  return out;
}

export function buildWord(written: string, reading: string, meanings: string): Omit<ParsedLine, 'line'> {
  if (!written) return { error: 'Missing the Japanese word' };
  const en = meanings.split(/;/).map((m) => m.trim()).filter(Boolean);
  if (!en.length) return { error: 'Missing the English meaning' };
  let jp = written;
  if (!written.includes('{')) {
    if (hasKanji(written) && !reading) return { error: 'Words with kanji need a reading (in hiragana)' };
    jp = makeFurigana(written, reading);
  }
  if (!isValidMarkup(jp)) return { error: 'Could not read the furigana' };
  return { jp, en };
}
