"use strict";
/*
 * GET /api/album/now-playing (lib/routes/now-playing-album.js, out of index.js in 2.0.9-t29). The owner's log,
 * 2026-12-12: "HTTP 500 for /api/album/now-playing" twice, each a zone switch just after the music stopped. The zone
 * switch asks it of the zone it leaves (public/zone-move.js); nothing playing there is an ordinary answer, and it is a
 * 404 now, where it was a 500 the phone's log counts as Rouen failing. The rest as it was: not paired 503, no zone 400,
 * the album found through Roon's browse with its tracks, and the album the zone reports when the browse finds none.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountNowPlayingAlbum } = require("../../lib/routes/now-playing-album");
const { indexSource } = require("../lib/extract");

const PLAYING = { now_playing: { three_line: { line1: "Track", line2: "Radiohead", line3: "Kid A" }, image_key: "img" } };

/** Roon's browse, as levels: the root (with Search), the search's sections, the albums, the album inside. */
function roon(levels) {
  let at = -1;
  return {
    withBrowseSession: async (fn) => fn("s1"),
    browse: async () => { at++; },
    load: async () => levels[at] || { items: [] },
  };
}

function route(o) {
  let handler = null;
  mountNowPlayingAlbum({ get: (p, h) => { assert.equal(p, "/api/album/now-playing"); handler = h; } }, {
    core: () => o.core, zones: () => o.zones || {}, normalize: (s) => String(s || "").toLowerCase(),
    creditHasArtist: (credit, artist) => String(credit || "").toLowerCase() === artist.toLowerCase(), ...roon(o.levels || []) });
  return (query) => new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); } };
    handler({ query }, res);
  });
}

test("a zone with nothing playing, or none of that id: 404, not a 500 (the owner's log)", async () => {
  const stopped = await route({ core: {}, zones: { z1: { now_playing: null } } })({ zone: "z1" });
  assert.deepEqual(stopped, { status: 404, body: { error: "Nothing playing in this zone" } });
  const gone = await route({ core: {}, zones: {} })({ zone: "z9" });
  assert.deepEqual(gone, { status: 404, body: { error: "No such zone" } });
});

test("not paired, or no zone asked: said, as before", async () => {
  assert.equal((await route({ core: null })({ zone: "z1" })).status, 503);
  assert.equal((await route({ core: {} })({})).status, 400);
});

test("the album playing, found through Roon's search, with its tracks", async () => {
  const levels = [
    { items: [{ title: "Library" }, { title: "Search", input_prompt: { prompt: "Search" }, item_key: "s" }] },
    { items: [{ title: "Artists", item_key: "a" }, { title: "Albums", item_key: "al" }] },
    { items: [{ title: "Kid A", subtitle: "Someone Else", item_key: "x" }, { title: "Kid A", subtitle: "Radiohead", item_key: "k", image_key: "cover" }] },
    { items: [{ title: "Play Album", hint: "action_list" }, { title: "1. Everything in Its Right Place", subtitle: "Radiohead" }, { title: "2. Kid A", subtitle: "Radiohead" }] },
  ];
  const r = await route({ core: {}, zones: { z1: PLAYING }, levels })({ zone: "z1" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { album: { title: "Kid A", subtitle: "Radiohead", image_key: "cover" },
    tracks: [{ title: "Everything in Its Right Place", subtitle: "Radiohead" }, { title: "Kid A", subtitle: "Radiohead" }] });
});

test("the browse finding nothing, or failing: the album the zone reports, with no tracks, never an error", async () => {
  const fallback = { status: 200, body: { album: { title: "Kid A", subtitle: "Radiohead", image_key: "img" }, tracks: [] } };
  assert.deepEqual(await route({ core: {}, zones: { z1: PLAYING }, levels: [{ items: [{ title: "Library" }] }] })({ zone: "z1" }), fallback);
  let handler = null;
  mountNowPlayingAlbum({ get: (p, h) => { handler = h; } }, { core: () => ({}), zones: () => ({ z1: PLAYING }), normalize: (s) => s,
    creditHasArtist: () => true, withBrowseSession: async () => { throw new Error("NetworkError"); }, browse: async () => {}, load: async () => ({}) });
  const r = await new Promise((resolve) => {
    handler({ query: { zone: "z1" } }, { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); } });
  });
  assert.deepEqual(r, fallback);
});

test("index.js mounts it, with the zones and Roon's browse, and keeps no copy of its own", () => {
  const src = indexSource();
  assert.match(src, /mountNowPlayingAlbum\(app, \{ core: \(\) => core, zones: \(\) => zones, withBrowseSession, browse, load, normalize, creditHasArtist/);
  assert.doesNotMatch(src, /app\.get\("\/api\/album\/now-playing"/);
  assert.doesNotMatch(src, /function findNowPlayingAlbum/);
});
