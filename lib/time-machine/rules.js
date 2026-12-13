// @ts-check
"use strict";
/*
 * rules.js — Audio Time Machine's rules (dev/design/time-machine.md §3, 2.0.9-t1): which album each of Home's tiles
 * chooses, from the albums' release dates (index.js storedReleaseDate: Roon's own in native mode, else the tags',
 * Qobuz's, TIDAL's or MusicBrainz's) and the plays. Mandarin's (its TimeMachine.cs, bug list items 610–614), the same
 * rules and words. Pure: given the albums, the day and the settings; the routes are routes.js.
 *
 *  - On This Day: albums released on today's day and month, in any year (widened to the 3 days either side when none);
 *  - Turning: albums reaching a birthday marked (10, 25, 40, 50 years) in the coming week (the month, when the week has
 *    none), the tile named for the birthday most of them reach;
 *  - Time Drift: the albums in the order they came out, from a year set, each one moving the clock on;
 *  - A Year Ago: what was played on this day in the years before (widened as On This Day is);
 *  - Spin a Year: a year at random, an album of it.
 *
 * A day is { y, m, d }, worked on as whole UTC days so no clock change moves it.
 */

/** @typedef {{ y: number, m: number, d: number }} Day */
/** @typedef {{ date: string | null, genres: string[] }} Dated  an album as the rules see it (more fields ride along) */

/** How many days either side of today a widened tile looks. */
const WIDE = 3;
/** Time Drift's steps. */
const STEPS = ["1m", "3m", "1y"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** @param {number} y @param {number} m */
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** A day as a whole number of days. @param {Day} a */
const num = (a) => Date.UTC(a.y, a.m - 1, a.d) / 86400000;
/** @param {number} n @returns {Day} */
const fromNum = (n) => { const t = new Date(n * 86400000); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }; };
/** @param {Day} a @param {number} n */
const addDays = (a, n) => fromNum(num(a) + n);
/** Months on, the day kept where the month has it, else its last (C#'s AddMonths, as Mandarin's). @param {Day} a @param {number} n */
function addMonths(a, n) {
  const t = a.m - 1 + n, y = a.y + Math.floor(t / 12), m = ((t % 12) + 12) % 12 + 1;
  return { y, m, d: Math.min(a.d, daysIn(y, m)) };
}
/** Years on: 29 February lands on the 28th in a year without one. @param {Day} a @param {number} n */
const addYears = (a, n) => addMonths(a, n * 12);
/** @param {Day} a @param {Day} b */
const cmp = (a, b) => num(a) - num(b);

/**
 * An album's release date as far as it is known: the year, then the month and the day where known; null for none.
 * @param {string | null | undefined} s  "YYYY-MM-DD", "YYYY-MM" or "YYYY"
 * @returns {{ year: number, month: number | null, day: number | null } | null}
 */
function dateOf(s) {
  const t = String(s || "");
  const ym = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(t);
  if (!ym) return null;
  const year = +ym[1];
  if (year < 1) return null;
  const month = ym[2] && +ym[2] >= 1 && +ym[2] <= 12 ? +ym[2] : null;
  const day = month !== null && ym[3] && +ym[3] >= 1 && +ym[3] <= daysIn(year, month) ? +ym[3] : null;
  return { year, month, day };
}
/** The day an album came out, where the day is known. @param {string | null | undefined} s @returns {Day | null} */
function dayOf(s) {
  const x = dateOf(s);
  return x && x.month !== null && x.day !== null ? { y: x.year, m: x.month, d: x.day } : null;
}
/** Where an album sits in time for Time Drift: its day, or the first of its month or year. @param {string | null | undefined} s */
function driftDay(s) {
  const x = dateOf(s);
  return x ? { y: x.year, m: x.month || 1, d: x.day || 1 } : null;
}

/**
 * The albums the tiles choose from: the years and genres kept to. Undated (dated false): A Year Ago's, which goes by
 * what was played, so an album with no date, or of a year left out, is one too.
 * @template {Dated} T @param {T[]} albums @param {{ from: number | null, to: number | null, leaveOut: string[] }} cfg
 * @param {boolean} [dated] @returns {T[]}
 */
function pool(albums, cfg, dated = true) {
  const leave = new Set((cfg.leaveOut || []).map((g) => String(g).trim().toLowerCase()));
  const out = (/** @type {T} */ al) => (al.genres || []).some((g) => leave.has(String(g).trim().toLowerCase()));
  return albums.filter((al) => {
    if (!dated) return !out(al);
    const d = dateOf(al.date);
    if (!d) return false;
    if (cfg.from !== null && cfg.from !== undefined && d.year < cfg.from) return false;
    if (cfg.to !== null && cfg.to !== undefined && d.year > cfg.to) return false;
    return !out(al);
  });
}

/** How many days apart two days of the year are, its end joined to its start. @param {Day} a @param {Day} today */
function apart(a, today) {
  const doy = (/** @type {Day} */ x) => num({ y: 2000, m: x.m, d: x.d }) - num({ y: 2000, m: 1, d: 1 });
  const d = Math.abs(doy(a) - doy(today));
  return Math.min(d, 366 - d);
}

/**
 * On This Day: the albums out on today's day and month, the nearest days either side when none (and widening is on).
 * @template {Dated} T @param {T[]} p @param {Day} today @param {boolean} widen
 * @returns {{ albums: Array<{ al: T, day: Day }>, widened: boolean }}
 */
function onThisDay(p, today, widen) {
  const dated = /** @type {Array<{ al: T, day: Day }>} */ ([]);
  for (const al of p) { const day = dayOf(al.date); if (day && cmp(day, today) <= 0) dated.push({ al, day }); }
  const exact = dated.filter((x) => apart(x.day, today) === 0);
  if (exact.length || !widen) return { albums: exact, widened: false };
  for (let n = 1; n <= WIDE; n++) {
    const near = dated.filter((x) => apart(x.day, today) <= n);
    if (near.length) return { albums: near, widened: true };
  }
  return { albums: [], widened: true };
}

/**
 * Turning: the albums reaching one of the marked ages from today to `days` days on, each with its birthday and age.
 * @template {Dated} T @param {T[]} p @param {Day} today @param {number[]} marks @param {number} days
 * @returns {Array<{ al: T, age: number, on: Day }>}
 */
function turning(p, today, marks, days) {
  const last = addDays(today, days - 1);
  const found = [];
  for (const al of p) {
    const d = dayOf(al.date);
    if (!d) continue;
    for (const m of marks) {
      const on = addYears(d, m);
      if (cmp(on, today) >= 0 && cmp(on, last) <= 0) { found.push({ al, age: m, on }); break; }
    }
  }
  return found;
}
/** Turning, the week then the month. @template {Dated} T @param {T[]} p @param {Day} today @param {number[]} marks */
const turningNow = (p, today, marks) => { const w = turning(p, today, marks, 7); return w.length ? w : turning(p, today, marks, 31); };

/** The birthday the tile is named for: the one most albums reach, the soonest of those tied. @param {Array<{ age: number, on: Day }>} list */
function turningMark(list) {
  if (!list.length) return null;
  /** @type {Map<number, { n: number, soon: number }>} */
  const by = new Map();
  for (const t of list) {
    const g = by.get(t.age) || { n: 0, soon: Infinity };
    g.n++; g.soon = Math.min(g.soon, num(t.on));
    by.set(t.age, g);
  }
  return [...by].sort((a, b) => b[1].n - a[1].n || a[1].soon - b[1].soon)[0][0];
}

/** A day moved on by one of Time Drift's steps (an unknown step is 3 months). @param {Day} at @param {string} st */
const step = (at, st) => (st === "1m" ? addMonths(at, 1) : st === "1y" ? addYears(at, 1) : addMonths(at, 3));

/**
 * Time Drift's next album from the clock `at`: one of those out before the next step, or the first out after it; back
 * to `from`'s first day when none is left. The clock after it is the album's own day moved on by the step.
 * @template {Dated} T @param {T[]} p @param {Day} at @param {string} st @param {number} from @param {() => number} rnd
 * @returns {{ al: T | null, next: Day, again: boolean }}
 */
function drift(p, at, st, from, rnd) {
  const dated = /** @type {Array<{ al: T, day: Day }>} */ ([]);
  for (const al of p) { const day = driftDay(al.date); if (day) dated.push({ al, day }); }
  let again = false;
  let later = dated.filter((x) => cmp(x.day, at) >= 0);
  if (!later.length) {
    again = true;
    at = { y: Math.max(1, from), m: 1, d: 1 };
    later = dated.filter((x) => cmp(x.day, at) >= 0);
    if (!later.length && dated.length) { at = dated.reduce((a, x) => (cmp(x.day, a) < 0 ? x.day : a), dated[0].day); later = dated; }   // the year set is after every album
  }
  if (!later.length) return { al: null, next: at, again };
  const end = step(at, st);
  const within = later.filter((x) => cmp(x.day, end) < 0);
  const first = later.reduce((a, x) => (cmp(x.day, a) < 0 ? x.day : a), later[0].day);
  const firsts = later.filter((x) => cmp(x.day, first) === 0);
  const list = within.length ? within : firsts;
  const pick = list[Math.floor(rnd() * list.length) % list.length];
  return { al: pick.al, next: step(cmp(pick.day, at) > 0 ? pick.day : at, st), again };
}

/** Spin a Year: the years the pool has albums of, each with them, oldest first. @template {Dated} T @param {T[]} p @returns {Map<number, T[]>} */
function years(p) {
  /** @type {Map<number, T[]>} */
  const by = new Map();
  for (const al of p) { const d = dateOf(al.date); if (d) { const l = by.get(d.year) || []; l.push(al); by.set(d.year, l); } }
  return new Map([...by].sort((a, b) => a[0] - b[0]));
}

/** A Year Ago: the windows, for each year before today back to `firstYear`, of its same day, ± `wide` days. @param {Day} today @param {number} firstYear @param {number} wide */
function agoWindows(today, firstYear, wide) {
  const w = [];
  for (let y = today.y - 1; y >= firstYear; y--) {
    const same = addYears(today, y - today.y);
    w.push({ from: addDays(same, -wide), to: addDays(same, wide) });
  }
  return w;
}

/**
 * One of `choices`, not one this tile chose lately while there is another; remembered as chosen (up to six, fewer
 * when there are fewer choices).
 * @template C @param {Map<string, string[]>} lately @param {string} tile @param {C[]} choices @param {(c: C) => string} keyOf
 * @param {() => number} rnd @returns {C}
 */
function fresh(lately, tile, choices, keyOf, rnd) {
  const was = lately.get(tile) || [];
  const free = choices.filter((c) => !was.includes(keyOf(c)));
  const from = free.length ? free : choices;
  const pick = from[Math.floor(rnd() * from.length) % from.length];
  const k = keyOf(pick);
  const now = was.filter((x) => x !== k).concat(k);
  while (now.length > Math.min(6, Math.max(0, choices.length - 1))) now.shift();
  lately.set(tile, now);
  return pick;
}

/** A day as the tiles say it: "11 December 1973", or "11 Dec" short. @param {Day} a @param {boolean} [year] */
const said = (a, year = true) => (year ? `${a.d} ${MONTHS[a.m - 1]} ${a.y}` : `${a.d} ${MONTHS[a.m - 1].slice(0, 3)}`);
/** A Time Drift clock: "March 1968"; short, "Mar 1968". @param {Day} a @param {boolean} [short] */
const month = (a, short) => `${short ? MONTHS[a.m - 1].slice(0, 3) : MONTHS[a.m - 1]} ${a.y}`;
/** The line under an album On This Day chose, from what is known of its date. @param {string | null | undefined} s */
function released(s) {
  const x = dateOf(s);
  if (!x) return "";
  if (x.month !== null && x.day !== null) return "Released " + said({ y: x.year, m: x.month, d: x.day });
  if (x.month !== null) return "Released " + month({ y: x.year, m: x.month, d: 1 });
  return "Released " + x.year;
}
/** The line under an album Turning chose. @param {number} age @param {Day} on @param {Day} today */
function turns(age, on, today) {
  const n = num(on) - num(today);
  return `Turns ${age} ` + (n === 0 ? "today" : n === 1 ? "tomorrow" : `on ${WEEKDAYS[new Date(num(on) * 86400000).getUTCDay()]} ${on.d} ${MONTHS[on.m - 1]}`);
}
/** "YYYY-MM-DD" → a day. @param {string} s @returns {Day | null} */
const parseDay = (s) => dayOf(s);
/** A day → "YYYY-MM-DD". @param {Day} a */
const dayText = (a) => `${String(a.y).padStart(4, "0")}-${String(a.m).padStart(2, "0")}-${String(a.d).padStart(2, "0")}`;

module.exports = { WIDE, STEPS, dateOf, dayOf, driftDay, pool, apart, onThisDay, turning, turningNow, turningMark, step, drift, years,
  agoWindows, fresh, said, month, released, turns, parseDay, dayText, addDays, addYears, addMonths, num };
