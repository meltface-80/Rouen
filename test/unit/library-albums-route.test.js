"use strict";
// GET /api/library/albums (lib/routes/library-albums.js, moved out of index.js unchanged in 2.0.10-t31): a page of the
// Library wall, in the order and filter asked.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { mountLibraryAlbums } = require("../../lib/routes/library-albums");

const LIST = Array.from({ length: 250 }, (_, i) => ({ offset: i, title: "T" + i, subtitle: "A" + i, image_key: "k" + i, extra: 1 }));

function rig(o = {}) {
  let handler = null; const did = [];
  const state = { connected: "connected" in o ? o.connected : true, built: "built" in o ? o.built : true };
  mountLibraryAlbums({ get: (p, h) => { assert.equal(p, "/api/library/albums"); handler = h; } }, {
    connected: () => state.connected, built: () => state.built,
    ensureIndex: async () => { did.push("ensure"); if (o.fail) throw new Error("boom"); if (o.builds) state.built = true; },
    view: (q) => { did.push(["view", q.sort || null]); return LIST; },
    kickYearFill: (why) => did.push(["kick", why]), withSource: (tile, rec) => Object.assign({ source: "local:" + rec.offset }, tile),
  });
  const get = async (query) => {
    let status = 200; let body = null;
    const res = { status(s) { status = s; return res; }, json(b) { body = b; return res; } };
    await handler({ query }, res);
    return { status, body };
  };
  return { get, did, state };
}

test("THE one: a page of the list, each album with its source; the total the whole list's", async () => {
  const r = rig();
  const { status, body } = await r.get({ offset: "10", count: "2" });
  assert.equal(status, 200);
  assert.deepEqual(body, { offset: 10, total: 250, albums: [
    { source: "local:10", offset: 10, title: "T10", subtitle: "A10", image_key: "k10" },
    { source: "local:11", offset: 11, title: "T11", subtitle: "A11", image_key: "k11" }] });
  assert.deepEqual(r.did, ["ensure", ["view", null]]);
});

test("offset and count kept in range: 60 when not said, 200 at most, at least 1; an offset past the end the end", async () => {
  const r = rig();
  assert.equal((await r.get({})).body.albums.length, 60);
  assert.equal((await r.get({ count: "999" })).body.albums.length, 200);
  assert.equal((await r.get({ count: "-4" })).body.albums.length, 1);
  assert.deepEqual([(await r.get({ offset: "9999" })).body.offset, (await r.get({ offset: "-3" })).body.offset], [250, 0]);
});

test("a Release date view starts the day lookups; another order doesn't", async () => {
  const r = rig();
  await r.get({ sort: "year" });
  await r.get({ sort: "title" });
  assert.deepEqual(r.did.filter((x) => x[0] === "kick"), [["kick", "Release date view"]]);
});

test("not connected and no list: 503 before anything; the list built meanwhile serves; not yet built: 503; a failure 500", async () => {
  const none = rig({ connected: false, built: false });
  assert.deepEqual(await none.get({}), { status: 503, body: { error: "Not paired with Roon Core yet" } });
  assert.deepEqual(none.did, []);
  assert.equal((await rig({ connected: false, built: true }).get({})).status, 200, "a list kept from before still serves");
  assert.deepEqual(await rig({ built: false }).get({}), { status: 503, body: { error: "Library index is still building" } });
  assert.equal((await rig({ built: false, builds: true }).get({})).status, 200);
  assert.deepEqual(await rig({ fail: true }).get({}), { status: 500, body: { error: "boom" } });
});

test("index.js mounts it, and serves no copy of its own", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
  assert.match(src, /\nmountLibraryAlbums\(app, \{ connected: \(\) => connection\.connected\(\), built: isIndexBuilt, ensureIndex: ensureAlbumIndex, view: libraryView,\n {2}kickYearFill: kickReleaseDayFill, withSource, live: \(\) => roonDirect\.live \}\);/, "the live wall given (native-remote.md §19.30)");
  assert.doesNotMatch(src, /app\.get\("\/api\/library\/albums"/);
});
