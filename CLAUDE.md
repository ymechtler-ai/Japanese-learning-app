# Tango: Japanese vocab trainer

Installable web app (PWA) for practising Japanese vocabulary on an Android phone ahead of a
trip to Japan (Jan 2027). It focuses review time on the words the learner struggles with.
React + TypeScript + Vite, Dexie (IndexedDB) for local storage, `ts-fsrs` for spaced
repetition, `wanakana` for kana/romaji. See `docs/PLAN.md` for requirements and roadmap.

## Commands
- `npm run dev`: dev server (`--host`, so a phone on the same Wi-Fi can open it)
- `npm test`: unit tests (Vitest), including deck content validation
- `npm run build`: type check + production build into `dist/`
- `node scripts/uat.cjs [shots-dir]`: acceptance test of all key features in an emulated
  Android phone, against `npx vite preview --port 4173` of a fresh build. Run it after any
  change to study/scheduling/UI logic, and add a check when adding a feature.
- Deploy: push to `main`; `.github/workflows/deploy.yml` tests, builds and publishes to GitHub Pages.

## The one rule: never lose the learner's progress
Progress lives only on the phone (IndexedDB). Every change must keep it valid.

**Deck content** (`src/content/decks/*.json`, one file per category):
- Every word has a permanent `id` like `food-012`. Progress is keyed on it.
  - **Never change, renumber or reuse an id.** New words get the next unused number in that deck.
  - Fixing a word's text, reading or meaning: edit it in place and keep the id. Progress stays.
  - Moving a word to another deck: move the object to the other file and keep its old id.
  - Removing a word: delete it from the file. The app marks it retired and keeps its history.
    Don't reuse its id later.
- `jp` is furigana markup: `{漢字|かんじ}` with okurigana outside the braces, e.g. `{乗|の}り{場|ば}`.
  Every kanji must sit inside a `{…|reading}` group (the user wants hiragana above all kanji).
- `en` is a list of accepted meanings. The first ones are shown as the prompt. Add common
  alternatives, because typed answers are checked against all of them. Use `alt` for extra
  accepted Japanese answers (alternative readings).
- `group` (optional) marks words that are easy to mix up when learned together: ここ/そこ/あそこ,
  右/左, weekdays, 暑い/熱い, opposites, synonyms. Members of the same group are kept apart in
  sessions, at most 2 are introduced per day, and they're shown side by side ("Compare") after
  answering. Group ids are free-form lowercase and can span decks. A group needs 2+ members.
  Tag new words that clearly belong to an existing group, or start a new group when adding a set.
- A new deck is a new JSON file with a unique `id` and an `order` value.
- Run `npm test` after content edits: `src/test/content.test.ts` checks ids and furigana.
- On start-up the app runs `syncBuiltinContent()` (`src/lib/content.ts`), which applies these
  changes to the local database without touching progress.

**Database schema** (`src/lib/db.ts`): never edit an existing `.version(n)`. Add
`.version(n+1)` with an `.upgrade()` migration.

**Settings** (`src/lib/types.ts`): add new settings to `DEFAULT_SETTINGS`. `withDefaults()`
fills them in for existing users. Don't rename or repurpose existing keys.

**Backups** (`src/lib/backup.ts`): if the shape changes, bump `BACKUP_VERSION` and keep
importing older versions.

## Layout
- `src/lib/`: logic with no UI (furigana, answer checking, scheduler/session building, content sync, db, backup)
- `src/screens/`: Home, Review (study session), Decks (+ triage/sort), Words (browse/add/bulk add), Stats, Settings
- `src/test/`: Vitest tests (`fake-indexeddb` for db tests)
