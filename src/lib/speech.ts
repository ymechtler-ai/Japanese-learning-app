let voice: SpeechSynthesisVoice | null | undefined;

function pickVoice(): SpeechSynthesisVoice | null {
  if (typeof speechSynthesis === 'undefined') return null;
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith('ja'));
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

// ---------- Bluetooth wake-up ----------
//
// Speech is played by the phone's text-to-speech engine, not by the page. Bluetooth headphones
// go idle when nothing plays and need up to a second to reconnect the audio link, so a short
// word can finish before they are listening (and Android may send it to the speaker meanwhile).
// Fix: play a near-silent signal through the page's own media output first, wait for the link,
// then speak, and keep the signal going for a while so the following words play straight away.

const WAKE_DELAY_MS = 450;
const KEEP_AWAKE_MS = 30_000;
let wakeEnabled = true;
let ctx: AudioContext | null = null;
let source: AudioBufferSourceNode | null = null;
let awakeUntil = 0;
let sleepTimer: ReturnType<typeof setTimeout> | undefined;

export function configureSpeech(opts: { wakeBluetooth: boolean }) {
  wakeEnabled = opts.wakeBluetooth;
  if (!wakeEnabled) sleep();
}

function sleep() {
  try {
    source?.stop();
  } catch {
    /* already stopped */
  }
  source = null;
  awakeUntil = 0;
}

/** Start (or extend) the keep-awake signal. Returns true if it was already running. */
function wake(): boolean {
  const Ctx = typeof window !== 'undefined' ? window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext : undefined;
  if (!Ctx) return true; // nothing we can do; speak straight away
  const wasAwake = !!source && Date.now() < awakeUntil;
  try {
    ctx ??= new Ctx();
    if (ctx.state === 'suspended') void ctx.resume();
    if (!source) {
      // One second of very quiet noise, looped. Pure digital silence lets some headphones sleep.
      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.0005;
      source = ctx.createBufferSource();
      source.buffer = buf;
      source.loop = true;
      source.connect(ctx.destination);
      source.start();
    }
  } catch {
    return true;
  }
  awakeUntil = Date.now() + KEEP_AWAKE_MS;
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(sleep, KEEP_AWAKE_MS);
  return wasAwake;
}

let pending: ReturnType<typeof setTimeout> | undefined;

function say(text: string, rate: number) {
  if (voice === undefined) voice = pickVoice();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ja-JP';
  if (voice) u.voice = voice;
  u.rate = rate;
  speechSynthesis.speak(u);
}

export function speak(text: string, rate = 0.9) {
  if (!speechAvailable()) return;
  clearTimeout(pending);
  if (!wakeEnabled) return say(text, rate);
  const alreadyAwake = wake();
  if (alreadyAwake) say(text, rate);
  else {
    speechSynthesis.cancel();
    pending = setTimeout(() => say(text, rate), WAKE_DELAY_MS);
  }
}
