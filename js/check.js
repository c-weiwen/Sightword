// Stage 3: the one-off word check, done with a grown-up beside the child.
// Steps: sort the words (Knows / Not yet), review the tricky/regular split, then the child picks a group to start with.
// Progress is saved after every tap, so it can be paused and resumed.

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
    const inUse = new Set(getWords().map((w) => w.word));
    const progress = getProgress();
    const unchecked = getWords().filter((w) => !progress[w.word]?.status).map((w) => w.word);
    if (!s || (s.step === 'done' && unchecked.length)) {
      // A fresh check, or the word list grew after a finished check: only ask about words not yet checked.
      s = { step: 'sort', order: shuffled(unchecked.length ? unchecked : [...inUse]), index: 0 };
      await saveSetting('checkState', s);
    } else if (s.step === 'sort' && s.order.some((w) => !inUse.has(w)) || s.step === 'sort' && unchecked.some((w) => !s.order.includes(w))) {
      // The word list changed part-way through: keep the answers given, drop words no longer in use, add new ones.
      const answered = s.order.slice(0, s.index).filter((w) => inUse.has(w));
      const rest = s.order.slice(s.index).filter((w) => inUse.has(w) && !progress[w]?.status);
      const added = unchecked.filter((w) => !answered.includes(w) && !rest.includes(w));
      s = { ...s, order: [...answered, ...rest, ...shuffled(added)], index: answered.length, resting: false };
      if (s.index >= s.order.length) s.step = 'group';
      await saveSetting('checkState', s);
    }
    return s;
  }
  const saveState = (s) => saveSetting('checkState', { ...s });

  function header(title, step) {
    const steps = ['Word sort', 'Groups', 'Start group'];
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
      if (s.index >= total) s.step = 'group';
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
      const progress = getProgress();
      const known = words.filter((w) => progress[w.word]?.status === 'known').length;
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

  // ---- step 2: review the tricky / regular split ----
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
        header('Groups', 1),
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

  // ---- step 3: the child picks where to start ----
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
      header('Pick a start', 2),
      h('p', { class: 'note parent' }, 'Hand the device to your child for this one.'),
      sayRow('Which words do you want to learn first?', { big: true }),
      h('div', { class: 'pick-grid' }, keys.map(choice)),
    );
  }

  async function finish(s, startGroup) {
    const progress = getProgress();
    const all = getWords().map((w) => progress[w.word]);
    await saveSetting('checkSummary', {
      doneAt: Date.now(),
      known: all.filter((p) => p?.status === 'known').length,
      learn: all.filter((p) => p?.status === 'learn').length,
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
    if (s.step === 'group' || s.step === 'decode') return groupScreen(s);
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
