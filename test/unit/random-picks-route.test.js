"use strict";
// lib/routes/random-picks.js (2.0.9-t15): random albums and the Random Album button's unheard pick, moved out of
// index.js unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountRandomPicks, ALBUM_COUNT_DEFAULT } = require("../../lib/routes/random-picks");

function rig(o = {}) {
  const routes = {}, asked = [];
  const app = { get: (p, h) => { routes["GET " + p] = h; } };
  const state = { core: "core" in o ? o.core : {} };
  mountRandomPicks(app, {
    connected: () => state.core,
    pickRandomAlbums: async (count, filter, seed) => { asked.push({ count, filter, seed }); if (o.fail) throw new Error("boom"); return Object.assign({ albums: [{ offset: 1 }], total: 10 }, o.whole ? { whole: true } : {}); },
    pickUnheardAlbum: async () => { if (o.fail) throw new Error("boom"); return "pick" in o ? o.pick : { offset: 7, title: "Blue", subtitle: "Joni Mitchell" }; },
    requestSeed: (raw) => (raw ? "seed:" + raw : null),
  });
  const get = (path, query = {}) => new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); return this; } };
    routes["GET " + path]({ query }, res);
  });
  return { get, asked, state };
}

test("random albums: the count kept between 1 and 96, 24 when not said, the seed and the filter passed on", async () => {
  const r = rig();
  assert.deepEqual(await r.get("/api/random-albums"), { code: 200, body: { albums: [{ offset: 1 }], total: 10, filtered: false, whole: false } });
  assert.equal(r.asked[0].count, ALBUM_COUNT_DEFAULT);
  assert.equal(ALBUM_COUNT_DEFAULT, 24);
  await r.get("/api/random-albums", { count: "500", seed: "x" });
  assert.deepEqual([r.asked[1].count, r.asked[1].seed], [96, "seed:x"]);
  await r.get("/api/random-albums", { count: "-3" });
  assert.equal(r.asked[2].count, 1);
  // The review (2.0.9-t15): a count that isn't a number went on as NaN, and came back with no albums.
  await r.get("/api/random-albums", { count: "abc" });
  assert.equal(r.asked.pop().count, ALBUM_COUNT_DEFAULT, "a count that isn't a number not taken as the default");
  const f = await r.get("/api/random-albums", { filter_type: "genre", filter_value: "Jazz" });
  assert.equal(f.body.filtered, true, "a filter asked for not said to be in force");
  assert.ok(r.asked[3].filter, "the filter not passed on");
});

test("the unheard pick: the album, not played; none says so; errors and no Core each said", async () => {
  assert.deepEqual(await rig().get("/api/pick-unheard"),
    { code: 200, body: { album: { offset: 7, title: "Blue", subtitle: "Joni Mitchell", image_key: null } } });
  assert.deepEqual(await rig({ pick: null }).get("/api/pick-unheard"), { code: 503, body: { error: "No albums available" } });
  assert.deepEqual(await rig({ fail: true }).get("/api/pick-unheard"), { code: 500, body: { error: "boom" } });
  assert.deepEqual(await rig({ fail: true }).get("/api/random-albums"), { code: 500, body: { error: "boom" } });
  assert.deepEqual(await rig({ core: null }).get("/api/pick-unheard"), { code: 503, body: { error: "Roon not connected" } });
  assert.deepEqual(await rig({ core: null }).get("/api/random-albums"), { code: 503, body: { error: "Not paired with Roon Core yet" } });
});

test("index.js mounts it, and serves neither route itself any more", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "..", "index.js"), "utf8");
  assert.match(src, /mountRandomPicks\(app, \{ connected: \(\) => connection\.connected\(\), pickRandomAlbums, pickUnheardAlbum, requestSeed \}\);/);
  assert.doesNotMatch(src, /app\.get\("\/api\/(random-albums|pick-unheard)"/, "a route served twice");
});

test("a draw from the album index says its offsets are the whole library's (native-remote.md §19.9)", async () => {
  const f = await rig({ whole: true }).get("/api/random-albums", { filter_type: "genre", filter_value: "Jazz" });
  assert.deepEqual([f.body.filtered, f.body.whole], [true, true]);
});
