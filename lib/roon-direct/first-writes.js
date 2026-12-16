// @ts-check
"use strict";
/*
 * first-writes.js — the first write of each kind after an update, read back before a second is sent
 * (dev/design/roon-native.md §3, 2.1.1-t10; gap 5 of the risk analysis of Rouen's writes, the owner, 2026-12-15:
 * "Read back first write").
 *
 * Some writes carry a state as a plain number (a heart's favourite or ban, Listen Later's state, a queue move's place,
 * repeat; and from 2.1.1-t22 a play's place in the queue, Add Next or Queue, and an add's or a move's in a Roon playlist). After an update of Rouen or of the server, the first write of each kind is read back by the module that makes
 * it, which says here what the read showed:
 *
 *   gate(kind)            before a write: { go: true, first } (first: this one is read back, and a second of its kind is
 *                         refused until it is), or { go: false, why, status } (off since a read-back, an update's check
 *                         pending, or a first one still being read back: `checking`)
 *   turn(kind)            gate(), waiting for a first one still being read back (up to TURN_MS) rather than refused: what
 *                         a write that can't hold the session's turn while it waits asks (Listen later, repeat; the review)
 *   shown(kind)           read back as sent: checked until the next update
 *   otherwise(kind, why)  read back as something else: off until the next update, kept across restarts
 *   unknown(kind)         not read back: not checked, and the next write is the first again
 *   late(kind, ok, why)   a read-back that came after unknown() (a heart's, at the next library read): counts only while
 *                         the kind is still unchecked
 *   offWhy(kind)          why the kind is off since a read-back, or null: asked without starting a check (a heart's state)
 *   heldWhy(kind)         offWhy(), or why an update's check is pending: what gate() would refuse at once, asked without
 *                         starting a check by a write that makes something first (a new Roon playlist, 2.1.1-t22)
 *   status()              for the Native mode board: each kind, checked, off and why, or not used yet
 *
 * What it keeps (settings.json's roonDirect.firstWrites, through `store`) is tied to the versions it is for (`since`:
 * Rouen's version, the server's and the server's id, as the check after every update recorded them; null while that
 * check is pending). Another `since` starts every kind unchecked again — another as stage1.js's paired() counts an update:
 * Rouen's version or the server's id differing, or the server's version where both are known (one read with none, a server
 * found by SOOD, native-remote.md §19.21, is no update; the review).
 */

/** The kinds, and what each is called where it is said. */
const KINDS = Object.freeze({ albumHearts: "album hearts", trackHearts: "track hearts", later: "Listen later",
  queueMoves: "queue moves", repeat: "repeat",
  // Where a play or a playlist change puts its tracks (2.1.1-t22): read back by first-places.js.
  playNext: "Add Next plays", playQueue: "Queue plays", playlistAdds: "playlist adds", playlistMoves: "playlist moves" });
/** A first write still waiting to be read back after this long has lost its answer: the next write is the first again. */
const CHECK_MS = 5 * 60 * 1000;
/** How long a write waits for its kind's first to be read back (seconds as a rule: Listen later's list read for 10 s at most). */
const TURN_MS = 30 * 1000;
const PENDING = "Native mode is checking your server after an update.";

/**
 * What settings.json holds of it, read safely: anything else is nothing kept.
 * @param {any} v @returns {{ since: string, checked: Record<string, number>, off: Record<string, { why: string, at: number }> } | null}
 */
function kept(v) {
  if (!v || typeof v !== "object" || typeof v.since !== "string") return null;
  /** @type {Record<string, number>} */
  const checked = {};
  /** @type {Record<string, { why: string, at: number }>} */
  const off = {};
  for (const k of Object.keys(KINDS)) {
    if (v.checked && typeof v.checked[k] === "number") checked[k] = v.checked[k];
    const o = v.off && v.off[k];
    if (o && typeof o.why === "string") off[k] = { why: o.why, at: typeof o.at === "number" ? o.at : 0 };
  }
  return { since: v.since, checked, off };
}

/**
 * Whether two `since` are the same versions: Rouen's and the server's id alike, and the server's version alike or unknown
 * on either side (stage1.js paired(): no update then).
 * @param {string} a @param {string} b
 */
function sameVersions(a, b) {
  if (a === b) return true;
  const x = a.split("|"), y = b.split("|");
  return x.length === 3 && y.length === 3 && x[0] === y[0] && x[2] === y[2] && (!x[1] || !y[1]);
}

/**
 * @param {{ store: { load(): any, save(v: any): void }, since: () => string | null, log?: (line: string) => void,
 *           now?: () => number, turnMs?: number }} deps
 */
function createFirstWrites(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  const turnMs = deps.turnMs === undefined ? TURN_MS : deps.turnMs;
  /** Each kind whose first write is being read back, and since when: memory only, so a restart reads back again. @type {Map<string, number>} */
  const checking = new Map();
  /** Writes waiting for their kind's first to be read back (turn), woken when it is. @type {Map<string, Set<() => void>>} */
  const waiting = new Map();
  /** A kind's first read back, or let go: those waiting for it ask again. @param {string} kind */
  function done(kind) {
    checking.delete(kind);
    const w = waiting.get(kind);
    if (w) for (const wake of [...w]) wake();
  }

  /** What is kept for the versions now, started afresh when they changed; null while the check after an update is pending. */
  function state() {
    const since = deps.since();
    if (since === null) return null;
    const s = kept(deps.store.load());
    if (s && sameVersions(s.since, since)) {
      // The server's version known now where it wasn't: kept, so its next change is seen as one.
      if (s.since !== since && since.split("|")[1]) { s.since = since; deps.store.save(s); }
      return s;
    }
    for (const k of [...checking.keys()]) done(k);
    const fresh = { since, checked: {}, off: {} };
    deps.store.save(fresh);
    if (s) log("first writes: an update (" + since + "); each kind is read back on its first write again");
    return fresh;
  }
  /** @param {any} s */
  const save = (s) => { deps.store.save(s); };
  /** @param {string} kind */
  const named = (kind) => KINDS[/** @type {keyof typeof KINDS} */ (kind)] || kind;

  /** Read back as sent: checked until the next update. @param {keyof typeof KINDS} kind */
  function shown(kind) {
    done(kind);
    const s = state();
    if (!s || s.checked[kind] || s.off[kind]) return;
    s.checked[kind] = now();
    save(s);
    log(`first writes: ${named(kind)} read back as sent since the last update`);
  }
  /** Read back as something else: off until the next update. @param {keyof typeof KINDS} kind @param {string} why */
  function otherwise(kind, why) {
    done(kind);
    const s = state();
    if (!s || s.off[kind]) return;
    delete s.checked[kind];
    s.off[kind] = { why, at: now() };
    save(s);
    log(`first writes: ${named(kind)} off until Rouen or your server updates again: ${why}`);
  }

  /**
   * Whether a write of this kind may go, and whether it is the first since the update.
   * @param {keyof typeof KINDS} kind
   * @returns {{ go: true, first: boolean } | { go: false, why: string, status: number, checking?: true }}
   */
  function gate(kind) {
    const s = state();
    if (!s) return { go: false, why: PENDING, status: 503 };
    if (s.off[kind]) return { go: false, why: s.off[kind].why, status: 409 };
    if (s.checked[kind]) return { go: true, first: false };
    const at = checking.get(kind);
    if (at !== undefined && now() - at < CHECK_MS) {
      return { go: false, why: `Rouen is reading back its first ${named(kind)} change since the last update; try again in a moment.`, status: 503, checking: true };
    }
    checking.set(kind, now());
    return { go: true, first: true };
  }
  /** Until the kind's first is read back, or `ms` has passed. @param {string} kind @param {number} ms @returns {Promise<void>} */
  function readBack(kind, ms) {
    return new Promise((resolve) => {
      const w = waiting.get(kind) || new Set();
      waiting.set(kind, w);
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let t;
      const wake = () => { clearTimeout(t); w.delete(wake); if (!w.size) waiting.delete(kind); resolve(); };
      t = setTimeout(wake, ms);
      w.add(wake);
    });
  }

  return {
    gate,
    /**
     * gate(), waiting while the kind's first is being read back (up to turnMs) instead of refused: a second change made
     * while the first is read back goes once it has been, not by another way (the review: Listen later's own list, the
     * official API's repeat). Off and pending are said at once.
     * @param {keyof typeof KINDS} kind
     * @returns {Promise<ReturnType<typeof gate>>}
     */
    async turn(kind) {
      const until = Date.now() + turnMs;
      for (;;) {
        const g = gate(kind);
        if (!("checking" in g)) return g;   // going, off or pending: at once
        const left = until - Date.now();
        if (left <= 0) return g;
        await readBack(kind, left);
      }
    },
    shown,
    otherwise,
    /** @param {keyof typeof KINDS} kind @returns {string | null} */
    offWhy(kind) {
      const s = state();
      return s && s.off[kind] ? s.off[kind].why : null;
    },
    /** @param {keyof typeof KINDS} kind @returns {string | null} */
    heldWhy(kind) {
      const s = state();
      return !s ? PENDING : s.off[kind] ? s.off[kind].why : null;
    },
    /** @param {keyof typeof KINDS} kind */
    unknown(kind) {
      const was = checking.has(kind);
      done(kind);
      if (was) log(`first writes: ${named(kind)} not read back; the next one is read back as the first`);
    },
    /**
     * A read-back that came later, for a write made while the kind was unchecked: counted only while it still is.
     * @param {keyof typeof KINDS} kind @param {boolean} ok @param {string} why
     */
    late(kind, ok, why) {
      const s = state();
      if (!s || s.checked[kind] || s.off[kind]) return;
      if (ok) shown(kind);
      else otherwise(kind, why);
    },
    /** @returns {{ since: string | null, kinds: Array<{ kind: string, name: string, state: "checked" | "off" | "checking" | "unused", why?: string }> }} */
    status() {
      const s = state();
      return { since: s ? s.since : null, kinds: Object.keys(KINDS).map((k) => {
        const name = named(k);
        if (!s) return { kind: k, name, state: /** @type {"unused"} */ ("unused") };
        if (s.off[k]) return { kind: k, name, state: /** @type {"off"} */ ("off"), why: s.off[k].why };
        if (s.checked[k]) return { kind: k, name, state: /** @type {"checked"} */ ("checked") };
        const at = checking.get(k);
        return { kind: k, name, state: at !== undefined && now() - at < CHECK_MS ? /** @type {"checking"} */ ("checking") : /** @type {"unused"} */ ("unused") };
      }) };
    },
  };
}

module.exports = { createFirstWrites, kept, sameVersions, KINDS, CHECK_MS, TURN_MS, PENDING };
