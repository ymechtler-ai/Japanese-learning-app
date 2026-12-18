import { useEffect, useMemo, useState } from 'react';
import { buildSentenceSession, countNewSentencesToday, orderScenes, startedWordIds, type SentenceItem } from '../lib/practice';
import { buildReviewSession, buildWeakSession, countIntroducedToday, dayKey, daysUntil, type StudyItem } from '../lib/srs';
import { useApp } from '../state';
import type { Tab } from '../App';

export function Home({
  start,
  startSentences,
  openConversations,
  go,
}: {
  start: (items: StudyItem[], title: string) => void;
  startSentences: (items: SentenceItem[]) => void;
  openConversations: () => void;
  go: (t: Tab) => void;
}) {
  const { words, cards, settings, deckOrder, cardsByWord, practice } = useApp();
  // Re-check once a minute so cards coming due (e.g. learning steps) show up without reopening.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => setNow(Date.now()), [cards]);
  const plan = useMemo(() => buildReviewSession({ words, cards, settings, now }, deckOrder), [words, cards, settings, deckOrder, now]);
  const extra = useMemo(
    () =>
      buildReviewSession(
        { words, cards, settings: { ...settings, newPerDay: countIntroducedToday(cards, now) + Math.max(5, Math.floor(settings.sessionSize / 2)) }, now },
        deckOrder,
        { forceNew: true },
      ),
    [words, cards, settings, deckOrder, now],
  );
  const weak = useMemo(() => buildWeakSession({ words, cards, settings, now }), [words, cards, settings, now]);
  const left = daysUntil(settings.tripDate, now);
  const startedCount = cardsByWord.size;
  const reviewedToday = useMemo(() => {
    const today = dayKey(now);
    return cards.filter((c) => c.fsrs.last_review && dayKey(new Date(c.fsrs.last_review).getTime()) === today).length;
  }, [cards, now]);
  const active = words.filter((w) => !w.retired).length;
  const started = useMemo(() => startedWordIds(cards, words), [cards, words]);
  const sentencePlan = useMemo(() => buildSentenceSession(practice, started, settings, now), [practice, started, settings, now]);
  // Caught up but more sentences are unlocked: offer a few beyond today's limit.
  const moreSentences = useMemo(
    () => buildSentenceSession(practice, started, { ...settings, newSentencesPerDay: countNewSentencesToday(practice, now) + 5 }, now),
    [practice, started, settings, now],
  );
  const scenes = useMemo(() => orderScenes(practice, started, now), [practice, started, now]);
  const scenesDue = scenes.filter((x) => x.card && x.card.due <= now).length;
  const scenesNew = scenes.filter((x) => !x.card).length;

  return (
    <div className="screen">
      <header className="hero">
        <h1 lang="ja">がんばって！</h1>
        {left !== null && left > 0 ? (
          <p>✈️ <b>{left}</b> {left === 1 ? 'day' : 'days'} until Japan</p>
        ) : left === null ? (
          <p className="muted small"><button className="link" onClick={() => go('settings')}>Set your trip date</button> so reviews are paced for it.</p>
        ) : (
          <p>🇯🇵 Enjoy Japan! Keep reviewing to hold on to it.</p>
        )}
      </header>

      <div className="card">
        <div className="stat-grid">
          <div className="stat"><b>{plan.dueCount}</b><span>due now</span></div>
          <div className="stat"><b>{plan.newCount}</b><span>new words</span></div>
          <div className="stat"><b>{reviewedToday}</b><span>studied today</span></div>
        </div>
        {plan.items.length > 0 ? (
          <>
            {!plan.dueCount && !plan.newCount && <p className="center">Nothing due right now 🎉 Here's some extra practice.</p>}
            <button className="btn primary wide" onClick={() => start(plan.items, plan.dueCount || plan.newCount ? 'Review' : 'Extra practice')}>
              {plan.dueCount || plan.newCount ? 'Start review' : 'Extra practice'} · {plan.items.length} cards
            </button>
            {plan.extraCount > 0 && (plan.dueCount > 0 || plan.newCount > 0) && (
              <p className="muted small center">Topped up with {plan.extraCount} extra practice cards, your problem words first.</p>
            )}
            {plan.newPaused === 'backlog' && (
              <p className="muted small center">New words paused: catch up on {plan.dueCount} reviews first.</p>
            )}
            {plan.newPaused === 'learning' && (
              <p className="muted small center">New words paused while {plan.learning} cards are still being learned.</p>
            )}
            {plan.newPaused === 'daily' && <p className="muted small center">That's all your new words for today.</p>}
            {plan.newPaused === 'needs-reading' && (
              <p className="muted small center">
                Practising words you've already started. New words come in through Japanese → English: tick it in Settings
                to learn new ones.
              </p>
            )}
          </>
        ) : (
          <p className="center">Nothing due right now. 🎉</p>
        )}
        {plan.newPaused && plan.newPaused !== 'backlog' && extra.newCount > 0 && (
          <button className="btn wide" onClick={() => start(extra.items, 'Extra new words')}>
            Learn {extra.newCount} more new words
          </button>
        )}
      </div>

      <div className="card">
        <h3>Drill weak words</h3>
        <p className="muted small">Practise the words you've been getting wrong or are about to forget, even if they're not due yet.</p>
        <button className="btn wide" disabled={!weak.length} onClick={() => start(weak, 'Weak words drill')}>
          {weak.length ? `Drill ${weak.length} weak card${weak.length === 1 ? '' : 's'}` : 'No weak words yet'}
        </button>
      </div>

      <div className="card">
        <h3>💬 Sentences</h3>
        <p className="muted small">
          Real sentences for your trip, using words you've started: read them, fill the gap, build them, say them.
        </p>
        {sentencePlan.items.length > 0 ? (
          <button className="btn wide" onClick={() => startSentences(sentencePlan.items)}>
            Practise sentences · {sentencePlan.dueCount ? `${sentencePlan.dueCount} due` : ''}
            {sentencePlan.dueCount && sentencePlan.newCount ? ', ' : ''}
            {sentencePlan.newCount ? `${sentencePlan.newCount} new` : ''}
          </button>
        ) : moreSentences.items.length > 0 ? (
          <>
            <p className="small center">All caught up with sentences. 🎉</p>
            <button className="btn wide" onClick={() => startSentences(moreSentences.items)}>
              Learn {moreSentences.newCount} more sentences
            </button>
          </>
        ) : (
          <p className="small center">
            {sentencePlan.locked > 0
              ? `🔒 ${sentencePlan.locked} more sentences unlock as you start their words.`
              : 'All caught up with sentences. 🎉'}
          </p>
        )}
      </div>

      <div className="card">
        <h3>🗣️ Conversations</h3>
        <p className="muted small">Role-play situations like checking in, ordering, renting skis or small talk on the chairlift.</p>
        <button className="btn wide" onClick={openConversations}>
          {scenesDue ? `${scenesDue} due · ` : ''}
          {scenesNew ? `${scenesNew} new · ` : ''}
          Open conversations
        </button>
      </div>

      <div className="card">
        <h3>Already know some words?</h3>
        <p className="muted small">Quickly sort a deck's new words into “know it / shaky / new”, so you don't waste time on words you already know.</p>
        <button className="btn wide" onClick={() => go('decks')}>Sort decks</button>
      </div>

      <p className="muted small center">{startedCount} of {active} words started</p>
    </div>
  );
}
