// Stage 4 (first part): the child's daily session, and the grown-up's listening queue.
// The child reads each word aloud. It is recorded, and the speech check gives a first guess:
// a green light, or a gentle "let's listen" with a play button. Only the grown-up's "That was right"
// in the listening queue moves a word forward.

import { planSession, isNewWordDay, afterChildReading, applyReview, matchWord, dayKey, stageOf } from './schedule.js';
import { openMic, closeMic, capture, canRecognise, tone } from './mic.js';

const MAX_TRIES = 3;
const PRAISE = ['You read it!', 'Great reading!', 'You got it!', 'Well read!'];
const KEEP_DAYS = 30; // reviewed recordings are deleted after this many days

export function makePractice(ctx) {
  const { h, icon, sayRow, speak, db, go, toast, getSettings, saveSetting, getWords, getProgress, setProgress, groupOf } = ctx;
  const byWord = () => Object.fromEntries(getWords().map((w) => [w.word, w]));

  // ---------- today's session ----------
  async function todaysSession() {
    const s = getSettings();
    const today = dayKey(Date.now());
    // Reuse today's session, unless it came out empty (then plan again: words may have been added since).
    if (s.session?.date === today && (s.session.items.length || s.session.done)) return s.session;
    const base = { words: getWords(), progress: getProgress(), groupKey: groupOf, startGroup: s.startGroup, currentGroup: s.currentGroup };
    let plan = planSession({ ...base, newWordsToday: isNewWordDay(s.sessionDays) });
    // Nothing due and no new words today (a weekend or review day): bring in new words anyway rather than show an empty session.
    if (!plan.items.length) plan = planSession({ ...base, newWordsToday: true });
    const session = { date: today, items: plan.items, index: 0, done: false };
    await saveSetting('currentGroup', plan.currentGroup ?? null);
    await saveSetting('session', session);
    return session;
  }

  async function sessionStatus() {
    const s = getSettings();
    if (!s.wordCheckDone) return 'nocheck';
    const session = await todaysSession();
    if (session.done) return 'done';
    return session.items.length ? 'ready' : 'empty';
  }

  async function saveAttempt(word, attempt) {
    const day = dayKey(attempt.at);
    const key = `${day}|${word}`;
    const rec = (await db.get('recordings', key)) || { word, day, at: attempt.at, attempts: [], reviewed: false, verdict: null };
    rec.attempts.push(attempt);
    await db.set('recordings', key, rec);
  }

  // ---------- child screens ----------
  function wordTiles(w) {
    return h('div', { class: 'p-tiles', lang: 'en', 'aria-label': w.word },
      w.graphemes.map((g) => h('span', { class: 'p-tile' + (g.heart ? ' heart' : '') + (g.silent || g.splitPartner ? ' quiet' : '') }, g.letters)));
  }

  function playButton(label, onplay, big = false) {
    const btn = h('button', {
      class: big ? 'big play' : 'icon-btn', type: 'button',
      onclick: () => {
        btn.classList.add('speaking');
        onplay(() => btn.classList.remove('speaking'));
      },
    }, icon('speaker'), label);
    return btn;
  }

  async function practiceScreen() {
    const s = getSettings();
    const screen = h('div', { class: 'screen practice' });
    if (!s.wordCheckDone) { go('home'); return screen; }
    const session = await todaysSession();
    const words = byWord();
    let micState = null;
    let activeLive = null;

    const takeBreak = async () => {
      closeMic();
      session.done = true;
      session.endedEarly = true;
      await saveSetting('session', { ...session });
      await saveSetting('breaks', [...(getSettings().breaks || []), Date.now()].slice(-20));
      speak('Good work today. See you next time.');
      go('home');
    };

    const top = () => h('div', { class: 'topbar' },
      h('p', { class: 'muted count', 'aria-live': 'polite' }, session.items.length ? `Word ${Math.min(session.index + 1, session.items.length)} of ${session.items.length}` : ''),
      h('button', { class: 'icon-btn', type: 'button', onclick: takeBreak }, icon('pause'), 'I need a break'));

    const dots = () => h('div', { class: 'p-dots', 'aria-hidden': 'true' },
      session.items.map((_, i) => h('span', { class: i < session.index ? 'on' : i === session.index ? 'now' : '' })));

    async function next() {
      session.index += 1;
      if (session.index >= session.items.length) session.done = true;
      await saveSetting('session', { ...session });
      paint();
    }

    function paint() {
      if (session.done || session.index >= session.items.length) { finishPaint(); return; }
      const item = session.items[session.index];
      const w = words[item.word];
      if (!w) { next(); return; }
      if (item.kind === 'new' && !item.met) introPaint(item, w); else readPaint(item, w);
    }

    // A new word: hear it in a sentence, see the tricky part, then read it.
    function introPaint(item, w) {
      const tricky = w.graphemes.some((g) => g.heart);
      const hearAll = (done) => speak(w.sentence, { onend: () => setTimeout(() => speak(w.word, { onend: done }), 350) });
      const goOn = h('button', {
        class: 'big', type: 'button',
        onclick: async () => { item.met = true; await saveSetting('session', { ...session }); paint(); },
      }, icon('mic'), 'Now I read it');
      screen.replaceChildren(
        top(), dots(),
        sayRow('A new word! Listen.', { big: true }),
        h('div', { class: 'p-word-card' }, wordTiles(w)),
        tricky ? sayRow('The heart shows the tricky part.') : sayRow('You can sound this one out.'),
        playButton('Hear it', hearAll, true),
        goOn,
      );
      speak('A new word! Listen.', { onend: () => hearAll() });
    }

    // Read the word aloud.
    function readPaint(item, w, tries = 0) {
      const light = h('div', { class: 'light', role: 'img', 'aria-label': 'Waiting' });
      const word = h('div', { class: 'p-word', lang: 'en' }, w.word);
      const feedback = h('div', { class: 'p-feedback', 'aria-live': 'polite' });
      const actions = h('div', { class: 'p-actions' });
      const readBtn = h('button', { class: 'big', type: 'button', onclick: () => (activeLive ? activeLive.stop() : startReading()) }, icon('mic'), 'Read it');

      async function startReading() {
        if (micState === null) {
          readBtn.disabled = true;
          micState = await openMic();
          readBtn.disabled = false;
        }
        if (micState !== 'ok' && !canRecognise()) { noMicPaint(); return; }
        speakStop();
        light.className = 'light listening';
        light.setAttribute('aria-label', 'Listening');
        readBtn.replaceChildren(icon('stop'), 'I finished');
        feedback.replaceChildren(h('p', { class: 'p-hint' }, 'Read the word out loud.'));
        actions.replaceChildren();
        activeLive = capture({ useCheck: getSettings().speechCheck !== false });
        const res = await activeLive.result;
        activeLive = null;
        if (!screen.isConnected) return;
        await afterReading(res);
      }

      async function afterReading({ blob, mime, heard, check }) {
        const at = Date.now();
        const match = check === 'heard' ? matchWord(w.word, heard) : null;
        tries += 1;
        if (blob || check === 'heard') await saveAttempt(w.word, { at, blob, mime, heard, check, match });
        const p = getProgress()[w.word] || {};
        if (tries === 1) await setProgress(w.word, afterChildReading(p, at, match === false));
        else if (match === false && stageOf(p) !== 'known') await setProgress(w.word, afterChildReading(p, at, true));

        readBtn.replaceChildren(icon('mic'), 'Read it');
        const hear = playButton('Hear the word', (done) => speak(w.word, { onend: done }), true);
        const nextBtn = h('button', { class: 'btn next', type: 'button', onclick: next }, 'Next word');
        const again = h('button', { class: 'big soft', type: 'button', onclick: () => readPaint(item, w, tries) }, icon('mic'), 'Try again');

        if (match === true) {
          light.className = 'light green';
          light.setAttribute('aria-label', 'Green light');
          tone('yes');
          const praise = PRAISE[Math.floor(Math.random() * PRAISE.length)];
          feedback.replaceChildren(sayRow(praise, { big: true }));
          speak(praise);
          readBtn.remove();
          actions.replaceChildren(nextBtn);
        } else if (match === false) {
          light.className = 'light red';
          light.setAttribute('aria-label', 'Red light');
          tone('try');
          feedback.replaceChildren(sayRow("Let's listen.", { big: true }));
          setTimeout(() => speak("Let's listen."), 500);
          readBtn.remove();
          actions.replaceChildren(hear, tries < MAX_TRIES ? again : null, nextBtn);
        } else if (check === 'quiet') {
          light.className = 'light';
          feedback.replaceChildren(sayRow('I could not hear you. Try again, a bit louder.'));
          speak('I could not hear you. Try again, a bit louder.');
          readBtn.remove();
          actions.replaceChildren(tries < MAX_TRIES ? again : null, hear, nextBtn);
        } else {
          // No speech check this time: the child listens and checks for themselves, as in the program.
          light.className = 'light';
          feedback.replaceChildren(sayRow('Now listen. Did you say it the same way?'));
          speak('Now listen. Did you say it the same way?');
          readBtn.remove();
          actions.replaceChildren(hear, nextBtn);
        }
      }

      function noMicPaint() {
        feedback.replaceChildren(sayRow('Read the word out loud, then tap to hear it.'));
        readBtn.remove();
        actions.replaceChildren(
          playButton('Hear the word', (done) => speak(w.word, { onend: done }), true),
          h('button', { class: 'btn next', type: 'button', onclick: next }, 'Next word'),
        );
      }

      screen.replaceChildren(
        top(), dots(),
        h('div', { class: 'p-word-card' }, light, word),
        feedback,
        readBtn,
        actions,
      );
      if (tries === 0) feedback.replaceChildren(sayRow('Read this word out loud.'));
    }

    function speakStop() { try { speechSynthesis?.cancel(); } catch (e) { /* none */ } }

    function finishPaint() {
      closeMic();
      const n = session.items.length;
      screen.replaceChildren(
        h('div', { class: 'p-done' },
          h('div', { class: 'light green big-light', 'aria-hidden': 'true' }),
          sayRow(n ? `All done! You read ${n} ${n === 1 ? 'word' : 'words'} today.` : 'All done for today!', { big: true }),
          sayRow('Your grown-up will listen to your reading.'),
        ),
        h('button', { class: 'big', type: 'button', onclick: () => go('home') }, icon('home'), 'Home'),
      );
      speak(n ? `All done! You read ${n} ${n === 1 ? 'word' : 'words'} today.` : 'All done for today!');
    }

    paint();
    screen.cleanup = () => { activeLive?.stop(); closeMic(); };
    return screen;
  }

  // ---------- grown-up: listening queue ----------
  async function pendingRecordings() {
    const all = await db.getAll('recordings');
    const now = Date.now();
    const out = [];
    for (const [key, r] of Object.entries(all)) {
      if (r.reviewed) {
        if (now - (r.reviewedAt || r.at) > KEEP_DAYS * 86400000) await db.del('recordings', key);
        continue;
      }
      out.push({ key, ...r });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  let player = null;
  function playBlob(blob, btn) {
    player?.pause();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    player = new Audio(url);
    btn?.classList.add('speaking');
    player.onended = player.onerror = () => { btn?.classList.remove('speaking'); URL.revokeObjectURL(url); };
    player.play().catch(() => btn?.classList.remove('speaking'));
  }

  const ENVELOPE = { learning: 'Learning', practising: 'Practising', secure: 'Secure', mastered: 'Mastered' };

  async function listenScreen() {
    const list = await pendingRecordings();
    const screen = h('div', { class: 'screen parent' });
    const box = h('div', { class: 'listen-list' });
    const count = h('p', { class: 'muted', 'aria-live': 'polite' });
    const setCount = () => { count.textContent = box.children.length ? `${box.children.length} to listen to, newest first.` : ''; };

    function guess(a) {
      if (a.check === 'heard') return `Phone heard "${a.heard[0] || ''}"${a.match ? ' (matched)' : ' (no match)'}`;
      if (a.check === 'quiet') return 'Phone heard nothing';
      return 'No speech check';
    }

    function card(r) {
      const when = new Date(r.at).toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric', month: 'short' });
      const first = r.attempts[0] || {};
      const verdictLight = first.match === true ? 'green' : first.match === false ? 'red' : '';
      const decide = async (yes) => {
        const p = getProgress()[r.word] || {};
        const before = stageOf(p);
        const after = applyReview(p, first.at || r.at, yes);
        await setProgress(r.word, after);
        await db.set('recordings', r.key, { word: r.word, day: r.day, at: r.at, attempts: r.attempts, reviewed: true, verdict: yes, reviewedAt: Date.now() });
        el.remove();
        setCount();
        if (!box.children.length) box.replaceChildren(h('p', {}, 'All listened to. Thank you.'));
        if (after.envelope !== before && ENVELOPE[after.envelope]) toast(`${r.word} moved to ${ENVELOPE[after.envelope]}`);
        else if (before === 'known' && yes) toast(`${r.word}: still known. Checked again in 4 weeks.`);
      };
      const el = h('article', { class: 'card listen' },
        h('div', { class: 'listen-head' },
          h('span', { class: `light small ${verdictLight}`, 'aria-hidden': 'true' }),
          h('span', { class: 'listen-word', lang: 'en' }, r.word),
          h('span', { class: 'muted' }, when),
        ),
        h('div', { class: 'btn-row' },
          r.attempts.map((a, i) => {
            const b = h('button', { class: 'btn secondary', type: 'button', disabled: !a.blob, onclick: () => playBlob(a.blob, b) },
              r.attempts.length > 1 ? `Play try ${i + 1}` : 'Play reading');
            return b;
          }),
        ),
        h('ul', { class: 'note listen-guess' }, r.attempts.map((a, i) => h('li', {}, `${r.attempts.length > 1 ? `Try ${i + 1}: ` : ''}${guess(a)}`))),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn', type: 'button', onclick: () => decide(true) }, 'That was right'),
          h('button', { class: 'btn secondary', type: 'button', onclick: () => decide(false) }, 'Not yet'),
        ),
      );
      return el;
    }

    box.replaceChildren(...(list.length ? list.map(card) : [h('p', {}, 'Nothing to listen to yet.')]));
    screen.append(
      h('div', { class: 'topbar' },
        h('h1', { class: 'title', tabindex: '-1' }, 'Listen to readings'),
        h('button', { class: 'icon-btn', type: 'button', onclick: () => go('parent') }, icon('back'), 'Back'),
      ),
      h('p', { class: 'note' }, 'Judge the first try: later tries come after your child heard the word. The phone\'s guess is only a hint and often mishears children. Only your "That was right" moves a word on, dated from the day your child read it.'),
      count,
      box,
    );
    if (list.length) setCount();
    screen.cleanup = () => player?.pause();
    return screen;
  }

  async function pendingCount() {
    const all = await db.getAll('recordings');
    return Object.values(all).filter((r) => !r.reviewed).length;
  }

  // For the parent area: plan a fresh session now, even if today's is finished.
  async function newSessionNow() {
    await saveSetting('session', null);
    return todaysSession();
  }

  return { practiceScreen, listenScreen, sessionStatus, pendingCount, newSessionNow };
}
