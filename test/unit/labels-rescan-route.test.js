"use strict";
// lib/routes/labels-rescan.js (moved out of index.js unchanged in 2.1.3-t5): the Labels page's Rescan and Force rescan.
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountLabelsRescan } = require("../../lib/routes/labels-rescan");

function world(o) {
  const w = Object.assign({ enabled: true, connected: true, building: false, scan: () => Promise.resolve() }, o);
  const routes = {};
  const log = [];
  const scans = [];
  const deleted = [];
  const cleared = [];
  const set = (name) => { const s = new Set(["x"]); s.clear = () => { cleared.push(name); }; return s; };
  const index = { building: w.building, builtAt: 99, count: 7, map: new Map([["a", 1]]) };
  const db = { prepare: (sql) => ({ run: () => { deleted.push(sql); } }) };
  mountLabelsRescan({ post: (p, h) => { routes[p] = h; } }, {
    enabled: () => w.enabled, connection: { connected: () => w.connected }, labelsIndex: index, db: () => (w.noDb ? null : db),
    labelDiskCache: /** @type {any} */ (set("disk")), labelFileKeys: set("file"), discogsLogoTried: set("logos"),
    releaseLookup: { clear: () => { cleared.push("release"); } }, labelMisses: { clear: () => { cleared.push("misses"); } },
    appendLabelsLog: (m) => { log.push(m); }, runLabelsIndexScan: (f) => { scans.push(f); return w.scan(); }, DEBUG: false });
  const call = (p) => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    routes[p]({}, res);
    return res;
  };
  return { call, log, scans, deleted, cleared, index };
}

for (const p of ["/api/labels/rescan", "/api/labels/rescan-force"]) {
  test(p + ": 409 while Labels is off, 503 until connected, a scan running said; nothing started", () => {
    let w = world({ enabled: false });
    assert.deepEqual([w.call(p).code, w.call(p).body], [409, { error: "Labels is off in Settings" }]);
    w = world({ connected: false });
    assert.deepEqual([w.call(p).code, w.call(p).body], [503, { error: "Not paired with Roon Core yet" }]);
    w = world({ building: true });
    assert.deepEqual(w.call(p).body, { ok: false, reason: "scan already running" });
    assert.deepEqual([w.scans, w.cleared, w.deleted, w.index.builtAt], [[], [], [], 99]);
  });
}

test("Rescan: read again, forced, what is known kept", () => {
  const w = world({});
  assert.deepEqual(w.call("/api/labels/rescan").body, { ok: true });
  assert.deepEqual([w.scans, w.index.builtAt, w.index.count, w.index.map.size, w.cleared, w.deleted], [[true], 0, 7, 1, [], []]);
  assert.deepEqual(w.log, ["[labels] manual rescan requested via web UI"]);
});

test("Force rescan: names, logo lookups, catalogue-number lookups and misses forgotten, then every album asked again", () => {
  const w = world({});
  assert.deepEqual(w.call("/api/labels/rescan-force").body, { ok: true });
  assert.deepEqual(w.deleted, ["DELETE FROM label_names"]);
  assert.deepEqual(w.cleared, ["disk", "file", "logos", "release", "misses"]);
  assert.deepEqual([w.index.map.size, w.index.count, w.index.builtAt, w.scans], [0, 0, 0, [true]]);
  assert.match(w.log[0], /^\[labels\] FORCE rescan requested/);
  const n = world({ noDb: true });
  assert.deepEqual(n.call("/api/labels/rescan-force").body, { ok: true }, "labels.db not open yet");
  assert.deepEqual(n.deleted, []);
});

test("a scan that fails is logged, after the answer", async () => {
  const w = world({ scan: () => Promise.reject(new Error("boom")) });
  const err = console.error;
  console.error = () => {};
  try {
    w.call("/api/labels/rescan");
    w.call("/api/labels/rescan-force");
    await new Promise((r) => { setImmediate(r); });
  } finally { console.error = err; }
  assert.deepEqual(w.log.slice(-2).sort(), ["[labels] force-rescan error: boom", "[labels] rescan error: boom"]);
});
