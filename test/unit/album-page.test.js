"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t5: a library album's page, and one of its tracks played, from the server's own album first, else the official
// way (lib/album-page.js, lib/routes/album.js, dev/design/native-remote.md §19.5). The album is chosen as a play chooses
// it (lib/album-play.js recordAt); the page answers in the official one's shape with the official browse's album actions;
// its tracks are filed under the album as the official open files them; a track is the page's at that place with that
// title, else the one of that title; anything not read or not sent goes the official way; unanswered is an error.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAlbumPlay } = require("../../lib/album-play");
const { createNativeAlbumPage, ACTIONS } = require("../../lib/album-page");
const { mountAlbum } = require("../../lib/routes/album");

function rec(offset, title, subtitle, own = true) {
  const r = { offset, title, subtitle, image_key: "k" + offset };
  if (own) Object.defineProperty(r, "roon", { value: { oid: "7" + offset, title }, enumerable: false });
  return r;
}
const PAGE = { tracks: [{ oid: "1001", title: "Pigs on the Wing 1", subtitle: "Pink Floyd, Roger Waters", disc: 1 },
  { oid: "1002", title: "Dogs", subtitle: "Roger Waters, David Gilmour", disc: 1 }, { oid: "1003", title: "Pigs", subtitle: "Various Artists", disc: 2 }],
discs: ["Disc 1", "Disc 2: Live"], box: [{ n: 1, title: null }, { n: 2, title: "Live" }] };

function rig(o = {}) {
  const albums = [rec(0, "Animals", "Pink Floyd"), rec(1, "Meddle", "Pink Floyd"), rec(2, "Wish You Were Here", "Pink Floyd", false)];
  const official = [], officialTracks = [], reads = [], plays = [], remembered = [], lines = [];
  const { recordAt } = createAlbumPlay({ official: async () => ({}), play: () => null, albums: () => albums,
    matches: (item, expect) => item.title === expect.title });
  const reader = o.noPage ? null : { async read(album) {
    reads.push(album);
    if (o.readThrew) throw new TypeError("graph gone");
    return o.why ? (o.wait ? { why: o.why, wait: true } : { why: o.why }) : { page: o.page || PAGE };
  } };
  const player = o.noPlay ? null : { async track(album, track, zoneId, kind) {
    plays.push({ album, track: track.oid, zoneId, kind });
    if (o.playThrew) throw new TypeError("zone fields malformed");
    return o.played || { ok: true, invoked: { play_now: "Play Now", play_next: "Add Next", queue: "Queue" }[kind] };
  } };
  const page = createNativeAlbumPage({
    official: async (...args) => {
      official.push(args);
      if (o.officialThrew) throw Object.assign(new Error(o.officialThrew), o.stale ? { stale: true } : {});
      return { album: { title: "official" }, tracks: [], actions: [], offset: args[0] };
    },
    officialTrack: async (...args) => { officialTracks.push(args); return { invoked: "official", track: args[2] }; },
    page: () => reader, play: () => player, recordAt, normalize: (s) => s.toLowerCase().replace(/[^a-z0-9]/g, ""),
    remember: (...args) => { if (o.rememberThrew) throw new Error("db closed"); remembered.push(args); }, log: (l) => lines.push(l) });
  return { page, albums, official, officialTracks, reads, plays, remembered, lines };
}
const tick = () => new Promise((r) => { setImmediate(r); });

test("the page from the server: the official one's shape, the official browse's actions, the tracks filed under the album", async () => {
  const { page, albums, official, reads, remembered } = rig();
  const r = await page.openAlbum(0, null, { title: "Animals", subtitle: "Pink Floyd" });
  assert.deepEqual(reads, [albums[0].roon]);
  assert.equal(official.length, 0);
  assert.deepEqual(r, { album: { title: "Animals", subtitle: "Pink Floyd", image_key: "k0" },
    tracks: [{ title: "Pigs on the Wing 1", subtitle: "Pink Floyd, Roger Waters", disc: 1 }, { title: "Dogs", subtitle: "Roger Waters, David Gilmour", disc: 1 },
      { title: "Pigs", subtitle: "Various Artists", disc: 2 }],
    discs: ["Disc 1", "Disc 2: Live"], box: [{ n: 1, title: null }, { n: 2, title: "Live" }], actions: ACTIONS.slice(), invoked: null, offset: 0, native: true,
    library_moved: false, partial: false, declared_tracks: null }, "no object id nor connection given out");
  assert.deepEqual(ACTIONS.map((a) => a.kind), ["play_now", "play_next", "queue", "radio"], "Universe.cs PlayAlbum(AlbumLite): no Shuffle");
  assert.equal(remembered.length, 0, "deferred: a cache fill never sits in front of the page");
  await tick();
  assert.deepEqual(remembered, [["Animals", "Pink Floyd", r.tracks]]);
  const one = rig({ page: { tracks: [{ oid: "1", title: "One", subtitle: "Pink Floyd" }], discs: null } });
  const plain = await one.page.openAlbum(1, { type: "decade", value: "1970s" }, null);
  assert.deepEqual(plain.tracks, [{ title: "One", subtitle: "Pink Floyd" }]);
  assert.equal(plain.box, null, "no box set: box is null (dev/design/box-sets.md §2)");
  const quiet = rig({ rememberThrew: true });
  await quiet.page.openAlbum(0, null, null);
  await tick();
  assert.match(quiet.lines[0], /remembering the tracks failed: db closed/);
  // A hidden copy (§19.6, the review): its page is given, its tracks not filed over the visible album's of the same name.
  const hidden = rig();
  hidden.albums[0].roon.hidden = true;
  assert.equal((await hidden.page.openAlbum(0, null, null)).native, true);
  await tick();
  assert.deepEqual(hidden.remembered, []);
});

test("the official way, with the same arguments, whenever the server's page can't be had, and the log says why", async () => {
  const E = { title: "Animals", subtitle: "Pink Floyd" };
  for (const [name, args, o, said] of [
    ["native mode has no page reader", [0, null, E], { noPage: true }, null],
    ["a genre's offset", [0, { type: "genre", value: "Rock" }, E], {}, /the album at 0: an offset into a genre's list/],
    ["not the album named", [1, null, E], {}, /the album at 1: .*isn't the one asked for/],
    ["a record without the server's own album", [2, null, null], {}, /the album at 2: the library isn't the server's own/],
    ["not read", [0, null, E], { why: "Your server's album hadn't arrived." }, /hadn't arrived/],
    ["the read threw", [0, null, E], { readThrew: true }, /it failed \(graph gone\)/],
  ]) {
    const x = rig(o);
    const r = await x.page.openAlbum(...args);
    assert.deepEqual(x.official, [[args[0], null, null, args[1], args[2]]], name);
    assert.equal(r.album.title, "official", name);
    if (said) assert.match(x.lines[0], said, name);
    else assert.deepEqual(x.lines, [], name + ": nothing to say when native mode has no page");
  }
});

test("a track: the page's at that place with that title, else the one of that title, played by the server", async () => {
  const x = rig();
  assert.deepEqual(await x.page.invokeTrackAction(0, 1, "Dogs", "z1", "play_next", null, null), { invoked: "Add Next", track: "Dogs" });
  assert.deepEqual(await x.page.invokeTrackAction(0, 0, "pigs", "z1", "queue", null, null), { invoked: "Queue", track: "Pigs" },
    "play-history-next names a track by title at place 0");
  assert.deepEqual(x.plays, [{ album: x.albums[0].roon, track: "1002", zoneId: "z1", kind: "play_next" },
    { album: x.albums[0].roon, track: "1003", zoneId: "z1", kind: "queue" }]);
  assert.equal(x.officialTracks.length, 0);
});

test("a track goes the official way when it can't be found or sent; unanswered is an error, never sent again", async () => {
  const E = { title: "Animals", subtitle: "Pink Floyd" };
  for (const [name, args, o] of [
    ["start radio", [0, 0, "Pigs", "z1", "radio", null, E], {}],
    ["no title on the page", [0, 0, "Sheep", "z1", "queue", null, E], {}],
    ["two of that title", [0, 5, "Pigs", "z1", "queue", null, E], { page: { tracks: [{ oid: "1", title: "Pigs" }, { oid: "2", title: "Pigs" }], discs: null } }],
    ["native play off", [0, 0, "Pigs", "z1", "queue", null, E], { noPlay: true }],
    ["refused", [0, 2, "Pigs", "z1", "queue", null, E], { played: { notSent: "Your server refused to play it." } }],
    ["threw before sending", [0, 2, "Pigs", "z1", "queue", null, E], { playThrew: true }],
    ["not the album named", [1, 2, "Pigs", "z1", "queue", null, E], {}],
  ]) {
    const x = rig(o);
    assert.deepEqual(await x.page.invokeTrackAction(...args), { invoked: "official", track: args[2] }, name);
    assert.deepEqual(x.officialTracks, [args], name);
  }
  const silent = rig({ played: { error: "Your server didn't answer the play." } });
  await assert.rejects(silent.page.invokeTrackAction(0, 2, "Pigs", "z1", "queue", null, E), /didn't answer/);
  assert.equal(silent.officialTracks.length, 0, "an Add Next or a Queue sent twice would land twice");
});

test("/api/album answers what the page gave, with its artists, Listen later and its errors", async () => {
  let handler = null;
  const opened = [];
  mountAlbum({ get: (p, h) => { if (p === "/api/album") handler = h; } }, { connected: () => ({}), parseFilter: (q) => (q.genre ? { type: "genre" } : null),
    openAlbum: async (...args) => {
      opened.push(args);
      if (args[0] === 9) { const e = new Error("moved"); e.stale = true; throw e; }
      return { album: { title: "Animals", subtitle: "Pink Floyd" }, tracks: [{ title: "Dogs", subtitle: "x" }], discs: null,
        box: [{ n: 1, title: "Aerosmith" }, { n: 2, title: null }], actions: [{ kind: "queue", title: "Queue", item_key: "k" }], offset: 3, native: true };
    },
    withSource: (a) => Object.assign({ source: "library" }, a), splitCredit: (c) => [c], onListenLater: (t) => t === "Animals" });
  const call = async (query) => {
    let status = 200, body = null;
    await handler({ query }, { status(c) { status = c; return this; }, json(b) { body = b; return this; } });
    return { status, body };
  };
  const ok = await call({ offset: "3", title: "Animals", subtitle: "Pink Floyd" });
  assert.deepEqual(opened[0], [3, null, { title: "Animals", subtitle: "Pink Floyd" }]);
  assert.deepEqual(ok, { status: 200, body: { album: { source: "library", title: "Animals", subtitle: "Pink Floyd" }, tracks: [{ title: "Dogs", subtitle: "x" }],
    discs: null, box: [{ n: 1, title: "Aerosmith" }, { n: 2, title: null }], actions: [{ kind: "queue", title: "Queue" }], offset: 3,
    artists: ["Pink Floyd"], listen_later: true } });
  assert.equal((await call({ offset: "-1" })).status, 400);
  assert.deepEqual(await call({ offset: "9" }), { status: 409, body: { error: "moved" } });
  mountAlbum({ get: (p, h) => { handler = h; } }, { connected: () => null, parseFilter: () => null, openAlbum: async () => ({}), withSource: (a) => a,
    splitCredit: () => [], onListenLater: () => false });
  assert.equal((await call({ offset: "1" })).status, 503);
});

test("2.0.10-t26 (§19.25): nativeAlbum: the server's tracks alone, nothing filed, a hidden copy said; null for the official way", async () => {
  const { page, official, remembered } = rig();
  const r = await page.nativeAlbum(0, null, { title: "Animals", subtitle: "Pink Floyd" });
  assert.deepEqual(r, { offset: 0, album: { title: "Animals", subtitle: "Pink Floyd" }, hidden: false, tracks: [
    { title: "Pigs on the Wing 1", subtitle: "Pink Floyd, Roger Waters", disc: 1 }, { title: "Dogs", subtitle: "Roger Waters, David Gilmour", disc: 1 },
    { title: "Pigs", subtitle: "Various Artists", disc: 2 }] });
  await tick();
  assert.deepEqual(remembered, [], "the caller files what it reads");
  assert.equal(official.length, 0, "never the official way: the caller's to take");
  const hidden = rig();
  hidden.albums[0].roon.hidden = true;
  assert.equal((await hidden.page.nativeAlbum(0, null, null)).hidden, true);
  const none = rig({ why: "its page wasn't read" });
  assert.equal(await none.page.nativeAlbum(0, null, null), null);
  assert.equal(none.official.length, 0);
  assert.equal(await rig().page.nativeAlbum(2, null, null), null, "a record without the server's own album");
});

// #134 (the owner's log of 2026-12-16 22:18 and 22:22, no extension): native mode said "not yet" (a library read holding
// the turn, the connection being checked), the official way was taken and threw "Not paired with a Roon Core yet", and
// the page showed that, with no tracks. Not yet is said as not yet: native mode's own words, asked again.
test("#134, THE one: native mode not yet and the official way failing too is 'not yet' in native mode's words", async () => {
  const why = "The connection to your server is being checked.";
  const w = rig({ why, wait: true, officialThrew: "Not paired with a Roon Core yet" });
  await assert.rejects(w.page.openAlbum(0, null, { title: "Animals", subtitle: "Pink Floyd" }),
    (e) => e.message === why && e.pending === true);
  assert.equal(w.official.length, 1, "the official way was tried");
  assert.ok(w.lines.some((l) => /official way failed too: Not paired with a Roon Core yet/.test(l)), w.lines.join("\n"));
  const stale = rig({ why, wait: true, officialThrew: "moved", stale: true });
  await assert.rejects(stale.page.openAlbum(0, null, null), (e) => e.stale === true && !e.pending && e.message === "moved");
  const off = rig({ noPage: true, officialThrew: "Not paired with a Roon Core yet" });
  await assert.rejects(off.page.openAlbum(0, null, null), (e) => !e.pending && e.message === "Not paired with a Roon Core yet",
    "native mode off altogether: the official way's own words, as before");
  const lasting = rig({ why: "Native mode is off.", officialThrew: "Not paired with a Roon Core yet" });
  await assert.rejects(lasting.page.openAlbum(0, null, null), (e) => !e.pending && e.message === "Not paired with a Roon Core yet",
    "a why that lasts (off, refused, not in the library): asking again would not change it; the official way's own words");
  const threw = rig({ readThrew: true, officialThrew: "Not paired with a Roon Core yet" });
  await assert.rejects(threw.page.openAlbum(0, null, null), (e) => !e.pending, "the reader throwing is no passing why");
  const ok = rig({ why, wait: true });
  assert.equal((await ok.page.openAlbum(0, null, null)).album.title, "official", "the official way answering: its page, as before");
});

test("#134: /api/album says not yet as a 503 the page asks again on, before it reaches your server too", async () => {
  let handler = null;
  const call = async (query) => {
    let status = 200, body = null;
    await handler({ query }, { status(c) { status = c; return this; }, json(b) { body = b; return this; } });
    return { status, body };
  };
  mountAlbum({ get: (p, h) => { handler = h; } }, { connected: () => true, parseFilter: () => null,
    openAlbum: async () => { throw Object.assign(new Error("Your server was busy (a library read) for longer than a page waits."), { pending: true }); },
    withSource: (a) => a, splitCredit: () => [], onListenLater: () => false });
  assert.deepEqual(await call({ offset: "1" }), { status: 503,
    body: { error: "Your server was busy (a library read) for longer than a page waits.", pending: true } });
  mountAlbum({ get: (p, h) => { handler = h; } }, { connected: () => false, parseFilter: () => null, openAlbum: async () => ({}),
    withSource: (a) => a, splitCredit: () => [], onListenLater: () => false });
  assert.deepEqual(await call({ offset: "1" }), { status: 503, body: { error: "Not paired with Roon Core yet", pending: true } },
    "the words lib/roon-direct/unpaired.js readingWords turns into 'Reading your library…' while it is read");
});
