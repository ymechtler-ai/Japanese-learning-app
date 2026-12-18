# Plan: requirements, design, build

## Goal
Re-learn and expand Japanese vocabulary on an Android phone before a trip in January 2027
(about a month away). Unlike Duolingo, review time goes to words the learner doesn't know
yet or keeps getting wrong, not to words already known.

## Requirements
| # | Requirement | Status |
|---|---|---|
| R1 | Runs on an Android phone like an app (home-screen install, offline) | ✅ PWA |
| R2 | Remembers per-word progress and adapts what it shows | ✅ FSRS + weakness priority |
| R3 | Skip words already known | ✅ deck "Sort" (triage) + FSRS intervals |
| R4 | Hiragana shown above kanji | ✅ furigana on all kanji, setting: always / tap / never |
| R5 | Type answers or flip-and-self-grade, chosen in settings | ✅ per direction |
| R6 | Starter travel deck by category | ✅ 22 decks, 535 words (incl. skiing, winter, driving, Hokkaido, konbini, onsen, ryokan, ski school, car trouble, sightseeing) |
| R7 | Add own words on the phone (single and bulk) | ✅ Words → Add / Bulk add, custom decks |
| R8 | Add content from the PC via Claude without losing progress | ✅ deck JSON + stable ids + sync (see CLAUDE.md) |
| R9 | App updates never reset progress/stats | ✅ versioned schema, settings defaults, update prompt |
| R10 | Scales to any number of words | ✅ no word limit; daily new-word cap is a setting |

## Design
- **App type:** PWA built with Vite + React + TypeScript, hosted as static files (GitHub Pages).
- **Storage:** IndexedDB on the phone (Dexie). Tables: `words` (content + user flags),
  `cards` (one per word × direction, with FSRS state), `logs` (every answer), `kv` (settings).
  Persistent storage is requested so Android doesn't evict it. Backup/restore goes through a JSON file.
- **Directions:** JP→EN recognition, EN→JP recall, listening (text-to-speech). Each direction
  has its own schedule, so a word you can read but can't produce keeps coming back for recall.
- **Scheduling:** FSRS (`ts-fsrs`), with a 90% retention target by default.
  - Session = due cards sorted by *weakness* (forgetting probability + times forgotten +
    wrong last time), then new words within the daily allowance.
  - **Comfortable mix** (Settings → Session difficulty: Gentle / Balanced / Challenging). Hard
    cards (never answered, wrong last time, being relearned, sorted as Shaky, leeches, or
    predicted recall under 80%) fill at most 6 / 8 / 10 of 20 cards: hard reviews first, then
    new material. The rest are due cards you likely know, oldest first. Sessions open with 3
    easy cards and hard ones are spread out between easy ones.
  - **New words only when keeping up:** paused while more reviews are due than fit in a session
    or while 12 / 18 / 25 cards are still being learned (the home screen says why); at most
    5 / 7 / 10 new words per session, plus the daily maximum. "Learn more" overrides the pause.
  - **Full-length sessions:** if due cards and new words don't fill the session, it is topped up
    with your problem words first (missed, forgotten before, slow; up to half the session),
    then by practising ahead on the words coming due soonest. Cards answered in the last 10
    minutes are skipped; these cards are labelled "Extra practice".
  - **Fewer directions = practice mode:** each direction has its own schedule. New words only
    enter through Japanese → English; with it unticked (e.g. listening only) sessions use only
    words already started. Listening cards for words you already know count as familiar, not
    hard, and fill the session right after due cards (best-known first).
  - **Staged directions:** a new word starts with Japanese → English (plus listening);
    English → Japanese is added once it was recognised on an earlier day.
  - **Gentle retries:** a missed card comes back once (twice if brand new; Challenging allows 2
    for reviews), at least 6 cards later, and not at all once the session has had 4 / 6 / 8
    misses. "Shaky" sorted words come back over 2–3 days and count as hard.
  - Tuned with a 2-week simulation (2 sessions/day, new words known 45% of the time): the old
    rules gave 27-card sessions (7 retries), 72% right first time and a backlog of 78 growing;
    Balanced gives 21 cards (3 retries), 79% right, a stable backlog of ~17, and the same
    number of words learned solidly (56 vs 55).
  - Missed cards come back again later in the same session (up to 3 times).
  - Ties are broken by a stable daily shuffle, never deck order.
  - A word's two directions are kept 4+ cards apart (Japanese → English first).
  - **Confusable groups** (`group` in deck JSON): members are kept 3+ cards apart, at most 2
    are introduced per day, and they're listed under "Compare" after answering.
  - **Hesitation (flip cards only):** time to "Show answer" is compared with your own median
    for that direction. A correct answer that took 2× your usual time (and 3+ s more) marks
    the card slow, which raises its priority and puts it in the weak-words drill. It never
    changes the grade you chose or the schedule. Over 60 s counts as a distraction and is
    ignored. Typed answers aren't timed.
  - **Drill weak words:** practise the weakest cards even when they aren't due.
  - **Trip mode:** before the trip date, intervals are capped at half the days left, so every
    known word gets re-checked before departure.
- **Answer checking:** Japanese accepts kana, kanji, katakana or romaji, and tolerates
  long-vowel spellings. English ignores "to/a/the", case and punctuation, allows small typos,
  and has an "I was right" override.
- **Content pipeline:** decks are JSON in the repo. Claude (on the PC) edits them and pushes, and
  the phone picks up the new version (an "Update" banner appears). Start-up sync merges by word id.

## Sentences & conversations
- **Sentences** (190 across 18 trip situations, written in advance, offline). A sentence unlocks
  once all its deck words are started; each has its own FSRS schedule and cycles through the
  ticked exercises: *Read & understand* (Japanese + audio → meaning, self-graded), *Fill the gap*
  (type the missing word; a miss flags that word as weak), *Build the sentence* (English → tap
  Japanese chunks in order), *Say it aloud* (English → say it, compare, self-graded). New
  sentences per day and session size are settings.
- **Conversations** (17 scripted scenes: hotel check-in, ramen, ski rental, lift passes, chairlift
  small talk, izakaya, rental car, petrol station, directions, pharmacy, onsen visit, konbini
  till, onsen etiquette, ryokan arrival, ski lesson, stuck in the snow, Otaru sightseeing). Their lines are
  read aloud (text can be hidden for listening practice); on your turns you see what you want
  to say, say it aloud, compare with the model and rate Got it / Close / Missed. Each scene is
  scheduled from your score, and variants change details (nights, dishes, prices, country).
- No AI chat partner (decided: offline, scripted practice only).

## Build phases
- **Phase 1 (done):** everything in the table above. 21 unit tests plus a phone-emulated walkthrough.
- **Phase 2 ideas:**
  - Example sentences per word (deck JSON `ex` field).
  - Mnemonics for "tricky" (leech) words.
  - Kanji ↔ reading drill.
  - Multiple-choice mode using look-alike distractors.
  - Import Anki/CSV files.
  - Interval preview on the grade buttons.
- **Phase 3 ideas:** optional cloud sync between phone and PC, AI-generated example sentences,
  and phrase/grammar patterns for the trip.
