"use strict";
// ---------------------------------------------------------------------------
// The hearts routes (lib/roon-direct/route.js, v1.9.27): what they accept, and
// that a Core call that throws is an answer, not a crash. marks.js itself is
// tested end to end in roon-direct-hearts.test.js.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountRoonDirect } = require("../../lib/roon-direct/route");

function rig(marks, finder) {
  const routes = {};
  const app = { get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  mountRoonDirect(app, { status: () => ({}), unmatched: () => [], turnOn() {}, turnOff() {}, marks, finder });
  return async (method, p, o = {}) => {
    const res = { code: 200, body: null, set() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes[method + " " + p]({ query: o.query || {}, body: o.body }, res);
    return res;
  };
}
const calls = [];
const MARKS = {
  albumState: (t, a) => { calls.push(["state", t, a]); return { available: true, favorite: false }; },
  setAlbum: async (t, a, on) => { calls.push(["album", t, a, on]); return { ok: true, favorite: on }; },
  setTracks: async (t, a, titles, picks, on) => { calls.push(["tracks", t, a, titles, picks, on]); return { error: "Two tracks…", status: 409 }; },
};

test("the hearts routes: what they take, what they refuse", async () => {
  const call = rig(MARKS);
  assert.deepEqual((await call("GET", "/api/hearts/album", { query: { title: "Blue", artist: "Joni" } })).body, { available: true, favorite: false });
  assert.equal((await call("GET", "/api/hearts/album", { query: {} })).code, 400);
  assert.deepEqual((await call("POST", "/api/hearts/album", { body: { title: "Blue", artist: "Joni", on: true } })).body, { ok: true, favorite: true });
  for (const body of [{ title: "Blue", artist: "Joni", on: "yes" }, { artist: "Joni", on: true }, { title: "x".repeat(1001), on: true }]) {
    assert.equal((await call("POST", "/api/hearts/album", { body })).code, 400, JSON.stringify(body).slice(0, 60));
  }
  const tr = await call("POST", "/api/hearts/tracks", { body: { title: "Blue", artist: "Joni", titles: ["a", "b"], picks: [1], on: false } });
  assert.deepEqual([tr.code, tr.body], [409, { error: "Two tracks…" }]);
  assert.equal((await call("POST", "/api/hearts/tracks", { body: { title: "Blue", titles: ["a"], picks: [0.5], on: true } })).code, 400);
  assert.equal((await call("POST", "/api/hearts/tracks", { body: { title: "Blue", titles: "a", picks: [0], on: true } })).code, 400);
  assert.deepEqual(calls.map((c) => c[0]), ["state", "album", "tracks"], "a refused body reached marks");
});

test("a Core call that throws is a 502 with why, not a crash; a heart may have been set, so it says where to look", async () => {
  const call = rig(Object.assign({}, MARKS, { setAlbum: async () => { throw new Error("the Core did not answer call 4 within 15000 ms"); },
    setTracks: async () => { throw new Error("call 5 failed: the connection closed"); } }));
  const r = await call("POST", "/api/hearts/album", { body: { title: "Blue", artist: "", on: true } });
  assert.deepEqual([r.code, r.body], [502, { error: "That didn't finish (the Core did not answer call 4 within 15000 ms), so Rouen can't tell whether your server did it. Look in Roon before trying again." }]);
  const t = await call("POST", "/api/hearts/tracks", { body: { title: "Blue", artist: "", titles: ["a"], picks: [0], on: true } });
  assert.deepEqual([t.code, t.body.error], [502, "That didn't finish (call 5 failed: the connection closed), so Rouen can't tell whether your server did it. Look in Roon before trying again."]);
});

// N2b-1's check (v1.9.32, native-remote.md §9.1): what it takes, and that it passes on only that;
// begun by a POST and followed by GETs (v1.9.33, the review), a throw an answer rather than a crash.
test("the find route: 1 to 20 albums of TIDAL or Qobuz, each with a title; anything else refused", async () => {
  const asked = [];
  const call = rig(MARKS, { start: (list) => { asked.push(list); return { running: true, total: list.length }; },
    progress: () => ({ running: false, total: 1, findings: [{ title: "Blue", verdict: "found" }], error: null, max: 20, services: { tidal: "TIDAL" } }) });
  const ok = await call("POST", "/api/roon-direct/find", { body: { albums: [{ title: " Blue ", artist: "Joni", service: "tidal", extra: "x" }] } });
  assert.deepEqual([ok.code, ok.body], [200, { running: true, total: 1 }]);
  assert.deepEqual(asked[0], [{ title: "Blue", artist: "Joni", service: "tidal" }], "more than title, artist and service passed on");
  const got = await call("GET", "/api/roon-direct/find");
  assert.deepEqual([got.code, got.body.findings, got.body.max], [200, [{ title: "Blue", verdict: "found" }], 20]);
  const many = Array.from({ length: 21 }, () => ({ title: "x", artist: "y", service: "qobuz" }));
  for (const body of [{}, { albums: [] }, { albums: many }, { albums: [{ title: "x", service: "spotify" }] }, { albums: [{ title: "x", service: "toString" }] },
    { albums: [{ title: "  ", service: "tidal" }] }, { albums: [{ title: "x".repeat(1001), service: "tidal" }] }, { albums: ["Blue"] }]) {
    assert.equal((await call("POST", "/api/roon-direct/find", { body })).code, 400, JSON.stringify(body).slice(0, 60));
  }
  assert.equal(asked.length, 1, "a refused body reached the server's search");
  const off = rig(MARKS, { start: () => ({ error: "Native mode is off.", status: 409 }) });
  const r = await off("POST", "/api/roon-direct/find", { body: { albums: [{ title: "x", artist: "", service: "tidal" }] } });
  assert.deepEqual([r.code, r.body], [409, { error: "Native mode is off." }]);
  const broken = rig(MARKS, { start: () => { throw new Error("no session"); } });
  const b = await broken("POST", "/api/roon-direct/find", { body: { albums: [{ title: "x", artist: "", service: "tidal" }] } });
  assert.deepEqual([b.code, b.body], [502, { error: "That didn't reach your server: no session" }]);
});

// v1.9.63 (the owner, native-remote.md §13): hearts are always on, so their switch's route is gone; since 2.0.8-t2
// (profiles.md §13.2, the owner: "Native mode is not tied to any profile") whose favourites is gone with it.
test("THE one for v1.9.63 and §13.2: no route turns hearts off, and none chooses whose they are", async () => {
  const routes = {};
  const app = { get: (p) => { routes["GET " + p] = true; }, post: (p) => { routes["POST " + p] = true; } };
  mountRoonDirect(app, { status: () => ({}), unmatched: () => [], turnOn() {}, turnOff() {}, marks: MARKS });
  assert.equal(routes["POST /api/roon-direct/hearts"], undefined, "hearts can still be switched off");
  assert.equal(routes["POST /api/roon-direct/profile"], undefined, "native mode still chooses whose favourites they are");
  // v1.9.64 (§14.1): the zones probe is mounted beside it, and without run=1 asks nothing.
  assert.equal(routes["GET /api/debug/roon-zones"], true);
  const asked = await rig(MARKS)("GET", "/api/debug/roon-zones");
  assert.deepEqual([asked.body.ran, asked.body.readOnly], [false, true], "the probe ran without run=1");
  // v1.9.66: watch takes whole seconds, 1 to 60.
  for (const watch of ["61", "0", "", "-1", "2.5", "x"]) {
    assert.equal((await rig(MARKS)("GET", "/api/debug/roon-zones", { query: { run: "1", watch } })).code, 400, watch);
  }
  // v1.9.66-t4 (§15.3): the recorder takes start or 1, and whole minutes, 1 to 15.
  assert.equal((await rig(MARKS)("GET", "/api/debug/roon-zones", { query: { record: "go" } })).code, 400);
  for (const minutes of ["0", "16", "2.5", "", "x"]) {
    assert.equal((await rig(MARKS)("GET", "/api/debug/roon-zones", { query: { record: "start", minutes } })).code, 400, minutes);
  }
  // …and through the probe: started (200), refused (503), read
  const routes2 = {};
  const started = [];
  mountRoonDirect({ get: (p, h) => { routes2[p] = h; }, post() {} }, { status: () => ({}), unmatched: () => [], turnOn() {}, turnOff() {}, marks: MARKS,
    zoneProbe: { run: async () => ({}), record: {
      start: (m) => (started.push(m), m === 3 ? { error: "Native mode is off." } : { recording: true, minutes: m }), read: () => ({ recording: true, updates: 2 }) } } });
  const get = async (query) => { const res = { code: 200, body: null, set() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes2["/api/debug/roon-zones"]({ query }, res); return [res.code, res.body]; };
  assert.deepEqual(await get({ record: "start" }), [200, { recording: true, minutes: 10 }], "10 minutes when none are given");
  assert.deepEqual(await get({ record: "start", minutes: "3" }), [503, { error: "Native mode is off." }]);
  assert.deepEqual(await get({ record: "1" }), [200, { recording: true, updates: 2 }]);
  assert.deepEqual(started, [10, 3]);
});

// Gap 6 (2.1.1-t3, roon-native.md §3): every route here that changes something says a throw as maybe done; a read
// that threw changed nothing and still says it didn't reach.
test("the zone's settings and DSP: a change that threw may have been made, a read that threw didn't reach", async () => {
  const late = async () => { throw new Error("the Core did not answer call 8 within 10000 ms"); };
  const routes = {};
  const app = { get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  mountRoonDirect(app, { status: () => ({}), unmatched: () => [], turnOn() {}, turnOff() {}, marks: MARKS,
    zoneControls: { set: late }, zoneDsp: { set: late, read: late }, dspSettings: { set: late }, peq: { set: late, read: late } });
  const call = async (k, o) => {
    const res = { code: 200, body: null, headersSent: false, set() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes[k]({ query: o.query || {}, body: o.body }, res);
    return res;
  };
  const MAYBE = "That didn't finish (the Core did not answer call 8 within 10000 ms), so Rouen can't tell whether your server did it. Look in Roon before trying again.";
  const z = "ab12";
  for (const [k, body] of [["POST /api/roon/zone-settings", { zone_id: z, crossfade: 2 }], ["POST /api/roon/zone-dsp", { zone_id: z, item: "3", on: true }],
    ["POST /api/roon/zone-dsp/setting", { zone_id: z, item: "3", setting: "gain", value: 1 }],
    ["POST /api/roon/zone-dsp/peq", { zone_id: z, item: "3", band: 1, setting: "gain", value: 1 }]]) {
    const r = await call(k, { body });
    assert.deepEqual([r.code, r.body], [502, { error: MAYBE }], k);
  }
  for (const [k, query] of [["GET /api/roon/zone-dsp", { zone_id: z }], ["GET /api/roon/zone-dsp/peq", { zone_id: z, item: "3" }]]) {
    const r = await call(k, { query });
    assert.deepEqual([r.code, r.body], [502, { error: "That didn't reach your server: the Core did not answer call 8 within 10000 ms" }], k);
  }
});
