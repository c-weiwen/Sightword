// Stage 3: the one-off word check, done with a grown-up beside the child.
// Steps: sort the words (Knows / Not yet), a decoding check with made-up words,
// review the tricky/regular split, then the child picks a group to start with.
// Progress is saved after every tap, so it can be paused and resumed.

// From the program: 10 simple made-up words, such as vap, shom and steg.
export const MADE_UP_WORDS = ['vap', 'shom', 'steg', 'lut', 'fim', 'chab', 'blen', 'grop', 'thid', 'spum'];
export const DECODE_CUTOFF = 7; // the program's proposed cutoff, not a validated one
export const RECHECK_DAYS = 28; // known words are checked again after 4 weeks
export const ROUND = 20; // a rest stop after every 20 words

const DAY = 24 * 60 * 60 * 1000;

// replaceChildren that accepts nested lists and skips empty entries.
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(3).filter((k) => k != null && k !== false));
}

// Ignore extra taps while a tap is still being saved, so a double tap counts once.
function once(fn) {
  let busy = false;
  return async (...args) => {
    if (busy) return;
    busy = true;
    try { await fn(...args); } finally { busy = false; }
  };
}

function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Group key for a word: tricky words together, regular words by spelling pattern.
export function groupOf(w, p) {
  const group = p?.group || w.group;
  return group === 'tricky' ? 'tricky' : (w.pattern || 'other');
}

export function makeCheck(ctx) {
  const { h, icon, sayRow, toast, speak, db, go, getSettings, saveSetting, getWords, getProgress, setProgress } = ctx;

  async function state() {
    let s = getSettings().checkState;
    if (!s) {
      s = { step: 'sort', order: shuffled(getWords().map((w) => w.word)), index: 0, decode: {} };
      await saveSetting('checkState', s);
    }
    return s;
  }
  const saveState = (s) => saveSetting('checkState', { ...s });

  function header(title, step) {
    const steps = ['Word sort', 'Made-up words', 'Groups', 'Start group'];
    return h('div', { class: 'check-head' },
      h('div', { class: 'topbar' },
        h('h1', { class: 'title', tabindex: '-1' }, title),
        h('button', { class: 'icon-btn', type: 'button', onclick: () => go('parent') }, 'Pause'),
      ),
      h('ol', { class: 'steps', 'aria-label': 'Word check steps' },
        steps.map((name, i) => h('li', { class: i === step ? 'now' : i < step ? 'done' : '', 'aria-current': i === step ? 'step' : null }, name))),
    );
  }

  // ---- step 1: word sort ----
  function sortScreen(s) {
    const words = getWords();
    const byWord = Object.fromEntries(words.map((w) => [w.word, w]));
    const total = s.order.length;
    const screen = h('div', { class: 'screen parent check' });

    const answer = once(async (knows) => {
      const word = s.order[s.index];
      const now = Date.now();
      const prev = getProgress()[word] || {};
      await setProgress(word, {
        ...prev,
        status: knows ? 'known' : 'learn',
        checkedAt: now,
        recheckAt: knows ? now + RECHECK_DAYS * DAY : null,
      });
      s.index += 1;
      if (s.index >= total) s.step = 'decode';
      else if (s.index % ROUND === 0) s.resting = true;
      await saveState(s);
      paint();
    });
    const back = once(async () => {
      if (s.index === 0) return;
      s.resting = false;
      s.index -= 1;
      await saveState(s);
      paint();
    });

    function paint() {
      if (s.step !== 'sort') { screen.replaceWith(render(s)); return; }
      if (s.resting) { restPaint(); return; }
      const word = byWord[s.order[s.index]];
      const known = Object.values(getProgress()).filter((p) => p?.status === 'known').length;
      fill(screen, 
        header('Word check', 0),
        h('p', { class: 'note' }, 'Your child reads the word aloud. No timer and no rush. Tap Knows it if they read it correctly, or Not yet if they could not.'),
        h('div', { class: 'meter', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(s.index), 'aria-label': 'Words checked' },
          h('span', { style: `width:${(s.index / total) * 100}%` })),
        h('p', { class: 'muted count' }, `Word ${s.index + 1} of ${total} · ${known} known so far`),
        h('div', { class: 'check-word', lang: 'en' }, word.word),
        h('div', { class: 'answer-row' },
          h('button', { class: 'answer yes', type: 'button', onclick: () => answer(true) }, 'Knows it'),
          h('button', { class: 'answer', type: 'button', onclick: () => answer(false) }, 'Not yet'),
        ),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn secondary', type: 'button', disabled: s.index === 0, onclick: back }, 'Go back one word'),
        ),
        h('p', { class: 'note' }, 'You can pause at any time. The app remembers where you stopped.'),
      );
      screen.querySelector('.title')?.focus();
    }
    function restPaint() {
      const rounds = Math.ceil(total / ROUND);
      const done = s.index / ROUND;
      const go_on = async (stop) => {
        s.resting = false;
        await saveState(s);
        if (stop) { toast('Saved. Carry on another time.'); go('parent'); } else paint();
      };
      fill(screen,
        header('Word check', 0),
        h('div', { class: 'meter', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(s.index), 'aria-label': 'Words checked' },
          h('span', { style: `width:${(s.index / total) * 100}%` })),
        h('div', { class: 'card rest' },
          sayRow('Great reading! Time for a little rest.', { big: true }),
          h('p', { class: 'muted' }, `Round ${done} of ${rounds} done. ${total - s.index} words left.`),
        ),
        h('div', { class: 'answer-row' },
          h('button', { class: 'answer yes', type: 'button', onclick: () => go_on(false) }, 'Keep going'),
          h('button', { class: 'answer', type: 'button', onclick: () => go_on(true) }, 'Stop for today'),
        ),
        h('div', { class: 'btn-row' },
          h('button', { class: 'btn secondary', type: 'button', onclick: back }, 'Go back one word'),
        ),
        h('p', { class: 'note' }, 'Stop whenever your child is tired or upset. The app carries on from here next time.'),
      );
      screen.querySelector('.title')?.focus();
    }
    paint();
    return screen;
  }

  // ---- step 2: made-up words ----
  function decodeScreen(s) {
    const screen = h('div', { class: 'screen parent check' });
    const answers = s.decode || {};

    function paint() {
      const i = Object.keys(answers).length;
      if (i >= MADE_UP_WORDS.length) { resultPaint(); return; }
      const word = MADE_UP_WORDS[i];
      fill(screen, 
        header('Made-up words', 1),
        h('p', { class: 'note' }, 'These are not real words. They show whether your child can sound out new words. Your child reads each one aloud; tap Read it if every sound was right.'),
        h('p', { class: 'muted count' }, `Word ${i + 1} of ${MADE_UP_WORDS.length}`),
        h('div', { class: 'check-word' }, word),
        h('div', { class: 'answer-row' },
          h('button', { class: 'answer yes', type: 'button', onclick: () => mark(word, true) }, 'Read it'),
          h('button', { class: 'answer', type: 'button', onclick: () => mark(word, false) }, 'Not yet'),
        ),
        i > 0 ? h('div', { class: 'btn-row' }, h('button', {
          class: 'btn secondary', type: 'button',
          onclick: async () => { delete answers[MADE_UP_WORDS[i - 1]]; s.decode = answers; await saveState(s); paint(); },
        }, 'Go back one word')) : null,
      );
      screen.querySelector('.title')?.focus();
    }
    const mark = once(async (word, ok) => {
      if (word in answers) return;
      answers[word] = ok;
      s.decode = answers;
      await saveState(s);
      paint();
    });
    function resultPaint() {
      const score = Object.values(answers).filter(Boolean).length;
      const low = score < DECODE_CUTOFF;
      fill(screen, 
        header('Made-up words', 1),
        h('div', { class: 'card' + (low ? ' warn' : '') },
          h('h2', {}, `${score} of ${MADE_UP_WORDS.length} read correctly`),
          low
            ? [
              h('p', {}, 'Your program suggests that a child who reads fewer than 7 of these gets phonics teaching with an adult first, or alongside this app. Practising alone will not close that gap.'),
              h('p', {}, 'If sounding out stays hard, talk to a reading specialist. The cutoff of 7 is a proposed starting point, not a tested one.'),
              h('p', {}, 'You can still carry on and use the app.'),
            ]
            : h('p', {}, 'Your child can sound out new words, so the app can teach regular words by their sounds.'),
        ),
        h('div', { class: 'btn-row' },
          h('button', {
            class: 'btn', type: 'button',
            onclick: async () => { s.step = 'group'; s.decodeScore = score; await saveState(s); screen.replaceWith(render(s)); },
          }, 'Continue'),
          h('button', {
            class: 'btn secondary', type: 'button',
            onclick: async () => { s.decode = {}; await saveState(s); Object.keys(answers).forEach((k) => delete answers[k]); paint(); },
          }, 'Redo made-up words'),
        ),
      );
      screen.querySelector('.title')?.focus();
    }
    paint();
    return screen;
  }

  // ---- step 3: review the tricky / regular split ----
  function groupScreen(s) {
    const screen = h('div', { class: 'screen parent check' });

    function paint() {
      const progress = getProgress();
      const learn = getWords().filter((w) => progress[w.word]?.status === 'learn');
      const tricky = learn.filter((w) => (progress[w.word]?.group || w.group) === 'tricky');
      const regular = learn.filter((w) => (progress[w.word]?.group || w.group) !== 'tricky');

      const chip = (w) => h('button', {
        class: 'chip', type: 'button', 'aria-label': `${w.word}, move to ${tricky.includes(w) ? 'regular' : 'tricky'}`,
        onclick: async () => {
          const p = progress[w.word] || {};
          const now = (p.group || w.group) === 'tricky' ? 'regular' : 'tricky';
          await setProgress(w.word, { ...p, group: now });
          paint();
        },
      }, w.word);

      fill(screen, 
        header('Groups', 2),
        h('p', {}, `Your child knows ${getWords().length - learn.length} words already. ${learn.length} words are left to learn.`),
        learn.length === 0
          ? h('div', { class: 'card' }, h('p', {}, 'Your child read every word. There is nothing new to teach from this list. Known words will still be checked again after 4 weeks.'))
          : [
            h('p', { class: 'note' }, 'Tricky words have a spelling that does not follow the usual pattern, and get the full 7 steps. Regular words can be sounded out, and get a shorter routine. Tap a word to move it to the other group.'),
            h('section', { class: 'card' }, h('h2', {}, `Tricky words · ${tricky.length}`), h('div', { class: 'chips' }, tricky.map(chip))),
            h('section', { class: 'card' }, h('h2', {}, `Regular words · ${regular.length}`), h('div', { class: 'chips' }, regular.map(chip))),
          ],
        h('div', { class: 'btn-row' },
          h('button', {
            class: 'btn', type: 'button',
            onclick: async () => {
              if (learn.length === 0) { await finish(s, null); return; }
              s.step = 'pick'; await saveState(s); screen.replaceWith(render(s));
            },
          }, learn.length === 0 ? 'Finish word check' : 'Continue'),
        ),
      );
      screen.querySelector('.title')?.focus();
    }
    paint();
    return screen;
  }

  // ---- step 4: the child picks where to start ----
  function pickScreen(s) {
    const progress = getProgress();
    const learn = getWords().filter((w) => progress[w.word]?.status === 'learn');
    const groups = new Map();
    for (const w of learn) {
      const key = groupOf(w, progress[w.word]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(w.word);
    }
    // Tricky first, then the biggest pattern groups. Eight choices at most.
    const keys = [...groups.keys()].sort((a, b) => (a === 'tricky' ? -1 : b === 'tricky' ? 1 : groups.get(b).length - groups.get(a).length)).slice(0, 8);

    const choice = (key) => {
      const sample = groups.get(key).slice(0, 3).map((w) => h('span', {}, w));
      const label = key === 'tricky' ? 'Tricky words' : 'Words like these';
      return h('button', {
        class: 'pick', type: 'button',
        onclick: () => { speak('Great choice!'); finish(s, key); },
      }, h('span', { class: 'pick-words' }, sample), h('span', { class: 'pick-label' }, label));
    };

    return h('div', { class: 'screen check' },
      header('Pick a start', 3),
      h('p', { class: 'note parent' }, 'Hand the device to your child for this one.'),
      sayRow('Which words do you want to learn first?', { big: true }),
      h('div', { class: 'pick-grid' }, keys.map(choice)),
    );
  }

  async function finish(s, startGroup) {
    const progress = getProgress();
    const all = Object.values(progress);
    await saveSetting('checkSummary', {
      doneAt: Date.now(),
      known: all.filter((p) => p?.status === 'known').length,
      learn: all.filter((p) => p?.status === 'learn').length,
      decodeScore: s.decodeScore ?? null,
      decodeTotal: MADE_UP_WORDS.length,
    });
    await saveSetting('startGroup', startGroup);
    await saveSetting('wordCheckDone', true);
    s.step = 'done';
    await saveState(s);
    toast('Word check finished');
    go('parent');
  }

  function render(s) {
    if (s.step === 'sort') return sortScreen(s);
    if (s.step === 'decode') return decodeScreen(s);
    if (s.step === 'group') return groupScreen(s);
    if (s.step === 'pick') return pickScreen(s);
    return h('div', { class: 'screen parent' }, h('p', {}, 'The word check is finished.'));
  }

  async function checkScreen() {
    return render(await state());
  }

  async function resetCheck() {
    const progress = getProgress();
    for (const [word, p] of Object.entries(progress)) {
      if (p?.status) {
        const { status, checkedAt, recheckAt, ...rest } = p;
        await setProgress(word, rest);
      }
    }
    await saveSetting('checkState', null);
    await saveSetting('checkSummary', null);
    await saveSetting('startGroup', null);
    await saveSetting('wordCheckDone', false);
  }

  return { checkScreen, resetCheck };
}
