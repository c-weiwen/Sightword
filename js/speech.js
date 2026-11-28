// Spoken instructions. For now this uses the device voice; stage 6 swaps word and
// sentence audio for recorded Singapore English clips.
const PREFERRED = ['en-SG', 'en-GB', 'en-AU', 'en-IE', 'en-NZ', 'en-IN', 'en-US'];
let voice = null;

function pickVoice() {
  if (!('speechSynthesis' in window)) return null;
  const voices = speechSynthesis.getVoices();
  for (const lang of PREFERRED) {
    const v = voices.find((x) => x.lang.replace('_', '-').toLowerCase() === lang.toLowerCase());
    if (v) return v;
  }
  return voices.find((x) => x.lang.toLowerCase().startsWith('en')) || null;
}

if ('speechSynthesis' in window) {
  voice = pickVoice();
  speechSynthesis.addEventListener?.('voiceschanged', () => { voice = pickVoice(); });
}

export function canSpeak() { return 'speechSynthesis' in window; }

export function speak(text, { onend } = {}) {
  if (!canSpeak()) { onend?.(); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  if (voice) { u.voice = voice; u.lang = voice.lang; } else { u.lang = 'en-GB'; }
  u.rate = 0.85;
  u.onend = () => onend?.();
  u.onerror = () => onend?.();
  speechSynthesis.speak(u);
}

export function stop() { if (canSpeak()) speechSynthesis.cancel(); }
