// @ts-check
"use strict";
/*
 * handover.js — the queue follows the phone, home and away (dev/design/queue-transfer.md §2, 2.0.9-t12; the owner,
 * 2026-12-12: "Yes, build it that way"), as Mandarin's item 570 does it.
 *
 *   GET  /api/settings/transfer                         → { out, in, homeZone, zones: [{ id, name }] } (the home zones to choose from)
 *   POST /api/settings/transfer  { out?, in?, homeZone? } → { out, in, homeZone } as stored
 *   POST /api/phone/take         { device_id }           → { moved, name } | { none, why } | 503 (the phone unknown, or its zone not in Roon yet)
 *   POST /api/phone/give         { device_id }           → { moved, name } | { none, why } | 409 "<zone> is playing"
 *
 * The phone is a Roon zone of its own ("Rouen <phone>", android-app.md §4.23), so a move is Roon's transfer_zone between
 * a home zone and the phone's, held paused at the end. The app (HomeAway.kt) asks as it leaves home and comes back.
 */
const { zoneNamed } = require("./routes");

const ID = /^[0-9a-f]{32}$/;
/** How often Roon's zones are looked at for the last one that played. */
const EVERY_MS = 5000;
/** The second pause, for a zone Roon starts as the move lands. */
const AGAIN_MS = 1500;
const DEFAULTS = Object.freeze({ out: true, in: true, homeZone: "" });

/**
 * @typedef {{ zone_id: string, display_name?: string, state?: string, now_playing?: any, queue_items_remaining?: number }} Zone
 * @typedef {{ out: boolean, in: boolean, homeZone: string }} Prefs
 * @typedef {{ status: number, body: Record<string, any> }} Answer
 */

/**
 * @param {{ zones: () => Record<string, Zone>, devices: { zoneName(id: string): string | null, list(): Array<{ device_id: string }> },
 *   control: (zoneId: string, op: string, done: (err: any) => void) => void,
 *   transfer: (from: string, to: string, done: (err: any) => void) => void,
 *   settings: { load: () => Record<string, any>, save: (patch: Record<string, any>) => any },
 *   log?: (line: string) => void, sleep?: (ms: number) => Promise<void>, every?: (fn: () => void, ms: number) => void }} d
 */
function createHandover(d) {
  const log = d.log || ((line) => { console.log("[handover] " + line); });
  const sleep = d.sleep || ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  /** The zone that most recently began playing, and whether it was playing at the last look. */
  let last = /** @type {string | null} */ (null);
  const wasPlaying = new Set();

  /** @returns {Prefs} */
  function prefs() {
    const t = d.settings.load().transferQueue;
    const o = t && typeof t === "object" ? t : {};
    return { out: o.out !== false, in: o.in !== false, homeZone: typeof o.homeZone === "string" ? o.homeZone : DEFAULTS.homeZone };
  }

  /** The Roon names of the phones Rouen knows. */
  const phoneNames = () => new Set(d.devices.list().map((p) => d.devices.zoneName(p.device_id)).filter(Boolean));
  /**
   * Every zone that is not a phone's. A phone's is told as zoneNamed finds it, by the zone's name or any output's, so a
   * home zone grouped with a phone counts as the phone's and is never moved onto it.
   */
  function homeZones() {
    const phones = phoneNames();
    const phone = (/** @type {any} */ n) => phones.has(String(n));
    return Object.values(d.zones() || {}).filter((z) => z && z.zone_id && !phone(z.display_name)
      && !(/** @type {any} */ (z).outputs || []).some((/** @type {any} */ o) => o && phone(o.display_name)));
  }
  /** Something to move: a track in hand or tracks queued. @param {Zone} z */
  const hasSome = (z) => !!z.now_playing || (typeof z.queue_items_remaining === "number" && z.queue_items_remaining > 0);
  const nameOf = (/** @type {Zone} */ z) => z.display_name || z.zone_id;

  /** One look at Roon's zones: a zone that has begun playing since the last look becomes the last zone. */
  function note() {
    const zs = homeZones();
    for (const z of zs) {
      if (z.state === "playing" && !wasPlaying.has(z.zone_id)) last = z.zone_id;
    }
    wasPlaying.clear();
    for (const z of zs) if (z.state === "playing") wasPlaying.add(z.zone_id);
    if (last && !zs.some((z) => z.zone_id === last)) last = null;
  }

  /** The last zone that played, still in Roon; after a restart, until one plays, a paused zone with something on it. */
  function lastZone() {
    const zs = homeZones();
    return zs.find((z) => z.zone_id === last) || zs.find((z) => z.state === "paused" && hasSome(z)) || null;
  }

  /** @param {string} zoneId @param {string} op @returns {Promise<any>} */
  const ask = (zoneId, op) => new Promise((resolve) => { d.control(zoneId, op, (err) => resolve(err || null)); });
  /** @param {string} from @param {string} to @returns {Promise<any>} */
  const move = (from, to) => new Promise((resolve) => { d.transfer(from, to, (err) => resolve(err || null)); });
  /** Held paused: at once, and again a moment later (Roon may start the zone as the move lands). @param {string} zoneId */
  async function hold(zoneId) {
    await ask(zoneId, "pause");
    await sleep(AGAIN_MS);
    await ask(zoneId, "pause");
  }
  /** @param {any} err */
  const said = (err) => (typeof err === "string" ? err : JSON.stringify(err));
  /** @param {string} why @returns {Answer} */
  const none = (why) => { log("nothing moved: " + why); return { status: 200, body: { none: true, why } }; };

  /** The phone's own zone, or an answer saying why there is none. @param {any} deviceId */
  function phoneOf(deviceId) {
    if (typeof deviceId !== "string" || !ID.test(deviceId)) return { answer: { status: 400, body: { error: "device_id (32 hex), please" } } };
    const name = d.devices.zoneName(deviceId);
    // Not known yet (Rouen just restarted, the phone's hello still to come): asked again, so not a 4xx.
    if (!name) return { answer: { status: 503, body: { error: "Rouen doesn't know this phone yet." } } };
    const z = zoneNamed(d.zones(), name);
    return z ? { zone: /** @type {Zone} */ (z), name } : { name };
  }

  /** Leaving home: the last zone's queue onto the phone, held paused. @param {any} deviceId @returns {Promise<Answer>} */
  async function take(deviceId) {
    const p = phoneOf(deviceId);
    if (p.answer) return p.answer;
    if (!prefs().out) return none("Transfer Queue is off");
    if (!p.zone) return { status: 503, body: { error: "Roon does not show " + p.name + " yet." } };
    // Listening on the phone already: what it plays is not replaced by a zone's queue.
    if (p.zone.state === "playing") return none(p.name + " is playing");
    const src = lastZone();
    if (!src) return none("no zone has played since Rouen started");
    if (!hasSome(src)) return none(nameOf(src) + " has nothing queued");
    if (src.state === "playing") await ask(src.zone_id, "pause");
    const err = await move(src.zone_id, p.zone.zone_id);
    if (err) { log("leaving home: Roon refused the move from " + nameOf(src) + ": " + said(err)); return { status: 502, body: { error: said(err) } }; }
    await hold(p.zone.zone_id);
    log("leaving home: " + nameOf(src) + "'s queue on " + p.name + ", paused");
    return { status: 200, body: { moved: true, name: nameOf(src) } };
  }

  /** Coming home: the phone's queue to the home zone, held paused, unless that zone is playing. @param {any} deviceId @returns {Promise<Answer>} */
  async function give(deviceId) {
    const p = phoneOf(deviceId);
    if (p.answer) return p.answer;
    if (!p.zone) return none("Roon does not show " + p.name);
    const phone = p.zone;
    const pausePhone = async () => { if (phone.state === "playing") await ask(phone.zone_id, "pause"); };
    if (!prefs().in) { await pausePhone(); return none("Away from Home Transfer Queue is off"); }
    if (!hasSome(phone)) return none("nothing is queued on " + p.name);
    const home = prefs().homeZone;
    const to = homeZones().find((z) => z.zone_id === home) || lastZone();
    if (!to) { await pausePhone(); return none("there is no home zone to give it to"); }
    if (to.state === "playing") {
      await pausePhone();
      log("home again: " + nameOf(to) + " is playing, so the queue stayed on " + p.name);
      return { status: 409, body: { error: nameOf(to) + " is playing" } };
    }
    await pausePhone();
    const err = await move(phone.zone_id, to.zone_id);
    if (err) { log("home again: Roon refused the move to " + nameOf(to) + ": " + said(err)); return { status: 502, body: { error: said(err) } }; }
    await hold(to.zone_id);
    log("home again: " + p.name + "'s queue on " + nameOf(to) + ", paused");
    return { status: 200, body: { moved: true, name: nameOf(to) } };
  }

  /** A change from the page, checked whole before anything is kept. @param {any} b @returns {Prefs | { error: string }} */
  function setPrefs(b) {
    const cur = prefs();
    if (!b || typeof b !== "object") return { error: "A JSON body, please." };
    for (const k of ["out", "in"]) if (k in b && typeof b[k] !== "boolean") return { error: k + " must be true or false" };
    if ("homeZone" in b && (typeof b.homeZone !== "string" || b.homeZone.length > 200)) return { error: "homeZone must be a zone id, or empty" };
    const next = { out: "out" in b ? b.out : cur.out, in: "in" in b ? b.in : cur.in, homeZone: "homeZone" in b ? b.homeZone : cur.homeZone };
    const kept = d.settings.load();
    const before = kept.transferQueue;
    if (d.settings.save({ transferQueue: next }) === false) {
      // A write that failed may have changed the store's cache already (settings.js assigns before it writes): put the
      // kept value back, so the moves go by what the page is told is kept.
      if (before === undefined) delete kept.transferQueue; else kept.transferQueue = before;
      return { error: "Couldn't save it." };
    }
    return prefs();
  }

  (d.every || ((fn, ms) => { setInterval(fn, ms).unref(); }))(note, EVERY_MS);
  /** The zones a Default Home Zone can be: every zone that is not a phone's, by name. */
  const choices = () => homeZones().map((z) => ({ id: z.zone_id, name: nameOf(z) })).sort((a, b) => a.name.localeCompare(b.name));
  return { prefs, setPrefs, note, lastZone, take, give, choices };
}

/** @param {{ get: Function, post: Function }} app @param {ReturnType<typeof createHandover>} h */
function mountHandover(app, h) {
  app.get("/api/settings/transfer", (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    res.json(Object.assign(h.prefs(), { zones: h.choices() }));
  });
  app.post("/api/settings/transfer", (/** @type {any} */ req, /** @type {any} */ res) => {
    const out = h.setPrefs(req.body);
    if ("error" in out) return res.status(400).json(out);
    res.json(out);
  });
  for (const [route, fn] of /** @type {const} */ ([["/api/phone/take", h.take], ["/api/phone/give", h.give]])) {
    app.post(route, async (/** @type {any} */ req, /** @type {any} */ res) => {
      try {
        const a = await fn((req.body || {}).device_id);
        res.status(a.status).json(a.body);
      } catch (e) {
        console.warn("[handover] " + route + " failed: " + String(e && /** @type {any} */ (e).message));
        res.status(500).json({ error: String(e && /** @type {any} */ (e).message) });
      }
    });
  }
}

module.exports = { createHandover, mountHandover, EVERY_MS, AGAIN_MS };
