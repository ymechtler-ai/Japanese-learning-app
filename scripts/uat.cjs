/**
 * User acceptance test: drives the built app in an emulated Android phone (Pixel 7) and checks
 * every key requirement (see docs/PLAN.md), reading the app's IndexedDB to verify scheduling.
 *
 *   npm run build && npx vite preview --port 4173 &
 *   node scripts/uat.cjs [screenshot-dir]
 *
 * Needs Playwright with Chromium (pre-installed in Claude Code cloud sessions; elsewhere
 * `npm i -D playwright && npx playwright install chromium`). Exits non-zero on any failure.
 */
const { chromium, devices } = require('playwright');
const fs = require('fs');
const URL = process.env.UAT_URL ?? 'http://localhost:4173/';
const SHOTS = process.argv[2] ?? require('os').tmpdir();
const results = [];
const check = (req, name, ok, detail = '') => results.push({ req, name, ok: !!ok, detail: String(detail) });
let browser;

async function fresh(opts = {}) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true, ...opts });
  await ctx.addInitScript(() => {
    window.__spoken = [];
    const o = speechSynthesis.speak.bind(speechSynthesis);
    speechSynthesis.speak = (u) => { window.__spoken.push(u.text); try { o(u); } catch {} };
  });
  const p = await ctx.newPage();
  p.__errors = [];
  p.on('pageerror', (e) => p.__errors.push(e.message));
  p.on('dialog', (d) => d.accept(p.__promptAnswer ?? undefined));
  await p.goto(URL);
  await p.locator('.tabbar').waitFor();
  return { ctx, p };
}
const tab = (p, name) => p.locator('.tabbar').getByText(name).click();
const db = (p, store) => p.evaluate((s) => new Promise((res) => { const r = indexedDB.open('tango'); r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result); }; }), store);
const dbPut = (p, store, rows) => p.evaluate(([s, rows]) => new Promise((res) => { const r = indexedDB.open('tango'); r.onsuccess = () => { const t = r.result.transaction(s, 'readwrite'); for (const x of rows) t.objectStore(s).put(x); t.oncomplete = res; }; }), [store, rows]);
const settingsSet = async (p, patch) => {
  const kv = await db(p, 'kv'); const cur = kv.find((k) => k.key === 'settings')?.value ?? {};
  await dbPut(p, 'kv', [{ key: 'settings', value: { ...cur, ...patch } }]);
  await p.reload(); await p.locator('.tabbar').waitFor();
};
const waitCard = (p) => p.locator('button:has-text("Show answer"), input[placeholder^="Type"], h1:has-text("Session done")').first().waitFor();
const state = async (p) => {
  await waitCard(p);
  if (await p.getByText('Session done').isVisible()) return 'done';
  if (await p.getByRole('button', { name: 'Show answer' }).isVisible()) return 'self';
  return (await p.getByPlaceholder(/Type in Japanese/).isVisible()) ? 'typeJp' : 'typeEn';
};
// answer the current card: self -> grade button; typed -> "I don't know" or given text
async function answer(p, { grade = 'Got it', text } = {}) {
  const s = await state(p);
  if (s === 'done') return 'done';
  if (s === 'self') { await p.getByRole('button', { name: 'Show answer' }).click(); await p.getByRole('button', { name: grade }).click(); return s; }
  if (text) { await p.locator('.answer-form input').fill(text); await p.getByRole('button', { name: 'Check' }).click(); }
  else await p.getByRole('button', { name: "I don't know" }).click();
  await p.getByRole('button', { name: 'Next' }).click();
  return s;
}
async function finishSession(p, opts) { for (let i = 0; i < 200; i++) if ((await answer(p, opts)) === 'done') break; await p.getByRole('button', { name: 'Done' }).click(); }
const card = async (p) => (await p.locator('.big-card .prompt').innerText()).replace(/\s+/g, ' ').trim();

(async () => {
  browser = await chromium.launch();

  // ---------- R1: installable, offline ----------
  {
    const { ctx, p } = await fresh();
    const man = await (await p.request.get(URL + 'manifest.webmanifest')).json();
    check('R1', 'manifest: standalone, start_url, 192/512/maskable icons', man.display === 'standalone' && man.start_url && man.icons.length === 3 && man.icons.some((i) => i.purpose === 'maskable'), JSON.stringify(man.icons.map((i) => i.src)));
    for (const i of man.icons) { const r = await p.request.get(URL + i.src); check('R1', `icon served: ${i.src}`, r.ok()); }
    await p.waitForTimeout(2500); await p.reload(); await p.locator('.tabbar').waitFor();
    await ctx.setOffline(true);
    await p.reload();
    check('R1', 'loads and works offline', await p.locator('.tabbar').waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    await tab(p, 'Words');
    check('R1', 'offline: word list available', (await p.locator('.word-list li').count()) > 300);
    await ctx.close();
  }

  // ---------- R6 + R2: decks, first session, memory ----------
  {
    const { ctx, p } = await fresh();
    await tab(p, 'Decks');
    check('R6', '16 starter decks listed', (await p.locator('.card.deck').filter({ hasText: 'words ·' }).count()) >= 16, await p.locator('.card.deck b').allInnerTexts());
    await tab(p, 'Study');
    const startLabel = await p.getByRole('button', { name: /Start review/ }).innerText();
    check('R2', 'first session: 7 new words, Japanese -> English only (Balanced)', /7 cards/.test(startLabel), startLabel);
    await p.getByRole('button', { name: /Start review/ }).click();
    const seen = [];
    let missedPrompt = null;
    for (let i = 0; i < 200; i++) {
      const s = await state(p); if (s === 'done') break;
      const c = await card(p);
      seen.push(`${s}:${c}`);
      if (i === 0) missedPrompt = c;
      await answer(p, { grade: c === missedPrompt ? 'Forgot' : 'Got it' });
    }
    const summary = await p.locator('.summary').innerText();
    const retries = seen.filter((x) => x.endsWith(':' + missedPrompt)).length - 1;
    check('R2', 'a missed new word is retried (at most twice, never back to back) and listed in the summary', /Words you missed/.test(summary) && retries >= 1 && retries <= 2, `${seen.length} answers, ${retries} retries`);
    check('R2', 'no English -> Japanese cards for brand-new words', seen.every((x) => x.startsWith('self:')), seen.join(' | '));
    let adj = 0; for (let i = 1; i < seen.length; i++) if (seen[i] === seen[i - 1]) adj++;
    check('R2', 'no card shown twice in a row', adj === 0, adj);
    await p.getByRole('button', { name: 'Done' }).click();
    const cards = await db(p, 'cards'); const logs = await db(p, 'logs');
    check('R2', 'progress saved per word and direction', cards.length === 7 && logs.length === seen.length, `${cards.length} cards, ${logs.length} logs`);
    await p.reload(); await p.locator('.tabbar').waitFor();
    check('R2', 'progress survives reload', (await db(p, 'cards')).length === 7);
    const home = await p.locator('.card').first().innerText();
    check('R2', 'home shows studied today', /7\s*studied today/.test(home), home.replace(/\n/g, ' '));
    // weak drill picks the missed ones
    const drill = p.getByRole('button', { name: /Drill \d+ weak/ });
    check('R2', 'weak-words drill offered after misses', await drill.isVisible(), await p.locator('.card', { hasText: 'Drill weak words' }).innerText());
    // stats
    await tab(p, 'Progress');
    const stats = await p.locator('.screen').innerText();
    check('R2', 'progress screen shows struggling words and activity', /Words you struggle with/.test(stats) && !/Nothing yet/.test(stats), '');
    await p.screenshot({ path: `${SHOTS}/uat-stats.png`, fullPage: true });
    // nothing due and today's new words used up -> learn more
    await settingsSet(p, { newPerDay: 7 });
    await tab(p, 'Study');
    const allCards = await db(p, 'cards');
    await dbPut(p, 'cards', allCards.map((c) => ({ ...c, due: Date.now() + 86400000 * 3, fsrs: { ...c.fsrs, due: new Date(Date.now() + 86400000 * 3) } })));
    await p.reload(); await p.locator('.tabbar').waitFor();
    const more = p.getByRole('button', { name: /Learn \d+ more new words/ });
    check('R2', '"Learn more" offered when nothing is due', (await p.getByText('Nothing due right now').isVisible()) && (await more.isVisible()));
    check('R2', 'no page errors', p.__errors.length === 0, p.__errors.join('; '));
    await ctx.close();
  }

  // ---------- R3: sort (triage) ----------
  {
    const { ctx, p } = await fresh();
    await tab(p, 'Decks');
    const deck = p.locator('.card.deck').filter({ hasText: 'Food & Drink' });
    await deck.getByRole('button', { name: /Sort/ }).click();
    const order = [];
    for (const c of ['Know it', 'Know it', 'Shaky', 'Shaky', 'New to me']) { order.push(await card(p)); await p.getByRole('button', { name: c }).click(); }
    await p.getByRole('button', { name: 'Stop sorting' }).click();
    const cards = await db(p, 'cards'); const words = await db(p, 'words');
    const days = (c) => (c.due - Date.now()) / 86400000;
    const byWord = {}; for (const c of cards) (byWord[c.wordId] ??= []).push(c);
    const ids = Object.keys(byWord);
    const groups = Object.values(byWord).map((cs) => cs.map((c) => days(c)));
    const knownGroups = groups.filter((g) => g.every((d) => d >= 4));
    const shakyGroups = groups.filter((g) => g.every((d) => d >= 0.9 && d <= 3.5));
    check('R3', '"Know it": both directions first due in ~a week', knownGroups.length === 2, JSON.stringify(groups.map((g) => g.map((d) => d.toFixed(1)))));
    check('R3', '"Shaky": back in 2-3 days, spread out, and treated as hard until reviewed', shakyGroups.length === 2 && cards.filter((c) => c.shaky === 1).length === 4, JSON.stringify(groups.map((g) => g.map((d) => d.toFixed(1)))));
    check('R3', '"New to me": no cards, left for normal study', ids.length === 4 && words.filter((w) => w.triaged).length === 5);
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Start review/ }).click();
    const sessionWords = [];
    for (let i = 0; i < 200; i++) { const s = await state(p); if (s === 'done') break; sessionWords.push(await card(p)); await answer(p); }
    const sortedKnown = order.slice(0, 4).map((t) => t.replace(/\s/g, ''));
    check('R3', 'sorted words do not appear in today\'s session', !sessionWords.some((t) => sortedKnown.includes(t.replace(/\s/g, ''))), sessionWords.slice(0, 5).join(' | '));
    check('R3', 'sorted words do not use up the new-word allowance', (await db(p, 'cards')).length - 8 === 7, (await db(p, 'cards')).length);
    await ctx.close();
  }

  // ---------- R4: furigana ----------
  {
    const { ctx, p } = await fresh();
    const rtVis = () => p.locator('.prompt rt').first().evaluate((e) => getComputedStyle(e).visibility).catch(() => 'none');
    const toKanjiCard = async () => { for (let i = 0; i < 25; i++) { if ((await state(p)) === 'self' && (await rtVis()) !== 'none') return; await answer(p); } };
    for (const mode of ['always', 'tap', 'never']) {
      await settingsSet(p, { furigana: mode, directions: { recognition: true, recall: false, listening: false } });
      await tab(p, 'Study');
      await p.getByRole('button', { name: /Start review|Learn/ }).first().click();
      await toKanjiCard();
      const v = await rtVis();
      if (mode === 'always') check('R4', 'furigana: always shows hiragana above kanji', v === 'visible', v);
      if (mode === 'tap') {
        await p.locator('.prompt .jp').click();
        const after = await rtVis();
        await answer(p); await toKanjiCard();
        const next = await rtVis();
        check('R4', 'furigana: tap mode hidden, tap reveals, resets on next card', v === 'hidden' && after === 'visible' && next === 'hidden', `${v} -> ${after} -> next ${next}`);
      }
      if (mode === 'never') {
        await p.getByRole('button', { name: 'Show answer' }).click();
        const reading = await p.locator('.answer .reading').isVisible();
        check('R4', 'furigana: never hides it, reading shown with the answer', v === 'hidden' && reading, `${v}, reading ${reading}`);
        await p.getByRole('button', { name: 'Got it' }).click();
      }
      await p.getByRole('button', { name: 'End session' }).click();
    }
    await ctx.close();
  }

  // ---------- R5: answer modes ----------
  {
    const { ctx, p } = await fresh();
    await settingsSet(p, { directions: { recognition: true, recall: true, listening: true }, answerMode: { recognition: 'type', recall: 'type', listening: 'type' }, newPerDay: 15 });
    // words you already know, due now: 10 for Japanese -> English, 10 for English -> Japanese
    const words = await db(p, 'words');
    {
      const t = Date.now();
      const known = (id, dir) => ({ id: `${id}|${dir}`, wordId: id, dir, fsrs: { due: new Date(t - 1000), stability: 200, difficulty: 5, elapsed_days: 10, scheduled_days: 10, learning_steps: 0, reps: 3, lapses: 0, state: 2, last_review: new Date(t - 10 * 864e5) }, due: t - 1000, introducedAt: t - 30 * 864e5, lastCorrect: 1 });
      const pick = words.filter((w) => w.deck === 'essentials' || w.deck === 'food').slice(0, 20);
      await dbPut(p, 'cards', [...pick.slice(0, 10).map((w) => known(w.id, 'recognition')), ...pick.slice(10).map((w) => known(w.id, 'recall'))]);
      await p.reload(); await p.locator('.tabbar').waitFor();
    }
    const byPrompt = (en) => words.find((w) => w.en.join(' · ') === en);
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Start review/ }).click();
    let jpRight = 0, jpTried = 0, enRight = 0, enTried = 0, listenTyped = 0, synonymHint = false, override = false;
    for (let i = 0; i < 120; i++) {
      const s = await state(p); if (s === 'done') break;
      const prompt = await card(p);
      if (s === 'typeJp') {
        const en = (await p.locator('.big-card .en-prompt').innerText()).trim();
        const w = words.find((x) => x.en.join(' · ') === en);
        if (w) {
          const { toRomaji } = require('wanakana');
          const reading = w.jp.replace(/\{([^|}]+)\|([^}]+)\}/g, '$2').replace(/[〜~]/g, '');
          const variants = [toRomaji(reading), reading, require('wanakana').toKatakana(reading)];
          const typed = variants[jpTried % 3];
          await p.locator('.answer-form input').fill(typed);
          await p.getByRole('button', { name: 'Check' }).click();
          jpTried++;
          if (await p.getByText('✓ Correct').isVisible()) jpRight++; else results.push({ req: 'R5', name: `typed JP rejected: ${prompt} <- ${typed}`, ok: false, detail: '' });
          await p.getByRole('button', { name: 'Next' }).click();
          continue;
        }
      }
      if (s === 'typeEn') {
        const isListen = await p.locator('.card-tags .pill').filter({ hasText: /^👂 Listen$/ }).isVisible();
        if (isListen) listenTyped++;
        // look up the meaning via the database by the shown Japanese (without the furigana)
        const shown = await p.locator('.big-card .prompt .jp').first().evaluate((el) => { const c = el.cloneNode(true); c.querySelectorAll('rt').forEach((r) => r.remove()); return c.textContent.replace(/\s/g, ''); }).catch(() => '');
        const w = words.find((x) => x.jp.replace(/\{([^|}]+)\|[^}]+\}/g, '$1') === shown);
        const meaning = w ? w.en[0] : 'zzz';
        // introduce a small typo on longer words
        const typed = meaning.length > 6 ? meaning.slice(0, -2) + meaning.slice(-1) : meaning.toUpperCase();
        await p.locator('.answer-form input').fill(isListen ? 'zzz' : typed);
        await p.getByRole('button', { name: 'Check' }).click();
        if (!isListen) { enTried++; if (await p.getByText('✓ Correct').isVisible()) enRight++; }
        if (isListen && !override) {
          await p.getByRole('button', { name: 'I was right' }).click(); override = true;
          const last = (await db(p, 'logs')).sort((a, b) => b.at - a.at)[0];
          check('R5', '"I was right" counts the answer as correct', last.correct === 1);
          continue;
        }
        await p.getByRole('button', { name: 'Next' }).click();
        continue;
      }
      await answer(p);
    }
    check('R5', 'typed Japanese accepted as romaji, hiragana or katakana', jpTried >= 6 && jpRight === jpTried, `${jpRight}/${jpTried}`);
    check('R5', 'typed English tolerates case and small typos', enTried >= 6 && enRight === enTried, `${enRight}/${enTried}`);
    check('R5', 'listening cards appear and play audio', listenTyped > 0 && (await p.evaluate(() => window.__spoken.length)) > 0, `${listenTyped} listening cards`);
    await p.getByRole('button', { name: 'Done' }).click().catch(() => {});
    // synonym: ask for 朝食 (breakfast formal), type asagohan
    const target = words.find((w) => w.id === 'hotel-009');
    await dbPut(p, 'cards', [{ id: 'hotel-009|recall', wordId: 'hotel-009', dir: 'recall', fsrs: { due: new Date(Date.now() - 1000), stability: 3, difficulty: 5, elapsed_days: 3, scheduled_days: 3, learning_steps: 0, reps: 2, lapses: 0, state: 2, last_review: new Date(Date.now() - 3 * 86400000) }, due: Date.now() - 1000, introducedAt: Date.now() - 4 * 86400000, lastCorrect: 1 }]);
    await settingsSet(p, { sessionSize: 5, newPerDay: 0, disabledDecks: [] });
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Start review/ }).click();
    for (let i = 0; i < 30; i++) {
      const s = await state(p); if (s === 'done') break;
      if (s === 'typeJp' && (await card(p)).startsWith(target.en[0])) {
        await p.locator('.answer-form input').fill('asagohan');
        await p.getByRole('button', { name: 'Check' }).click();
        synonymHint = await p.locator('.hint').isVisible();
        await p.locator('.answer-form input').fill('choushoku');
        await p.getByRole('button', { name: 'Check' }).click();
        check('R5', 'typing a synonym (朝ご飯 for 朝食) asks to try again, then accepts the right word', synonymHint && (await p.getByText('✓ Correct').isVisible()));
        await p.getByRole('button', { name: 'Next' }).click();
        continue;
      }
      await answer(p);
    }
    check('R5', 'no page errors', p.__errors.length === 0, p.__errors.join('; '));
    await ctx.close();
  }

  // ---------- Audio: Japanese -> English is read aloud when shown ----------
  {
    const { ctx, p } = await fresh();
    await settingsSet(p, { directions: { recognition: true, recall: false, listening: false } });
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Start review/ }).click();
    await p.getByRole('button', { name: 'Show answer' }).waitFor(); await p.waitForTimeout(300);
    const onShow = await p.evaluate(() => window.__spoken.length);
    await p.getByRole('button', { name: 'Show answer' }).click(); await p.waitForTimeout(300);
    const afterReveal = await p.evaluate(() => window.__spoken.length);
    check('Audio', 'JP -> EN card is read aloud when it appears (once, not again on reveal)', onShow === 1 && afterReveal === 1, `${onShow} then ${afterReveal}`);
    await p.getByRole('button', { name: 'Got it' }).click();
    await p.getByRole('button', { name: 'Read aloud' }).click(); await p.waitForTimeout(200);
    check('Audio', 'replay button on the JP -> EN card', (await p.evaluate(() => window.__spoken.length)) === 3);
    await p.getByRole('button', { name: 'End session' }).click();
    await settingsSet(p, { readAloudOnShow: false });
    await p.evaluate(() => (window.__spoken = []));
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Start review/ }).click();
    await p.getByRole('button', { name: 'Show answer' }).waitFor(); await p.waitForTimeout(300);
    const silent = await p.evaluate(() => window.__spoken.length);
    await p.getByRole('button', { name: 'Show answer' }).click(); await p.waitForTimeout(300);
    check('Audio', 'setting off: silent until the answer is shown', silent === 0 && (await p.evaluate(() => window.__spoken.length)) === 1);
    await ctx.close();
  }

  // ---------- Sentences: all four exercises ----------
  {
    const { ctx, p } = await fresh();
    const path = require('path');
    const dir = path.join(__dirname, '..', 'src', 'content', 'sentences');
    const sentences = fs.readdirSync(dir).flatMap((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).sentences);
    const plainEn = (en) => en.replace(/\[([^\]]*)\]/g, '$1');
    const plain = (m) => m.replace(/\{([^|}]+)\|[^}]+\}/g, '$1');
    const reading = (m) => m.replace(/\{([^|}]+)\|([^}]+)\}/g, '$2');
    // every word started (so every sentence is unlocked); 駅 also has an English -> Japanese card
    const words = await db(p, 'words');
    const now = Date.now();
    const mk = (id, dir) => ({ id: `${id}|${dir}`, wordId: id, dir, fsrs: { due: new Date(now + 9e8), stability: 10, difficulty: 5, elapsed_days: 1, scheduled_days: 10, learning_steps: 0, reps: 2, lapses: 0, state: 2, last_review: new Date(now - 864e5) }, due: now + 9e8, introducedAt: now - 5 * 864e5, lastCorrect: 1 });
    await dbPut(p, 'cards', [...words.map((w) => mk(w.id, 'recognition')), mk('transport-001', 'recall')]);
    // three sentences already met 1, 2 and 3 times -> fill the gap, build, say; plus new ones -> read
    const seeded = { 'directions-s01': 1, 'slopes-s02': 2, 'hotel-s03': 3 };
    await dbPut(p, 'practice', Object.entries(seeded).map(([id, reps]) => ({ id: `s:${id}`, kind: 'sentence', fsrs: { due: new Date(now - 1000), stability: 2, difficulty: 5, elapsed_days: 2, scheduled_days: 2, learning_steps: 0, reps, lapses: 0, state: 2, last_review: new Date(now - 2 * 864e5) }, due: now - 1000, introducedAt: now - 5 * 864e5, lastCorrect: 1 })));
    await settingsSet(p, { newSentencesPerDay: 2 });
    await tab(p, 'Study');
    const btn = p.getByRole('button', { name: /Practise sentences/ });
    check('Sentences', 'home offers due + new sentences', /3 due, 2 new/.test(await btn.innerText()), await btn.innerText());
    await btn.click();
    const seen = {}; let gapMissed = false;
    for (let i = 0; i < 20; i++) {
      await p.locator('h1:has-text("Sentences done"), .sentence-card').first().waitFor();
      if (await p.getByText('Sentences done').isVisible()) break;
      const counter = await p.locator('.review-top .small').innerText();
      const ex = await p.locator('.sentence-card .pill').last().innerText();
      seen[ex] = (seen[ex] ?? 0) + 1;
      if (ex === 'Read & understand') {
        await p.getByRole('button', { name: 'Show meaning' }).click();
        const shown = await p.locator('.answer .meaning').innerText();
        check('Sentences', 'read & understand: shows the meaning and the words used', sentences.some((x) => plainEn(x.en) === shown) && (await p.locator('.answer .related').isVisible()), shown);
        await p.getByRole('button', { name: 'Got it' }).click();
      } else if (ex === 'Say it aloud') {
        const en = await p.locator('.sentence-card .en-prompt').innerText();
        await p.getByRole('button', { name: 'Compare' }).click();
        const s = sentences.find((x) => plainEn(x.en) === en);
        const jp = (await p.locator('.answer .jp-sentence').evaluate((el) => { const c = el.cloneNode(true); c.querySelectorAll('rt').forEach((r) => r.remove()); return c.textContent; })).replace(/\s/g, '');
        check('Sentences', 'say it aloud: English prompt, then the Japanese to compare', s && jp === plain(s.parts.join('')), `${en} -> ${jp}`);
        await p.getByRole('button', { name: 'Got it' }).click();
      } else if (ex === 'Fill the gap') {
        const en = (await p.locator('.sentence-card .en-sentence').innerText()).trim();
        const s = sentences.find((x) => plainEn(x.en) === en);
        const romaji = require('wanakana').toRomaji(reading(s.gap));
        await p.locator('.answer-form input').fill(romaji);
        const blank = await p.locator('.gap-blank').innerText();
        await p.getByRole('button', { name: 'Check' }).click();
        check('Sentences', 'fill the gap: romaji answer previewed and accepted', (await p.getByText('✓ Correct').isVisible()) && blank === reading(s.gap), `${romaji} -> ${blank}`);
        await p.getByRole('button', { name: 'Next' }).click();
      } else if (ex === 'Build the sentence') {
        const en = await p.locator('.sentence-card .en-prompt').innerText();
        const s = sentences.find((x) => plainEn(x.en) === en);
        const strip = (t) => t.replace(/[。！？!?]+$/, '');
        for (const part of s.parts) {
          const tiles = p.locator('.build-pool button.tile');
          const texts = await tiles.evaluateAll((els) => els.map((el) => { const c = el.cloneNode(true); c.querySelectorAll('rt').forEach((r) => r.remove()); return c.textContent; }));
          await tiles.nth(texts.indexOf(plain(strip(part)))).click();
        }
        await p.getByRole('button', { name: 'Check' }).click();
        check('Sentences', 'build the sentence: tapping tiles in order is accepted', await p.getByText('✓ Correct').isVisible(), en);
        await p.getByRole('button', { name: 'Next' }).click();
      }
      await p.waitForFunction((c) => { const el = document.querySelector('.review-top .small'); return !el || el.textContent !== c; }, counter);
    }
    check('Sentences', 'all four exercise types came up', Object.keys(seen).length === 4, JSON.stringify(seen));
    await p.getByRole('button', { name: 'Done' }).click();
    const practice = await db(p, 'practice'); const plogs = await db(p, 'practiceLogs');
    check('Sentences', 'progress saved per sentence', practice.length === 5 && plogs.length === 5 && practice.every((c) => c.due > now), `${practice.length} cards, ${plogs.length} logs`);
    await tab(p, 'Study');
    const more = p.getByRole('button', { name: /Learn 5 more sentences/ });
    check('Sentences', 'caught up: offers more sentences beyond the daily limit', (await p.getByText('All caught up with sentences').isVisible()) && (await more.isVisible()));
    // a missed gap flags that word's English -> Japanese card as weak
    await dbPut(p, 'practice', [{ ...practice.find((c) => c.id === 's:directions-s01'), due: now - 1000, fsrs: { ...practice.find((c) => c.id === 's:directions-s01').fsrs, reps: 1, due: new Date(now - 1000) } }]);
    await settingsSet(p, { newSentencesPerDay: 0, sentenceExercises: { read: false, gap: true, build: false, say: false } });
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Practise sentences/ }).click();
    await p.getByRole('button', { name: "I don't know" }).click();
    await p.getByRole('button', { name: 'Next' }).click();
    await p.waitForTimeout(300);
    const eki = (await db(p, 'cards')).find((c) => c.id === 'transport-001|recall');
    check('Sentences', 'missing a gap marks that word as weak in your vocab', eki.lastCorrect === 0);
    check('Sentences', 'no page errors', p.__errors.length === 0, p.__errors.join('; '));
    await ctx.close();
  }

  // ---------- Conversations ----------
  {
    const { ctx, p } = await fresh();
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Open conversations/ }).click();
    const scenes = await p.locator('.card.scene').count();
    check('Conversations', 'scene list shows every scene', scenes >= 10, scenes);
    await p.locator('.card.scene', { hasText: 'Checking in at the hotel' }).getByRole('button', { name: 'Practise' }).click();
    await p.getByRole('button', { name: 'Start' }).click();
    let mine = 0, theirs = 0;
    for (let i = 0; i < 40; i++) {
      if (await p.getByText('Scene complete').isVisible()) break;
      if (await p.getByRole('button', { name: 'Continue' }).isVisible()) { theirs++; await p.getByRole('button', { name: 'Continue' }).click(); continue; }
      if (await p.getByRole('button', { name: 'Compare' }).isVisible()) {
        await p.getByRole('button', { name: 'Compare' }).click();
        if (mine === 0) check('Conversations', 'your turn: English prompt, then the model line to compare', await p.locator('.bubble.you .you-model').last().isVisible());
        mine++;
        await p.getByRole('button', { name: mine === 2 ? 'Close' : 'Got it' }).click();
        continue;
      }
      await p.waitForTimeout(100);
    }
    const spoken = await p.evaluate(() => window.__spoken.length);
    check('Conversations', 'scene plays through: their lines read aloud, your lines compared', (await p.getByText('Scene complete').isVisible()) && mine === 5 && theirs === 5 && spoken >= 5, `${mine} yours, ${theirs} theirs, ${spoken} spoken`);
    check('Conversations', 'no [[placeholders]] left in the scene', !(await p.locator('.chat').innerText()).includes('[['));
    await p.waitForTimeout(300);
    const card = (await db(p, 'practice')).find((c) => c.id === 'c:hotel-checkin');
    const log = (await db(p, 'practiceLogs')).find((l) => l.cardId === 'c:hotel-checkin');
    check('Conversations', 'result saved and scheduled (4.5 of 5 = Good)', card && card.due > Date.now() && log.score[0] === 4.5 && log.rating === 3, JSON.stringify(log?.score));
    await p.getByRole('button', { name: 'Done' }).click();
    check('Conversations', 'scene shows its next practice date', /In \d+ days|Tomorrow/.test(await p.locator('.card.scene', { hasText: 'Checking in at the hotel' }).innerText()));
    // listening mode: their text hidden until tapped
    await p.getByRole('button', { name: 'Back' }).click();
    await settingsSet(p, { showTheirText: false });
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Open conversations/ }).click();
    await p.locator('.card.scene', { hasText: 'Ordering at a ramen shop' }).getByRole('button', { name: 'Practise' }).click();
    await p.getByRole('button', { name: 'Start' }).click();
    const hidden = await p.getByText('Listen…').isVisible();
    await p.getByRole('button', { name: 'Show text' }).click();
    check('Conversations', 'listen-only setting hides their words until "Show text"', hidden && (await p.locator('.bubble.them .jp').isVisible()));
    check('Conversations', 'no page errors', p.__errors.length === 0, p.__errors.join('; '));
    await ctx.close();
  }

  // ---------- Full-length sessions ----------
  {
    const { ctx, p } = await fresh();
    const t = Date.now();
    const ws = (await db(p, 'words')).filter((w) => w.deck === 'food' || w.deck === 'verbs').slice(0, 40);
    const mk = (w, due, extra = {}) => ({ id: `${w.id}|recognition`, wordId: w.id, dir: 'recognition', fsrs: { due: new Date(due), stability: 200, difficulty: 5, elapsed_days: 10, scheduled_days: 10, learning_steps: 0, reps: 3, lapses: 0, state: 2, last_review: new Date(t - 2 * 864e5) }, due, introducedAt: t - 30 * 864e5, lastCorrect: 1, ...extra });
    const due3 = ws.slice(0, 3).map((w) => mk(w, t - 3_600_000));
    const later = ws.slice(3, 30).map((w, i) => mk(w, t + (i + 1) * 864e5));
    const problems = ws.slice(30, 36).map((w) => mk(w, t + 5 * 864e5, { lastCorrect: 0 }));
    await dbPut(p, 'cards', [...due3, ...later, ...problems]);
    await settingsSet(p, { newPerDay: 0 });
    await tab(p, 'Study');
    const btn = await p.getByRole('button', { name: /Start review/ }).innerText();
    const note = await p.locator('.card').first().innerText();
    check('Fill', 'with only 3 due, the session is topped up to 20', /20 cards/.test(btn) && /Topped up with 17 extra practice cards/.test(note), btn);
    await p.getByRole('button', { name: /Start review/ }).click();
    let extras = 0, problemSeen = 0;
    const problemIds = new Set(problems.map((c) => c.wordId));
    const all = await db(p, 'words');
    for (let i = 0; i < 40; i++) {
      const st = await state(p); if (st === 'done') break;
      if (await p.locator('.card-tags .pill', { hasText: 'Extra practice' }).isVisible()) extras++;
      const shown = await p.locator('.big-card .prompt .jp').first().evaluate((el) => { const c = el.cloneNode(true); c.querySelectorAll('rt').forEach((r) => r.remove()); return c.textContent.replace(/\s/g, ''); }).catch(() => '');
      const w = all.find((x) => x.jp.replace(/\{([^|}]+)\|[^}]+\}/g, '$1') === shown);
      if (w && problemIds.has(w.id)) problemSeen++;
      await answer(p);
    }
    check('Fill', 'extra cards are labelled and include all your problem words', extras === 17 && problemSeen === 6, `${extras} labelled, ${problemSeen}/6 problem words`);
    await p.getByRole('button', { name: 'Done' }).click();
    // nothing due at all: an extra practice session is offered
    const now2 = Date.now();
    await dbPut(p, 'cards', (await db(p, 'cards')).map((c) => ({ ...c, due: now2 + 864e5, fsrs: { ...c.fsrs, due: new Date(now2 + 864e5), last_review: new Date(now2 - 864e5) } })));
    await p.reload(); await p.locator('.tabbar').waitFor();
    check('Fill', 'nothing due: offers an Extra practice session', (await p.getByText("Here's some extra practice").isVisible()) && /Extra practice · 20 cards/.test(await p.getByRole('button', { name: /Extra practice/ }).innerText()));
    check('Fill', 'no page errors', p.__errors.length === 0, p.__errors.join('; '));
    await ctx.close();
  }

  // ---------- Listening only ----------
  {
    const { ctx, p } = await fresh();
    const t = Date.now();
    const ws = (await db(p, 'words')).filter((w) => w.deck === 'food').slice(0, 25);
    const mk = (w, dir, due) => ({ id: `${w.id}|${dir}`, wordId: w.id, dir, fsrs: { due: new Date(due), stability: 20, difficulty: 5, elapsed_days: 3, scheduled_days: 10, learning_steps: 0, reps: 3, lapses: 0, state: 2, last_review: new Date(t - 3 * 864e5) }, due, introducedAt: t - 30 * 864e5, lastCorrect: 1 });
    await dbPut(p, 'cards', [...ws.map((w, i) => mk(w, 'recognition', i < 10 ? t - 864e5 : t + 5 * 864e5)), ...ws.slice(0, 4).map((w) => mk(w, 'listening', t - 864e5))]);
    await settingsSet(p, { directions: { recognition: false, recall: false, listening: true } });
    await tab(p, 'Study');
    const note = await p.locator('.card').first().innerText();
    check('Listening', 'listening only: home explains no new words and offers a full session', /Practising words you've already started/.test(note) && /20 cards/.test(note), note.replace(/\n/g, ' '));
    await p.getByRole('button', { name: /Start review/ }).click();
    const started = new Set(ws.map((w) => w.id));
    const before = new Set((await db(p, 'cards')).map((c) => c.wordId));
    for (let i = 0; i < 40; i++) { const st = await state(p); if (st === 'done') break; await answer(p); }
    const cardsAfter = await db(p, 'cards');
    const brandNew = cardsAfter.filter((c) => !before.has(c.wordId));
    check('Listening', 'listening only: only words you had started, all by ear, no brand-new words', brandNew.length === 0 && cardsAfter.filter((c) => c.dir === 'listening').length === 20 && cardsAfter.every((c) => started.has(c.wordId)), `${brandNew.length} brand-new, ${cardsAfter.filter((c) => c.dir === 'listening').length} listening cards`);
    check('Listening', 'no page errors', p.__errors.length === 0, p.__errors.join('; '));
    await ctx.close();
  }

  // ---------- Ignore list ----------
  {
    const { ctx, p } = await fresh();
    await settingsSet(p, { directions: { recognition: true, recall: true, listening: false } });
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Start review/ }).click();
    await waitCard(p);
    const total0 = +(await p.locator('.review-top .small').innerText()).split('/')[1];
    const prompt = await card(p);
    await p.getByRole('button', { name: 'Ignore this word' }).click();
    await p.locator('.undo-bar').waitFor();
    const total1 = +(await p.locator('.review-top .small').innerText()).split('/')[1];
    let ignoredId = (await db(p, 'words')).find((w) => w.suspended)?.id;
    check('Ignore', 'ignoring during review removes the word from the session', ignoredId && total1 === total0 - 1, `${prompt}: ${total0} -> ${total1}`);
    const nextPrompt = await card(p);
    check('Ignore', 'review moves on to another word', nextPrompt !== prompt, nextPrompt);
    await p.locator('.undo-bar').getByRole('button', { name: 'Undo' }).click();
    check('Ignore', 'Undo takes it off the ignore list', !(await db(p, 'words')).some((w) => w.suspended) && !(await p.locator('.undo-bar').isVisible()));
    await p.getByRole('button', { name: 'Ignore this word' }).click();
    await p.waitForTimeout(300);
    ignoredId = (await db(p, 'words')).find((w) => w.suspended)?.id;
    await p.getByRole('button', { name: 'End session' }).click();
    await tab(p, 'Words');
    await p.locator('.chips').getByText(/Ignored/).click();
    const chip = await p.locator('.chips .chip.on').innerText();
    const rows = await p.locator('.word-list li').count();
    check('Ignore', 'Words > Ignored lists the ignored word, with a count', rows === 1 && /\(1\)/.test(chip), `${chip}, ${rows} rows`);
    await p.locator('.word-list li').getByRole('button', { name: 'Un-ignore' }).click();
    await p.waitForTimeout(300);
    check('Ignore', 'Un-ignore from the list puts it back', !(await db(p, 'words')).find((w) => w.id === ignoredId).suspended && (await p.locator('.word-list li').count()) === 0);
    // ignore from the word list, then check reviews skip it
    await p.locator('.chips').getByText('All').click();
    await p.getByPlaceholder(/Search/).fill('こんにちは');
    await p.locator('.word-list li').first().click();
    await p.getByRole('button', { name: /Ignore this word/ }).click();
    await p.locator('.sheet .icon-btn[aria-label=Close]').click();
    await tab(p, 'Study');
    const startBtn = p.getByRole('button', { name: /Start review|Learn/ }).first();
    await startBtn.click();
    let saw = false;
    for (let i = 0; i < 60; i++) { const st = await state(p); if (st === 'done') break; if ((await card(p)).includes('こんにちは')) saw = true; await answer(p); }
    check('Ignore', 'a word ignored from the word list never comes up in reviews', !saw);
    await p.getByRole('button', { name: 'Done' }).click();
    await tab(p, 'Decks');
    check('Ignore', 'deck shows how many words are ignored', /1 ignored/.test(await p.locator('.card.deck').filter({ hasText: 'Greetings & Essentials' }).innerText()));
    check('Ignore', 'no page errors', p.__errors.length === 0, p.__errors.join('; '));
    await ctx.close();
  }

  // ---------- R7: own words ----------
  {
    const { ctx, p } = await fresh();
    await tab(p, 'Words');
    await p.getByRole('button', { name: '+ Add' }).click();
    await p.getByPlaceholder('e.g. 食べる or コーヒー').fill('乗り換え');
    await p.getByPlaceholder(/たべる/).fill('norikae');
    await p.getByPlaceholder(/たべる/).blur();
    await p.getByPlaceholder('e.g. to eat; eat').fill('transfer');
    check('R7', 'duplicate of a starter word is blocked', await p.getByText('You already have this word').isVisible());
    await p.getByPlaceholder('e.g. 食べる or コーヒー').fill('水族館');
    await p.getByPlaceholder(/たべる/).fill('suizokukan'); await p.getByPlaceholder(/たべる/).blur();
    await p.getByPlaceholder('e.g. to eat; eat').fill('aquarium; sea life centre');
    const preview = await p.locator('.preview').innerText();
    check('R7', 'romaji reading converted and furigana previewed', /すいぞくかん/.test(preview), preview.replace(/\n/g, ' '));
    p.__promptAnswer = 'Sightseeing';
    await p.locator('label', { hasText: 'Deck' }).locator('select').selectOption('__new');
    await p.waitForTimeout(400);
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    let words = await db(p, 'words');
    const art = words.find((w) => w.en[0] === 'aquarium');
    check('R7', 'word saved with furigana into a new custom deck', art && art.jp === '{水族館|すいぞくかん}' && art.deck.startsWith('custom-'), JSON.stringify(art));
    // bulk
    await p.getByRole('button', { name: 'Bulk add' }).click();
    await p.locator('.sheet textarea').fill('食べ放題 | たべほうだい | all-you-can-eat | food\nコンセント | | power outlet\n切符 | きっぷ | ticket\n\t\n漢字だけ | | no reading\nジャケット\tjacket\n寿司屋 | sushiya | sushi restaurant');
    await p.waitForTimeout(200);
    const info = await p.locator('.sheet').innerText();
    check('R7', 'bulk add: counts ready / duplicates / problems', /4 ready/.test(info) && /1 already/.test(info) && /1 with problems/.test(info), info.split('\n').filter((l) => /ready|Line/.test(l)).join(' | '));
    await p.getByRole('button', { name: /^Add \d+ words$/ }).click();
    await p.locator('.sheet .icon-btn[aria-label=Close]').click();
    words = await db(p, 'words');
    const tabeho = words.find((w) => w.en[0] === 'all-you-can-eat');
    check('R7', 'bulk add aligns okurigana and keeps tags', tabeho?.jp === '{食|た}べ{放題|ほうだい}' && tabeho?.tags?.[0] === 'food', JSON.stringify(tabeho));
    check('R7', 'bulk add: 2-column Japanese|English and romaji readings', words.some((w) => w.jp === 'ジャケット' && w.en[0] === 'jacket') && words.some((w) => w.jp === '{寿司屋|すしや}'));
    // study the new word, then edit it: progress must stay
    await settingsSet(p, { disabledDecks: words.filter((w) => w.source === 'builtin').map((w) => w.deck).filter((v, i, a) => a.indexOf(v) === i) });
    await tab(p, 'Study');
    await p.getByRole('button', { name: /Start review/ }).click();
    await finishSession(p);
    const cardsBefore = (await db(p, 'cards')).filter((c) => c.wordId === art.id).length;
    await tab(p, 'Words');
    await p.getByPlaceholder(/Search/).fill('aquarium');
    await p.locator('.word-list li').first().click();
    await p.locator('.sheet textarea').fill('Otaru has one');
    await p.getByRole('button', { name: 'Save note' }).click();
    await p.getByRole('button', { name: 'Edit' }).click();
    await p.getByPlaceholder('e.g. to eat; eat').fill('aquarium; sea world');
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    words = await db(p, 'words');
    const art2 = words.find((w) => w.id === art.id);
    check('R7', 'editing keeps the word id, progress and note', art2.en.includes('sea world') && art2.myNote === 'Otaru has one' && (await db(p, 'cards')).filter((c) => c.wordId === art.id).length === cardsBefore && cardsBefore > 0, `${cardsBefore} cards`);
    // suspend
    await p.getByRole('button', { name: /Ignore this word/ }).click();
    check('R7', '"Ignore this word" in the word sheet adds it to the ignore list', (await db(p, 'words')).find((w) => w.id === art.id).suspended === 1 && (await p.getByText('On your ignore list').isVisible()));
    // search variants
    await p.locator('.sheet .icon-btn[aria-label=Close]').click();
    await settingsSet(p, { disabledDecks: [] });
    await tab(p, 'Words');
    for (const q of ['eki', 'えき', 'station', '駅']) {
      await p.getByPlaceholder(/Search/).fill(q);
      check('R7', `search finds 駅 by "${q}"`, (await p.locator('.word-list li').allInnerTexts()).some((t) => t.includes('駅')));
    }
    // delete
    await p.getByPlaceholder(/Search/).fill('ジャケット');
    await p.locator('.word-list li').first().click();
    await p.getByRole('button', { name: 'Delete' }).click();
    await p.locator('.sheet').waitFor({ state: 'detached' });
    check('R7', 'delete removes your own word and closes the sheet', !(await db(p, 'words')).some((w) => w.en[0] === 'jacket'));
    // starter words can't be deleted, only paused
    await p.getByPlaceholder(/Search/).fill('station');
    await p.locator('.word-list li').first().click();
    check('R7', 'starter words: no delete/edit, can pause', !(await p.getByRole('button', { name: 'Delete' }).isVisible()) && (await p.getByRole('button', { name: /Ignore this word/ }).isVisible()));
    check('R7', 'no page errors', p.__errors.length === 0, p.__errors.join('; '));
    await ctx.close();
  }

  // ---------- Settings, trip, backup ----------
  {
    const { ctx, p } = await fresh();
    await tab(p, 'Settings');
    const trip = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    await p.locator('input[type=date]').fill(trip);
    await p.waitForTimeout(300);
    await tab(p, 'Study');
    check('Trip', 'countdown shows days until the trip', /3[01] days until Japan/.test(await p.locator('.hero').innerText()), await p.locator('.hero').innerText());
    // session size
    {
      const t = Date.now();
      const ws = (await db(p, 'words')).slice(0, 30);
      await dbPut(p, 'cards', ws.map((w) => ({ id: `${w.id}|recognition`, wordId: w.id, dir: 'recognition', fsrs: { due: new Date(t - 1000), stability: 200, difficulty: 5, elapsed_days: 10, scheduled_days: 10, learning_steps: 0, reps: 3, lapses: 0, state: 2, last_review: new Date(t - 10 * 864e5) }, due: t - 1000, introducedAt: t - 30 * 864e5, lastCorrect: 1 })));
    }
    await settingsSet(p, { sessionSize: 10, newPerDay: 15 });
    await tab(p, 'Study');
    check('Settings', 'session size setting applies', /10 cards/.test(await p.getByRole('button', { name: /Start review/ }).innerText()));
    await p.getByRole('button', { name: /Start review/ }).click();
    await finishSession(p, { grade: 'Got it' });
    // last direction cannot be unticked
    await tab(p, 'Settings');
    await p.locator('.setting-row label.check', { hasText: 'Japanese → English' }).locator('input').click(); await p.waitForTimeout(300);
    check('Settings', 'cannot untick the last practice direction', (await p.locator('.setting-row label.check', { hasText: 'English → Japanese' }).locator('input').isDisabled()) && (await p.locator('.setting-row input:checked').count()) === 1);
    await p.locator('.setting-row label.check', { hasText: 'Japanese → English' }).locator('input').click(); await p.waitForTimeout(300);
    // backup -> reset -> restore
    const before = { cards: (await db(p, 'cards')).length, logs: (await db(p, 'logs')).length };
    const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Back up progress' }).click()]);
    const file = `${SHOTS}/backup.json`; await dl.saveAs(file);
    const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
    check('Backup', 'backup file contains progress (incl. sentences & conversations)', backup.format === 'tango-backup' && backup.version === 2 && backup.cards.length === before.cards && Array.isArray(backup.practice), `${backup.cards.length} cards`);
    await p.getByRole('button', { name: 'Reset all progress' }).click();
    await p.waitForTimeout(500);
    const afterReset = (await db(p, 'cards')).length;
    await p.locator('input[type=file]').setInputFiles(file);
    await p.waitForTimeout(1000);
    const restored = { cards: (await db(p, 'cards')).length, logs: (await db(p, 'logs')).length };
    const restoredCard = (await db(p, 'cards'))[0];
    check('Backup', 'reset clears progress; restore brings it back exactly', afterReset === 0 && restored.cards === before.cards && restored.logs === before.logs && restoredCard.fsrs.due instanceof Date, JSON.stringify({ before, afterReset, restored }));
    const kv = (await db(p, 'kv')).find((k) => k.key === 'settings').value;
    check('Backup', 'restore keeps settings (trip date)', kv.tripDate === trip);
    check('Settings', 'no page errors', p.__errors.length === 0, p.__errors.join('; '));
    await ctx.close();
  }

  // ---------- R10: scale ----------
  {
    const { ctx, p } = await fresh();
    const now = Date.now();
    const many = Array.from({ length: 1500 }, (_, i) => ({ id: `user-bulk${i}`, jp: `テスト${i}`, en: [`test ${i}`], deck: 'mine', source: 'user', retired: 0, addedAt: now + i }));
    await dbPut(p, 'words', many);
    const cards = many.slice(0, 1200).flatMap((w, i) => ['recognition', 'recall'].map((dir) => ({ id: `${w.id}|${dir}`, wordId: w.id, dir, fsrs: { due: new Date(now - i * 1000), stability: 1 + (i % 30), difficulty: 5, elapsed_days: 1, scheduled_days: 1, learning_steps: 0, reps: 3, lapses: i % 4, state: 2, last_review: new Date(now - 86400000 * 2) }, due: now - i * 1000, introducedAt: now - 86400000 * 10, lastCorrect: i % 7 ? 1 : 0 })));
    await dbPut(p, 'cards', cards);
    const t0 = Date.now(); await p.reload(); await p.getByRole('button', { name: /Start review/ }).waitFor(); const load = Date.now() - t0;
    check('R10', `home with 1,890 words / 2,400 cards loads quickly`, load < 4000, `${load} ms`);
    const t1 = Date.now(); await tab(p, 'Words'); await p.locator('.word-list li').first().waitFor(); const wl = Date.now() - t1;
    check('R10', 'word list with 1,890 words renders quickly', wl < 4000, `${wl} ms`);
    const t2 = Date.now(); await tab(p, 'Study'); await p.getByRole('button', { name: /Start review/ }).click(); await waitCard(p); const st = Date.now() - t2;
    check('R10', 'session starts quickly with a big backlog', st < 3000, `${st} ms`);
    await ctx.close();
  }

  // ---------- dark mode ----------
  {
    const { ctx, p } = await fresh({ colorScheme: 'dark' });
    await p.screenshot({ path: `${SHOTS}/uat-dark-home.png` });
    await p.getByRole('button', { name: /Start review/ }).click(); await answer(p).catch(() => {});
    await p.getByRole('button', { name: 'Show answer' }).click().catch(() => {});
    await p.screenshot({ path: `${SHOTS}/uat-dark-review.png` });
    await ctx.close();
  }

  await browser.close();
  const fails = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  [${r.req}] ${r.name}${r.ok ? '' : '  -> ' + r.detail}`);
  console.log(`\n${results.length - fails.length}/${results.length} passed`);
  process.exitCode = fails.length ? 1 : 0;
})().catch(async (e) => { console.error('CRASH', e.message.split('\n').slice(0, 6).join('\n')); for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  [${r.req}] ${r.name}${r.ok ? '' : '  -> ' + r.detail}`); await browser?.close(); process.exit(1); });
