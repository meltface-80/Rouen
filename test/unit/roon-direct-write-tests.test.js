"use strict";
// ---------------------------------------------------------------------------
// 2.1.1-t9 (gap 8 of the review of what Rouen writes, the owner, 2026-12-15: "Switch, off after 1 h";
// dev/design/roon-native.md §3; lib/roon-direct/write-tests.js): a hand-run test link writes to the server only while
// Settings → Updates' Allow write tests is on, which turns itself off after an hour and at every start. The links'
// reads and previews are untouched, and so is what else holds the same objects (the Dynamic Playlists' move).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWriteTests, guard, answer, refused, mountWriteTests, HOUR_MS, OFF } = require("../../lib/roon-direct/write-tests");
const { createStage1 } = require("../../lib/roon-direct/stage1");
const { mountSmartMake } = require("../../lib/routes/smart-make");
const { mountSmartUpdate } = require("../../lib/roon-direct/route");

const res = () => ({ code: 200, body: null, set() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });

test("THE switch: off at start, on for an hour from when it is turned on, then off by itself; off at once when turned off", () => {
  let t = Date.UTC(2026, 11, 15, 20, 0, 0);
  const lines = [];
  const wt = createWriteTests({ now: () => t, log: (l) => lines.push(l) });
  assert.deepEqual(wt.status(), { on: false, until: null, leftMs: 0 });
  assert.equal(wt.allowed(), false, "off at every start: nothing kept");
  assert.deepEqual(wt.set(true), { on: true, until: "2026-12-15T21:00:00.000Z", leftMs: HOUR_MS });
  t += 20 * 60 * 1000;
  assert.deepEqual(wt.status(), { on: true, until: "2026-12-15T21:00:00.000Z", leftMs: 40 * 60 * 1000 },
    "what is left, by the server's clock, so a page with another clock times its re-read by that");
  t += 40 * 60 * 1000 - 1;
  assert.equal(wt.allowed(), true, "a moment before the hour");
  t += 1;
  assert.equal(wt.allowed(), false, "the hour is up: off by itself");
  assert.deepEqual(wt.status(), { on: false, until: null, leftMs: 0 });
  wt.set(true);
  t += 30 * 60 * 1000;
  assert.deepEqual(wt.set(true), { on: true, until: "2026-12-15T22:30:00.000Z", leftMs: HOUR_MS }, "turned on again: the hour starts again");
  assert.deepEqual(wt.set(false), { on: false, until: null, leftMs: 0 });
  assert.equal(wt.allowed(), false);
  assert.deepEqual(lines, ["write tests: allowed for an hour (Settings → Updates)", "write tests: allowed for an hour (Settings → Updates)",
    "write tests: allowed for an hour (Settings → Updates)", "write tests: off"]);
});

test("the guard: a write waits for the switch and reaches nothing; a read runs; the object it wraps is untouched", async () => {
  const wt = createWriteTests();
  const sent = [];
  const probe = { run: async (o) => { sent.push(o); return { ran: true }; }, other: () => "kept" };
  const g = guard(wt, probe, "run", (o) => !(o && o.ids));
  assert.deepEqual(await g.run({}), { error: OFF, status: 403, writeTests: "off" });
  assert.deepEqual(sent, [], "THE one: nothing reached the probe while off");
  assert.deepEqual(await g.run({ ids: true }), { ran: true }, "what writes nothing runs as before");
  assert.equal(g.other(), "kept", "the object's other members carried over");
  assert.notEqual(probe.run, g.run, "the wrapped object keeps its own run, for whoever holds it unwrapped");
  assert.deepEqual(await probe.run({ x: 1 }), { ran: true });
  wt.set(true);
  assert.deepEqual(await g.run({ y: 2 }), { ran: true });
  assert.deepEqual(sent, [{ ids: true }, { x: 1 }, { y: 2 }]);
  assert.equal(guard(wt, null, "run"), null, "nothing to guard: left as nothing");
});

test("the route: GET says the switch, POST sets it from a boolean alone; a refusal is a 403, anything else as it was", async () => {
  const wt = createWriteTests();
  const routes = {};
  mountWriteTests({ get: (p, fn) => { routes["GET " + p] = fn; }, post: (p, fn) => { routes["POST " + p] = fn; } }, wt);
  const get = res();
  routes["GET /api/write-tests"]({}, get);
  assert.deepEqual(get.body, { on: false, until: null, leftMs: 0 });
  for (const body of [{ on: "true" }, {}, undefined, { on: 1 }]) {
    const bad = res();
    routes["POST /api/write-tests"]({ body }, bad);
    assert.equal(bad.code, 400);
    assert.equal(wt.allowed(), false, "nothing turned on by what isn't true");
  }
  const on = res();
  routes["POST /api/write-tests"]({ body: { on: true } }, on);
  assert.equal(on.body.on, true);
  assert.equal(wt.allowed(), true);
  const off = res();
  routes["POST /api/write-tests"]({ body: { on: false } }, off);
  assert.deepEqual(off.body, { on: false, until: null, leftMs: 0 });

  const r = res();
  answer(r, { error: OFF, status: 403, writeTests: "off" });
  assert.deepEqual([r.code, r.body], [403, { error: OFF, writeTests: "off" }]);
  const ok = res();
  answer(ok, { error: "the server's own", status: 409 });
  assert.deepEqual([ok.code, ok.body], [200, { error: "the server's own", status: 409 }], "only the switch's refusal is turned into a 403");
  assert.equal(refused({ error: OFF, status: 403 }), false, "a 403 not marked as the switch's isn't taken for it");
});

test("the links' routes say the refusal: a Dynamic Playlist made, a smart playlist updated", async () => {
  const wt = createWriteTests();
  const asked = [];
  const maker = guard(wt, { preview: async () => { asked.push("preview"); return { made: false, wouldMake: true, why: [] }; },
    make: async () => { asked.push("make"); return { made: true }; } }, "make");
  const routes = {};
  mountSmartMake({ get: (p, fn) => { routes[p] = fn; } }, { maker: () => maker, list: () => [{ id: "d1", name: "Folk", view: { sort: "album", genre: ["Folk"] }, limit: 100 }],
    matched: () => 40, unavailable: () => null });
  const made = res();
  await routes["/api/debug/roon-smart-make"]({ query: { name: "Folk", make: "1" } }, made);
  assert.equal(made.code, 403);
  assert.deepEqual([made.body.made, made.body.why, made.body.writeTests], [false, [OFF], "off"]);
  const seen = res();
  await routes["/api/debug/roon-smart-make"]({ query: { name: "Folk" } }, seen);
  assert.equal(seen.body.wouldMake, true, "the preview as before");
  assert.deepEqual(asked, ["preview"], "make never reached");

  const updater = guard(wt, { preview: async () => ({ preview: true }), update: async () => ({ sent: true }) }, "update");
  mountSmartUpdate({ get: (p, fn) => { routes[p] = fn; } }, updater);
  const up = res();
  await routes["/api/debug/roon-smart-update"]({ query: { name: "Folk", sort: "album", update: "1" } }, up);
  assert.deepEqual([up.code, up.body.writeTests], [403, "off"]);
  const pre = res();
  await routes["/api/debug/roon-smart-update"]({ query: { name: "Folk", sort: "album" } }, pre);
  assert.deepEqual([pre.code, pre.body], [200, { preview: true }]);
});

test("stage 1 hands every hand-run writer out guarded, and the switch with them", async () => {
  const s = createStage1({ settings: { load: () => undefined, save() {} }, cache: { read: () => null, write() {}, remove() {} },
    core: () => null, rouenVersion: "2.1.1-t9", records: () => [], keyOf: () => null,
    link: { start() {}, stop() {}, refresh() {}, cycle() {}, session: () => null, status: () => ({ up: false }) } });
  assert.equal(s.writeTests.allowed(), false);
  const writes = { profile: await s.profileProbe.run(), playlistEdit: await s.playlistEditProbe.run(), queueEdit: await s.queueEditProbe.run({ remove: false }),
    smartMake: await s.smartMaker.make("Folk", {}), smartUpdate: await s.smartUpdater.update("Folk", "album", "asc", {}),
    peq: await s.peqTry.run({ zone: "Den", band: 1, gain: -1, save: true, send: true }) };
  for (const [k, v] of Object.entries(writes)) assert.ok(refused(v), k + ": refused while the switch is off");
  // What writes nothing runs on to the object itself, which answers for itself (here: no connection).
  assert.ok(!refused(await s.queueEditProbe.run({ ids: true })), "the queue's ids, read only");
  assert.ok(!refused(await s.peqTry.run({ zone: "Den", band: 1, gain: -1, save: true, send: false })), "the band's preview");
  s.writeTests.set(true);
  assert.ok(!refused(await s.profileProbe.run()), "on: the probe runs (and answers for itself)");
});
