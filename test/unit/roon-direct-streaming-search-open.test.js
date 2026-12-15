"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t20 (lib/roon-direct/streaming-search-open.js, dev/design/native-remote.md §19.19): what Roon's search on the
// streaming screen opens and plays, from the server itself, as its browse makes it: an album's versions
// (LoadAlbumVersions), one alone entered at once; a version's page (LoadAlbum, streaming-album.js's); its plays and a
// track's (the top hit's, the Tracks list's: its versions' first) sent by the server, only from what is kept, at its place.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { TOPS, LISTS, createStreamingSearch } = require("../../lib/roon-direct/streaming-search");
const { createSearchOpen } = require("../../lib/roon-direct/streaming-search-open");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });
const list = (g, oid, items, count) => put(g, oid, "DataList", { $items: items.map(ref), $count: count ?? items.length });

/** Albums with versions, an artist, a track with its versions, as the search's tests have them. */
function held(g) {
  put(g, 101, "AlbumLite", { [k("AlbumLite", "Title")]: "Blue", [k("AlbumLite", "PerformedBy")]: "[[77|Joni Mitchell]]", [k("AlbumLite", "Image")]: null });
  put(g, 102, "AlbumLite", { [k("AlbumLite", "Title")]: "Blue Train", [k("AlbumLite", "PerformedBy")]: "John Coltrane", [k("AlbumLite", "Image")]: null });
  put(g, 103, "AlbumLite", { [k("AlbumLite", "Title")]: "Blue (Remaster)", [k("AlbumLite", "PerformedBy")]: "Joni Mitchell", [k("AlbumLite", "Image")]: null });
  list(g, 3011, [101, 103]);
  put(g, 300, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3011) });
  list(g, 3101, [102]);
  put(g, 310, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3101) });
  put(g, 401, "PerformerLite", { [k("PerformerLite", "Name")]: "Blue Rodeo", [k("PerformerLite", "Avatar")]: null, [k("PerformerLite", "MainPerformerAlbumCount")]: 3 });
  put(g, 3001, "PerformerLite", { [k("PerformerLite", "Name")]: "Nick Drake", [k("PerformerLite", "IsVariousArtists")]: false, [k("PerformerLite", "IsUnknownComposer")]: false });
  put(g, 1101, "DataList", { $items: [{ [k("Credit", "Type")]: 1, [k("Credit", "Role")]: "", [k("Credit", "Performer")]: ref(3001) }] });
  put(g, 900, "AlbumLite", { [k("AlbumLite", "PerformedBy")]: "Nick Drake", [k("AlbumLite", "IsVariousArtists")]: false, [k("AlbumLite", "Image")]: null });
  put(g, 601, "TrackLite", { [k("TrackLite", "Title")]: "Blue Moon", [k("TrackLite", "Credits")]: ref(1101), [k("TrackLite", "Album")]: ref(900) });
  put(g, 602, "TrackLite", { [k("TrackLite", "Title")]: "Blue Moon (Live)", [k("TrackLite", "Credits")]: ref(1101), [k("TrackLite", "Album")]: ref(900) });
  list(g, 6011, [601, 602]);
  put(g, 600, "TrackLiteVersions", { [k("TrackLiteVersions", "Tracks")]: ref(6011) });
  put(g, 501, "Playlist", { [k("Playlist", "Name")]: "Blue Monday", [k("Playlist", "TrackCount")]: 2 });
  put(g, 502, "Playlist", { [k("Playlist", "Name")]: "Blue Mood", [k("Playlist", "TrackCount")]: 1 });
}

function result(g, rid, o = {}) {
  const fields = {};
  for (const [m] of TOPS) fields[k("UnifiedSearchResults", m)] = null;
  if (o.top) fields[k("UnifiedSearchResults", o.top[0])] = ref(o.top[1]);
  const lists = o.lists || { Performers: [401], Albums: [300, 310], Playlists: [501, 502], Tracks: [600] };
  let n = 0;
  for (const l of LISTS) { const oid = rid * 100 + ++n; fields[k("UnifiedSearchResults", l.member)] = ref(oid); list(g, oid, lists[l.member] || []); }
  put(g, rid, "UnifiedSearchResults", fields);
}

function rig(o = {}) {
  const g = new ObjectGraph();
  held(g);
  let next = 9000;
  const s = { graph: g, root: { library: { oid: 5n }, profiles: [], profileId: Buffer.alloc(16) },
    g: { uncertain: () => "", defineType: () => 77, callNoReply: () => true,
      call: async () => { const rid = next++; result(g, rid, o); return { success: true, status: "Success", payload: new BinaryWriter().long(BigInt(rid)).toBuffer() }; } } };
  const search = createStreamingSearch({ link: { session: () => s }, inTurn: (fn) => fn(), off: () => o.searchOff || null, profile: () => null, answerMs: 100 });
  const read = new Set(), asked = [], sent = [], lines = [];
  const album = { tracksFor: async (sess, lite, only) => {
    asked.push([lite, !!only]);
    if (o.refuse) return { notSent: "Your server refused the album." };
    if (only && !read.has(lite)) return { notSent: "That album isn't kept whole: the official way plays it." };
    read.add(lite);
    assert.equal(sess, s);
    return { tracks: [{ title: "1. River", subtitle: "Joni Mitchell", oid: 5001n }, { title: "2. Blue", subtitle: "Joni Mitchell", oid: 5002n }], album: 7000n + lite };
  } };
  const play = { streamed: async (it, zone, kind) => { sent.push(["album", it, zone, kind]); return { ok: true, invoked: "Play Now" }; },
    playlistTrack: async (t, zone, kind) => { sent.push(["track", t, zone, kind]); return { ok: true, invoked: "Play Now" }; } };
  const rowsAsked = [];
  const playlist = { rowsFor: async (sess, oid, only) => {
    rowsAsked.push([oid, !!only]);
    if (only && !read.has(oid)) return { notSent: "That playlist isn't kept: the official way plays it." };
    read.add(oid);
    assert.equal(sess, s);
    return [{ title: "Blue Monday", subtitle: "New Order", track: "8001" }, { title: "Ceremony", subtitle: "New Order", track: "8002" }];
  } };
  const open = createSearchOpen({ search, album, playlist, play: () => (o.noPlay ? null : play), off: () => o.off || null, log: (l) => lines.push(l), answerMs: o.answerMs ?? 100 });
  return { open, asked, sent, lines, s, g, rowsAsked };
}

test("an album of the Albums list opens its versions, each as MakeAlbumItem; a version its page, from the server", async () => {
  const { open, asked, lines } = rig();
  const v = await open.search("blue", [["Albums", 1], ["Blue", 0]], 0, 60);
  assert.deepEqual(v, { title: "Blue", count: 2, offset: 0, page: null, items: [
    { title: "Blue", subtitle: "Joni Mitchell", hint: "list", image_key: null, pos: 0 },
    { title: "Blue (Remaster)", subtitle: "Joni Mitchell", hint: "list", image_key: null, pos: 1 }] });
  assert.equal((await open.search("blue", [["Albums", 1], ["Blue", 0]], 1, 1)).items[0].pos, 1, "a page of it");
  const page = await open.search("blue", [["Albums", 1], ["Blue", 0], ["Blue (Remaster)", 1]], 0, 60);
  assert.deepEqual(asked, [[103n, false]]);
  assert.equal(page.title, "Blue (Remaster)");
  assert.deepEqual(page.page.self, { title: "Blue (Remaster)", subtitle: "Joni Mitchell", hint: "list", image_key: null, pos: 1 });
  assert.deepEqual(page.page.tracks, [{ title: "1. River", subtitle: "Joni Mitchell", pos: 1 }, { title: "2. Blue", subtitle: "Joni Mitchell", pos: 2 }]);
  assert.deepEqual(page.page.actions.map((a) => a.title), ["Play Now", "Add Next", "Queue", "Start Radio"]);
  assert.equal(page.entered, undefined);
  assert.match(lines[0], /^\[streaming\] album "Blue \(Remaster\)" of the search: 2 tracks from your server$/);
  const lastPage = await open.search("blue", [["Albums", 1], ["Blue", 0], ["Blue (Remaster)", 0]], 0, 60);
  assert.deepEqual(asked[1], [103n, false], "not at its place: the first of its title");
  assert.equal(lastPage.page.self.pos, 0, "its self at the place asked for, as the official page's");
  await open.search("blue", [["Albums", 1], ["Blue Train", 0], ["Blue Train", 0]], 0, 60);
  assert.deepEqual(asked[2], [102n, false], "the album not at its place on the list: the first of its title");
});

test("versions holding only the album opened: entered at once, the step said; not on a later page", async () => {
  const { open, asked } = rig();
  const page = await open.search("blue", [["albums", 1], ["blue train ", 1]], 0, 60);
  assert.deepEqual(page.entered, [["Blue Train", 0]], "titles as the official walk reads them");
  assert.equal(page.page.self.pos, 0);
  assert.deepEqual(asked, [[102n, false]]);
  assert.equal((await open.search("blue", [["Albums", 1], ["Blue Train", 1]], 1, 60)).count, 1, "an offset: the level");
});

test("the top hit an album: its versions; another top hit, an artist, an item of another list: the official way's, said so", async () => {
  const top = rig({ top: ["TopLibraryAlbum", 300] });
  assert.equal((await top.open.search("blue", [["Blue", 0]], 0, 60)).count, 2);
  assert.equal((await top.open.search("blue", [["Blue", 0], ["Blue", 0]], 0, 60)).page.kind, "album");
  const artist = rig({ top: ["TopPerformer", 401] });
  assert.match((await artist.open.search("blue", [["Blue Rodeo", 0]], 0, 60)).notSent, /top hit, not an album: the official way opens it/);
  const { open, asked } = rig();
  for (const [path, why] of [[[["Artists", 0], ["Blue Rodeo", 0]], /Not an album of the search/], [[["Albums", 1], ["Nope", 0]], /"Nope" isn't on the search's Albums/],
    [[["Albums", 1], ["Blue", 0], ["Nope", 0]], /isn't among the album's versions/], [[["Albums", 1], ["Blue", 0], ["Blue", 0], ["1. River", 1]], /An item of an album's page/],
    [[["Nope", 0]], /Not one of the search's lists/], [[["Composers", 2]], /Not one of the search's lists/]]) {
    assert.match((await open.search("blue", path, 0, 60)).notSent, why, JSON.stringify(path));
  }
  assert.equal(asked.length, 0);
  assert.equal((await open.search("blue", [["Albums", 1]], 0, 60)).count, 2, "the list: the search's own");
  assert.match((await rig({ off: "Native mode is off." }).open.search("blue", [["Albums", 1], ["Blue", 0]], 0, 60)).notSent, /off/);
  assert.match((await rig({ searchOff: "A check after an update." }).open.search("blue", [], 0, 60)).notSent, /A check after an update/, "the level's own reason");
  const topAlbum = rig({ top: ["TopAlbum", 310] });
  // The review's: a top hit titled "Albums" found by its title alone, with no Albums list, is not the list.
  const titled = rig({ top: ["TopAlbum", 330], lists: { Performers: [401], Tracks: [600] } });
  put(titled.g, 104, "AlbumLite", { [k("AlbumLite", "Title")]: "Albums", [k("AlbumLite", "PerformedBy")]: "Someone", [k("AlbumLite", "Image")]: null });
  list(titled.g, 3301, [104]);
  put(titled.g, 330, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3301) });
  assert.match((await titled.open.search("blue", [["Albums", 2], ["X", 0]], 0, 60)).notSent, /Not an album of the search/);
  assert.equal((await titled.open.search("blue", [["albums ", 0], ["Albums", 0]], 0, 60)).page.self.title, "Albums", "a title as the official walk reads it");
  // A version held by value: said so, never asked for.
  const inline = rig();
  put(inline.g, 3011, "DataList", { $items: [ref(101), { [k("AlbumLite", "Title")]: "Blue (Remaster)", [k("AlbumLite", "PerformedBy")]: "Joni Mitchell", [k("AlbumLite", "Image")]: null }], $count: 2 });
  assert.match((await inline.open.search("blue", [["Albums", 1], ["Blue", 0], ["Blue (Remaster)", 1]], 0, 60)).notSent, /by value/);
  await inline.open.search("blue", [["Albums", 1], ["Blue", 0], ["Blue", 0]], 0, 60);
  assert.match((await inline.open.play("blue", [["Albums", 1], ["Blue", 0], ["Blue (Remaster)", 1]], "play_now", "z1")).notSent, /by value/);
  assert.deepEqual(inline.asked, [[101n, false]]);
  assert.match((await topAlbum.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60)).notSent, /Not an album of the search/, "not the top hit at its place: not it");
  assert.match((await rig({ refuse: true }).open.search("blue", [["Albums", 1], ["Blue Train", 1]], 0, 60)).notSent, /refused/);
});

test("versions not all come, or holding one never shown: not sent", async () => {
  const late = rig();
  late.g.objects.delete("103");
  assert.match((await late.open.search("blue", [["Albums", 1], ["Blue", 0]], 0, 60)).notSent, /didn't all come/);
  const odd = rig();
  put(odd.g, 103, "AlbumLite", { [k("AlbumLite", "PerformedBy")]: "Joni Mitchell" });
  assert.match((await odd.open.search("blue", [["Albums", 1], ["Blue", 0]], 0, 60)).notSent, /hold one Rouen can't show/);
});

test("a page's plays: PlayAlbum on the version kept, at its very place; its tracks by PlayTrack; the rest the official way's", async () => {
  const { open, sent, s } = rig();
  const PAGE = [["Albums", 1], ["Blue", 0], ["Blue (Remaster)", 1]];
  assert.match((await open.play("blue", PAGE, "play_now", "z1")).notSent, /search isn't kept/, "nothing read yet");
  await open.search("blue", PAGE, 0, 60);
  assert.deepEqual(await open.play("blue", PAGE, "queue", "z1"), { ok: true, invoked: "Play Now" });
  assert.deepEqual(sent.pop(), ["album", { what: "album", oid: 7103n, title: "Blue (Remaster)", session: s }, "z1", "queue"]);
  await open.playTrack("blue", PAGE, 2, "2. Blue", "play_next", "z2");
  assert.deepEqual(sent.pop(), ["track", { oid: "5002", title: "2. Blue", session: s }, "z2", "play_next"]);
  // 2.0.10-t24 (§19.23): its Start Radio on the very version, by PlaySwim.
  await open.play("blue", PAGE, "radio", "z1");
  assert.deepEqual(sent.pop(), ["album", { what: "album", oid: 7103n, title: "Blue (Remaster)", session: s }, "z1", "radio"]);
  for (const [r, why] of [[open.play("blue", PAGE, "shuffle", "z1"), /"shuffle" is the official browse's/],
    [open.play("blue", [["Albums", 1], ["Blue", 0], ["Blue (Remaster)", 0]], "play_now", "z1"), /has moved/],
    [open.play("blue", [["Albums", 0], ["Blue", 0], ["Blue (Remaster)", 1]], "play_now", "z1"), /Albums have moved/],
    [open.play("blue", [["Albums", 1], ["Blue Train", 0], ["Blue Train", 0]], "play_now", "z1"), /"Blue Train" has moved on the search's Albums/],
    [open.play("blue", [["Albums", 1], ["Blue", 0], ["Blue", 0]], "play_now", "z1"), /isn't kept whole/],
    [open.play("blue", [["Albums", 1], ["Blue", 0]], "play_now", "z1"), /Not an album's page of the search/],
    [open.playTrack("blue", PAGE, 1, "2. Blue", "play_now", "z1"), /That track has moved/],
    [open.playTrack("blue", PAGE, 2, "2. Blue", "radio", "z1"), /"radio" is the official browse's/],
    [open.play("red", PAGE, "play_now", "z1"), /search isn't kept/],
    [open.play("blue", [...PAGE, ["1. River", 1]], "play_now", "z1"), /Not an album's page of the search/],
    [open.play("blue", [["Albums", 1]], "play_now", "z1"), /Not an album of the search/]]) {
    assert.match((await r).notSent, why);
  }
  assert.equal(sent.length, 0);
  assert.match((await rig({ noPlay: true }).open.play("blue", PAGE, "play_now", "z1")).notSent, /can't send plays/);
  const off = rig({ searchOff: "A check after an update." });
  assert.match((await off.open.play("blue", PAGE, "play_now", "z1")).notSent, /A check after an update/);
  // A play never waits for versions still to come: the official browse plays it at once.
  const slow = rig({ answerMs: 3000 });
  await slow.open.search("blue", PAGE, 0, 60);
  slow.g.objects.delete("103");
  const t0 = Date.now();
  assert.match((await slow.open.play("blue", PAGE, "play_now", "z1")).notSent, /didn't all come/);
  assert.ok(Date.now() - t0 < 1000, "waited for");
});

test("a track of the Tracks list or the top hit: its versions' first by PlayTrack, from the search kept, at its place", async () => {
  const { open, sent, s } = rig();
  assert.match((await open.playTrack("blue", [["Tracks", 3]], 0, "Blue Moon", "play_now", "z1")).notSent, /isn't kept/);
  await open.search("blue", [], 0, 60);
  await open.playTrack("blue", [["Tracks", 3]], 0, "Blue Moon", "play_now", "z1");
  assert.deepEqual(sent.pop(), ["track", { oid: "601", title: "Blue Moon", session: s }, "z1", "play_now"]);
  for (const [path, pos, title, why] of [[[["Tracks", 3]], 1, "Blue Moon", /has moved/], [[["Tracks", 3]], 0, "Blue Moon (Live)", /has moved/],
    [[["Tracks", 0]], 0, "Blue Moon", /Not the search's tracks/], [[], 0, "Blue Moon", /Not the search's tracks/], [[["Artists", 0]], 0, "Blue Rodeo", /Not an album/]]) {
    assert.match((await open.playTrack("blue", path, pos, title, "play_now", "z1")).notSent, why, JSON.stringify(path));
  }
  const top = rig({ top: ["TopTrack", 600] });
  await top.open.search("blue", [], 0, 60);
  await top.open.playTrack("blue", [], 0, "Blue Moon", "queue", "z1");
  assert.deepEqual(top.sent.pop(), ["track", { oid: "601", title: "Blue Moon", session: top.s }, "z1", "queue"]);
  assert.match((await top.open.playTrack("blue", [["Tracks", 0]], 0, "Blue Moon", "queue", "z1")).notSent, /Not the search's tracks/, "the top hit isn't the list");
  assert.match((await top.open.playTrack("blue", [], 1, "Blue Moon", "queue", "z1")).notSent, /Not the search's tracks/, "the top hit is at 0 alone");
  const named = rig({ top: ["TopTrack", 610] });
  put(named.g, 611, "TrackLite", { [k("TrackLite", "Title")]: "Tracks", [k("TrackLite", "Credits")]: ref(1101), [k("TrackLite", "Album")]: ref(900) });
  list(named.g, 6101, [611]);
  put(named.g, 610, "TrackLiteVersions", { [k("TrackLiteVersions", "Tracks")]: ref(6101) });
  await named.open.search("blue", [], 0, 60);
  assert.match((await named.open.playTrack("blue", [["Tracks", 0]], 0, "Blue Moon", "queue", "z1")).notSent, /Not the search's tracks/, "a top hit titled \"Tracks\" isn't the list");
  await named.open.playTrack("blue", [["Tracks", 4]], 0, "Blue Moon", "queue", "z1");
  assert.equal(named.sent.pop()[1].oid, "601", "the list at its own place");
  assert.match((await rig({ top: ["TopAlbum", 300] }).open.playTrack("blue", [], 0, "Blue", "queue", "z1")).notSent, /isn't kept/);
  const albumTop = rig({ top: ["TopAlbum", 300] });
  await albumTop.open.search("blue", [], 0, 60);
  assert.match((await albumTop.open.playTrack("blue", [], 0, "Blue", "queue", "z1")).notSent, /Not the search's tracks/, "a top hit not a track");
});

test("2.0.10-t21 (§19.20): a playlist of the Playlists list opens its page from the server, LoadPlaylist's as §19.15 makes it", async () => {
  const { open, rowsAsked, lines } = rig();
  const page = await open.search("blue", [["Playlists", 2], ["Blue Mood", 1]], 0, 60);
  assert.deepEqual(rowsAsked, [[502n, false]]);
  assert.deepEqual([page.title, page.count, page.page.kind, page.page.menu], ["Blue Mood", 3, "playlist", "Play Playlist"]);
  assert.deepEqual(page.page.self, { title: "Blue Mood", subtitle: "1 Track", hint: "list", image_key: null, pos: 1 });
  assert.deepEqual(page.page.tracks, [{ title: "Blue Monday", subtitle: "New Order", pos: 1 }, { title: "Ceremony", subtitle: "New Order", pos: 2 }]);
  assert.deepEqual(page.page.actions.map((a) => a.kind), ["play_now", "shuffle", "play_next", "queue", "radio"]);
  assert.match(lines[0], /^\[streaming\] playlist "Blue Mood" of the search: 2 tracks from your server$/);
  const moved = await open.search("blue", [["playlists ", 2], ["blue mood", 0]], 0, 60);
  assert.deepEqual([rowsAsked[1], moved.page.self.pos], [[502n, false], 0], "not at its place: the first of its name, its self where asked");
  for (const [path, why] of [[[["Playlists", 2], ["Nope", 0]], /"Nope" isn't on the search's Playlists/],
    [[["Playlists", 2], ["Blue Mood", 1], ["Ceremony", 2]], /An item of a playlist's page/]]) {
    assert.match((await open.search("blue", path, 0, 60)).notSent, why, JSON.stringify(path));
  }
  assert.equal((await open.search("blue", [["Playlists", 2]], 0, 60)).count, 2, "the list: the search's own");
  const none = rig({ lists: { Performers: [401] } });
  assert.match((await none.open.search("blue", [["Playlists", 1], ["Blue Mood", 0]], 0, 60)).notSent, /Not a playlist of the search/);
  const top = rig({ top: ["TopAlbum", 310] });
  assert.match((await top.open.search("blue", [["Playlists", 0], ["Blue Mood", 0]], 0, 60)).notSent, /Not an album of the search/, "the top hit isn't the list");
  // The review's: an album top hit titled "Playlists" opens and plays as t20's album, never refused as a playlist.
  const titled = rig({ top: ["TopAlbum", 330] });
  put(titled.g, 104, "AlbumLite", { [k("AlbumLite", "Title")]: "Playlists", [k("AlbumLite", "PerformedBy")]: "Someone", [k("AlbumLite", "Image")]: null });
  list(titled.g, 3301, [104]);
  put(titled.g, 330, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3301) });
  const TOP = [["Playlists", 0], ["Playlists", 0]];
  assert.equal((await titled.open.search("blue", TOP, 0, 60)).page.kind, "album");
  assert.deepEqual((await titled.open.play("blue", TOP, "play_now", "z1")), { ok: true, invoked: "Play Now" });
  assert.deepEqual((await titled.open.playTrack("blue", TOP, 2, "2. Blue", "queue", "z1")), { ok: true, invoked: "Play Now" });
  assert.deepEqual([titled.sent[0][1].oid, titled.sent[1][1].oid, titled.rowsAsked], [7104n, "5002", []]);
  // The review's: the list itself not shown, the level's own reason, as an album list's.
  const lost = createSearchOpen({ search: { search: async () => ({ notSent: "The search's Playlists didn't all come within the wait." }),
    playlistAt: async () => ({ notSent: "Not a playlist of the search: the official way opens it." }) },
  playlist: {}, album: {}, play: () => null, off: () => null });
  assert.match((await lost.search("blue", [["Playlists", 2]], 0, 60)).notSent, /didn't all come within the wait/);
  // A playlist held by value: said so, never read.
  const w = rig();
  const byValue = createSearchOpen({ search: { search: async () => ({ notSent: "An item of a list: the official way opens it." }),
    playlistAt: async () => ({ s: w.s, playlist: { Name: "Blue Monday" }, item: { title: "Blue Monday" }, rest: [] }) },
  playlist: { rowsFor: async () => { throw new Error("read"); } }, album: {}, play: () => null, off: () => null });
  assert.match((await byValue.search("blue", [["Playlists", 0], ["Blue Monday", 0]], 0, 60)).notSent, /by value/);
});

test("2.0.10-t21: a search playlist's plays: PlayPlaylist and its items, from what is kept, at its very place; the rest official", async () => {
  const { open, sent, s } = rig();
  const PAGE = [["Playlists", 2], ["Blue Mood", 1]];
  assert.match((await open.play("blue", PAGE, "shuffle", "z1")).notSent, /search isn't kept/);
  await open.search("blue", [], 0, 60);
  assert.match((await open.play("blue", PAGE, "shuffle", "z1")).notSent, /playlist isn't kept/, "its page not read");
  await open.search("blue", PAGE, 0, 60);
  await open.play("blue", PAGE, "shuffle", "z1");
  assert.deepEqual(sent.pop(), ["album", { what: "playlist", oid: 502n, title: "Blue Mood", session: s }, "z1", "shuffle"]);
  await open.playTrack("blue", PAGE, 2, "Ceremony", "queue", "z2");
  assert.deepEqual(sent.pop(), ["track", { oid: "8002", title: "Ceremony", session: s }, "z2", "queue"]);
  // 2.0.10-t24 (§19.23): its Start Radio on the very playlist, by PlaySwim.
  await open.play("blue", PAGE, "radio", "z1");
  assert.deepEqual(sent.pop(), ["album", { what: "playlist", oid: 502n, title: "Blue Mood", session: s }, "z1", "radio"]);
  for (const [r, why] of [[open.play("blue", PAGE, "play_later", "z1"), /A playlist's "play_later" is the official browse's/],
    [open.play("blue", [["Playlists", 2], ["Blue Mood", 0]], "play_now", "z1"), /"Blue Mood" has moved on the search's Playlists/],
    [open.play("blue", [["Playlists", 1], ["Blue Mood", 1]], "play_now", "z1"), /The search's Playlists have moved/],
    [open.playTrack("blue", PAGE, 1, "Ceremony", "queue", "z1"), /That track has moved/],
    [open.playTrack("blue", PAGE, 2, "Ceremony", "shuffle", "z1"), /A track's "shuffle" is the official browse's/],
    [open.play("blue", [["Playlists", 2]], "play_now", "z1"), /Not a playlist of the search/]]) {
    assert.match((await r).notSent, why);
  }
  assert.equal(sent.length, 0);
});
