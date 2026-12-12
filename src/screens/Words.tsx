import { useEffect, useMemo, useState } from 'react';
import { toHiragana } from 'wanakana';
import { Related } from '../components/Related';
import { Ruby } from '../components/Ruby';
import { Sheet } from '../components/Sheet';
import { db } from '../lib/db';
import { hasKanji, toPlain, toReading } from '../lib/furigana';
import { buildWord, parseBulk } from '../lib/importText';
import { speak } from '../lib/speech';
import { State, wordStatus, type WordStatus } from '../lib/srs';
import { resetWordProgress } from '../lib/study';
import { DIRECTION_LABEL, type ReviewLogRow, type WordRow } from '../lib/types';
import { useApp } from '../state';

type Filter = 'all' | WordStatus | 'mine' | 'ignored';
const FILTERS: [Filter, string][] = [
  ['all', 'All'], ['struggling', 'Struggling'], ['learning', 'Learning'], ['known', 'Known'],
  ['mastered', 'Mastered'], ['new', 'New'], ['mine', 'Mine'], ['ignored', 'Ignored'],
];

export function Words({ deckFilter, setDeckFilter }: { deckFilter: string; setDeckFilter: (d: string) => void }) {
  const { words, cardsByWord, decks, settings, refresh } = useApp();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<'one' | 'bulk' | null>(null);

  const ignoredCount = useMemo(() => words.filter((w) => w.suspended && !w.retired).length, [words]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const needleKana = needle ? toHiragana(needle) : '';
    return words.filter((w) => {
      if (w.retired) return false;
      if (deckFilter && w.deck !== deckFilter) return false;
      const st = wordStatus(cardsByWord.get(w.id) ?? []);
      if (filter === 'mine' && w.source !== 'user') return false;
      if (filter === 'ignored' ? !w.suspended : filter !== 'all' && filter !== 'mine' && st !== filter) return false;
      if (needle) {
        const hay = `${toPlain(w.jp)} ${toReading(w.jp)} ${toHiragana(toReading(w.jp))} ${w.en.join(' ')} ${(w.tags ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(needle) && !hay.includes(needleKana)) return false;
      }
      return true;
    });
  }, [words, cardsByWord, q, filter, deckFilter]);

  return (
    <div className="screen">
      <div className="row space">
        <h1>Words</h1>
        <div className="row">
          <button className="btn small" onClick={() => setAdding('bulk')}>Bulk add</button>
          <button className="btn small primary" onClick={() => setAdding('one')}>+ Add</button>
        </div>
      </div>
      <input className="search" placeholder="Search English, kana, kanji or romaji" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="row">
        <select value={deckFilter} onChange={(e) => setDeckFilter(e.target.value)} aria-label="Deck">
          <option value="">All decks</option>
          {decks.map((d) => <option key={d.id} value={d.id}>{d.icon} {d.name}</option>)}
        </select>
      </div>
      <div className="chips">
        {FILTERS.map(([f, label]) => (
          <button key={f} className={`chip ${filter === f ? 'on' : ''}`} onClick={() => setFilter(f)}>
            {label}
            {f === 'ignored' && ignoredCount ? ` (${ignoredCount})` : ''}
          </button>
        ))}
      </div>
      <p className="muted small">
        {list.length} words
        {filter === 'ignored' && " · ignored words don't come up in word reviews until you un-ignore them (your progress is kept)"}
      </p>
      <ul className="word-list tappable">
        {list.map((w) => {
          const st = wordStatus(cardsByWord.get(w.id) ?? []);
          return (
            <li key={w.id} onClick={() => setOpen(w.id)}>
              <Ruby jp={w.jp} mode={settings.furigana === 'never' ? 'never' : 'always'} />
              <span className="grow muted">{w.en.join(' · ')}</span>
              {w.suspended ? (
                <button
                  className="btn small"
                  onClick={async (e) => {
                    e.stopPropagation();
                    await db.words.update(w.id, { suspended: 0 });
                    await refresh();
                  }}
                >
                  Un-ignore
                </button>
              ) : (
                <span className={`pill st-${st}`}>{st}</span>
              )}
            </li>
          );
        })}
      </ul>
      {open && <WordDetail id={open} onClose={() => setOpen(null)} />}
      {adding === 'one' && <AddWord onClose={() => setAdding(null)} defaultDeck={deckFilter} />}
      {adding === 'bulk' && <BulkAdd onClose={() => setAdding(null)} defaultDeck={deckFilter} />}
    </div>
  );
}

function fmtDue(ms: number) {
  const days = Math.round((ms - Date.now()) / 86_400_000);
  if (ms <= Date.now()) return 'now';
  if (days <= 0) return 'later today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

function WordDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { wordsById, cardsByWord, decks, refresh, settings } = useApp();
  const w = wordsById.get(id);
  const cards = cardsByWord.get(id) ?? [];
  const [logs, setLogs] = useState<ReviewLogRow[]>([]);
  const [note, setNote] = useState(w?.myNote ?? '');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    db.logs.where('wordId').equals(id).toArray().then(setLogs);
  }, [id, cards]);

  if (!w) return null;
  const deck = decks.find((d) => d.id === w.deck);

  async function save(patch: Partial<WordRow>) {
    await db.words.update(id, patch);
    await refresh();
  }

  if (editing) return <AddWord onClose={() => setEditing(false)} existing={w} defaultDeck={w.deck} />;

  return (
    <Sheet title="Word" onClose={onClose}>
      <div className="center">
        <Ruby jp={w.jp} mode="always" className="jp-xl" />
        {hasKanji(w.jp) && <div className="reading" lang="ja">{toReading(w.jp)}</div>}
        <div className="meaning">{w.en.join(' · ')}</div>
        {w.alt?.length ? <div className="muted small" lang="ja">Also accepted: {w.alt.join('、')}</div> : null}
        {w.note && <div className="note">💡 {w.note}</div>}
        <button className="icon-btn" onClick={() => speak(toReading(w.jp), settings.speechRate)} aria-label="Play audio">🔊</button>
        <div className="muted small">{deck?.icon} {deck?.name}{w.source === 'user' ? ' · added by you' : ''}</div>
        {w.suspended ? <div className="pill st-ignored">On your ignore list</div> : null}
        <Related word={w} />
      </div>

      <h3>Progress</h3>
      {cards.length === 0 ? (
        <p className="muted small">Not studied yet.</p>
      ) : (
        <table className="progress-table">
          <tbody>
            {cards.map((c) => {
              const ls = logs.filter((l) => l.dir === c.dir && l.mode !== 'triage');
              const right = ls.filter((l) => l.correct).length;
              return (
                <tr key={c.id}>
                  <td>{DIRECTION_LABEL[c.dir]}</td>
                  <td>{ls.length ? `${right}/${ls.length} right` : '—'}</td>
                  <td>{c.fsrs.lapses ? `forgot ${c.fsrs.lapses}×` : ''}</td>
                  <td>{c.fsrs.state === State.New ? 'new' : `next ${fmtDue(c.due)}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h3>My note</h3>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Mnemonic, example, anything that helps" rows={2} />
      {note !== (w.myNote ?? '') && <button className="btn small" onClick={() => save({ myNote: note })}>Save note</button>}

      <div className="row wrap">
        <button className="btn small" onClick={() => save({ suspended: w.suspended ? 0 : 1 })}>
          {w.suspended ? '↩︎ Un-ignore (study again)' : '🚫 Ignore this word'}
        </button>
        {cards.length > 0 && (
          <button className="btn small" onClick={async () => { if (confirm('Reset all progress for this word?')) { await resetWordProgress(id); await refresh(); } }}>
            Reset progress
          </button>
        )}
        {w.source === 'user' && <button className="btn small" onClick={() => setEditing(true)}>Edit</button>}
        {w.source === 'user' && (
          <button
            className="btn small danger"
            onClick={async () => {
              if (!confirm('Delete this word and its progress?')) return;
              await resetWordProgress(id);
              await db.words.delete(id);
              await refresh();
              onClose();
            }}
          >
            Delete
          </button>
        )}
      </div>
    </Sheet>
  );
}

function newUserId() {
  return `user-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function findDuplicate(words: WordRow[], jp: string, ignoreId?: string) {
  const plain = toPlain(jp);
  const reading = toHiragana(toReading(jp));
  return words.find((w) => w.id !== ignoreId && !w.retired && toPlain(w.jp) === plain && toHiragana(toReading(w.jp)) === reading);
}

function DeckPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { decks, settings, updateSettings } = useApp();
  return (
    <select
      value={value}
      onChange={async (e) => {
        if (e.target.value !== '__new') return onChange(e.target.value);
        const name = prompt('Name for the new deck?')?.trim();
        if (!name) return;
        const id = `custom-${Date.now().toString(36)}`;
        await updateSettings({ customDecks: [...settings.customDecks, { id, name, icon: '📒' }] });
        onChange(id);
      }}
    >
      {decks.map((d) => <option key={d.id} value={d.id}>{d.icon} {d.name}</option>)}
      <option value="__new">＋ New deck…</option>
    </select>
  );
}

function AddWord({ onClose, existing, defaultDeck }: { onClose: () => void; existing?: WordRow; defaultDeck?: string }) {
  const { words, refresh, settings } = useApp();
  const [written, setWritten] = useState(existing ? toPlain(existing.jp) : '');
  const [reading, setReading] = useState(existing ? toReading(existing.jp) : '');
  const [meanings, setMeanings] = useState(existing ? existing.en.join('; ') : '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [deck, setDeck] = useState(existing?.deck ?? (defaultDeck || settings.customDecks[0]?.id || 'mine'));
  const [msg, setMsg] = useState('');

  const built = buildWord(written.trim(), toHiragana(reading.trim(), { passRomaji: false }), meanings);
  const dup = built.jp ? findDuplicate(words, built.jp, existing?.id) : undefined;

  async function save(addAnother: boolean) {
    if (built.error || !built.jp || !built.en) return;
    const row: WordRow = {
      ...(existing ?? { id: newUserId(), source: 'user', retired: 0, addedAt: Date.now() }),
      jp: built.jp,
      en: built.en,
      note: note.trim() || undefined,
      deck,
    } as WordRow;
    await db.words.put(row);
    await refresh();
    if (addAnother) {
      setMsg(`Added ${toPlain(built.jp)} ✓`);
      setWritten(''); setReading(''); setMeanings(''); setNote('');
    } else onClose();
  }

  return (
    <Sheet title={existing ? 'Edit word' : 'Add a word'} onClose={onClose}>
      <label>Japanese (as written)<input lang="ja" value={written} onChange={(e) => setWritten(e.target.value)} placeholder="e.g. 食べる or コーヒー" /></label>
      <label>Reading in hiragana (needed if it has kanji)<input lang="ja" value={reading} onChange={(e) => setReading(e.target.value)} onBlur={() => setReading(toHiragana(reading, { passRomaji: false }))} placeholder="e.g. たべる (romaji is converted)" /></label>
      <label>Meaning(s), separated by ;<input value={meanings} onChange={(e) => setMeanings(e.target.value)} placeholder="e.g. to eat; eat" autoCapitalize="off" /></label>
      <label>Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <label>Deck<DeckPicker value={deck} onChange={setDeck} /></label>
      {built.jp && !built.error && (
        <div className="preview center">
          <Ruby jp={built.jp} mode="always" className="jp-l" />
          <div className="muted small">{built.en?.join(' · ')}</div>
        </div>
      )}
      {written && built.error && <p className="warn small">{built.error}</p>}
      {dup && <p className="warn small">You already have this word ({dup.en.join(', ')}).</p>}
      {msg && <p className="ok small">{msg}</p>}
      <div className="row">
        {!existing && <button className="btn" disabled={!!built.error || !!dup} onClick={() => save(true)}>Save & add another</button>}
        <button className="btn primary grow" disabled={!!built.error || !!dup} onClick={() => save(false)}>Save</button>
      </div>
    </Sheet>
  );
}

function BulkAdd({ onClose, defaultDeck }: { onClose: () => void; defaultDeck?: string }) {
  const { words, refresh, settings } = useApp();
  const [text, setText] = useState('');
  const [deck, setDeck] = useState(defaultDeck || settings.customDecks[0]?.id || 'mine');
  const [done, setDone] = useState('');
  const parsed = useMemo(() => parseBulk(text), [text]);
  const good = parsed.filter((p) => !p.error && p.jp && !findDuplicate(words, p.jp));
  const dupes = parsed.filter((p) => !p.error && p.jp && findDuplicate(words, p.jp)).length;
  const errors = parsed.filter((p) => p.error);

  async function add() {
    const now = Date.now();
    const seen = new Set<string>();
    const rows: WordRow[] = [];
    good.forEach((p, i) => {
      const key = toPlain(p.jp!) + '|' + toReading(p.jp!);
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({ id: newUserId() + i, jp: p.jp!, en: p.en!, tags: p.tags, deck, source: 'user', retired: 0, addedAt: now + i });
    });
    await db.words.bulkAdd(rows);
    await refresh();
    setDone(`Added ${rows.length} words.`);
    setText('');
  }

  return (
    <Sheet title="Bulk add" onClose={onClose}>
      <p className="muted small">
        One word per line: <code>Japanese | reading | meaning; meaning | tags</code>. You can also paste straight from a
        spreadsheet (columns in the same order). Kana-only words can be just <code>Japanese | English</code>. Readings
        can be hiragana or romaji.
      </p>
      <textarea
        lang="ja"
        rows={8}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'食べる | たべる | to eat\nコーヒー | | coffee\n美術館 | びじゅつかん | art museum | sightseeing'}
      />
      <label>Add to deck<DeckPicker value={deck} onChange={setDeck} /></label>
      {parsed.length > 0 && (
        <p className="small">
          ✓ {good.length} ready{dupes ? ` · ${dupes} already in your list` : ''}{errors.length ? ` · ${errors.length} with problems` : ''}
        </p>
      )}
      {errors.slice(0, 5).map((e) => <p key={e.line} className="warn small">Line {e.line}: {e.error}</p>)}
      {done && <p className="ok small">{done}</p>}
      <button className="btn primary wide" disabled={!good.length} onClick={add}>Add {good.length} words</button>
    </Sheet>
  );
}
