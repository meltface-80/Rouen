// @ts-check
"use strict";
/*
 * radio-gate.js — when Random Album Radio may top a zone up: each zone's working state, the hold after an append and
 * the re-look that follows one (moved out of index.js in 2.1.2-t15, unchanged), and the hold while Rouen's own plays
 * are being sent (new in 2.1.2-t15).
 *
 * Rouen's own plays (the owner, 2026-12-17, a box set's disc played): a run of tracks — a disc's Play Now, tracks
 * picked — goes to Roon one track at a time, and the first one's Play Now leaves the queue at one track. The radio read
 * that as a queue running out and appended a random album in the middle of the run: "two tracks at the top of the
 * queue followed by a random album and then the remaining tracks of that disc". Roon adds a disc in one go, so its own
 * radio never saw the gap. Now a play route's request (profiles' PLAY_ROUTES, Radio's switch aside) holds the top-up
 * for its zone while it is answered and for `settleMs` after the last one, and the zone is then looked at again: the
 * run's tracks are in the queue by then, so the radio adds an album only if the queue really is running out.
 *
 *   gate.state(zoneId)       the zone's working state (made on first use)
 *   gate.blocked(zoneId)     whether a top-up may not run now (one running, one just landed, or Rouen's plays sending)
 *   gate.recheck(zoneId)     the zone looked at again once the append's hold is over (one pending at a time)
 *   gate.forget(zoneId)      everything the zone remembers, dropped; gate.forgetAll() every zone's
 *   gate.playing(req, res, next)  Express middleware: a play route's request holds its zone's top-up
 */

const { PLAY_ROUTES } = require("./profiles/routes");

/**
 * Per-zone radio working state.
 *
 *   inFlight       a top-up is executing RIGHT NOW. Absolute re-entry guard — no time bound needed, because every
 *                  browse/load underneath it now carries a deadline, so it always terminates.
 *   appendedAt     when an append last landed. Suppresses a second one until the queue visibly grows or the hold lapses.
 *   strandedAt     this zone stopped WHILE our own append was in flight.
 *   resumed        a resume has been issued and accepted for this episode.
 *   resumeTries    attempts so far, so a zone that cannot start is not asked forever.
 *   playAuthorized we witnessed this zone run out naturally, so starting something fresh is authorised. A LATCH, not a
 *                  reading of zonePrevState: the transition is a single event, and the action it authorises may not
 *                  be able to run until several events later.
 * @typedef {{ inFlight: boolean, appendedAt: number, strandedAt: number, resumed: boolean, resumeTries: number,
 *             playAuthorized: boolean }} RadioState
 */

/** How long an append suppresses the next one, when the queue has not visibly grown to confirm it landed. */
const APPEND_HOLD_MS = 30000;
/** How long after Rouen's last play for a zone was answered before the radio may add to its queue. */
const SETTLE_MS = 4000;

/**
 * `handle` looks the zone at again (index.js's handleRadioZone, while its radio is on); `zoneOf` gives a zone's id from
 * its id or an output's. The clock and timers are given only by the tests.
 * @param {{ handle: (zoneId: string) => void, zoneOf: (id: string) => string, now?: () => number,
 *           setTimer?: typeof setTimeout, clearTimer?: typeof clearTimeout, appendHoldMs?: number, settleMs?: number }} deps
 */
function createRadioGate(deps) {
  const now = deps.now || Date.now;
  const setTimer = deps.setTimer || setTimeout;
  const clearTimer = deps.clearTimer || clearTimeout;
  const appendHoldMs = deps.appendHoldMs || APPEND_HOLD_MS;
  const settleMs = deps.settleMs || SETTLE_MS;

  /** @type {Record<string, RadioState>} */
  const busy = {};
  /** One pending re-examination per zone, at most. Cleared when it fires, when radio is switched off for the zone, and
   * when the zone goes away. @type {Record<string, any>} */
  const rechecks = {};
  /** Rouen's own plays per zone: how many are being answered, when the last was, whether a top-up waited on them, and
   * the re-look after them. @type {Map<string, { open: number, at: number, missed: boolean, timer: any }>} */
  const runs = new Map();

  /** @param {string} zoneId @returns {RadioState} */
  function state(zoneId) {
    return busy[zoneId] || (busy[zoneId] = {
      inFlight: false, appendedAt: 0, strandedAt: 0,
      resumed: false, resumeTries: 0, playAuthorized: false,
    });
  }

  /** Whether Rouen's own plays for the zone are being sent, or were a moment ago. @param {string} zoneId */
  function sending(zoneId) {
    const run = runs.get(zoneId);
    return !!run && (run.open > 0 || now() - run.at < settleMs);
  }

  /**
   * Is a top-up already in flight, or too soon after the last one, or Rouen's own plays being sent?
   *
   * The first two are deliberately separate. The old single "active + 30s" flag conflated them, and once browse/load
   * gained a 90s deadline a genuinely slow top-up could exceed 30s — at which point the guard let a SECOND one start
   * concurrently. Given the recovery path issues a queue-REPLACING Play Now, two overlapping top-ups is the one
   * combination that can destroy a queue.
   * @param {string} zoneId
   */
  function blocked(zoneId) {
    if (sending(zoneId)) { /** @type {{ missed: boolean }} */ (runs.get(zoneId)).missed = true; return true; }
    const st = busy[zoneId];
    if (!st) return false;
    if (st.inFlight) return true;
    return !!(st.appendedAt && (now() - st.appendedAt) < appendHoldMs);
  }

  /** @param {string} zid */
  function recheck(zid) {
    if (rechecks[zid]) return;
    const t = setTimer(() => {
      delete rechecks[zid];
      // Still working? Re-arm rather than acting: a top-up can legitimately run longer than this interval now that
      // each Roon call may take up to 90s, and re-entering here while one is in flight is how two albums end up
      // racing into one queue.
      if (busy[zid] && busy[zid].inFlight) { recheck(zid); return; }
      deps.handle(zid);
    }, appendHoldMs + 2000);
    if (t && t.unref) t.unref();   // a pending recheck must never hold the process open
    rechecks[zid] = t;
  }
  /** @param {string} zid */
  function cancel(zid) {
    if (!rechecks[zid]) return;
    clearTimer(rechecks[zid]);
    delete rechecks[zid];
  }

  /**
   * Everything a zone remembers, dropped. Called when the zone goes away and when the Core unpairs: a zone_id can come
   * back (regrouping, a Core reboot) and must not inherit an episode from before, or it would resume a queue nobody is
   * listening to.
   * @param {string} zoneId
   */
  function forget(zoneId) {
    delete busy[zoneId];
    cancel(zoneId);
    runs.delete(zoneId);   // its re-look, if one is pending, finds the run gone and does nothing
  }
  function forgetAll() { for (const z of [...Object.keys(busy), ...runs.keys()]) forget(z); }

  /** One of Rouen's plays for the zone begun; the function given back ends it (once). @param {string} zoneId */
  function begin(zoneId) {
    const run = runs.get(zoneId) || { open: 0, at: 0, missed: false, timer: null };
    runs.set(zoneId, run);
    run.open++;
    if (run.timer) { clearTimer(run.timer); run.timer = null; }
    let ended = false;
    return () => {
      if (ended || runs.get(zoneId) !== run) return;
      ended = true;
      run.open--;
      run.at = now();
      if (run.open > 0) return;
      // The last of them answered (begin() cleared any earlier timer): once they have settled, the zone looked at
      // again if a top-up waited on them.
      run.timer = setTimer(() => {
        if (runs.get(zoneId) !== run) return;   // forgotten, or another play begun (which clears this timer)
        runs.delete(zoneId);
        if (run.missed) deps.handle(zoneId);
      }, settleMs + 50);
      if (run.timer && run.timer.unref) run.timer.unref();
    };
  }

  /**
   * Express middleware: a play route's request (POST, profiles' PLAY_ROUTES) holds its zone's top-up while it is
   * answered and a moment after. Radio's own switch is left out: turning it on starts the radio there and then.
   * @param {any} req @param {any} res @param {() => void} next
   */
  function playing(req, res, next) {
    const field = req.method === "POST" && req.path !== "/api/radio" ? PLAY_ROUTES.get(req.path) : undefined;
    const id = field ? String((req.body || {})[field] || "") : "";
    if (id) {
      const end = begin(deps.zoneOf(id) || id);
      res.on("finish", end);
      res.on("close", end);
    }
    next();
  }

  return { state, blocked, recheck, forget, forgetAll, playing };
}

module.exports = { createRadioGate, APPEND_HOLD_MS, SETTLE_MS };
