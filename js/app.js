import * as db from './db.js';
import { speak, stop as stopSpeech } from './speech.js';
import { makeCheck, groupOf } from './check.js';
import { makePractice } from './practice.js';

// ---------- small DOM helper ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const ICONS = {
  speaker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  letters: '<svg viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="17" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor" font-family="Andika, sans-serif">Aa</text></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/></svg>',
  stop: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.5"/><rect x="13.5" y="5" width="4" height="14" rx="1.5"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/></svg>',
  erase: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 5H9l-6 7 6 7h12z"/><path d="M17 9l-6 6M11 9l6 6"/></svg>',
};
const icon = (name) => h('span', { html: ICONS[name], style: 'display:contents' });

const APP_VERSION = 10; // keep in step with VERSION in sw.js

// ---------- state ----------
const DEFAULT_SETTINGS = {
  pinHash: null,
  pinSalt: null,
  childName: '',
  font: 'andika',
  sessionDays: [1, 2, 3, 4, 5], // Monday to Friday
  wordCheckDone: false,
  lastBackup: null,
  speechCheck: true,
  testMode: true, // 40 words while testing; turn off in the parent area for all 260
};
let settings = { ...DEFAULT_SETTINGS };
let allWords = [];
let words = []; // the words in use: all of them, or the smaller test set
let progress = {};
let parentUnlocked = false;
const check = makeCheck({
  h: (...a) => h(...a), icon: (n) => icon(n), sayRow: (...a) => sayRow(...a), toast: (m) => toast(m), speak, db,
  go: (r) => go(r), getSettings: () => settings, saveSetting: (k, v) => saveSetting(k, v),
  getWords: () => words, getProgress: () => progress, setProgress: (w, v) => setProgress(w, v),
});
const practice = makePractice({
  h: (...a) => h(...a), icon: (n) => icon(n), sayRow: (...a) => sayRow(...a), toast: (m) => toast(m), speak, db, groupOf,
  go: (r) => go(r), getSettings: () => settings, saveSetting: (k, v) => saveSetting(k, v),
  getWords: () => words, getProgress: () => progress, setProgress: (w, v) => setProgress(w, v),
});
let idleTimer = null;
const app = document.getElementById('app');

async function loadSettings() {
  const saved = await db.getAll('settings');
  settings = { ...DEFAULT_SETTINGS, ...saved };
}
async function saveSetting(key, value) {
  settings[key] = value;
  await db.set('settings', key, value);
}
async function setProgress(word, value) {
  progress[word] = value;
  await db.set('progress', word, value);
}
function applyFont() {
  document.documentElement.dataset.font = settings.font === 'opendyslexic' ? 'opendyslexic' : 'andika';
}

// A smaller list for testing: 12 tricky words, and 28 regular words from the 4 biggest spelling patterns,
// so every part of the app (groups, start choice, sessions) still has something to show.
const TEST_SIZE = 40;
function testSet(all) {
  const tricky = all.filter((w) => w.group === 'tricky').slice(0, 12);
  const byPattern = new Map();
  for (const w of all) {
    if (w.group === 'tricky') continue;
    const k = w.pattern || 'other';
    if (!byPattern.has(k)) byPattern.set(k, []);
    byPattern.get(k).push(w);
  }
  const groups = [...byPattern.values()].sort((a, b) => b.length - a.length);
  const regular = [];
  for (let i = 0; regular.length < TEST_SIZE - tricky.length && groups.some((g) => g[i]); i++) {
    for (const g of groups.slice(0, 4)) if (g[i] && regular.length < TEST_SIZE - tricky.length) regular.push(g[i]);
  }
  const keep = new Set([...tricky, ...regular].map((w) => w.word));
  return all.filter((w) => keep.has(w.word));
}
function applyWordSet() {
  words = settings.testMode ? testSet(allWords) : allWords;
}

// ---------- PIN ----------
async function hashPin(pin, salt) {
  const text = `${salt}:${pin}`;
  if (crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let x = 0; // fallback where the secure hash isn't available
  for (const ch of text) x = (Math.imul(31, x) + ch.charCodeAt(0)) | 0;
  return `f${x >>> 0}`;
}
async function setPin(pin) {
  const salt = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await saveSetting('pinSalt', salt);
  await saveSetting('pinHash', await hashPin(pin, salt));
}
async function checkPin(pin) {
  return (await hashPin(pin, settings.pinSalt)) === settings.pinHash;
}

// ---------- shared pieces ----------
function sayRow(text, { big = false } = {}) {
  const p = h('p', { class: big ? 'title' : '' }, text);
  const btn = h('button', {
    class: 'icon-btn round', type: 'button', 'aria-label': `Hear: ${text}`,
    onclick: () => {
      btn.classList.add('speaking');
      speak(text, { onend: () => btn.classList.remove('speaking') });
    },
  }, icon('speaker'));
  return h('div', { class: 'say' }, btn, p);
}

function backButton(label, to) {
  return h('button', { class: 'icon-btn', type: 'button', onclick: () => go(to) }, icon('back'), label);
}

let toastTimer = null;
function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3200);
}

// A keypad that collects 4 digits and calls onDone(pin).
function keypad({ onDone }) {
  let digits = '';
  const dots = h('div', { class: 'dots', 'aria-hidden': 'true' }, [0, 1, 2, 3].map(() => h('span')));
  const live = h('span', { class: 'visually-hidden', 'aria-live': 'polite' });
  function refresh() {
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i < digits.length));
    live.textContent = `${digits.length} of 4 digits`;
  }
  function press(d) {
    if (digits.length >= 4) return;
    digits += d;
    refresh();
    if (digits.length === 4) {
      const pin = digits;
      setTimeout(() => { digits = ''; refresh(); onDone(pin); }, 150);
    }
  }
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map((k) => {
    if (k === '') return h('button', { class: 'blank', type: 'button', tabindex: '-1', 'aria-hidden': 'true' });
    if (k === 'del') {
      return h('button', { type: 'button', 'aria-label': 'Delete', onclick: () => { digits = digits.slice(0, -1); refresh(); } }, icon('erase'));
    }
    return h('button', { type: 'button', onclick: () => press(k) }, k);
  });
  const pad = h('div', { class: 'keypad' }, keys);
  const onKey = (e) => {
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') { digits = digits.slice(0, -1); refresh(); }
  };
  document.addEventListener('keydown', onKey);
  pad.cleanup = () => document.removeEventListener('keydown', onKey);
  return { dots, pad, live, shake: () => { dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake'); } };
}

// ---------- screens ----------
let cleanup = null;
function show(screen) {
  cleanup?.();
  cleanup = null;
  stopSpeech();
  app.replaceChildren(screen);
  window.scrollTo(0, 0);
  screen.querySelector('h1, .title')?.focus?.();
}

function setupScreen() {
  let step = 'intro';
  let firstPin = '';
  let mismatch = false;
  let kpCleanup = null;
  const wrap = h('div', { class: 'screen parent' });
  wrap.cleanup = () => kpCleanup?.();

  function render() {
    kpCleanup?.();
    kpCleanup = null;
    wrap.replaceChildren();
    if (step === 'intro') {
      wrap.append(
        h('h1', { class: 'title', tabindex: '-1' }, 'Grown-up setup'),
        h('div', { class: 'card' },
          h('p', {}, 'This app is for your child to use on their own. You set it up once.'),
          h('p', {}, 'First, make a 4-digit PIN. It opens the parent area, where you listen to recordings and decide when a word is learned.'),
          h('p', { class: 'note' }, 'The PIN keeps your child out of the parent area. It is not a password for anything else. Everything stays on this device.'),
        ),
        h('button', { class: 'btn', type: 'button', onclick: () => { step = 'pin1'; render(); } }, 'Make a PIN'),
      );
    } else if (step === 'pin1' || step === 'pin2') {
      const text = step === 'pin2' ? 'Type the same PIN again.'
        : mismatch ? 'Those PINs did not match. Start again.' : 'Type a new 4-digit PIN.';
      const msg = h('p', { class: 'pin-msg' + (mismatch && step === 'pin1' ? ' bad' : '') }, text);
      const kp = keypad({
        onDone: async (pin) => {
          if (step === 'pin1') { firstPin = pin; mismatch = false; step = 'pin2'; render(); return; }
          if (pin === firstPin) { await setPin(pin); step = 'name'; render(); return; }
          firstPin = ''; mismatch = true; step = 'pin1'; render();
        },
      });
      kpCleanup = kp.pad.cleanup;
      wrap.append(h('h1', { class: 'title', tabindex: '-1' }, 'Make a PIN'), msg, kp.dots, kp.live, kp.pad);
      if (mismatch && step === 'pin1') kp.shake();
    } else if (step === 'name') {
      const input = h('input', { type: 'text', id: 'child-name', autocomplete: 'off', maxlength: '24', value: settings.childName });
      wrap.append(
        h('h1', { class: 'title', tabindex: '-1' }, 'Your child'),
        h('div', { class: 'card' },
          h('label', { class: 'field', for: 'child-name' }, 'First name (optional, used to say hello)', input),
          h('p', { class: 'note' }, 'You can change this later in the parent area.'),
        ),
        h('button', {
          class: 'btn', type: 'button',
          onclick: async () => {
            await saveSetting('childName', input.value.trim());
            await db.askPersistent();
            toast('Setup saved');
            go('home');
          },
        }, 'Finish setup'),
      );
    }
    wrap.querySelector('.title')?.focus();
  }
  render();
  return wrap;
}

async function homeScreen() {
  const name = settings.childName;
  const greeting = name ? `Hi, ${name}!` : 'Hi there!';
  const secure = Object.values(progress).filter((p) => p && (p.envelope === 'secure' || p.envelope === 'mastered')).length;
  const ready = settings.wordCheckDone;
  const status = ready ? await practice.sessionStatus() : 'nocheck';
  const doneToday = status === 'done' || status === 'empty';

  const startMsg = h('p', { class: 'muted', role: 'status' });
  const start = h('button', {
    class: 'big', type: 'button', 'aria-disabled': ready && !doneToday ? null : 'true',
    onclick: () => {
      if (!ready) {
        const text = 'First, a grown-up will do a word check with you.';
        startMsg.textContent = text;
        speak(text);
        return;
      }
      if (doneToday) {
        const text = status === 'empty' ? 'No words to practise today. Come back next time!' : 'You finished today. See you next time!';
        startMsg.textContent = text;
        speak(text);
        return;
      }
      go('practice');
    },
  }, icon('play'), 'Start');

  const squares = Math.max(secure, 12);
  const map = h('div', { class: 'map', 'aria-hidden': 'true' },
    Array.from({ length: squares }, (_, i) => h('span', { class: i < secure ? 'on' : '' })));

  return h('div', { class: 'screen' },
    h('div', { class: 'topbar' },
      sayRow(greeting, { big: true }),
    ),
    sayRow(!ready ? 'Your grown-up will help you start.' : status === 'empty' ? 'No words to practise today.' : doneToday ? 'All done for today. Well done!' : 'Ready to practise?'),
    start,
    startMsg,
    h('div', { class: 'card' },
      sayRow(secure ? `You have ${secure} words on your map.` : 'Each word you learn fills a square.'),
      map,
    ),
    h('div', { class: 'spacer' }),
    h('div', { class: 'topbar' },
      h('button', { class: 'icon-btn', type: 'button', onclick: () => go('letters') }, icon('letters'), 'Letters'),
      h('button', { class: 'icon-btn', type: 'button', onclick: () => go('pin') }, icon('lock'), 'Grown-ups'),
    ),
  );
}

function lettersScreen() {
  const sampleText = 'said the bird';
  const make = (font, label) => h('button', {
    class: 'choice', type: 'button', 'aria-pressed': String(settings.font === font),
    onclick: async () => {
      await saveSetting('font', font);
      applyFont();
      speak('Got it.');
      show(lettersScreen());
    },
  },
  h('span', { class: 'sample', style: `font-family:${font === 'andika' ? 'Andika' : 'OpenDyslexic'}, sans-serif` }, 'Aa bd'),
  h('span', { class: 'name' }, label));

  return h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, backButton('Back', 'home')),
    sayRow('Pick the letters you like.', { big: true }),
    h('p', { class: 'font-sample' }, sampleText),
    h('div', { class: 'choice-row' }, make('andika', 'School letters'), make('opendyslexic', 'Heavy letters')),
  );
}

let wrongTries = 0;
let lockedUntil = 0;
function pinScreen() {
  const msg = h('p', { class: 'pin-msg' }, 'Grown-ups: type your PIN.');
  const kp = keypad({
    onDone: async (pin) => {
      if (Date.now() < lockedUntil) {
        msg.textContent = 'Too many tries. Wait a moment, then try again.';
        msg.className = 'pin-msg bad';
        return;
      }
      if (await checkPin(pin)) {
        wrongTries = 0;
        parentUnlocked = true;
        go('parent');
        return;
      }
      wrongTries += 1;
      kp.shake();
      if (wrongTries >= 5) {
        lockedUntil = Date.now() + 30000;
        wrongTries = 0;
        msg.textContent = 'Too many tries. Wait 30 seconds.';
      } else {
        msg.textContent = 'That PIN is not right. Try again.';
      }
      msg.className = 'pin-msg bad';
    },
  });
  const screen = h('div', { class: 'screen' },
    h('div', { class: 'topbar' }, backButton('Back', 'home')),
    h('h1', { class: 'title', tabindex: '-1' }, 'Parent area'),
    msg, kp.dots, kp.live, kp.pad,
  );
  screen.cleanup = kp.pad.cleanup;
  return screen;
}

async function parentScreen() {
  const toListen = await practice.pendingCount();
  const approved = words.filter((w) => progress[w.word]?.approved).length;
  const tricky = words.filter((w) => w.group === 'tricky').length;
  const counts = { learning: 0, practising: 0, secure: 0, mastered: 0 };
  for (const p of Object.values(progress)) if (p?.envelope in counts) counts[p.envelope] += 1;

  const soon = (text) => h('span', { class: 'pill soon' }, text);

  function wordCheckCard() {
    const card = h('section', { class: 'card' }, h('h2', {}, 'Word check'));
    const sum = settings.checkSummary;
    const unchecked = words.filter((w) => !progress[w.word]?.status).length;
    if (settings.wordCheckDone && sum && unchecked) {
      card.append(
        h('p', {}, `${unchecked} words in the list have not been checked yet.`),
        h('button', { class: 'btn', type: 'button', onclick: () => go('check') }, 'Check the new words'),
      );
    } else if (settings.wordCheckDone && sum) {
      const when = new Date(sum.doneAt).toLocaleDateString('en-SG', { day: 'numeric', month: 'short' });
      card.append(
        h('p', {}, `Done on ${when}. Knows ${sum.known} words; ${sum.learn} to learn.`),
      );
      const confirmArea = h('div');
      card.append(h('button', {
        class: 'btn secondary', type: 'button',
        onclick: () => confirmArea.replaceChildren(h('div', { class: 'card warn' },
          h('p', {}, 'Start the word check again? This clears its answers.'),
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn', type: 'button', onclick: async () => { await check.resetCheck(); go('check'); } }, 'Start again'),
            h('button', { class: 'btn secondary', type: 'button', onclick: () => confirmArea.replaceChildren() }, 'Cancel'),
          ))),
      }, 'Redo word check'), confirmArea);
    } else {
      const s = settings.checkState;
      const started = s && s.step !== 'done';
      card.append(
        h('p', {}, 'Sit with your child for about 20 minutes. They read each word; you tap Knows it or Not yet. There is a rest stop every 20 words.'),
        h('button', { class: 'btn', type: 'button', onclick: () => go('check') }, started ? 'Continue word check' : 'Start word check'),
      );
    }
    return card;
  }

  function speechCard() {
    const on = settings.speechCheck !== false;
    const supported = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    return h('section', { class: 'card' },
      h('h2', {}, 'Speech check'),
      h('p', {}, supported
        ? `${on ? 'On' : 'Off'}. After your child reads a word, the phone guesses if it was right: a green light, or a gentle "let's listen" with a play button.`
        : 'This browser has no speech check. Your child reads, then taps to hear the word and compare.'),
      h('p', { class: 'note' }, 'It is only a first guess and often mishears children. It sends your child\'s voice to Google or Apple to work it out, and needs internet. With no internet it is skipped. Recordings themselves stay on this device.'),
      supported ? h('button', {
        class: 'btn secondary', type: 'button',
        onclick: async () => { await saveSetting('speechCheck', !on); render(); },
      }, on ? 'Turn speech check off' : 'Turn speech check on') : null,
    );
  }

  // Settings
  const nameInput = h('input', { type: 'text', id: 'set-name', autocomplete: 'off', maxlength: '24', value: settings.childName });
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dayBoxes = [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const box = h('input', { type: 'checkbox', id: `day-${d}`, value: String(d), checked: settings.sessionDays.includes(d) });
    return { d, box, label: h('label', { for: `day-${d}` }, box, dayNames[d]) };
  });

  // Backup
  const fileInput = h('input', { type: 'file', id: 'import-file', accept: 'application/json,.json', class: 'visually-hidden' });
  const importArea = h('div');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { toast('That file is not a backup from this app.'); return; }
    if (data?.app !== 'sightword' || typeof data.settings !== 'object') { toast('That file is not a backup from this app.'); return; }
    importArea.replaceChildren(
      h('div', { class: 'card', style: 'border-color: var(--warn)' },
        h('p', {}, `Replace everything on this device with the backup from ${new Date(data.exportedAt).toLocaleDateString('en-SG')}?`),
        h('div', { class: 'btn-row' },
          h('button', {
            class: 'btn', type: 'button',
            onclick: async () => {
              await db.replaceAll('settings', data.settings);
              await db.replaceAll('progress', data.progress || {});
              await loadSettings();
              applyWordSet();
              progress = await db.getAll('progress');
              applyFont();
              toast('Backup restored');
              render();
            },
          }, 'Replace'),
          h('button', { class: 'btn secondary', type: 'button', onclick: () => importArea.replaceChildren() }, 'Cancel'),
        ),
      ),
    );
    fileInput.value = '';
  });

  async function exportBackup() {
    const data = {
      app: 'sightword', version: 1, exportedAt: new Date().toISOString(),
      settings: await db.getAll('settings'), progress: await db.getAll('progress'),
    };
    const name = `sightword-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const file = new File([blob], name, { type: 'application/json' });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Sight Words backup' });
      } else {
        const a = h('a', { href: URL.createObjectURL(blob), download: name });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
      await saveSetting('lastBackup', data.exportedAt);
      toast('Backup saved');
      render();
    } catch (e) {
      if (e?.name !== 'AbortError') toast('The backup could not be saved. Try again.');
    }
  }

  // Change PIN (inline)
  const pinArea = h('div');
  let pinCleanup = null;
  function changePin() {
    pinCleanup?.();
    let first = '';
    const msg = h('p', { class: 'pin-msg' }, 'Type a new 4-digit PIN.');
    const kp = keypad({
      onDone: async (pin) => {
        if (!first) { first = pin; msg.textContent = 'Type the same PIN again.'; msg.className = 'pin-msg'; return; }
        if (pin === first) { await setPin(pin); kp.pad.cleanup(); pinArea.replaceChildren(); toast('PIN changed'); return; }
        first = ''; kp.shake(); msg.textContent = 'Those PINs did not match. Start again.'; msg.className = 'pin-msg bad';
      },
    });
    pinCleanup = kp.pad.cleanup;
    pinArea.replaceChildren(h('div', { class: 'card' }, msg, kp.dots, kp.live, kp.pad,
      h('button', { class: 'btn secondary', type: 'button', onclick: () => { kp.pad.cleanup(); pinArea.replaceChildren(); } }, 'Cancel')));
  }

  const last = settings.lastBackup ? new Date(settings.lastBackup).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never';

  const screen = h('div', { class: 'screen parent' },
    h('div', { class: 'topbar' },
      h('h1', { class: 'title', tabindex: '-1' }, 'Parent area'),
      h('button', { class: 'icon-btn', type: 'button', onclick: () => { parentUnlocked = false; go('home'); } }, icon('lock'), 'Lock'),
    ),
    h('p', { class: 'note' }, `Everything here stays on this device. Export a backup each week in case the device is lost or reset. App version ${APP_VERSION}.`),
    h('div', { class: 'grid2' },
      wordCheckCard(),
      h('section', { class: 'card' },
        h('h2', {}, 'Recordings to review'), h('div', { class: 'stat' }, String(toListen)),
        h('p', {}, 'Listen to your child read, then tap That was right or Not yet. Only your answer moves a word on.'),
        h('button', { class: 'btn', type: 'button', onclick: () => go('listen') }, toListen ? 'Listen now' : 'Open recordings'),
      ),
      h('section', { class: 'card' },
        h('h2', {}, 'Practice'),
        h('p', {}, settings.wordCheckDone
          ? 'Your child taps Start on the home screen. Each word is read aloud and recorded.'
          : 'Practice opens once the word check is finished.'),
        settings.wordCheckDone ? h('button', {
          class: 'btn secondary', type: 'button',
          onclick: async () => {
            const s = await practice.newSessionNow();
            toast(s.items.length ? `New session ready: ${s.items.length} words. Tap Start on the home screen.` : 'No words to practise right now.');
            render();
          },
        }, 'Start a new session now') : null,
      ),
      h('section', { class: 'card' },
        h('h2', {}, 'Words to approve'), h('div', { class: 'stat' }, `${words.length - approved}`),
        h('p', {}, `${words.length} words: ${tricky} tricky, ${words.length - tricky} regular. Check each word's sounds before your child meets it.`),
        h('a', { href: 'review/', class: 'btn secondary', style: 'display:inline-flex;align-items:center;justify-content:center;text-decoration:none' }, 'Open word review'),
      ),
      speechCard(),
      h('section', { class: 'card' },
        h('h2', {}, 'Progress'),
        h('p', {}, `Learning ${counts.learning} · Practising ${counts.practising} · Secure ${counts.secure} · Mastered ${counts.mastered}`),
      ),
    ),
    h('section', { class: 'card' },
      h('h2', {}, 'Backup'),
      h('p', {}, `Last backup: ${last}.`),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn', type: 'button', onclick: exportBackup }, 'Export backup'),
        h('label', { class: 'btn secondary', for: 'import-file', style: 'display:inline-flex;align-items:center' }, 'Restore from file', fileInput),
      ),
      importArea,
    ),
    h('section', { class: 'card' },
      h('h2', {}, 'Settings'),
      h('label', { class: 'field', for: 'set-name' }, "Child's first name", nameInput),
      h('div', { class: 'field' }, h('span', {}, 'Practice days'), h('div', { class: 'days' }, dayBoxes.map((x) => x.label))),
      h('p', { class: 'note' }, 'New words come on practice days except the last one each week, which is for review.'),
      h('div', { class: 'btn-row' },
        h('button', {
          class: 'btn', type: 'button',
          onclick: async () => {
            await saveSetting('childName', nameInput.value.trim());
            await saveSetting('sessionDays', dayBoxes.filter((x) => x.box.checked).map((x) => x.d));
            toast('Settings saved');
          },
        }, 'Save settings'),
        h('button', { class: 'btn secondary', type: 'button', onclick: changePin }, 'Change PIN'),
      ),
      pinArea,
      h('div', { class: 'field' },
        h('span', {}, `Word list: ${settings.testMode ? `test set of ${words.length} words` : `all ${allWords.length} words`}`),
        h('p', { class: 'note' }, settings.testMode
          ? `Switching to all ${allWords.length} words keeps everything done so far. The word check then asks about the new words only.`
          : 'The test set keeps 12 tricky and 28 regular words. Progress on the other words is kept for later.'),
        h('div', { class: 'btn-row' }, h('button', {
          class: 'btn secondary', type: 'button',
          onclick: async () => { await saveSetting('testMode', !settings.testMode); applyWordSet(); toast(settings.testMode ? `Using the ${words.length}-word test set` : `Using all ${words.length} words`); render(); },
        }, settings.testMode ? `Use all ${allWords.length} words` : `Use the ${TEST_SIZE}-word test set`)),
      ),
    ),
  );
  screen.cleanup = () => pinCleanup?.();
  return screen;
}

// ---------- routing ----------
const ROUTES = ['home', 'letters', 'pin', 'parent', 'setup', 'check', 'practice', 'listen'];
const PARENT_ROUTES = ['parent', 'check', 'listen'];
function go(route) {
  if (location.hash.slice(1) === route) render(); else location.hash = route;
}
function resetIdle() {
  clearTimeout(idleTimer);
  if (parentUnlocked) idleTimer = setTimeout(() => { parentUnlocked = false; if (PARENT_ROUTES.includes(location.hash.slice(1))) go('home'); }, 5 * 60 * 1000);
}
let renderToken = 0;
async function render() {
  let route = location.hash.slice(1);
  if (!ROUTES.includes(route)) route = 'home';
  if (!settings.pinHash) route = 'setup';
  else if (route === 'setup') route = 'home';
  if (PARENT_ROUTES.includes(route) && !parentUnlocked) route = 'pin';
  if (!PARENT_ROUTES.includes(route)) parentUnlocked = false;

  const screens = { home: homeScreen, letters: lettersScreen, pin: pinScreen, parent: parentScreen, setup: setupScreen, check: check.checkScreen, practice: practice.practiceScreen, listen: practice.listenScreen };
  const token = ++renderToken;
  let screen = screens[route]();
  if (screen instanceof Promise) screen = await screen;
  if (token !== renderToken) return;
  show(screen);
  cleanup = screen.cleanup || null;
  resetIdle();
}

async function start() {
  try {
    await loadSettings();
    progress = await db.getAll('progress');
  } catch (e) {
    app.replaceChildren(h('div', { class: 'screen' }, h('p', {}, 'This browser is blocking storage, so progress cannot be saved. Open the app normally, not in a private window.')));
    return;
  }
  applyFont();
  try {
    const res = await fetch('data/words.json');
    allWords = await res.json();
    applyWordSet();
  } catch (e) {
    allWords = [];
    words = [];
  }
  window.addEventListener('hashchange', render);
  ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, resetIdle, { passive: true }));
  render();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // When a new version is published, switch to it straight away instead of waiting for a second restart.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  }
}

start();
