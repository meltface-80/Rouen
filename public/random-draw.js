// @ts-check
/*
 * random-draw.js — the one random draw of your whole library (the owner, 2026-12-13): the Home "Random albums" row
 * and the Random albums wall its title opens show the same albums in the same order, and Back to Home shows them
 * again. The draw changes only when Refresh is pressed, or at midnight (local time), once a day.
 *
 * A draw is a seed: the server's seededPick (lib/seeded-draw.js) orders the library by it and takes the first N, so
 * the row's 30 are the first 30 of the wall's however many, for the same seed. Kept in this device's storage, so a
 * reopen the same day shows the same draw.
 *
 *   RouenRandomDraw.seed()               the draw's seed
 *   RouenRandomDraw.at()                 when it was drawn (ms; 0 never)
 *   RouenRandomDraw.rollIfDue(now?)      a new draw if the last was drawn before today's midnight; true if it rolled
 *   RouenRandomDraw.roll(now?)           a new draw now (Refresh)
 *   RouenRandomDraw.armMidnight(fn)      at each midnight while the page is open: a new draw, then fn()
 *   RouenRandomDraw.untilMidnight(now?)  ms from now to the next local midnight
 *
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 */

const RouenRandomDraw = (() => {
  const newSeed = () => Math.floor(Math.random() * 1e9) + 1;
  /** The local calendar day a time falls on, as one number. @param {number} ms */
  const dayOf = (ms) => { const d = new Date(ms); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); };
  /** @param {number} [now] */
  function untilMidnight(now = Date.now()) {
    const d = new Date(now);
    d.setHours(24, 0, 0, 0);   // the next local midnight (a DST day included: setHours counts wall-clock time)
    return d.getTime() - now;
  }
  const KEY = "rra-random-draw";
  const draw = { seed: newSeed(), at: 0 };
  try {
    const kept = JSON.parse((typeof localStorage !== "undefined" && localStorage.getItem(KEY)) || "null");
    if (kept && typeof kept.seed === "number" && kept.seed > 0 && typeof kept.at === "number" && kept.at > 0) {
      draw.seed = kept.seed; draw.at = kept.at;
    }
  } catch (e) { /* unreadable or no storage (private browsing): a new draw, as on a first open */ }

  /** @param {number} [now] */
  function roll(now = Date.now()) {
    draw.seed = newSeed();
    draw.at = now;
    try { if (typeof localStorage !== "undefined") localStorage.setItem(KEY, JSON.stringify(draw)); }
    catch (e) { /* no storage: the draw holds while the page is open, which is all a private window keeps */ }
  }
  /** @param {number} [now] */
  function rollIfDue(now = Date.now()) {
    if (draw.at && dayOf(draw.at) === dayOf(now) && draw.at <= now) return false;
    roll(now);
    return true;
  }
  /** @param {() => void} fn */
  function armMidnight(fn) {
    // A second past it, so the clock reads the new day; a sleeping tab's timer fires on waking, late but not missed.
    setTimeout(() => { if (rollIfDue()) fn(); armMidnight(fn); }, untilMidnight() + 1000);
  }

  return { seed: () => draw.seed, at: () => draw.at, roll, rollIfDue, armMidnight, untilMidnight, dayOf };
})();

// Node (the test suite) rather than the browser, as sharecard-genres.js.
if (typeof module !== "undefined" && module.exports) module.exports = RouenRandomDraw;
else /** @type {any} */ (window).RouenRandomDraw = RouenRandomDraw;
