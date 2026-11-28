// Spaced repetition and session planning. Pure functions, no DOM, so they can be tested on their own.
//
// Envelopes (from the plan):
//   learning   practised every session      -> practising after your Yes on 3 separate reading days
//   practising every other session          -> secure after your Yes on 3 reading days spread over at least a week
//   secure     once a week                  -> mastered after your Yes 4 weeks after it became secure
//   mastered   monthly spot check
// Your Not yet sends any word back to learning. Every date counts from the day the child read the word.
// Words the child already knew in the word check are rechecked every 4 weeks.

export const DAY = 24 * 60 * 60 * 1000;
export const INTERVAL = { learning: 1, practising: 2, secure: 7, mastered: 28, known: 28 };
export const SESSION_CAP = 10;
export const MAX_LEARNING = 5; // more than this in learning pauses new words
export const NEW_REGULAR = 3; // up to 3 regular words sharing a pattern

export function startOfDay(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
export function addDays(t, n) {
  const d = new Date(startOfDay(t));
  d.setDate(d.getDate() + n);
  return d.getTime();
}
export function dayKey(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const dayOf = (key) => new Date(`${key}T00:00:00`).getTime();

// Where a word stands: an envelope, 'known' (knew it in the word check), 'new' (still to teach) or null (not on the plan).
export function stageOf(p) {
  if (p?.envelope) return p.envelope;
  if (p?.status === 'known') return 'known';
  if (p?.status === 'learn') return 'new';
  return null;
}

export function dueAtOf(p) {
  const stage = stageOf(p);
  if (stage === 'known') return p.recheckAt ?? Infinity;
  if (stage === 'new' || stage === null) return Infinity;
  return p.dueAt ?? 0;
}

// Your verdict on one reading. Returns the word's new progress record.
export function applyReview(p, readAt, yes) {
  const stage = stageOf(p);
  const day = dayKey(readAt);
  const next = { ...p, lastReviewedAt: Date.now() };
  if (!yes) {
    return { ...next, status: 'learn', envelope: 'learning', yesDays: [], dueAt: addDays(readAt, INTERVAL.learning), recheckAt: null };
  }
  if (stage === 'known') {
    return { ...next, recheckAt: addDays(readAt, INTERVAL.known) };
  }
  const env = stage === 'new' || !stage ? 'learning' : stage;
  const yesDays = [...new Set([...(p.yesDays || []), day])].sort();
  let to = env;
  if (env === 'learning' && yesDays.length >= 3) to = 'practising';
  else if (env === 'practising' && yesDays.length >= 3 && dayOf(yesDays.at(-1)) - dayOf(yesDays[0]) >= 7 * DAY) to = 'secure';
  else if (env === 'secure' && p.securedAt && startOfDay(readAt) - startOfDay(p.securedAt) >= 28 * DAY) to = 'mastered';
  const moved = to !== env;
  return {
    ...next,
    status: 'learn',
    envelope: to,
    yesDays: moved ? [] : yesDays,
    securedAt: to === 'secure' && moved ? readAt : p.securedAt ?? null,
    dueAt: addDays(readAt, INTERVAL[to]),
  };
}

// After the child reads a word, before you have listened: a miss brings it back next session,
// otherwise it waits its normal gap. The child's own result never moves a word forward.
export function afterChildReading(p, readAt, childMissed) {
  const stage = stageOf(p);
  if (stage === 'known') return childMissed ? { ...p, recheckAt: addDays(readAt, 1) } : { ...p, recheckAt: addDays(readAt, INTERVAL.known) };
  const env = stage === 'new' || !stage ? 'learning' : stage;
  return { ...p, status: 'learn', envelope: env, introducedAt: p.introducedAt ?? readAt, dueAt: addDays(readAt, childMissed ? 1 : INTERVAL[env]) };
}

// Which new words to bring in today.
function pickNew({ words, progress, groupKey, startGroup, currentGroup, room }) {
  const fresh = words.filter((w) => stageOf(progress[w.word]) === 'new');
  const learning = words.filter((w) => stageOf(progress[w.word]) === 'learning');
  const out = [];
  let group = currentGroup;

  const trickyInPlay = learning.some((w) => groupKey(w, progress[w.word]) === 'tricky');
  const freshTricky = fresh.filter((w) => groupKey(w, progress[w.word]) === 'tricky');
  const trickyFirst = startGroup === 'tricky';
  const addTricky = () => { if (!trickyInPlay && freshTricky.length && out.length < room) out.push(freshTricky[0]); };

  const addRegular = () => {
    const regularInPlay = learning.filter((w) => groupKey(w, progress[w.word]) !== 'tricky').length;
    let slots = Math.min(NEW_REGULAR - regularInPlay, room - out.length);
    if (slots <= 0) return;
    const byGroup = new Map();
    for (const w of fresh) {
      const k = groupKey(w, progress[w.word]);
      if (k === 'tricky') continue;
      if (!byGroup.has(k)) byGroup.set(k, []);
      byGroup.get(k).push(w);
    }
    if (!byGroup.has(group)) {
      group = byGroup.has(startGroup) ? startGroup : [...byGroup.keys()].sort((a, b) => byGroup.get(b).length - byGroup.get(a).length)[0] || null;
    }
    if (!group) return;
    for (const w of byGroup.get(group)) { if (slots-- <= 0) break; out.push(w); }
  };

  if (trickyFirst) { addTricky(); addRegular(); } else { addRegular(); addTricky(); }
  return { picked: out, group };
}

// Build today's list: due words oldest first, then new words if there is room and the backlog is small.
export function planSession({ words, progress, now = Date.now(), newWordsToday, groupKey, startGroup, currentGroup }) {
  const end = addDays(now, 1) - 1;
  const due = words
    .map((w) => ({ w, at: dueAtOf(progress[w.word]) }))
    .filter((x) => x.at <= end)
    .sort((a, b) => a.at - b.at);
  const items = due.slice(0, SESSION_CAP).map(({ w }) => ({ word: w.word, kind: stageOf(progress[w.word]) === 'known' ? 'recheck' : 'review' }));

  const learningCount = words.filter((w) => stageOf(progress[w.word]) === 'learning').length;
  let group = currentGroup;
  if (newWordsToday && due.length <= SESSION_CAP && learningCount <= MAX_LEARNING) {
    const room = SESSION_CAP - items.length;
    const res = pickNew({ words, progress, groupKey, startGroup, currentGroup, room });
    group = res.group;
    for (const w of res.picked) items.push({ word: w.word, kind: 'new' });
  }
  return { items, currentGroup: group, dueCount: due.length };
}

// New words come on practice days, except the last practice day of the week, which is review only.
export function isNewWordDay(sessionDays, now = Date.now()) {
  const today = new Date(now).getDay();
  if (!sessionDays?.length) return true;
  if (!sessionDays.includes(today)) return false;
  if (sessionDays.length === 1) return true;
  const order = [1, 2, 3, 4, 5, 6, 0];
  const last = order.filter((d) => sessionDays.includes(d)).at(-1);
  return today !== last;
}

// ---- matching what the speech recogniser heard ----
const SAME_SOUND = {
  dear: ['deer'], deer: ['dear'], meat: ['meet'], meet: ['meat'], sea: ['see', 'c'], seem: ['seam'], peas: ['peace', "p's"],
  piece: ['peace'], pail: ['pale'], plain: ['plane'], knew: ['new', 'gnu'], wear: ['where', 'ware'], week: ['weak'],
  hall: ['haul'], hole: ['whole'], lead: ['leed'], led: ['lead'], real: ['reel'], row: ['roe', 'ro'], stairs: ['stares'],
  till: ['til', 'until'], through: ['threw', 'thru'], eye: ['i', 'aye'], pie: ['pi'], nine: ['9'], twelve: ['12'],
  hundred: ['100'], mr: ['mister'], mrs: ['missus', 'misses', 'missis'], miss: ['ms'], beat: ['beet'], course: ['coarse'],
  fur: ['fir'], grey: ['gray'], centre: ['center'], hair: ['hare'], poor: ['pour', 'pore', 'paw'], sure: ['shore'], seen: ['scene'],
  wheel: ["we'll"], wave: ['waive'], while: ['wile'], sweet: ['suite'],
  airplane: ['aeroplane'], ant: ['aunt'],
};

function clean(text) {
  return String(text).toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').trim();
}

export function matchWord(word, heard) {
  const target = clean(word).replace(/'/g, '');
  const okay = new Set([target, ...(SAME_SOUND[target] || [])].map((x) => x.replace(/'/g, '')));
  for (const alt of heard || []) {
    const text = clean(alt);
    const tokens = text.split(/\s+/).map((t) => t.replace(/'/g, ''));
    if (tokens.some((t) => okay.has(t))) return true;
    if (okay.has(tokens.join(''))) return true; // "air plane", "some thing"
  }
  return false;
}
