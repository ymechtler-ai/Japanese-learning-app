let voice: SpeechSynthesisVoice | null | undefined;
/** Set once a chosen voice has failed: from then on let the engine pick its own Japanese voice. */
let avoidExplicitVoice = false;

function japaneseVoices(): SpeechSynthesisVoice[] {
  if (typeof speechSynthesis === 'undefined') return [];
  return speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith('ja'));
}

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = japaneseVoices();
  return voices.find((v) => /google/i.test(v.name)) ?? voices[0] ?? null;
}

export function speechAvailable(): boolean {
  return typeof speechSynthesis !== 'undefined';
}

export function hasJapaneseVoice(): boolean {
  return pickVoice() !== null;
}

if (typeof speechSynthesis !== 'undefined') {
  speechSynthesis.addEventListener?.('voiceschanged', () => {
    voice = pickVoice();
  });
}

function utterance(text: string, rate: number, withVoice: boolean) {
  if (voice === undefined) voice = pickVoice();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ja-JP';
  if (withVoice && voice && !avoidExplicitVoice) u.voice = voice;
  u.rate = rate;
  return u;
}

function start(text: string, rate: number) {
  // Chrome on Android can leave the engine stuck "paused"; resuming is harmless otherwise.
  if (speechSynthesis.paused) speechSynthesis.resume();
  const u = utterance(text, rate, true);
  u.onerror = (e) => {
    // A chosen voice that fails: try once more with the engine's own Japanese voice.
    if (u.voice && e.error !== 'interrupted' && e.error !== 'canceled') {
      avoidExplicitVoice = true;
      speechSynthesis.speak(utterance(text, rate, false));
    }
  };
  speechSynthesis.speak(u);
}

let pending: ReturnType<typeof setTimeout> | undefined;

export function speak(text: string, rate = 0.9) {
  if (!speechAvailable()) return;
  clearTimeout(pending);
  if (speechSynthesis.speaking || speechSynthesis.pending) {
    // Speaking straight after cancel() is sometimes dropped silently on Android: give it a moment.
    speechSynthesis.cancel();
    pending = setTimeout(() => start(text, rate), 120);
  } else {
    start(text, rate);
  }
}

// ---------- Sound check (Settings) ----------

export interface SoundCheckStep {
  label: string;
  result: string;
  ok: boolean;
}

function tryUtterance(u: SpeechSynthesisUtterance, timeoutMs = 5000): Promise<{ ok: boolean; result: string }> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let started = false;
    const done = (ok: boolean, result: string) => {
      clearTimeout(timer);
      resolve({ ok, result });
    };
    const timer = setTimeout(
      () => done(false, started ? 'started but never finished' : 'nothing happened (no start, no error)'),
      timeoutMs,
    );
    u.onstart = () => {
      started = true;
    };
    u.onend = () => done(started, started ? `played (${Math.round(performance.now() - t0)} ms)` : 'ended without starting');
    u.onerror = (e) => done(false, `error: ${e.error}`);
    if (speechSynthesis.paused) speechSynthesis.resume();
    speechSynthesis.cancel();
    setTimeout(() => speechSynthesis.speak(u), 150);
  });
}

/** Speak a few test phrases in different ways and report what happened, for troubleshooting on the phone. */
export async function soundCheck(rate = 0.9): Promise<SoundCheckStep[]> {
  const steps: SoundCheckStep[] = [];
  if (!speechAvailable()) return [{ label: 'Speech support', result: 'not available in this browser', ok: false }];
  const all = speechSynthesis.getVoices();
  const ja = japaneseVoices();
  steps.push({ label: 'Voices', result: `${all.length} total, ${ja.length} Japanese`, ok: ja.length > 0 });
  const chosen = pickVoice();
  steps.push({
    label: 'Japanese voice',
    result: chosen ? `${chosen.name} (${chosen.lang}${chosen.localService ? ', on device' : ', online'})` : 'none found',
    ok: !!chosen,
  });
  steps.push({ label: 'Engine state', result: `paused: ${speechSynthesis.paused}, speaking: ${speechSynthesis.speaking}`, ok: !speechSynthesis.paused });
  const a = await tryUtterance(utterance('えき', rate, true));
  steps.push({ label: 'Word, chosen voice', ...a });
  const b = await tryUtterance(utterance('えき', rate, false));
  steps.push({ label: 'Word, default Japanese voice', ...b });
  const en = new SpeechSynthesisUtterance('Testing, one two three.');
  const c = await tryUtterance(en);
  steps.push({ label: 'English, phone default', ...c });
  return steps;
}
