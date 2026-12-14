// @ts-check
"use strict";
/*
 * devices-first.js — grouping, transfer, pause all, mute all, standby and the convenience switch (native-remote.md
 * §19.8, 2.0.10-t9): through your server itself first (lib/roon-direct/devices.js), the official API otherwise and as
 * the way back. It has the official transport service's shape for these eight calls (a callback of (err, via)), so the
 * routes that called RoonApiTransport call it in its place, their own fallbacks (a keyed standby refused) unchanged.
 *
 * A safe control sent and not seen (pause all, mute all, standby) is sent again through the official API, unless a
 * newer control for the same thing has been asked for since: sending the older one again would undo it (mute all then
 * unmute all ending muted), as createNativeFirst's resend is guarded (transport.js).
 */

/**
 * @typedef {{ group_outputs(ids: string[], cb: (err: any) => void): void, ungroup_outputs(ids: string[], cb: (err: any) => void): void,
 *             transfer_zone(from: string, to: string, cb: (err: any) => void): void, pause_all(cb: (err: any) => void): void,
 *             mute_all(how: string, cb: (err: any) => void): void, standby(id: string, opts: any, cb: (err: any) => void): void,
 *             toggle_standby(id: string, opts: any, cb: (err: any) => void): void,
 *             convenience_switch(id: string, opts: any, cb: (err: any) => void): void }} Official
 * @typedef {ReturnType<typeof import("../roon-direct/devices").createDevices>} Native
 * @typedef {(err: any, via?: { via: "roon" | "official", why?: string }) => void} Reply
 */

/**
 * @param {{ official: () => Official | null, native: () => Native | null, log?: (line: string) => void }} d
 *   official: the official API's transport service now, or null when not paired
 */
function createDevicesFirst(d) {
  const log = d.log || ((/** @type {string} */ line) => { console.log("[devices] " + line); });
  /** The newest control asked for, by what it acts on. @type {Map<string, number>} */
  const latest = new Map();
  /**
   * @param {string} what @param {string} target  what it acts on: a newer control for it makes an older one's resend stale
   * @param {(n: Native) => Promise<any>} natively
   * @param {(t: Official, done: (err: any) => void) => void} official @param {Reply} reply
   */
  function run(what, target, natively, official, reply) {
    // A route's answer may throw (a response already sent): logged, never an unhandled rejection.
    /** @type {Reply} */
    const cb = (err, via) => { try { reply(err, via); } catch (e) { log(`${what}: the answer failed: ${/** @type {any} */ (e).message}`); } };
    /** @param {string | null} why */
    const officially = (why) => {
      const t = d.official();
      if (!t) return cb("Not paired with Roon Core", { via: "official" });
      // A throw from the official client (its connection gone mid-call) is the answer, not an unhandled rejection.
      try { official(t, (err) => cb(err, why ? { via: "official", why } : { via: "official" })); } catch (e) { cb(String(/** @type {any} */ (e).message || e), { via: "official" }); }
    };
    const gen = (latest.get(target) || 0) + 1;
    latest.set(target, gen);
    const n = d.native();
    if (!n) return officially(null);
    natively(n).then((r) => {
      if (r.ok === true) return cb(null, { via: "roon" });
      if (r.official !== undefined) {
        log(`${what}: through the official API (${r.official})`);
        return officially(r.official);
      }
      if (r.again !== undefined) {
        // Overtaken: not seen because a newer control followed it, perhaps; never sent again over it.
        if (latest.get(target) !== gen) return cb(null, { via: "roon", why: "A newer control followed it." });
        log(`${what}: not seen from your server; sent again through the official API (${r.again})`);
        return officially(r.again);
      }
      cb(r.error, { via: "roon" });
    }, (/** @type {any} */ e) => {
      // A throw before anything was sent (devices.js answers a send's own failures): the official API takes it.
      log(`${what}: native mode couldn't send it: ${e && e.message}`);
      officially(String(e && e.message));
    });
  }
  /** The control_key an official call's options name, if any. @param {any} opts */
  const keyOf = (opts) => (opts && typeof opts.control_key === "string" ? opts.control_key : undefined);
  return {
    /** @param {string[]} ids @param {Reply} cb */
    group_outputs: (ids, cb) => run("group", "group", (n) => n.group(ids), (t, done) => t.group_outputs(ids, done), cb),
    /** @param {string[]} ids @param {Reply} cb */
    ungroup_outputs: (ids, cb) => run("ungroup", "group", (n) => n.ungroup(ids), (t, done) => t.ungroup_outputs(ids, done), cb),
    /** @param {string} from @param {string} to @param {Reply} cb */
    transfer_zone: (from, to, cb) => run("transfer", "transfer", (n) => n.transfer(from, to), (t, done) => t.transfer_zone(from, to, done), cb),
    /** @param {Reply} cb */
    pause_all: (cb) => run("pause all", "pause all", (n) => n.pauseAll(), (t, done) => t.pause_all(done), cb),
    /** @param {string} how  mute | unmute @param {Reply} cb */
    mute_all: (how, cb) => run(how + " all", "mute all", (n) => n.muteAll(how === "mute"), (t, done) => t.mute_all(how, done), cb),
    /** @param {string} id @param {any} opts @param {Reply} cb */
    standby: (id, opts, cb) => run("standby", "power " + id, (n) => n.standby(id, keyOf(opts)), (t, done) => t.standby(id, opts, done), cb),
    /** @param {string} id @param {any} opts @param {Reply} cb */
    toggle_standby: (id, opts, cb) => {
      const key = keyOf(opts);
      // The official API's toggle needs a key (req_toggle_standby): without one there is nothing to send natively.
      if (key === undefined) return run("standby toggle", "power " + id, () => Promise.resolve({ official: "no source control named" }), (t, done) => t.toggle_standby(id, opts, done), cb);
      run("standby toggle", "power " + id, (n) => n.toggle(id, key), (t, done) => t.toggle_standby(id, opts, done), cb);
    },
    /** @param {string} id @param {any} opts @param {Reply} cb */
    convenience_switch: (id, opts, cb) => run("convenience switch", "power " + id, (n) => n.convenience(id, keyOf(opts)), (t, done) => t.convenience_switch(id, opts, done), cb),
  };
}

module.exports = { createDevicesFirst };
