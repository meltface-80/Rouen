"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t12 (lib/phone/handover.js, dev/design/queue-transfer.md §2): the queue follows the phone, home and away. The
// Roon here is a stand-in: a pause pauses, a transfer moves what is on one zone to the other and leaves the first
// stopped and empty, as Roon's transfer_zone does.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createHandover, mountHandover } = require("../../lib/phone/handover");

const DEV = "a".repeat(32), OTHER = "b".repeat(32);
const NP = (t) => ({ three_line: { line1: t } });

/** @param {{ prefs?: any, refuse?: any, startOnMove?: boolean, hello?: boolean, failSave?: boolean, throws?: boolean }} [o] */
function rig(o = {}) {
  const zones = {
    lounge: { zone_id: "lounge", display_name: "Lounge", state: "stopped", now_playing: null },
    kitchen: { zone_id: "kitchen", display_name: "Kitchen", state: "stopped", now_playing: null },
    phone: { zone_id: "phone", display_name: "Rouen Pixel", state: "stopped", now_playing: null },
    other: { zone_id: "other", display_name: "Rouen Tablet", state: "playing", now_playing: NP("tablet's") },
  };
  const asked = [], logs = [];
  const stored = o.prefs === undefined ? {} : { transferQueue: o.prefs };
  let tick = null;
  const h = createHandover({
    zones: () => { if (o.throws) throw new Error("Roon went away"); return zones; },
    devices: { zoneName: (id) => (id === DEV && o.hello !== false ? "Rouen Pixel" : id === OTHER ? "Rouen Tablet" : null),
      list: () => [{ device_id: DEV }, { device_id: OTHER }] },
    control: (id, op, done) => { asked.push([op, id]); if (op === "pause" && zones[id].state === "playing") zones[id].state = "paused"; done(null); },
    transfer: (from, to, done) => {
      asked.push(["transfer", from, to]);
      if (o.refuse) return done(o.refuse);
      zones[to].now_playing = zones[from].now_playing;
      zones[to].state = o.startOnMove ? "playing" : zones[from].state;
      zones[from].now_playing = null; zones[from].state = "stopped";
      done(null);
    },
    // As settings.js does: the cache is assigned before the write, which can then fail.
    settings: { load: () => stored, save: (p) => { Object.assign(stored, p); return !o.failSave; } },
    log: (l) => logs.push(l), sleep: async () => { if (o.startOnMove) for (const z of Object.values(zones)) if (z.now_playing && z.zone_id !== "other") z.state = "playing"; },
    every: (fn) => { tick = fn; },
  });
  const play = (id, t) => { zones[id].state = "playing"; zones[id].now_playing = NP(t); tick(); };
  return { h, zones, asked, logs, stored, tick: () => tick(), play };
}

test("THE trip: leaving home, the last zone's queue goes to the phone, paused; home again, back to it, paused", async () => {
  const r = rig();
  r.play("kitchen", "Kind of Blue");
  r.play("lounge", "Blue Train");          // the lounge began playing last
  r.zones.lounge.state = "paused"; r.tick();  // and is kept as the last while it pauses
  const t = await r.h.take(DEV);
  assert.deepEqual(t, { status: 200, body: { moved: true, name: "Lounge" } });
  assert.deepEqual(r.asked, [["transfer", "lounge", "phone"], ["pause", "phone"], ["pause", "phone"]]);
  assert.equal(r.zones.phone.now_playing.three_line.line1, "Blue Train");
  assert.equal(r.zones.kitchen.state, "playing", "the kitchen, not the last to start, is left alone");

  r.asked.length = 0;
  r.zones.kitchen.state = "paused";
  const g = await r.h.give(DEV);
  assert.deepEqual(g, { status: 200, body: { moved: true, name: "Lounge" } });
  assert.deepEqual(r.asked, [["transfer", "phone", "lounge"], ["pause", "lounge"], ["pause", "lounge"]]);
  assert.equal(r.zones.lounge.now_playing.three_line.line1, "Blue Train");
});

test("a zone playing as the phone leaves is paused first, and one Roon starts as the move lands is paused again", async () => {
  const r = rig({ startOnMove: true });
  r.play("lounge", "Blue Train");
  await r.h.take(DEV);
  assert.deepEqual(r.asked, [["pause", "lounge"], ["transfer", "lounge", "phone"], ["pause", "phone"], ["pause", "phone"]]);
  assert.equal(r.zones.phone.state, "paused", "held paused, though Roon started it");
});

test("home again to a zone that is playing: nothing moves, the phone pauses, 409 names the zone", async () => {
  const r = rig();
  r.play("lounge", "Blue Train");
  await r.h.take(DEV);
  r.zones.phone.state = "playing";            // played on the trip
  r.play("lounge", "Something else");          // someone at home put on another
  r.asked.length = 0;
  const g = await r.h.give(DEV);
  assert.deepEqual(g, { status: 409, body: { error: "Lounge is playing" } });
  assert.deepEqual(r.asked, [["pause", "phone"]]);
  assert.equal(r.zones.phone.now_playing.three_line.line1, "Blue Train", "the queue stayed on the phone");
});

test("the Default Home Zone, when set and in Roon, before the last zone; one gone from Roon falls back to the last", async () => {
  const r = rig({ prefs: { homeZone: "kitchen" } });
  r.play("lounge", "Blue Train");
  await r.h.take(DEV);
  assert.equal((await r.h.give(DEV)).body.name, "Kitchen");
  const gone = rig({ prefs: { homeZone: "attic" } });
  gone.play("lounge", "Blue Train");
  await gone.h.take(DEV);
  assert.equal((await gone.h.give(DEV)).body.name, "Lounge");
});

test("the switches: Transfer Queue off takes nothing; Away from Home off moves nothing back and pauses the phone", async () => {
  const off = rig({ prefs: { out: false } });
  off.play("lounge", "Blue Train");
  assert.deepEqual((await off.h.take(DEV)).body, { none: true, why: "Transfer Queue is off" });
  assert.ok(!off.asked.length);
  const inOff = rig({ prefs: { in: false } });
  inOff.play("lounge", "Blue Train");
  await inOff.h.take(DEV);
  inOff.zones.phone.state = "playing";
  inOff.asked.length = 0;
  assert.deepEqual((await inOff.h.give(DEV)).body, { none: true, why: "Away from Home Transfer Queue is off" });
  assert.deepEqual(inOff.asked, [["pause", "phone"]]);
  assert.ok(inOff.zones.phone.now_playing, "the phone keeps its queue");
});

test("nothing to do is said, not done: no zone has played, the last has nothing, the phone has nothing", async () => {
  const r = rig();
  assert.deepEqual((await r.h.take(DEV)).body, { none: true, why: "no zone has played since Rouen started" });
  r.play("lounge", "x"); r.zones.lounge.now_playing = null; r.zones.lounge.state = "stopped"; r.tick();
  assert.deepEqual((await r.h.take(DEV)).body, { none: true, why: "Lounge has nothing queued" });
  assert.deepEqual((await r.h.give(DEV)).body, { none: true, why: "nothing is queued on Rouen Pixel" });
  assert.ok(!r.asked.some((a) => a[0] === "transfer"));
});

test("a phone's zone is never the last zone, nor a home zone; another phone playing is left alone", async () => {
  const r = rig();
  r.tick();                                   // the tablet's zone is playing
  assert.equal(r.h.lastZone(), null);
  r.play("lounge", "Blue Train");
  assert.equal(r.h.lastZone().zone_id, "lounge");
});

test("after a restart, until a zone plays, the last zone is one paused with something on it", async () => {
  const r = rig();
  r.zones.kitchen.state = "paused"; r.zones.kitchen.now_playing = NP("Kind of Blue");
  assert.equal(r.h.lastZone().zone_id, "kitchen");
  assert.equal((await r.h.take(DEV)).body.name, "Kitchen");
});

test("the phone's zone not in Roon yet, or the phone not known yet: 503, so the app asks again; a bad id: 400; Roon refusing: 502", async () => {
  const r = rig();
  r.play("lounge", "Blue Train");
  const phone = r.zones.phone; delete r.zones.phone;
  assert.equal((await r.h.take(DEV)).status, 503);
  r.zones.phone = phone;
  assert.deepEqual(await rig({ hello: false }).h.give(DEV), { status: 503, body: { error: "Rouen doesn't know this phone yet." } },
    "after a restart, before the phone's hello: asked again, not taken as the home zone playing");
  assert.equal((await r.h.take("nope")).status, 400);
  const refused = rig({ refuse: "ZoneNotFound" });
  refused.play("lounge", "Blue Train");
  assert.deepEqual(await refused.h.take(DEV), { status: 502, body: { error: "ZoneNotFound" } });
});

test("the settings: defaults, a change kept whole, a bad one refused with nothing kept; the routes", async () => {
  const r = rig();
  assert.deepEqual(r.h.prefs(), { out: true, in: true, homeZone: "" });
  assert.deepEqual(r.h.setPrefs({ in: false }), { out: true, in: false, homeZone: "" });
  assert.deepEqual(r.stored.transferQueue, { out: true, in: false, homeZone: "" });
  assert.deepEqual(r.h.setPrefs({ out: "yes", homeZone: "kitchen" }), { error: "out must be true or false" });
  assert.equal(r.stored.transferQueue.homeZone, "", "nothing of a refused change is kept");
  assert.match(r.h.setPrefs({ homeZone: 5 }).error, /zone id/);

  const routes = {};
  mountHandover({ get: (p, f) => { routes["GET " + p] = f; }, post: (p, f) => { routes["POST " + p] = f; } }, r.h);
  const call = (key, body) => new Promise((resolve) => {
    const res = { code: 200, set() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
    routes[key]({ body }, res);
  });
  assert.deepEqual((await call("GET /api/settings/transfer")).body, { out: true, in: false, homeZone: "",
    zones: [{ id: "kitchen", name: "Kitchen" }, { id: "lounge", name: "Lounge" }] }, "the home zones to choose from, no phone's");
  assert.deepEqual(await call("POST /api/settings/transfer", { homeZone: "kitchen" }), { code: 200, body: { out: true, in: false, homeZone: "kitchen" } });
  assert.equal((await call("POST /api/settings/transfer", { in: 1 })).code, 400);
  assert.deepEqual(await call("POST /api/phone/take", { device_id: DEV }), { code: 200, body: { none: true, why: "no zone has played since Rouen started" } });
  assert.equal((await call("POST /api/phone/give", {})).code, 400);
});

test("leaving while the phone itself plays: what it plays is kept, no zone's queue replaces it", async () => {
  const r = rig();
  r.play("lounge", "Blue Train");
  r.zones.lounge.state = "paused"; r.tick();
  r.zones.phone.state = "playing"; r.zones.phone.now_playing = NP("on headphones");
  assert.deepEqual((await r.h.take(DEV)).body, { none: true, why: "Rouen Pixel is playing" });
  assert.ok(!r.asked.length, "nothing paused, nothing moved");
  assert.equal(r.zones.phone.now_playing.three_line.line1, "on headphones");
});

test("a home zone grouped with the phone counts as the phone's: never the last zone, nor a choice", async () => {
  const r = rig();
  r.zones.lounge.display_name = "Lounge + Rouen Pixel";
  r.zones.lounge.outputs = [{ display_name: "Lounge" }, { display_name: "Rouen Pixel" }];
  r.play("lounge", "Blue Train");
  assert.equal(r.h.lastZone(), null, "the grouped zone is not moved onto the phone it holds");
  assert.deepEqual(r.h.choices(), [{ id: "kitchen", name: "Kitchen" }]);
});

test("a save that fails leaves the kept setting as it was, so the moves go by what the page is told", () => {
  const r = rig({ failSave: true, prefs: { out: true, in: true, homeZone: "" } });
  assert.deepEqual(r.h.setPrefs({ out: false }), { error: "Couldn't save it." });
  assert.equal(r.h.prefs().out, true);
  const fresh = rig({ failSave: true });
  fresh.h.setPrefs({ in: false });
  assert.ok(!("transferQueue" in fresh.stored), "never kept: still never kept");
});

test("a route whose move throws answers 500 with the reason, not an unanswered request", async () => {
  const r = rig({ throws: true });
  const routes = {};
  mountHandover({ get() {}, post: (p, f) => { routes[p] = f; } }, r.h);
  const got = await new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
    routes["/api/phone/take"]({ body: { device_id: DEV } }, res);
  });
  assert.deepEqual(got, { code: 500, body: { error: "Roon went away" } });
});
