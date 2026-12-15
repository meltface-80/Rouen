"use strict";
// ---------------------------------------------------------------------------
// v1.8.74: Album of the day, the same on every device, from 00:01 to 00:01.
//
// Before, the pick was hash(date) % albums.length, worked out afresh on every
// ask. Two things followed from that and both were reported:
//   * a scan that added or removed ONE album moved the pick mid-day, and an
//     album already played came back as a "new" Album of the day;
//   * the day turned at midnight, not at the 00:01 the user asked for.
// The pick is now chosen once and kept (smart_cache, key "aotd"), as an album
// IDENTITY, and only a new day or the album leaving the library replaces it.
//
// And: "Not played in 6 months" offers nothing until the extension has six
// months of listening behind it (firstPlayTs).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadIndexFunctions } = require("../lib/extract");

// albumKey stand-in: the real one canonicalises; identity is all that matters.
const albumKey = (t, a) => (t ? String(t).toLowerCase() + "||" + String(a || "").toLowerCase() : null);
const fnv1aHash = (str) => {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
const smartDayKey = (t) => {
  const p = (n) => (n < 10 ? "0" + n : String(n));
  return t.getFullYear() + "-" + p(t.getMonth() + 1) + "-" + p(t.getDate());
};

function albumsOf(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push({ offset: i, title: "Album " + i, subtitle: "Artist " + i });
  return out;
}

// One "server": a cache that survives between asks, and a library that can be
// swapped to simulate a rescan. Album of the day is lib/routes/album-of-the-day.js
// since 2.0.9-t4 (moved out of index.js unchanged, with its switch added).
const { createAlbumOfTheDay } = require("../../lib/routes/album-of-the-day");
function server(albums, over) {
  const store = new Map();
  const state = { albums, builtAt: 1, on: true, played: false, asked: [] };
  const deps = Object.assign({
    on: () => state.on, connected: () => ({}), albums: () => state.albums, builtAt: () => state.builtAt,
    ensureIndex: async () => { state.asked.push("index"); },
    dayOf: smartDayKey, albumKey, hash: fnv1aHash,
    cacheGet: (k) => { state.asked.push("cache"); return store.has(k) ? JSON.parse(store.get(k)) : null; },
    cacheSet: (k, v) => { state.asked.push("write"); store.set(k, JSON.stringify(v)); },
    playedSince: () => { state.asked.push("plays"); return state.played; },
    withSource: (out) => out,
  }, over || {});
  const A = createAlbumOfTheDay(deps);
  const fns = { aotdDayKey: A.dayKey, aotdDayStart: A.dayStart, albumOfTheDay: A.choose };
  return { fns, A, store, state, deps };
}
// The route, asked once: its status and answer.
async function ask(s) {
  let handler = null;
  s.A.mount({ get: (path, h) => { if (path === "/api/home/album-of-the-day") handler = h; } });
  assert.ok(handler, "the route is not mounted");
  const out = { status: 200, body: null };
  await handler({}, { set() {}, status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } });
  return out;
}

test("the day turns at 00:01, not at midnight", () => {
  const { fns } = server(albumsOf(3));
  assert.equal(fns.aotdDayKey(new Date(2026, 9, 3, 0, 0, 30)), "2026-10-02",
    "half a minute past midnight is still yesterday's album");
  assert.equal(fns.aotdDayKey(new Date(2026, 9, 3, 0, 1, 0)), "2026-10-03");
  assert.equal(fns.aotdDayKey(new Date(2026, 9, 3, 23, 59, 0)), "2026-10-03");
  assert.equal(fns.aotdDayStart(new Date(2026, 9, 3, 14, 0)), new Date(2026, 9, 3, 0, 1).getTime(),
    "played-since is counted from 00:01");
  assert.equal(fns.aotdDayStart(new Date(2026, 9, 3, 0, 0, 30)), new Date(2026, 9, 2, 0, 1).getTime());
});

test("the pick is kept through a library change the same day", () => {
  const albums = albumsOf(50);
  const a = server(albums);
  const noon = new Date(2026, 9, 3, 12, 0);
  const first = a.fns.albumOfTheDay(noon);
  assert.ok(first, "no album chosen");
  assert.ok(a.store.has("aotd"), "the pick was not kept");

  // A rescan: one album added, the index rebuilt. The hash-mod rule would
  // usually land elsewhere now; the kept pick must not move.
  const grown = albums.concat([{ offset: 50, title: "Brand New", subtitle: "Someone" }]);
  const b = server(grown);
  for (const [k, v] of a.store) b.store.set(k, v);
  const later = b.fns.albumOfTheDay(new Date(2026, 9, 3, 18, 0));
  assert.equal(later.title, first.title, "a rescan moved the day's album");
});

test("a new day — and only a new day — chooses again", () => {
  const s = server(albumsOf(400));
  const picks = new Set();
  for (let d = 1; d <= 10; d++) {
    const al = s.fns.albumOfTheDay(new Date(2026, 9, d, 9, 0));
    // Same day, later, from a fresh process: the kept one is read.
    const fresh = createAlbumOfTheDay(s.deps);
    assert.equal(fresh.choose(new Date(2026, 9, d, 23, 0)).title, al.title);
    picks.add(al.title);
  }
  assert.ok(picks.size >= 8, "ten days gave only " + picks.size + " different albums");
});

test("an album that left the library is replaced, not shown", () => {
  const albums = albumsOf(20);
  const a = server(albums);
  const noon = new Date(2026, 9, 3, 12, 0);
  const first = a.fns.albumOfTheDay(noon);
  const b = server(albums.filter((x) => x.title !== first.title));
  for (const [k, v] of a.store) b.store.set(k, v);
  const next = b.fns.albumOfTheDay(noon);
  assert.ok(next && next.title !== first.title);
});

test("an empty library has no album of the day", () => {
  assert.equal(server([]).fns.albumOfTheDay(new Date()), null);
});

// ---------------------------------------------------------------------------
// The switch (2.0.9-t4, dev/design/home-switches.md §3): off stops the work.
// ---------------------------------------------------------------------------
test("THE one: switched off, the route answers off before building, choosing, writing or reading plays", async () => {
  const s = server(albumsOf(20));
  s.state.on = false;
  const got = await ask(s);
  assert.equal(got.status, 200);
  assert.equal(got.body.album, null);
  assert.equal(got.body.off, true);
  assert.match(got.body.day, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(s.state.asked, [], "switched off, it still did " + s.state.asked.join(", "));
  assert.equal(s.store.size, 0, "switched off, a pick was kept");
});

test("switched off, it answers even with no Core; on, no Core is a 503", async () => {
  const s = server(albumsOf(3), { connected: () => null });
  s.state.on = false;
  assert.equal((await ask(s)).status, 200);
  s.state.on = true;
  assert.equal((await ask(s)).status, 503);
});

test("on, the route chooses, keeps it, and withholds it once played", async () => {
  const s = server(albumsOf(20));
  const first = await ask(s);
  assert.equal(first.status, 200);
  assert.ok(first.body.album && first.body.album.title, "no album");
  assert.equal(first.body.played, false);
  assert.ok(s.store.has("aotd"));
  s.state.played = true;
  const second = await ask(s);
  assert.equal(second.body.album, null);
  assert.equal(second.body.played, true);
});

test("the live revision reads the day while on and off while off", () => {
  const s = server(albumsOf(3));
  assert.equal(s.A.revision(), s.A.dayKey());
  s.state.on = false;
  assert.equal(s.A.revision(), "off");
});

// ---------------------------------------------------------------------------
// The 6-month gate, read from the route's own source: the route needs Express
// and a Core, so what is checked is that it asks firstPlayTs and returns
// no_history before it reads a single play.
// ---------------------------------------------------------------------------
test("Not played in 6 months waits for six months of history", () => {
  const src = require("../lib/extract").indexSource();
  const start = src.indexOf('app.get("/api/home/unplayed"');
  assert.ok(start > -1);
  const body = src.slice(start, src.indexOf("\n});", start));
  const gate = body.indexOf("firstPlayTs()");
  const heard = body.indexOf("playedAlbumKeysSince(");
  assert.ok(gate > -1, "the route does not ask when the first play was");
  assert.ok(gate < heard, "the route reads plays before checking there are six months of them");
  assert.match(body, /if \(!first \|\| first > cutoff\)/);
  assert.match(body, /no_history: true/);

  // The device's profile's first play (2.0.7-t2): the store's, asked for whose plays the request reads. An empty plays
  // table, and no database, read as no history (profiles.test.js, the store's own test).
  const asked = [];
  const { firstPlayTs } = loadIndexFunctions(["firstPlayTs"], {
    listening: { firstPlay: (who) => { asked.push(who); return 1234; } }, profiles: { viewer: () => ({ id: "2", legacy: false }) },
  });
  assert.equal(firstPlayTs(), 1234);
  assert.deepEqual(asked, [{ id: "2", legacy: false }], "the first play asked for everyone, not the device's profile");
});
