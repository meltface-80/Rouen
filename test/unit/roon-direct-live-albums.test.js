"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t38 (dev/design/native-remote.md §19.30): the Library wall and Home's Library row from the server's own album
// query while Rouen's list of it isn't read. Until now both said "Reading your library…" for the whole read, a minute
// and a half on the owner's 13,000 albums, after every start and reconnect. Class of error: a screen made to wait for
// the whole library when the server answers for the part it shows. The Core is the fake one
// (test/lib/fake-roon-core.js, which now orders an album query): not evidence of a real server.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { startFakeCore } = require("../lib/fake-roon-core");
const { createStage1 } = require("../../lib/roon-direct/stage1");
const { createLink } = require("../../lib/roon-direct/link");
const { readAlbumsOn } = require("../../lib/roon-direct/albums");
const { dotnetGuidBytes } = require("../../lib/roon-direct/brokerid");
const { CORE_ID, LIBRARY } = require("../lib/roon-direct-fixtures");
const { keyOf, until, tidy } = require("../lib/roon-direct-hearts-rig");
const { createLiveAlbums, orderOf, isLive, LIVE_BASE } = require("../../lib/roon-direct/live-albums");
const { createKept } = require("../../lib/roon-direct/kept");
const { mountLibraryAlbums } = require("../../lib/routes/library-albums");
const { mountAlbum } = require("../../lib/routes/album");
const { mountPlay } = require("../../lib/routes/play");
const { createAlbumPlay, LIVE_NOT_OFFICIAL } = require("../../lib/album-play");
const { PLAY_OFF } = require("../../lib/roon-direct/play");
const { createNativeAlbumPage } = require("../../lib/album-page");
const { createPlay } = require("../../lib/roon-direct/play");
const { createAlbumPage } = require("../../lib/roon-direct/album-page");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { ALBUM_ROW } = require("../../lib/roon-direct/album-record");

/** The fixtures' eight and 250 more: three pages. Each import date and release date its own (251 is prime). */
function library() {
  const albums = LIBRARY.map((a, i) => Object.assign({ importDate: 300 + i, originalReleaseDate: 19500101 + i }, a));
  for (let i = 0; i < 250; i++) {
    albums.push({ title: `Filler ${String(i).padStart(3, "0")}`, artist: `Artist ${i % 7}`, source: "local", tracks: 1,
      importDate: (i * 37) % 251, originalReleaseDate: 19600101 + ((i * 53) % 251) * 10000 });
  }
  return albums;
}
/** The library in an order, as the test reads §19.30's table (not as the fake does). */
const KEY = { album: (a) => [a.title], artist: (a) => [a.artist, a.title], year: (a) => [a.originalReleaseDate, a.title], added: (a) => [a.importDate, a.title] };
function inOrder(albums, sort, dir) {
  const k = KEY[sort];
  const out = albums.slice().sort((x, y) => { const a = k(x), b = k(y); for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; } return 0; });
  return (dir === "desc" ? out.reverse() : out).map((a) => a.title);
}

/** Stage 1 over the link against the fake server, each object sent once a connection (as the owner's server does). */
async function rig(t, faults = {}, albums = library()) {
  const f = Object.assign({ sentOnce: true }, faults);
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, faults: f });
  let s1 = null, reads = 0;
  const lines = [];
  const link = createLink({ core: () => ({ host: "127.0.0.1", coreId: CORE_ID }), port: core.port, timeoutMs: 1500,
    settleMs: 800, retryFirstMs: 100, onUp: () => s1.linkUp() });
  s1 = createStage1({
    settings: { load: () => null, save() {} }, cache: { read: () => null, write() {}, remove() {} },
    core: () => ({ host: "127.0.0.1", coreId: CORE_ID, coreVersion: "2.0" }), rouenVersion: "2.0.10", records: () => [], keyOf, link,
    minGapMs: 0, log: (l) => lines.push(l), read: async (s, o) => { const r = await readAlbumsOn(s, o); reads++; return r; },
  });
  t.after(async () => { s1.turnOff(); await core.close(); });
  s1.turnOn();
  return { core, s1, link, albums, faults: f, lines, reads: () => reads };
}

test("THE one: the Library's first page while the library is read is the server's, in its order, with its count", async (t) => {
  const w = await rig(t, { slowRetainMs: 150 });
  assert.ok(await until(() => w.core.rec.retained.length >= 1), "the read never began");
  const r = await w.s1.live.page({ sort: "album", dir: "desc" }, 0, 60);
  assert.equal(w.s1.albums(), null, "THE one: answered only once the whole library was read");
  assert.ok(!("why" in r), "not served: " + r.why);
  assert.equal(r.total, w.albums.length, "the server's Count");
  assert.deepEqual(r.albums.map((a) => a.title), inOrder(w.albums, "album", "desc").slice(0, 60), "Roon's order, as its rows came");
  assert.ok(r.albums.every((a) => isLive(a.offset) && a.offset >= LIVE_BASE), "a live offset each, never a place in Rouen's list");
  assert.ok(r.albums.every((a) => a.offset < LIVE_BASE + 1e12), "a run's place past the million runs there are room for");
  assert.deepEqual(w.core.rec.albumOrders, [{ hidden: true, ordering: 4, direction: 2 }], "Title, descending, hidden albums too (§19.6)");
  // Its first 55 are on the read's last page, not read yet: sent to the page. The read, given them as rows alone, comes whole.
  assert.ok(await until(() => w.reads() === 1 && w.s1.albums()), "the read never ended");
  assert.equal(w.s1.albums().length, w.albums.length, "the read lost what the page was sent");
  for (const tile of r.albums) assert.ok(w.s1.albums().some((a) => a.title === tile.title && a.artist === tile.subtitle), tile.title);
  assert.ok(w.lines.some((l) => /^\[live\] the Library in Roon's order \(album\|desc\): albums 1–60 of 258 from your server$/.test(l)), "the log says so");
  await tidy(w.core.rec);
});

test("each order both ways is the server's; an album the read had comes as a row and is named as kept", async (t) => {
  const w = await rig(t);
  assert.ok(await until(() => w.reads() === 1 && w.s1.albums()), "the read never ended");
  const want = { album: 4, artist: 0, year: 2, added: 1 };
  for (const sort of Object.keys(want)) {
    for (const dir of ["asc", "desc"]) {
      const before = w.core.rec.retained.length;
      const r = await w.s1.live.page({ sort, dir }, 150, 60);
      assert.ok(!("why" in r), `${sort} ${dir}: ${r.why}`);
      assert.deepEqual(w.core.rec.retained.slice(before).map((x) => x.split(":")[1]), ["1", "2"], "only the pages that hold albums 151–210");
      assert.deepEqual(r.albums.map((a) => [a.title, a.subtitle]).map(([x]) => x), inOrder(w.albums, sort, dir).slice(150, 210), `${sort} ${dir}`);
      assert.deepEqual(w.core.rec.albumOrders.slice(-1), [{ hidden: true, ordering: want[sort], direction: dir === "desc" ? 2 : 1 }]);
    }
  }
  // The same album, the same live offset, whichever order showed it.
  const a = (await w.s1.live.page({ sort: "album", dir: "asc" }, 0, 300)).albums;
  const b = (await w.s1.live.page({ sort: "added", dir: "desc" }, 0, 300)).albums;
  for (const x of a) assert.equal(b.find((y) => y.title === x.title).offset, x.offset, x.title);
  const held = [...w.link.session().graph.objects.values()].filter((o) => /\.AlbumLite$/.test(o.typeName) || ALBUM_ROW.test(o.typeName));
  assert.deepEqual(held, [], "the page's albums and rows not let go: held for the connection's life");
  await tidy(w.core.rec);
});

test("a range read is kept a minute on its connection: asked again, the server isn't; a new connection asks afresh", async (t) => {
  const w = await rig(t);
  assert.ok(await until(() => w.reads() === 1 && w.s1.albums()));
  await w.s1.live.page({ sort: "artist", dir: "asc" }, 0, 60);
  const asked = w.core.rec.albumOrders.length;
  const again = await w.s1.live.page({ sort: "artist", dir: "asc" }, 30, 60);
  assert.equal(w.core.rec.albumOrders.length, asked, "the range read in the last minute asked for again");
  assert.deepEqual(again.albums.map((x) => x.title), inOrder(w.albums, "artist", "asc").slice(30, 90));
  const first = w.link.session();
  w.core.drop();
  assert.ok(await until(() => w.link.session() && w.link.session() !== first && w.reads() === 2), "never reconnected");
  await w.s1.live.page({ sort: "artist", dir: "asc" }, 0, 60);
  assert.equal(w.core.rec.albumOrders.length, asked + 1, "another connection's ranges answered from this one's");
});

test("a page whose albums never come answers why and keeps nothing: the read is never given an album it wasn't sent", async (t) => {
  const w = await rig(t);
  assert.ok(await until(() => w.reads() === 1 && w.s1.albums()));
  // Sent once a connection, and let go by the read: a wall keeping nothing of its own is sent rows alone.
  const kept = createKept({ link: w.link });
  const live = createLiveAlbums({ link: w.link, inTurn: (fn) => fn(), kept, profile: () => null, timeoutMs: 300 });
  const r = await live.page({ sort: "album" }, 0, 60);
  assert.match(r.why || "", /a page didn't come whole/);
  assert.equal(kept.on(w.link.session()), null, "what never came kept for the read to take");
  assert.deepEqual([...w.link.session().graph.objects.values()].filter((o) => ALBUM_ROW.test(o.typeName)), [], "its rows held for the connection's life");
  await tidy(w.core.rec);
});

/** A live wall of its own on the rig's connection: a kept of its own (every album sent it whole: sentOnce off). */
const own = (w, o = {}) => createLiveAlbums(Object.assign({ link: w.link, inTurn: (fn) => fn(), kept: createKept({ link: w.link }), profile: () => null }, o));

test("a tile from an earlier run is its own album: each run numbers from its own place, and a tile's name is checked", async (t) => {
  const w = await rig(t, { sentOnce: false });
  assert.ok(await until(() => w.reads() === 1 && w.s1.albums()), "the read never ended");
  const list = w.s1.albums().map((a, i) => ({ offset: i, title: a.title, subtitle: a.artist, roon: a }));
  const before = (await own(w, { now: () => 1000 }).page({ sort: "album" }, 0, 5)).albums;
  const after = (await own(w, { now: () => 2000 }).page({ sort: "added", dir: "desc" }, 0, 5)).albums;
  assert.notEqual(before[0].title, after[0].title);
  assert.ok(after.every((x) => !before.some((y) => y.offset === x.offset)), "THE one: a restart numbered another album as an earlier tile");
  // Begun the same second (or wrapped): the same number for another album, the tile's title and artist say which.
  const again = own(w, { now: () => 1000 });
  const now_ = (await again.page({ sort: "added", dir: "desc" }, 0, 5)).albums;
  assert.equal(now_[0].offset, before[0].offset);
  const expect = { title: before[0].title, subtitle: before[0].subtitle };
  assert.equal(again.albumAt(before[0].offset, expect, list).rec.title, before[0].title, "the album this run numbered, not the tile's");
  const k = again.albumAt(before[0].offset, expect, null);
  assert.ok("rec" in k ? k.rec.title === before[0].title : /hasn't been sent on this connection/.test(k.why), "another album as kept");
  await tidy(w.core.rec);
});

test("the wall waits for what its tiles wait for, a page a turn; a throw is said and logged", async (t) => {
  const w = await rig(t, { sentOnce: false });
  assert.ok(await until(() => w.reads() === 1 && w.s1.albums()), "the read never ended");
  const o = { off: "Native mode is checking your server after an update.", turns: 0, offAt: 0 };
  const live = own(w, { off: () => o.off, inTurn: (fn) => { if (++o.turns === o.offAt) o.off = "Native mode is off."; return fn(); } });
  const asked = w.core.rec.albumOrders ? w.core.rec.albumOrders.length : 0;
  assert.deepEqual(await live.page({ sort: "album" }, 0, 60), { why: "Native mode is checking your server after an update." });
  assert.equal(w.core.rec.albumOrders ? w.core.rec.albumOrders.length : 0, asked, "the server asked while native mode was checking");
  o.off = null;
  assert.equal((await live.page({ sort: "album" }, 50, 100)).albums.length, 100);
  assert.equal(o.turns, 3, "opened and counted in a turn, then each of its two pages in one: a play waits a page, not the range");
  // Off as its second page's turn comes: no page after.
  o.turns = 0; o.offAt = 3;
  const retained = w.core.rec.retained.length;
  assert.deepEqual(await live.page({ sort: "artist" }, 50, 100), { why: "Native mode is off." });
  assert.equal(w.core.rec.retained.length - retained, 1, "a page asked for after native mode went off");
  // Its turn not come in the time a play waits: said, and nothing asked once it comes.
  let come = null;
  const held = new Promise((r) => { come = r; });
  const late = own(w, { waitMs: 50, inTurn: async (fn) => { await held; return fn(); } });
  const opened = w.core.rec.albumOrders.length;
  assert.deepEqual(await late.page({ sort: "album", dir: "desc" }, 0, 60), { why: "your server was busy for longer than a page waits" });
  come();
  await new Promise((r) => { setTimeout(r, 100); });
  assert.equal(w.core.rec.albumOrders.length, opened, "a query opened once the page had given up");
  const lines = [];
  const broken = own(w, { inTurn: () => Promise.reject(new Error("boom")), log: (l) => lines.push(l) });
  assert.deepEqual(await broken.page({ sort: "year" }, 0, 60), { why: "it failed (boom)" });
  assert.deepEqual(lines, ["[live] the Library from your server: it failed (boom)"]);
  // Stage 1's wall goes by services' own rule.
  w.s1.turnOff();
  assert.deepEqual(await w.s1.live.page({ sort: "album" }, 0, 60), { why: "Native mode is off." }, "stage 1's wall not given native mode's say");
  await tidy(w.core.rec);
});

test("by name, the visible copy; a hidden copy's own tile is the hidden copy (§19.6)", async (t) => {
  const twin = { title: "Twin", artist: "Pair", source: "local", tracks: 1, noAlbumId: true };
  const w = await rig(t, { sentOnce: false }, [Object.assign({ hidden: true }, twin), Object.assign({}, twin), { title: "Other", artist: "One", source: "local", tracks: 1 }]);
  assert.ok(await until(() => w.reads() === 1 && w.s1.albums()), "the read never ended");
  const list = w.s1.albums().map((a, i) => ({ offset: i, title: a.title, subtitle: a.artist, roon: a }));
  assert.deepEqual(list.map((r) => r.roon.hidden), [true, false, false], "the hidden copy first, as the read has it");
  const live = own(w);
  const twins = (await live.page({ sort: "album" }, 0, 10)).albums.filter((a) => a.title === "Twin");
  assert.equal(twins.length, 2);
  assert.notEqual(twins[0].offset, twins[1].offset, "two copies, one tile's number");
  const expect = { title: "Twin", subtitle: "Pair" };
  assert.deepEqual(twins.map((x) => live.albumAt(x.offset, expect, null).rec.roon.hidden).sort(), [false, true], "each tile its own copy, as kept");
  assert.deepEqual(twins.map((x) => live.albumAt(x.offset, expect, list).rec.roon.hidden).sort(), [false, true], "each tile its own copy, as read");
  const unknown = LIVE_BASE + 999999999;
  assert.equal(live.albumAt(unknown, expect, null).rec.roon.hidden, false, "THE one: by name, the hidden copy as kept");
  assert.equal(live.albumAt(unknown, expect, list).rec.roon.hidden, false, "THE one: by name, the hidden copy as read");
  await tidy(w.core.rec);
});

test("only the whole library in an order Roon's query has: a filter, Random, Most or Last played, Label still wait", () => {
  for (const q of [{}, { sort: "album" }, { sort: "artist", dir: "desc" }, { sort: "year", dir: "asc", offset: "0", count: "60" },
    { sort: "added", played: "any", prefix: "" }]) assert.notEqual(orderOf(q), null, JSON.stringify(q));
  for (const q of [{ sort: "random", seed: "4" }, { sort: "plays" }, { sort: "lastplayed" }, { sort: "label" }, { sort: "album", genre: "Jazz" },
    { sort: "album", played: "unplayed" }, { sort: "album", prefix: "B" }, { sort: "album", tag: "x" }]) assert.equal(orderOf(q), null, JSON.stringify(q));
  assert.deepEqual(orderOf({ sort: "added", dir: "desc" }), { ordering: 1, direction: 2, key: "added|desc" });
});

/** /api/library/albums mounted, with a live wall whose page answers as given. */
function wall(o) {
  const routes = {}; const asked = [];
  mountLibraryAlbums({ get: (p, h) => { routes[p] = h; } }, {
    connected: () => !!o.connected, built: () => !!(o.built ?? o.connected), ensureIndex: async () => {}, view: () => o.list || [],
    kickYearFill: () => {}, withSource: (tile, rec) => Object.assign({}, tile, rec.roonSource ? { source: rec.roonSource } : {}),
    live: () => ({ serves: (q) => orderOf(q) !== null, page: async (q, offset, count) => { asked.push([q.sort, offset, count]); if (o.throws) throw new Error("x"); return o.page; } }),
  });
  const call = async (query) => {
    let status = 200, out = null;
    const res = { status(s) { status = s; return res; }, json(b) { out = b; return res; }, set() { return res; } };
    await routes["/api/library/albums"]({ query }, res);
    return { status, out };
  };
  return { call, asked };
}

test("the route: a view the query has from it while unread, as the wall's answer; else 503 as before; never once connected", async () => {
  const page = { albums: [{ offset: LIVE_BASE + 3, title: "Blue", subtitle: "Joni Mitchell", image_key: "k1", roonSource: "tidal" }], offset: 0, total: 258 };
  const w = wall({ page });
  const r = await w.call({ sort: "album", dir: "asc", offset: "0", count: "60" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.out, { albums: [{ offset: LIVE_BASE + 3, title: "Blue", subtitle: "Joni Mitchell", image_key: "k1", source: "tidal" }], offset: 0, total: 258 });
  assert.deepEqual(w.asked, [["album", 0, 60]]);
  for (const q of [{ sort: "random", seed: "1" }, { sort: "plays" }, { sort: "album", genre: "Jazz" }, { sort: "album", played: "unplayed" }]) {
    assert.equal((await w.call(q)).status, 503, JSON.stringify(q));
  }
  assert.equal(w.asked.length, 1, "a view the query can't serve asked of it");
  assert.equal((await wall({ page: { why: "busy" } }).call({ sort: "album" })).status, 503, "not served: the list's 503");
  assert.equal((await wall({ throws: true, page }).call({ sort: "album" })).status, 503, "a throw: the list's 503");
  const on = wall({ connected: true, page, list: [] });
  assert.equal((await on.call({ sort: "album" })).status, 200);
  assert.deepEqual(on.asked, [], "the query asked once the list is in force");
  // Not paired, and Rouen's list built from an earlier read: the list answers, as before the live wall (its offsets).
  const built = wall({ built: true, page, list: [] });
  assert.equal((await built.call({ sort: "album" })).status, 200);
  assert.deepEqual(built.asked, [], "the query asked while Rouen's list, built from an earlier read, answers");
});

/** A live wall on a stub session: albumAt only (no page read). */
function stubLive(kept, session) {
  return createLiveAlbums({ link: { session: () => session.s }, inTurn: (fn) => fn(), kept, profile: () => null });
}

test("a live offset is its album: on the list once read, else as kept on this connection, else said; never another", () => {
  const session = { s: { id: 1 } };
  const kept = createKept({ link: { session: () => session.s } });
  const blue = { oid: "11", albumId: "7001", title: "Blue", artist: "Joni Mitchell", imageKey: "k" };
  kept.keep(session.s, [blue]);
  const live = stubLive(kept, session);
  const expect = { title: "Blue", subtitle: "Joni Mitchell" };
  const got = live.albumAt(LIVE_BASE + 9, expect, null);
  assert.equal(got.rec.offset, LIVE_BASE + 9);
  assert.equal(got.rec.roon.albumId, "7001", "before the read: as kept");
  assert.equal(live.sent(got.rec.roon), true);
  const list = [{ offset: 4, title: "Blue", subtitle: "Joni Mitchell", roon: { albumId: "7001", title: "Blue", artist: "Joni Mitchell" } }];
  assert.equal(live.albumAt(LIVE_BASE + 9, expect, list).rec, list[0], "once read: its record, at its own offset");
  assert.match(live.albumAt(LIVE_BASE + 9, { title: "Hejira", subtitle: "Joni Mitchell" }, list).why, /isn't in your library as read/);
  session.s = { id: 2 };
  assert.match(live.albumAt(LIVE_BASE + 9, expect, null).why, /hasn't been sent on this connection/, "another connection's album sent on this one");
  assert.equal(live.sent(blue), false);
  assert.equal(live.albumAt(4, expect, list), null, "a place in Rouen's list isn't a live offset");
});

test("a live album plays and opens before the read, as a playlist does: native mode's say, not the read's", async () => {
  const A = "Sooloos.Broker.Api.";
  const graph = new ObjectGraph();
  const put = (oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
  put(50, "Transport", {});
  put(60, "Zone", { [`System.Sooid ${A}Zone::ZoneId`]: Buffer.from("16aa", "hex"), [`x ${A}Zone::Name`]: "TV Speaker" });
  const calls = [];
  const s = { graph, root: { profiles: [], profileId: Buffer.alloc(16) },
    g: { uncertain: () => "", defineType: () => 7, call: async (oid, sig) => { calls.push(sig); return { success: true, status: "Success" }; } } };
  const album = { oid: "227007", title: "Animals" };
  const o = { sent: true, native: null };
  const deps = { link: { session: () => s }, inTurn: (fn) => fn(), off: () => "Your library hasn't been read yet.", playlistOff: () => o.native,
    inForce: () => null, profile: () => null, sent: (a) => o.sent && a === album, zone: (id) => (id === "16aa" ? { zone_id: "16aa", display_name: "TV Speaker" } : null) };
  const play = createPlay(deps);
  assert.deepEqual(await play.album(album, "16aa", "play_now"), { ok: true, invoked: "Play Now" }, "THE one: waited for the read");
  o.native = "Native mode is off.";
  assert.deepEqual(await play.album(album, "16aa", "play_now"), { notSent: "Native mode is off." });
  o.native = null; o.sent = false;
  assert.deepEqual(await play.album(album, "16aa", "play_now"), { notSent: "Your library hasn't been read yet." }, "not the live wall's: the read's say");
  assert.equal(calls.length, 1);
  // The page: past native mode's say and the list's, GetAlbum asked of the server (here, which doesn't answer).
  const page = { s: { graph: new ObjectGraph(), root: { library: { oid: 5n } }, g: { uncertain: () => "", call: async () => { throw new Error("no answer"); } } }, native: null };
  const pageDeps = { link: { session: () => page.s }, inTurn: (fn) => fn(), off: () => "Your library hasn't been read yet.", sentOff: () => page.native, inForce: () => null };
  assert.deepEqual(await createAlbumPage(Object.assign({ sent: () => true }, pageDeps)).read(album), { why: "Your server didn't answer for the album (no answer).", wait: true },
    "THE one: the live wall's album opened only once the library was read (unanswered passes: #134)");
  page.native = "Native mode is off.";
  assert.deepEqual(await createAlbumPage(Object.assign({ sent: () => true }, pageDeps)).read(album), { why: "Native mode is off." });
  assert.deepEqual(await createAlbumPage(Object.assign({ sent: () => false }, pageDeps)).read(album), { why: "Your library hasn't been read yet." });
});

test("a live offset never goes the official way: the official list has no such place", async () => {
  const official = [];
  const o = { at: null, notSent: null };
  const ap = createAlbumPlay({ official: async (...a) => { official.push(a[0]); return { official: true }; }, albums: () => [], matches: () => true,
    live: () => ({ albumAt: (off) => (isLive(off) ? o.at : null) }),
    play: () => ({ album: async () => (o.notSent ? { notSent: o.notSent } : { ok: true, invoked: "Play Now" }) }) });
  o.at = { why: "That album hasn't been sent on this connection to your server yet; open the Library again." };
  await assert.rejects(ap.playAlbumByOffset(LIVE_BASE + 1, "z", "play_now", null, null), /hasn't been sent on this connection/);
  o.at = { rec: { offset: LIVE_BASE + 1, title: "Blue", roon: {} } };
  assert.equal((await ap.playAlbumByOffset(LIVE_BASE + 1, "z", "play_now", null, null)).offset, LIVE_BASE + 1);
  o.notSent = "Native mode is off.";
  await assert.rejects(ap.playAlbumByOffset(LIVE_BASE + 1, "z", "play_now", null, null), /Native mode is off/);
  // Add Next off since a read-back says the official way plays it; a live album has none yet: said so (2.1.1-t22, the review).
  o.notSent = PLAY_OFF.playNext;
  await assert.rejects(ap.playAlbumByOffset(LIVE_BASE + 1, "z", "play_next", null, null), { message: PLAY_OFF.playNext + " " + LIVE_NOT_OFFICIAL });
  o.at = { rec: { offset: 4, title: "Blue", roon: {} } };
  assert.deepEqual(await ap.playAlbumByOffset(LIVE_BASE + 1, "z", "play_now", null, null), { official: true });
  assert.deepEqual(official, [4], "once read, the official way at the album's own place, never the live one");
  // Its page the same: no page and a live offset is an error, never the official way.
  const page = createNativeAlbumPage({ official: async (off) => { official.push(off); return {}; }, officialTrack: async () => ({}), page: () => null,
    play: () => null, recordAt: () => ({ why: "x" }), isLive, normalize: (x) => x, remember: () => {} });
  await assert.rejects(page.openAlbum(LIVE_BASE + 1, null, null), /Native mode is off/);
  await assert.rejects(page.invokeTrackAction(LIVE_BASE + 1, 0, "x", "z", "play_now", null, null), /Native mode is off/);
  // A track of it the same: Queue off since a read-back, and no official way for it yet.
  const tracked = createNativeAlbumPage({ official: async () => ({}), officialTrack: async (off) => { official.push(off); return {}; },
    page: () => ({ read: async () => ({ page: { tracks: [{ oid: "1", title: "x" }], discs: null } }) }),
    play: () => ({ track: async () => ({ notSent: PLAY_OFF.playQueue }) }), recordAt: () => ({ rec: { offset: LIVE_BASE + 1, title: "Blue", roon: {} } }),
    isLive, normalize: (x) => x, remember: () => {} });
  await assert.rejects(tracked.invokeTrackAction(LIVE_BASE + 1, 0, "x", "z", "queue", null, null), { message: PLAY_OFF.playQueue + " " + LIVE_NOT_OFFICIAL });
  assert.deepEqual(official, [4]);
  // The live wall is given Rouen's list only once it is the server's own (its records carry `roon`).
  const lists = [];
  const recs = { list: [{ offset: 4, title: "Blue", roon: { albumId: "7001" } }] };
  const at = createAlbumPlay({ official: async () => ({}), albums: () => recs.list, matches: () => true, play: () => null,
    live: () => ({ albumAt: (off, exp, list) => { lists.push(list); return null; } }) });
  at.recordAt(LIVE_BASE + 1, null, null);
  recs.list = [{ offset: 4, title: "Blue" }];
  at.recordAt(LIVE_BASE + 1, null, null);
  assert.deepEqual(lists, [[{ offset: 4, title: "Blue", roon: { albumId: "7001" } }], null], "the official list given as if it were the server's");
  // A place in Rouen's list is never asked of the live wall.
  const asked = [];
  const plain = createAlbumPlay({ official: async () => ({}), albums: () => [{ offset: 4, title: "Blue", roon: { albumId: "7001" } }], matches: () => true,
    play: () => null, live: () => ({ albumAt: (off) => { asked.push(off); return null; } }) });
  assert.equal(plain.recordAt(4, null, null).rec.offset, 4);
  assert.deepEqual(asked, [], "a place in Rouen's list asked of the live wall");
});

test("the album and play routes answer a live offset while unread; any other offset still 503", async () => {
  const routes = {}, opened = [], played = [];
  const app = { get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  mountAlbum(app, { connected: () => false, parseFilter: () => null, openAlbum: async (off) => { opened.push(off); return { album: { title: "Blue", subtitle: "Joni Mitchell" }, tracks: [], discs: null, actions: [], offset: off }; },
    withSource: (x) => x, splitCredit: (c) => [c], onListenLater: () => false, isLive });
  mountPlay(app, { connected: () => false, parseFilter: () => null, playAlbumByOffset: async (off) => { played.push(off); return { invoked: "Play Now" }; },
    invokeTrackAction: async () => ({}), sendOrderFor: (k, l) => l, isLive });
  const call = async (key, req) => {
    let status = 200, out = null;
    const res = { status(s) { status = s; return res; }, json(b) { out = b; return res; }, set() { return res; } };
    await routes[key](Object.assign({ query: {}, body: {}, headers: {} }, req), res);
    return { status, out };
  };
  assert.equal((await call("GET /api/album", { query: { offset: String(LIVE_BASE + 2) } })).status, 200);
  assert.equal((await call("GET /api/album", { query: { offset: "2" } })).status, 503);
  assert.equal((await call("POST /api/play", { body: { offset: LIVE_BASE + 2, zone_or_output_id: "z", kind: "play_now" } })).status, 200);
  assert.equal((await call("POST /api/play", { body: { offset: 2, zone_or_output_id: "z", kind: "play_now" } })).status, 503);
  assert.deepEqual([opened, played], [[LIVE_BASE + 2], [LIVE_BASE + 2]]);
});

test("kept: what the live wall was sent while a read ran stays kept once it ends whole; what was kept before goes", () => {
  const s = { id: 1 };
  const kept = createKept({ link: { session: () => s } });
  const a = (oid) => ({ oid, albumId: oid, title: oid, artist: "x" });
  kept.keep(s, [a("old")]);
  const mark = kept.begin(s);
  const known = kept.on(s);
  kept.keep(s, [a("live1"), a("both")]);
  assert.equal(known.has("live1"), true, "THE one: the read, given `known` as it began, never sees what is kept meanwhile");
  kept.renew(s, [a("both"), a("read")], mark);
  assert.deepEqual([...kept.on(s).keys()].sort(), ["both", "live1", "read"], "the live wall's album is never sent again on this connection");
  kept.begin({ id: 2 });
  assert.equal(kept.on(s).size, 3, "a read beginning on a session not open took the open one's from it");
  // A read that ends whole on a session closed under it: what that session holds goes; a newer one's stays.
  const gone = { id: 3 };
  let open = gone;
  const k = createKept({ link: { session: () => open } });
  k.keep(gone, [a("x")]);
  const m = k.begin(gone);
  open = { id: 4 };
  k.renew(gone, [a("y")], m);
  assert.equal(k.on(gone), null, "a closed session's albums held after its read ended");
  k.keep(open, [a("z")]);
  k.renew(gone, [], m);
  assert.equal(k.on(open).size, 1, "a newer session's albums let go by an old read's end");
});

test("index.js gives the live wall to the Library's route, the plays and the album page, and isLive to their routes", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "..", "index.js"), "utf8");
  assert.match(src, /const \{ playAlbumByOffset: playLibraryAlbum, oneByOne, recordAt, isLive \} = createAlbumPlay\(\{[^}]*live: \(\) => roonDirect\.live,/);
  assert.match(src, /createNativeAlbumPage\(\{[^}]*recordAt, isLive,/);
  assert.match(src, /mountLibraryAlbums\(app, \{[^}]*live: \(\) => roonDirect\.live \}\);/);
  assert.match(src, /mountAlbum\(app, \{[^}]*isLive \}\);/);
  assert.match(src, /mountPlay\(app, \{[^}]*oneByOne, isLive \}\);/);
});
