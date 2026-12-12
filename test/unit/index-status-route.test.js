"use strict";
// lib/routes/index-status.js (2.0.9-t13): the label scan's and the search index's progress, moved out of index.js unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountIndexStatus } = require("../../lib/routes/index-status");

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

test("label scan status: scanning, progress, count and builtAt, read as they are now", () => {
  const labels = { now: { building: true, progress: 40, count: 12, builtAt: null } };
  const get = rig(labels, { now: {} });
  assert.deepEqual(get("/api/labels-scan-status"), { scanning: true, progress: 40, count: 12, builtAt: null });
  labels.now = { building: false, progress: 100, count: 812, builtAt: 1765500000000 };
  assert.deepEqual(get("/api/labels-scan-status"), { scanning: false, progress: 100, count: 812, builtAt: 1765500000000 },
    "read through the getter at each ask, so an index rebuilt in its place is seen");
});

test("search status: indexed, building as a boolean, progress and builtAt", () => {
  const get = rig({ now: {} }, { now: { count: 12968, building: { at: 3 }, progress: 55, builtAt: 7 } });
  assert.deepEqual(get("/api/search-status"), { indexed: 12968, building: true, progress: 55, builtAt: 7 });
  const idle = rig({ now: {} }, { now: { count: 0, building: null, progress: 0, builtAt: null } });
  assert.deepEqual(idle("/api/search-status"), { indexed: 0, building: false, progress: 0, builtAt: null });
});
