"use strict";
// lib/routes/browse-filters.js (2.0.9-t28): the filter sheet's genres and tags, moved out of index.js unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountBrowseFilters } = require("../../lib/routes/browse-filters");

function rig(o = {}) {
  const routes = {}, calls = [];
  const items = { genres: [{ title: "Jazz", subtitle: "12 Albums" }, { title: "Rock", subtitle: "40 Albums" }, { title: "Empty", subtitle: "0 Albums" },
    { title: "Head", hint: "header" }, { title: "Pop/Rock", item_key: "pr" }],
    popRock: [{ title: "Albums" }, { title: "Indie Pop", subtitle: "3 Albums" }, { title: "Heavy Metal", subtitle: "9 Albums" }], browse: [{ title: "Tags", hint: "header" }, { title: "Live", subtitle: "" }, { title: "Vinyl" }, { title: "" }] };
  const store = new Map();
  const cache = { get: async (k, fn) => { if (!store.has(k)) store.set(k, await fn()); return store.get(k); } };
  mountBrowseFilters({ get: (p, h) => { routes[p] = h; } }, {
    connected: () => (o.unpaired ? null : {}),
    cache, groupsCache: cache, native: () => o.native || null,
    withBrowseSession: async (fn) => fn("s1"),
    browse: async (b) => { calls.push(b.item_key || b.hierarchy); },
    loadLevel: async (sk, h) => ({ items: calls[calls.length - 1] === "pr" ? items.popRock : items[h] }),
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

test("Home's genre groups (moved here in 2.0.10-t10): into Pop/Rock, its sub-genres sorted; cached", async () => {
  const { get, calls } = rig();
  assert.deepEqual((await get("/api/home/genre-groups")).body,
    { parent: "Pop/Rock", pop: [{ title: "Indie Pop", count: 3 }], rockmetal: [{ title: "Heavy Metal", count: 9 }] });
  const walked = calls.length;
  await get("/api/home/genre-groups");
  assert.equal(calls.length, walked);
  assert.equal((await rig({ unpaired: true }).get("/api/home/genre-groups")).code, 503);
});

// native-remote.md §19.9 (2.0.10-t10): with the server's own genres and tags read, each is answered from them, no
// call to Roon and no pairing needed; not read (null), or a read that throws, the official browse as before.
test("the server's own genres, tags and groups first: nothing walked, even unpaired", async () => {
  const native = { genres: () => [{ title: "Jazz", subtitle: "1 Album" }], tags: () => [{ title: "Vinyl", subtitle: "2 Albums" }],
    groups: () => ({ parent: "Pop/Rock", pop: [], rockmetal: [{ title: "Heavy Metal", count: 1 }] }) };
  const { get, calls } = rig({ native, unpaired: true });
  assert.deepEqual((await get("/api/filters/genres")).body, { genres: [{ title: "Jazz", subtitle: "1 Album" }] });
  assert.deepEqual((await get("/api/filters/tags")).body, { tags: [{ title: "Vinyl", subtitle: "2 Albums" }] });
  assert.deepEqual((await get("/api/home/genre-groups")).body, { parent: "Pop/Rock", pop: [], rockmetal: [{ title: "Heavy Metal", count: 1 }] });
  assert.equal(calls.length, 0);
});

test("the server's own not read, or failing: the official browse", async () => {
  const unread = { genres: () => null, tags: () => null, groups: () => null };
  const failing = { genres: () => { throw new Error("x"); }, tags: () => { throw new Error("x"); }, groups: () => { throw new Error("x"); } };
  for (const native of [unread, failing]) {
    const { get } = rig({ native });
    assert.equal((await get("/api/filters/genres")).body.genres[0].title, "Rock");
    assert.equal((await get("/api/filters/tags")).body.tags[0].title, "Live");
    assert.equal((await get("/api/home/genre-groups")).body.parent, "Pop/Rock");
  }
});
