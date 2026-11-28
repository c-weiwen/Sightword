// Recording the child's reading, plus an optional speech check.
// The recording stays on the device. The speech check uses the browser's speech recogniser, which on most
// phones sends the sound to Google or Apple and needs internet; it is only a first guess for the grown-up.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
export const canRecognise = () => !!Recognition;

let stream = null;

// Ask for the microphone once and keep it while practising. Returns 'ok', 'denied' or 'none'.
export async function openMic() {
  if (stream) return 'ok';
  if (!canRecord()) return 'none';
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    return 'ok';
  } catch (e) {
    return e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : 'none';
  }
}

export function closeMic() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

function pickMime() {
  for (const m of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg']) {
    if (window.MediaRecorder?.isTypeSupported?.(m)) return m;
  }
  return '';
}

// Start listening. Resolves when finished with { blob, mime, heard, check }, where check is
// 'heard' (recogniser returned words), 'quiet' (it heard nothing), or 'off' (no speech check this time).
// onAutoStop fires if recording ends on its own (the recogniser finished, or the safety limit).
export function capture({ useCheck, onAutoStop, maxMs = 8000 }) {
  let recorder = null;
  const chunks = [];
  let heard = [];
  let check = useCheck && Recognition && navigator.onLine !== false ? 'pending' : 'off';
  let rec = null;
  let stopped = false;

  const recDone = new Promise((resolve) => {
    if (check === 'off') { resolve(); return; }
    try {
      rec = new Recognition();
      rec.lang = 'en-SG';
      rec.maxAlternatives = 5;
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (e) => {
        for (const res of e.results) for (const alt of res) if (alt.transcript) heard.push(alt.transcript);
        check = 'heard';
        setTimeout(() => finish(true), 350);
      };
      rec.onerror = (e) => {
        if (e.error === 'no-speech') check = 'quiet';
        else if (check === 'pending') check = 'off';
      };
      rec.onend = () => { if (check === 'pending') check = heard.length ? 'heard' : 'quiet'; resolve(); finish(true); };
      rec.start();
    } catch (e) {
      check = 'off';
      resolve();
    }
  });

  const recordDone = new Promise((resolve) => {
    if (!stream) { resolve(null); return; }
    try {
      const mime = pickMime();
      recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
      recorder.onstop = () => resolve(chunks.length ? new Blob(chunks, { type: recorder.mimeType || mime || 'audio/webm' }) : null);
      recorder.start();
    } catch (e) {
      resolve(null);
    }
  });

  const limit = setTimeout(() => finish(true), maxMs);

  function finish(auto) {
    if (stopped) return;
    stopped = true;
    clearTimeout(limit);
    try { if (recorder?.state === 'recording') recorder.stop(); } catch (e) { /* already stopped */ }
    try { rec?.stop(); } catch (e) { /* already stopped */ }
    if (auto) onAutoStop?.();
  }

  const result = (async () => {
    const blob = await recordDone;
    // The recogniser can answer a moment after the recording stops; give it a few seconds at most.
    await Promise.race([recDone, new Promise((r) => setTimeout(r, 4000))]);
    if (check === 'pending') check = heard.length ? 'heard' : 'off';
    return { blob, mime: blob?.type || '', heard, check };
  })();

  return { stop: () => finish(false), result };
}

// Gentle sounds made in the browser, so nothing extra has to load.
let audioCtx = null;
export function tone(kind) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = kind === 'yes' ? [[523.25, 0], [659.25, 0.14], [783.99, 0.28]] : [[392, 0], [329.63, 0.2]];
    const t0 = audioCtx.currentTime + 0.02;
    for (const [freq, at] of notes) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = kind === 'yes' ? 'sine' : 'triangle';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0, t0 + at);
      g.gain.linearRampToValueAtTime(kind === 'yes' ? 0.18 : 0.1, t0 + at + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + at + 0.45);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + at);
      o.stop(t0 + at + 0.5);
    }
  } catch (e) { /* no sound available */ }
}
