import { useApp } from '../state';
import type { WordRow } from '../lib/types';
import { Ruby } from './Ruby';

/** Other words from the same confusable group, shown once you've answered, to tell them apart. */
export function Related({ word }: { word: WordRow }) {
  const { words, settings } = useApp();
  if (!word.group) return null;
  const others = words.filter((w) => w.group === word.group && w.id !== word.id && !w.retired);
  if (!others.length) return null;
  return (
    <div className="related">
      <div className="muted small">Compare</div>
      <ul>
        {others.map((w) => (
          <li key={w.id}>
            <Ruby jp={w.jp} mode={settings.furigana === 'never' ? 'never' : 'always'} />
            <span className="muted">{w.en[0]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
