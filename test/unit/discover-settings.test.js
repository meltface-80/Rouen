// @ts-check
"use strict";
// Discover's switch and hour in Settings (lib/routes/discover-settings.js, moved out of index.js unchanged in 2.1.2-t3):
// what GET says, what POST keeps, and that a switch turned on starts the daily clock now.

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountDiscoverSettings } = require("../../lib/routes/discover-settings");

function mounted() {
  /** @type {Record<string, Function>} */
  const routes = {};
  const state = { enabled: false, hour: 5 };
  /** @type {string[]} */
  const did = [];
  /** @type {any[]} */
  const saved = [];
  mountDiscoverSettings({
    get: (/** @type {string} */ p, /** @type {Function} */ fn) => { routes["GET " + p] = fn; },
    post: (/** @type {string} */ p, /** @type {Function} */ fn) => { routes["POST " + p] = fn; },
  }, { get: () => ({ ...state }), set: (v) => { Object.assign(state, v); }, windowDays: () => 60, seedCount: () => 40,
    start: () => { did.push("start"); }, stop: () => { did.push("stop"); }, save: (p) => { saved.push(p); return true; } });
  const call = (/** @type {string} */ k, /** @type {any} */ body) => {
    /** @type {{ status: number, json: any }} */
    const out = { status: 200, json: undefined };
    const res = { status(/** @type {number} */ s) { out.status = s; return res; }, json(/** @type {any} */ j) { out.json = j; return res; } };
    routes[k]({ body }, res);
    return out;
  };
  return { call, state, did, saved };
}

test("GET: the switch, the hour, the window and the seed count", () => {
  const m = mounted();
  assert.deepEqual(m.call("GET /api/settings/discover").json, { enabled: false, hour: 5, window_days: 60, seed_count: 40 });
});

test("POST: on starts the clock now, off stops it; the hour kept whole; both saved", () => {
  const m = mounted();
  assert.deepEqual(m.call("POST /api/settings/discover", { enabled: true, hour: 7.9 }).json, { ok: true, enabled: true, hour: 7 });
  assert.deepEqual([m.state, m.did, m.saved], [{ enabled: true, hour: 7 }, ["start"], [{ discoverEnabled: true, discoverHour: 7 }]]);
  m.call("POST /api/settings/discover", { enabled: false });
  assert.deepEqual([m.state.enabled, m.did], [false, ["start", "stop"]]);
  m.call("POST /api/settings/discover", { hour: 3 });
  assert.deepEqual([m.state.hour, m.did], [3, ["start", "stop"]], "the hour alone is kept, and neither starts nor stops it");
});

test("POST: an hour out of 0–23 is a 400 and changes nothing", () => {
  const m = mounted();
  for (const hour of [-1, 24, "x", Infinity]) {
    const r = m.call("POST /api/settings/discover", { hour, enabled: true });
    assert.equal(r.status, 400, String(hour));
    assert.deepEqual(r.json, { error: "hour must be 0-23" });
  }
  assert.deepEqual([m.state, m.did, m.saved], [{ enabled: false, hour: 5 }, [], []]);
});
