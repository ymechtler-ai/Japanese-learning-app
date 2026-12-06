# Tango: Japanese vocab trainer

A phone app (installable web app) for practising Japanese vocabulary before a trip to Japan.
It spends your time on the words you don't know or keep getting wrong, instead of the ones you
already know.

- 22 starter decks (535 words): greetings, numbers, time, food, restaurants, trains,
  directions, shopping, hotel, emergencies, verbs, adjectives, skiing, snow & winter weather,
  driving, Hokkaido, convenience store, onsen, ryokan, ski school & safety, car trouble,
  sightseeing
- 190 situation sentences (read, fill the gap, build, say) and 17 role-play conversations
- Hiragana above every kanji
- Japanese → English, English → Japanese, and listening practice
- Type your answers (kana or romaji) or flip and grade yourself
- Sort a deck into "know it / shaky / new" to skip words you already know
- "Drill weak words" mode and a list of the words you struggle with
- Trip countdown that paces reviews so everything is fresh before you fly
- Add your own words one at a time or paste a whole list
- Works offline. Progress stays on your phone and is never reset by updates.

## Install on Android
1. Open the app's URL in Chrome.
2. Menu (⋮) → **Add to Home screen** / **Install app**.
3. For listening practice: Android Settings → Text-to-speech → Google → install Japanese voice data.

## Develop
```bash
npm install
npm run dev     # open the printed Network URL on your phone (same Wi-Fi)
npm test
npm run build
```

## Adding words from the computer
Edit the deck files in `src/content/decks/` (or ask Claude to) and push to `main`. The phone
shows an **Update** banner and merges the new words into your existing progress. Read the
rules in [CLAUDE.md](CLAUDE.md) first. The most important one: never change a word's `id`.
