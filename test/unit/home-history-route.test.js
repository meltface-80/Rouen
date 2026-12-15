"use strict";
// GET /api/home/history (lib/routes/home-history.js, moved out of index.js in 2.0.10-t25): Home's "Recently played",
// answered while Rouen reaches the server with or without the extension (native-remote.md §19.24).
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountHomeHistory } = require("../../lib/routes/home-history");

function mount(o = {}) {
  const routes = {};
  const seen = { prune: 0, recent: [] };
  const byTitle = new Map([
    ["kind of blue", [{ offset: 3, title: "Kind of Blue", subtitle: "Miles Davis", image_key: "k1" }]],
    ["greatest hits", [{ offset: 5, title: "Greatest Hits", subtitle: "A" }, { offset: 6, title: "Greatest Hits", subtitle: "B" }]],
    ["blue train", [{ offset: 9, title: "Blue Train", subtitle: "John Coltrane" }]],
  ]);
  mountHomeHistory({ get: (p, h) => { routes[p] = h; } }, Object.assign({
    connected: () => true, ensureIndex: async () => {}, db: () => ({}), prune: () => { seen.prune++; },
    maxTiles: () => 60, days: () => 30,
    recent: (cutoff, count) => { seen.recent.push([cutoff, count]);
      return [{ album: "Kind of Blue" }, { album: "Greatest Hits" }, { album: "Gone" }, { album: "Blue Train", image_key: "row" }]; },
    lookup: () => ({ byTitle }), titleVariants: (t) => [t.toLowerCase()],
    withSource: (tile) => Object.assign({ source: "local" }, tile),
  }, o));
  const call = async (query = {}) => {
    let status = 200; let body = null;
    const res = { status(s) { status = s; return res; }, json(b) { body = b; return res; } };
    await routes["/api/home/history"]({ query }, res);
    return { status, body };
  };
  return { call, seen };
}

test("not connected: 503, as before (the extension, or native mode with the server's list read, §19.24)", async () => {
  const r = await mount({ connected: () => false }).call();
  assert.equal(r.status, 503);
  assert.equal(r.body.error, "Not paired with Roon Core yet");
});

test("connected: each album played resolves to the snapshot; an ambiguous or missing title is skipped", async () => {
  const m = mount();
  const r = await m.call();
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { days: 30, albums: [
    { source: "local", offset: 3, title: "Kind of Blue", subtitle: "Miles Davis", image_key: "k1" },
    { source: "local", offset: 9, title: "Blue Train", subtitle: "John Coltrane", image_key: "row" },
  ] });
  assert.equal(m.seen.prune, 1, "old plays pruned first");
});

test("the count is clamped to 1..maxTiles; the cutoff is days() back", async () => {
  const m = mount();
  const before = Date.now();
  await m.call({ count: "500" });
  await m.call({ count: "-3" });
  await m.call({});
  assert.deepEqual(m.seen.recent.map(([, c]) => c), [60, 1, 60]);
  const cutoff = m.seen.recent[0][0];
  assert.ok(Math.abs(before - 30 * 24 * 60 * 60 * 1000 - cutoff) < 5000, "30 days back");
});

test("no database: no albums, nothing read; a failure answers 500 with its message", async () => {
  const m = mount({ db: () => null });
  assert.deepEqual((await m.call()).body, { albums: [] });
  assert.deepEqual(m.seen.recent, []);
  const r = await mount({ ensureIndex: async () => { throw new Error("boom"); } }).call();
  assert.equal(r.status, 500);
  assert.equal(r.body.error, "boom");
});
