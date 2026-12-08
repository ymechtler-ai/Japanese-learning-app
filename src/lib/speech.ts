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

export function speak(text: string, rate = 0.9) {
  if (!speechAvailable()) return;
  if (voice === undefined) voice = pickVoice();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ja-JP';
  if (voice) u.voice = voice;
  u.rate = rate;
  speechSynthesis.speak(u);
}
