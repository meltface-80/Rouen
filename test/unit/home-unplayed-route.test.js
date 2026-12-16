"use strict";
// GET /api/home/unplayed (lib/routes/home-unplayed.js, moved out of index.js in 2.0.10-t26): Home's "Not played in N
// months", answered while Rouen reaches the server with or without the extension (native-remote.md §19.24).
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountHomeUnplayed } = require("../../lib/routes/home-unplayed");

const DAY = 24 * 60 * 60 * 1000;
const ALBUMS = [{ offset: 0, title: "A", subtitle: "x", image_key: "a" }, { offset: 1, title: "B", subtitle: "y" }, { offset: 2, title: "C", subtitle: "z" }];

function mount(o = {}) {
  const routes = {}; const asked = []; const drawn = [];
  mountHomeUnplayed({ get: (p, h) => { routes[p] = h; } }, Object.assign({
    connected: () => true, ensureIndex: async () => {}, albums: () => ALBUMS, firstPlay: () => Date.now() - 400 * DAY,
    heardSince: (cutoff) => { asked.push(cutoff); return new Set(["b"]); }, listenKey: (al) => al.title.toLowerCase(),
    seed: (raw) => (raw === undefined ? null : Number(raw)),
    draw: (pool, n, seed) => { drawn.push(seed); return pool.slice(0, n); },
    withSource: (tile) => Object.assign({ source: "local" }, tile),
  }, o));
  const call = async (query = {}) => {
    let status = 200; let body = null;
    const res = { status(s) { status = s; return res; }, json(b) { body = b; return res; } };
    await routes["/api/home/unplayed"]({ query }, res);
    return { status, body };
  };
  return { call, asked, drawn };
}

test("not connected: 503, as before", async () => {
  assert.equal((await mount({ connected: () => false }).call()).status, 503);
});

test("the albums not heard in the window, seeded; months clamped to 1..12, count to 1..96", async () => {
  const m = mount();
  const before = Date.now();
  const r = await m.call({ months: "3", count: "5", seed: "7" });
  assert.deepEqual(r.body, { months: 3, total: 2, albums: [
    { source: "local", offset: 0, title: "A", subtitle: "x", image_key: "a" }, { source: "local", offset: 2, title: "C", subtitle: "z", image_key: null }] });
  assert.ok(Math.abs(before - 90 * DAY - m.asked[0]) < 5000, "3 months of 30 days back");
  assert.equal((await m.call({ months: "40" })).body.months, 6);
  const all = await m.call({ count: "500" });
  assert.equal(all.body.albums.length, 2, "random: every album left, at most count (12 when out of range)");
});

test("too little history: nothing offered, and when it will be", async () => {
  const first = Date.now() - 10 * DAY;
  const m = mount({ firstPlay: () => first });
  const r = await m.call({ months: "1" });
  assert.deepEqual(m.asked, [], "no play read before the gate");
  assert.deepEqual(r.body, { albums: [], total: 0, months: 1, no_history: true, ready_at: first + 30 * DAY });
  assert.equal((await mount({ firstPlay: () => null }).call()).body.ready_at, null);
});

test("everything heard: an empty row; a failure answers 500", async () => {
  assert.deepEqual((await mount({ heardSince: () => new Set(["a", "b", "c"]) }).call()).body, { albums: [], total: 0, months: 6 });
  const r = await mount({ ensureIndex: async () => { throw new Error("boom"); } }).call();
  assert.equal(r.status, 500);
});

test("#693: the row is the one-each draw, seeded or afresh", async () => {
  const m = mount();
  await m.call({ seed: "7" });
  await m.call({});
  assert.deepEqual(m.drawn, [7, null], "the seed, and none for a fresh draw: both through draw");
});
