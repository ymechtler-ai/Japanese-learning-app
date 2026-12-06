import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { Decks } from './screens/Decks';
import { Home } from './screens/Home';
import { Conversations } from './screens/Conversations';
import { Review } from './screens/Review';
import { SentenceSession } from './screens/Sentences';
import { Settings } from './screens/Settings';
import { Stats } from './screens/Stats';
import { Words } from './screens/Words';
import type { StudyItem } from './lib/srs';
import type { SentenceItem } from './lib/practice';
import { AppProvider } from './state';

export type Tab = 'home' | 'decks' | 'words' | 'stats' | 'settings';
const TABS: [Tab, string, string][] = [
  ['home', '学', 'Study'],
  ['decks', '📚', 'Decks'],
  ['words', '🔎', 'Words'],
  ['stats', '📈', 'Progress'],
  ['settings', '⚙️', 'Settings'],
];

let updateSW: ((reload?: boolean) => Promise<void>) | undefined;

export default function App() {
  const [tab, setTab] = useState<Tab>('home');
  const [session, setSession] = useState<{ items: StudyItem[]; title: string; key: number } | null>(null);
  const [sentences, setSentences] = useState<{ items: SentenceItem[]; key: number } | null>(null);
  const [convos, setConvos] = useState(false);
  const [deckFilter, setDeckFilter] = useState('');
  const [needRefresh, setNeedRefresh] = useState(false);

  useEffect(() => {
    updateSW = registerSW({
      onNeedRefresh: () => setNeedRefresh(true),
      // An installed app can stay open for days: check for a new version hourly and on reopening.
      onRegisteredSW: (_url, reg) => {
        if (!reg) return;
        setInterval(() => reg.update().catch(() => {}), 3_600_000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      },
    });
  }, []);

  return (
    <AppProvider>
      {session ? (
        <Review key={session.key} items={session.items} title={session.title} onExit={() => setSession(null)} />
      ) : sentences ? (
        <SentenceSession key={sentences.key} items={sentences.items} onExit={() => setSentences(null)} />
      ) : convos ? (
        <Conversations onExit={() => setConvos(false)} />
      ) : (
        <>
          {needRefresh && (
            <div className="update-banner">
              New version available
              <button className="btn small primary" onClick={() => updateSW?.(true)}>Update</button>
            </div>
          )}
          <main>
            {tab === 'home' && (
              <Home
                start={(items, title) => setSession({ items, title, key: Date.now() })}
                startSentences={(items) => setSentences({ items, key: Date.now() })}
                openConversations={() => setConvos(true)}
                go={setTab}
              />
            )}
            {tab === 'decks' && <Decks browse={(d) => { setDeckFilter(d); setTab('words'); }} />}
            {tab === 'words' && <Words deckFilter={deckFilter} setDeckFilter={setDeckFilter} />}
            {tab === 'stats' && <Stats />}
            {tab === 'settings' && <Settings />}
          </main>
          <nav className="tabbar">
            {TABS.map(([t, icon, label]) => (
              <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                <span className="tab-icon" lang="ja">{icon}</span>
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </>
      )}
    </AppProvider>
  );
}
