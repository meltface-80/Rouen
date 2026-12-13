"use strict";
// lib/routes/index-status.js (2.0.9-t13): the label scan's and the search index's progress, moved out of index.js unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountIndexStatus, SOURCES_MS } = require("../../lib/routes/index-status");

function rig(labels, albums) {
  const routes = {};
  const app = { get: (p, h) => { routes["GET " + p] = h; } };
  mountIndexStatus(app, { labels: () => labels.now, albums: () => albums.now });
  return (path) => {
    const res = { body: null, json(b) { this.body = b; return this; } };
    routes["GET " + path]({ query: {} }, res);
    return res.body;
  };
}

const QUIET = { step: null, stepDone: 0, stepTotal: 0, next: null, left: null, waiting: null, sources: null, nextAt: null };

test("label scan status: scanning, progress, count and builtAt, read as they are now", () => {
  const labels = { now: { building: true, progress: 40, count: 12, builtAt: null } };
  const get = rig(labels, { now: {} });
  assert.deepEqual(get("/api/labels-scan-status"), { scanning: true, progress: 40, count: 12, builtAt: null, ...QUIET });
  labels.now = { building: false, progress: 100, count: 812, builtAt: 1765500000000 };
  assert.deepEqual(get("/api/labels-scan-status"), { scanning: false, progress: 100, count: 812, builtAt: 1765500000000, ...QUIET },
    "read through the getter at each ask, so an index rebuilt in its place is seen");
});

// 2.0.9-t27 (labels.md §5, L2): the scan said plainly.
function rigFull(o) {
  const routes = {};
  const app = { get: (p, h) => { routes["GET " + p] = h; } };
  mountIndexStatus(app, { labels: () => ({ building: true, progress: 0.5, count: 3, builtAt: 7 }), albums: () => o.albums, ...o.d });
  return () => {
    const res = { body: null, json(b) { this.body = b; return this; } };
    routes["GET /api/labels-scan-status"]({ query: {} }, res);
    return res.body;
  };
}

test("label scan status: the step, its albums, the time left, why it waits, and when it next runs", () => {
  const snap = { step: "musicbrainz", stepDone: 312, stepTotal: 1140, next: "discogs", left: 1200, waiting: null };
  const get = rigFull({ albums: { albums: [] }, d: { status: { snapshot: () => snap }, nextAt: () => 99 } });
  const b = get();
  assert.deepEqual([b.step, b.stepDone, b.stepTotal, b.next, b.left, b.waiting, b.nextAt], ["musicbrainz", 312, 1140, "discogs", 1200, null, 99]);
});

test("label scan status: waiting for Roon's walk reads how far it has come now, not when the scan last looked", () => {
  const walk = { now: { pass: { at: 6200, albums: 13300 } } };
  const snap = { step: null, stepDone: 0, stepTotal: 0, left: null, waiting: { why: "roon-walk", read: 40, of: 13000, since: 1 } };
  const get = rigFull({ albums: { albums: [] }, d: { status: { snapshot: () => snap }, walk: () => walk.now } });
  assert.deepEqual(get().waiting, { why: "roon-walk", read: 6200, of: 13300, since: 1 });
  walk.now = { pass: null };
  assert.deepEqual(get().waiting, snap.waiting, "the walk between passes: what the scan saw stands");
  walk.now = null;
  assert.deepEqual(get().waiting, snap.waiting);
  const failing = rigFull({ albums: { albums: [] }, d: { status: { snapshot: () => snap }, walk: () => { throw new Error("off"); } } });
  assert.deepEqual(failing().waiting, snap.waiting, "native mode not up: what the scan saw stands");
  walk.now = { pass: { at: 6300, albums: 13300 } };
  const other = { ...snap, waiting: { why: "importing", since: 1 } };
  const imp = rigFull({ albums: { albums: [] }, d: { status: { snapshot: () => other }, walk: () => walk.now } });
  assert.deepEqual(imp().waiting, { why: "importing", since: 1 }, "another wait is left as it is");
});

test("label scan status: where the labels come from, counted over the library and kept thirty seconds", () => {
  const t = { now: 0 };
  let finds = 0;
  const lib = { albums: [{ k: "a" }, { k: "b" }, { k: "c" }] };
  const src = { a: "roon", b: "file" };
  const get = rigFull({ albums: lib, d: { find: (k) => { finds++; return src[k] ? { src: src[k] } : null; }, keyOf: (al) => al.k, now: () => t.now } });
  assert.deepEqual(get().sources, { albums: 3, yours: 0, files: 1, roon: 1, outside: 0, none: 1 });
  src.c = "net";
  t.now = SOURCES_MS - 1;
  assert.equal(get().sources.none, 1, "kept between polls");
  assert.equal(finds, 3);
  t.now = SOURCES_MS;
  assert.deepEqual(get().sources, { albums: 3, yours: 0, files: 1, roon: 1, outside: 1, none: 0 });
  lib.albums = [...lib.albums, { k: "d" }];
  assert.equal(get().sources.albums, 4, "a new album index is counted at once");
});

test("search status: indexed, building as a boolean, progress and builtAt", () => {
  const get = rig({ now: {} }, { now: { count: 12968, building: { at: 3 }, progress: 55, builtAt: 7 } });
  assert.deepEqual(get("/api/search-status"), { indexed: 12968, building: true, progress: 55, builtAt: 7 });
  const idle = rig({ now: {} }, { now: { count: 0, building: null, progress: 0, builtAt: null } });
  assert.deepEqual(idle("/api/search-status"), { indexed: 0, building: false, progress: 0, builtAt: null });
});
