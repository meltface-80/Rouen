// @ts-check
"use strict";
/*
 * write-tests.js — the switch that lets a hand-run test link write to your server (2.1.1-t9; gap 8 of the review of
 * what Rouen writes, the owner, 2026-12-15: "Switch, off after 1 h"; dev/design/roon-native.md §3).
 *
 * The links that try a write by hand (the profile, playlist-edit and queue-edit probes, a Dynamic Playlist made or a
 * smart playlist updated in Roon, a Parametric EQ band sent) are plain GET links, so a link opened by mistake, or one a
 * browser loads ahead, used to write. Now each such write runs only while Settings → Updates' "Allow write tests" is
 * on. The switch turns itself off an hour after it is turned on, and is off at every start (it is kept in memory only).
 *
 * The guard wraps the objects the links reach (services.js), never the routes, so what else uses them (the Dynamic
 * Playlists' move uses the same maker) is untouched; a route only says the refusal (`answer`).
 *
 *   GET  /api/write-tests             → { on, until, leftMs }   until: ISO time it turns off, or null; leftMs: how long
 *                                                                 until then by the server's clock (0 when off)
 *   POST /api/write-tests { on }      → the same               on: true for an hour from now, false at once; else 400
 *
 * The switch is asked first: off, a link's write is refused before the link checks what it was given (the review: a
 * link with a bad band or zone says so only once the switch is on; nothing is written either way).
 */

const HOUR_MS = 60 * 60 * 1000;
const OFF = "Write tests are off. Turn on Allow write tests in Settings → Updates (Updates & Logging in the app), then " +
  "open this link again: it turns itself off after an hour.";

/**
 * @param {{ now?: () => number, log?: (line: string) => void }} [deps]
 */
function createWriteTests(deps = {}) {
  const now = deps.now || Date.now;
  const log = deps.log || (() => {});
  /** When the switch turns itself off, ms; 0 when off. */
  let until = 0;
  const allowed = () => until > 0 && now() < until;
  const status = () => (allowed() ? { on: true, until: new Date(until).toISOString(), leftMs: until - now() } : { on: false, until: null, leftMs: 0 });
  return {
    /** Whether a hand-run link may write now. */
    allowed,
    /** @returns {{ on: boolean, until: string | null, leftMs: number }} */
    status,
    /**
     * On for an hour from now (turning it on again starts the hour again), or off at once.
     * @param {boolean} on @returns {{ on: boolean, until: string | null, leftMs: number }}
     */
    set(on) {
      until = on ? now() + HOUR_MS : 0;
      log(on ? "write tests: allowed for an hour (Settings → Updates)" : "write tests: off");
      return status();
    },
  };
}

/** @typedef {ReturnType<typeof createWriteTests>} WriteTests */

/** @returns {{ error: string, status: number, writeTests: "off" }} what a guarded call answers while the switch is off */
const refusal = () => ({ error: OFF, status: 403, writeTests: "off" });

/** @param {any} out @returns {boolean} whether an answer is the switch's refusal */
const refused = (out) => !!out && out.writeTests === "off" && out.status === 403;

/**
 * The same object, with one method waiting for the switch: while it is off, a call that would write answers the refusal
 * and reaches nothing. The object itself is not changed, so whoever holds it unwrapped is untouched.
 * @template {Record<string, any>} T
 * @param {WriteTests} wt @param {T} obj @param {keyof T & string} method
 * @param {(...args: any[]) => boolean} [writes]  whether a call with these arguments writes (else it runs as before)
 * @returns {T}
 */
function guard(wt, obj, method, writes = () => true) {
  if (!obj) return obj;
  const fn = obj[method];
  return Object.assign({}, obj, {
    [method]: (/** @type {any[]} */ ...args) => (writes(...args) && !wt.allowed() ? Promise.resolve(refusal()) : fn.apply(obj, args)),
  });
}

/**
 * A route's answer: the refusal as a 403, anything else as it was.
 * @param {any} res @param {any} out
 */
function answer(res, out) {
  if (refused(out)) return res.status(403).json({ error: out.error, writeTests: "off" });
  return res.json(out);
}

/**
 * @param {{ get: Function, post: Function }} app @param {WriteTests} wt
 */
function mountWriteTests(app, wt) {
  app.get("/api/write-tests", (/** @type {any} */ _req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    res.json(wt.status());
  });
  app.post("/api/write-tests", (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    const on = req.body && req.body.on;
    if (typeof on !== "boolean") return res.status(400).json({ error: "on takes true or false" });
    res.json(wt.set(on));
  });
}

module.exports = { createWriteTests, guard, answer, refused, refusal, mountWriteTests, HOUR_MS, OFF };
