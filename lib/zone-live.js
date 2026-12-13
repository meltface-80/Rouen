// @ts-check
"use strict";
/*
 * zone-live.js — the zones every part of Rouen reads, your server's own first (dev/design/native-remote.md §18.3,
 * 2.0.9). Two feeds, one map:
 *
 *   the server's own   the Zone and Endpoint objects the native connection holds, said in the official zone shape
 *                      (lib/roon-direct/zone-feed.js); the zones are the server's Transport's own list
 *   the official API   subscribe_zones, as before: the fallback, and what the server's own can't yet say (a channel's
 *                      or an audio input's now playing, the svg icon, artist images, source controls)
 *
 * A zone's fields are the server's own wherever it has them; the rest stay the official zone's. Its now playing is the
 * server's own when it could be read whole, else the official one; nothing playing natively is nothing playing. The
 * zones are the official ones and those the server lists; a zone goes when neither has it. Without the native
 * connection, the map is the official feed, exactly as before.
 *
 * The hooks are index.js's per-zone handling (Radio, scrobbles, the transition log, the waveform's next-track peek), run
 * as they were for the official feed: `added` for a zone first seen (never a start: Radio waits for a change), `changed` when it
 * changed in anything but its position (the position moves every second; it is kept in the map without a hook, as the
 * official SDK's zones_seek_changed always was), `removed` when it goes, `reset` before a fresh snapshot.
 *
 * Stale: a native connection still up but no longer pushing would hold every zone where it was. So when the official
 * feed says zones changed and the server's own objects moved neither shortly before nor within FRESH_MS after, the
 * server's own zones are taken as stale and the official ones stand whole, until the server's own push again.
 *
 * A cover: the server's own key is said as the official twin the library paired it with (`twin`), else the official
 * now playing's when that is the same track, else the server's own (/api/image serves either); the official artist
 * images stand for the same track.
 */
const { zonesOf, MOVES } = require("./roon-direct/zone-feed");

/** How long after an official change the server's own objects have to move, and how long before counts too. */
const FRESH_MS = 3000, EARLY_MS = 1000;

/** What moves every second: not a change worth the hooks. */
const TICKS = new Set(["seek_position", "queue_time_remaining"]);

/** A zone as compared for the hooks: without what ticks. @param {any} z */
function sig(z) {
  return JSON.stringify(z, (k, v) => (TICKS.has(k) ? undefined : v));
}

/** Whether two now playings are the same track, as their lines say. @param {any} a @param {any} b */
function sameTrack(a, b) {
  const l = (/** @type {any} */ n) => (n && n.three_line ? [n.three_line.line1, n.three_line.line3].join("\n") : null);
  return !!a && !!b && l(a) !== null && l(a) === l(b);
}

/**
 * @typedef {{ reset?: () => void, added?: (z: any) => void, changed?: (z: any) => void, removed?: (zoneId: string) => void }} Hooks
 * @param {{ hooks?: Hooks, log?: (line: string) => void, debounceMs?: number, freshMs?: number,
 *   twin?: (key: string) => string | null, now?: () => number }} deps
 */
function createZoneLive(deps) {
  const hooks = deps.hooks || {};
  const log = deps.log || (() => {});
  const debounceMs = deps.debounceMs === undefined ? 50 : deps.debounceMs;
  const freshMs = deps.freshMs === undefined ? FRESH_MS : deps.freshMs;
  const twin = deps.twin || (() => null);
  const now = deps.now || Date.now;
  /** The merged zones by id: one object for the life of the process, which index.js's `zones` is. @type {Record<string, any>} */
  const map = {};
  /** The official feed's zones, as the SDK keeps them (it updates their position in place). @type {Map<string, any>} */
  const official = new Map();
  /** @type {ReturnType<typeof zonesOf> | null} */
  let native = null;
  /** @type {any} */
  let graph = null;
  /** @type {((o: any) => void) | null} */
  let watcher = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** The signature last told to the hooks, per zone. @type {Map<string, string>} */
  const told = new Map();
  let lastSaid = "", reads = 0;
  /** When the server's own objects last moved a zone; whether they are stale; the pending check. */
  let lastPush = 0, stale = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let guard = null;

  /** One zone, merged. @param {string} id */
  function merged(id) {
    const off = official.get(id);
    const nat = native ? native.zones.get(id) : undefined;
    if (!nat || (stale && off)) return off;
    /** @type {Record<string, any>} */
    const z = Object.assign({}, off || {}, nat.zone);
    const offOutputs = new Map(((off && off.outputs) || []).map((/** @type {any} */ o) => [o.output_id, o]));
    z.outputs = nat.zone.outputs.map((/** @type {any} */ o) => {
      const out = Object.assign({}, offOutputs.get(o.output_id) || {}, o);
      if (!("volume" in o)) delete out.volume;   // the server's own says it has none now
      return out;
    });
    if (nat.nowPlaying === "native") z.now_playing = nowPlaying(nat.zone.now_playing, off && off.now_playing);
    else if (nat.nowPlaying === "unread" && off && off.now_playing) z.now_playing = off.now_playing;
    else delete z.now_playing;
    return z;
  }

  /**
   * The server's own now playing, its cover said by the official key where one is known, the official artist images
   * kept for the same track. @param {any} np @param {any} offNp
   */
  function nowPlaying(np, offNp) {
    const same = sameTrack(np, offNp);
    const out = Object.assign({}, np);
    const key = np.image_key ? twin(np.image_key) || (same && offNp.image_key) || np.image_key : same ? offNp.image_key : undefined;
    if (key) out.image_key = key; else delete out.image_key;
    if (same && offNp.artist_image_keys) out.artist_image_keys = offNp.artist_image_keys;
    return out;
  }

  /** The zones there are: the official feed's, and the server's own list when it was read whole. */
  function ids() {
    const out = new Set(official.keys());
    if (native && native.listed) for (const id of native.zones.keys()) out.add(id);
    return out;
  }

  /**
   * The map made what the feeds say, and the hooks told what changed. `force`: these official zones were pushed as
   * changed, so told even when only their position moved (as every zones_changed was before).
   * @param {{ force?: Set<string> }} [o]
   */
  function settle(o = {}) {
    const now = ids();
    for (const id of Object.keys(map)) {
      if (now.has(id)) continue;
      // Told while still in the map, so the hook can see what it was.
      if (hooks.removed) hooks.removed(id);
      delete map[id];
      told.delete(id);
    }
    for (const id of now) {
      const z = merged(id);
      if (!z) continue;
      map[id] = z;
      const s = sig(z), was = told.get(id);
      if (was === undefined) { told.set(id, s); if (hooks.added) hooks.added(z); }
      else if (was !== s || (o.force && o.force.has(id))) { told.set(id, s); if (hooks.changed) hooks.changed(z); }
    }
  }

  /** The server's own zones read again from the graph. */
  function readNative() {
    timer = null;
    if (!graph) return;
    reads++;
    try { native = zonesOf(graph); }
    catch (e) {
      // A read that fails is the server's own zones unread this time: the last read stands (no flapping to the
      // official ones and back), said once per kind.
      if (lastSaid !== e.message) { lastSaid = e.message; log("couldn't read your server's zones: " + e.message); }
    }
    settle();
  }

  return {
    /** The merged zones by id (index.js's `zones`). */
    map,
    /**
     * The official API's subscribe_zones callback.
     * @param {string} cmd @param {any} data
     */
    official(cmd, data) {
      if (cmd === "Subscribed") {
        official.clear();
        for (const z of (data && data.zones) || []) official.set(z.zone_id, z);
        for (const id of Object.keys(map)) delete map[id];
        told.clear();
        if (hooks.reset) hooks.reset();
        settle();
        return;
      }
      if (cmd !== "Changed" || !data) return;
      /** @type {Set<string>} */
      const force = new Set();
      for (const id of data.zones_removed || []) official.delete(id);
      for (const z of data.zones_added || []) official.set(z.zone_id, z);
      for (const z of data.zones_changed || []) { official.set(z.zone_id, z); force.add(z.zone_id); }
      if (graph && !stale && !guard && (force.size || (data.zones_added || []).length)) {
        const asked = now();
        guard = setTimeout(() => {
          guard = null;
          if (!graph || lastPush >= asked - EARLY_MS) return;
          stale = true;
          log("your server's own zones stopped moving; the official ones stand until they move again");
          settle();
        }, freshMs);
        if (typeof guard.unref === "function") guard.unref();
      }
      // zones_seek_changed: the SDK has moved the position in the zone it keeps, the same object as here.
      settle({ force });
    },
    /** The official feed gone (unpaired): its zones go with it; the server's own fill the map at their next push. */
    officialGone() {
      official.clear();
      for (const id of Object.keys(map)) delete map[id];
      told.clear();
    },
    /**
     * The native connection's graph, watched from now on; the zones read at once.
     * @param {any} g
     */
    attach(g) {
      if (graph === g) return;
      this.detach();
      graph = g;
      // Only a push that can move a zone reads them again: a zone's kind of object, or one the last read named (its
      // track, album, lists); the library's pages, thousands at a time, don't.
      watcher = (/** @type {any} */ o) => {
        if (!o || !(MOVES.test(String(o.typeName || "")) || (native && native.touched.has(String(o.oid))))) return;
        lastPush = now();
        if (stale) { stale = false; log("your server's own zones are moving again"); }
        if (!timer) timer = setTimeout(readNative, debounceMs);
      };
      g.watchers.add(watcher);
      lastPush = now(); stale = false;
      readNative();
    },
    /** The native connection gone: the official zones alone. */
    detach() {
      if (graph && watcher) graph.watchers.delete(watcher);
      if (timer) { clearTimeout(timer); timer = null; }
      if (guard) { clearTimeout(guard); guard = null; }
      graph = null; watcher = null; stale = false;
      if (native) { native = null; settle(); }
    },
    /** What each zone's fields come from, for the status board and the logs. */
    status() {
      const zones = native ? [...native.zones.values()] : [];
      return { native: !!native, stale, listed: !!(native && native.listed), zones: zones.length,
        nowPlaying: { native: zones.filter((z) => z.nowPlaying === "native").length, official: zones.filter((z) => z.nowPlaying === "unread").length },
        official: official.size, reads };
    },
  };
}

module.exports = { createZoneLive, sig };
