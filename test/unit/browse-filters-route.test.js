"use strict";
// lib/routes/browse-filters.js (2.0.9-t28): the filter sheet's genres and tags, moved out of index.js unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountBrowseFilters } = require("../../lib/routes/browse-filters");

function rig(o = {}) {
  const routes = {}, calls = [];
  const items = { genres: [{ title: "Jazz", subtitle: "12 Albums" }, { title: "Rock", subtitle: "40 Albums" }, { title: "Empty", subtitle: "0 Albums" },
    { title: "Head", hint: "header" }], browse: [{ title: "Tags", hint: "header" }, { title: "Live", subtitle: "" }, { title: "Vinyl" }, { title: "" }] };
  const store = new Map();
  mountBrowseFilters({ get: (p, h) => { routes[p] = h; } }, {
    core: () => (o.unpaired ? null : {}),
    cache: { get: async (k, fn) => { if (!store.has(k)) store.set(k, await fn()); return store.get(k); } },
    withBrowseSession: async (fn) => fn("s1"),
    browse: async (b) => { calls.push(b.item_key || b.hierarchy); },
    loadLevel: async (sk, h) => ({ items: items[h] }),
    findItemByTitle: async (sk, h, title) => (o.noTags && title === "Tags" ? null : { item_key: title.toLowerCase() }),
    parseAlbumCount: (s) => { const m = /^(\d+) Albums$/.exec(s || ""); return m ? Number(m[1]) : null; },
  });
  const get = async (p) => { const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await routes[p]({}, res); return res; };
  return { get, calls };
}

test("genres: those with albums, biggest first; cached, so a second ask walks nothing", async () => {
  const { get, calls } = rig();
  assert.deepEqual((await get("/api/filters/genres")).body, { genres: [{ title: "Rock", subtitle: "40 Albums" }, { title: "Jazz", subtitle: "12 Albums" }] });
  const walked = calls.length;
  await get("/api/filters/genres");
  assert.equal(calls.length, walked);
});

test("tags: Library → Tags, headers left out; no Tags node: none", async () => {
  const { get, calls } = rig();
  assert.deepEqual((await get("/api/filters/tags")).body, { tags: [{ title: "Live", subtitle: "" }, { title: "Vinyl", subtitle: "" }] });
  assert.deepEqual(calls, ["browse", "library", "tags"]);
  assert.deepEqual((await rig({ noTags: true }).get("/api/filters/tags")).body, { tags: [] });
});

test("not paired: 503, and nothing walked", async () => {
  const { get, calls } = rig({ unpaired: true });
  assert.equal((await get("/api/filters/genres")).code, 503);
  assert.equal((await get("/api/filters/tags")).code, 503);
  assert.equal(calls.length, 0);
});
