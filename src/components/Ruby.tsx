import { useState } from 'react';
import { parseFurigana } from '../lib/furigana';
import type { Settings } from '../lib/types';

/** Japanese text with hiragana shown above the kanji. */
export function Ruby({ jp, mode = 'always', className }: { jp: string; mode?: Settings['furigana']; className?: string }) {
  const [shown, setShown] = useState(false);
  const show = mode === 'always' || (mode === 'tap' && shown);
  const segs = parseFurigana(jp);
  return (
    <span
      className={`jp ${className ?? ''} ${mode === 'tap' && !shown ? 'tap-reveal' : ''}`}
      lang="ja"
      onClick={mode === 'tap' ? () => setShown((s) => !s) : undefined}
    >
      {segs.map((s, i) =>
        s.ruby ? (
          <ruby key={i}>
            {s.text}
            <rt style={{ visibility: show ? 'visible' : 'hidden' }}>{s.ruby}</rt>
          </ruby>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </span>
  );
}
