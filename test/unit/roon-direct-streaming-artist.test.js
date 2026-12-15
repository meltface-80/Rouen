"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t15 (lib/roon-direct/streaming-artist.js, dev/design/native-remote.md §19.14): a TIDAL or Qobuz artist's page
// from the server, opened from a list of artists, as Universe.cs LoadTidalArtist / LoadQobuzArtist makes it: "Play
// Artist" (Shuffle, Start Radio), then the service's GetPerformerMainAlbumLites(PerformerId) as MakeAlbumItem makes
// each. An album opened from it is the very one shown (streaming-album.js, base 1). Read only.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { STREAM_SIG } = require("../../lib/roon-direct/streaming-sig");
const { createStreamingArtist, performerOf, ACTIONS, MOST } = require("../../lib/roon-direct/streaming-artist");
const { createStreamingLevels } = require("../../lib/roon-direct/streaming-levels");
const { createStreamingAlbum } = require("../../lib/roon-direct/streaming-album");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });
/** The fake reader: tag 0 a PartialList, tag 1 a reference (as roon-direct-streaming-levels.test.js). */
const refs = (oids) => { const w = new BinaryWriter().integer(oids.length); for (const o of oids) w.integer(1).integer(o); return w.toBuffer(); };
const partial = (oids) => { const items = refs(oids); return new BinaryWriter().integer(0).integer(items.length).bytes(items).toBuffer(); };
const bare = (oids) => { const items = refs(oids); return new BinaryWriter().integer(items.length).bytes(items).toBuffer(); };

/** The server: favourite artists [Nick Drake (id 5000000042), John Martyn (none), another Nick Drake (id 77), Gone (none)]; Nick Drake's albums Pink Moon, Bryter Layter, Pink Moon (another). */
function rig(o = {}) {
  const g = new ObjectGraph();
  g.readValue = (r) => { const tag = r.integer(); return tag === 0 ? { [k("PartialList", "Items")]: r.bytes(r.integer()) } : ref(r.integer()); };
  put(g, 1, "Broker", { [k("Broker", "Tidal")]: ref(10), [k("Broker", "Qobuz")]: ref(11) });
  put(g, 950, "Image", { [k("Image", "Url")]: "broker:///image/face.jpg" });
  put(g, 301, "PerformerLite", { [k("PerformerLite", "Name")]: "Nick Drake", [k("PerformerLite", "Avatar")]: ref(950), [k("PerformerLite", "PerformerId")]: o.id ?? 5000000042n });
  put(g, 303, "PerformerLite", { [k("PerformerLite", "Name")]: "Nick Drake", [k("PerformerLite", "Avatar")]: null, [k("PerformerLite", "PerformerId")]: 77n });
  put(g, 302, "PerformerLite", { [k("PerformerLite", "Name")]: "John Martyn", [k("PerformerLite", "Avatar")]: null });
  // 304: an artist the list names, no longer held by the connection (gone from the graph once its items came).
  put(g, 304, "PerformerLite", { [k("PerformerLite", "Name")]: "Gone", [k("PerformerLite", "Avatar")]: null });
  put(g, 601, "AlbumLite", { [k("AlbumLite", "Title")]: "Pink Moon", [k("AlbumLite", "PerformedBy")]: "Nick Drake", [k("AlbumLite", "Image")]: ref(950) });
  put(g, 603, "AlbumLite", { [k("AlbumLite", "Title")]: "Pink Moon", [k("AlbumLite", "PerformedBy")]: "Nick Drake", [k("AlbumLite", "Image")]: null });
  put(g, 602, "AlbumLite", { [k("AlbumLite", "Title")]: "Bryter Layter", [k("AlbumLite", "PerformedBy")]: "[[9|Nick Drake]]", [k("AlbumLite", "Image")]: null });
  const calls = [];
  const s = { graph: g, root: { library: { oid: 5n } }, g: { uncertain: () => "",
    call: async (oid, sig, buf, opts) => { calls.push({ oid, sig, args: buf.toString("hex"), opts });
      if (sig.includes("GetFavoriteArtists")) return { success: true, status: "Success", payload: partial([301, 302, 303, 304]) };
      if (sig.includes("GetPerformerMainAlbumLites")) return o.refuse ? { success: false, status: "NotFound" } : { success: true, status: "Success", payload: bare(o.albums || [601, 602, 603]) };
      // GetAlbum: the album 7000, one track.
      put(g, 3001, "PerformerLite", { [k("PerformerLite", "Name")]: "Nick Drake", [k("PerformerLite", "IsVariousArtists")]: false, [k("PerformerLite", "IsUnknownComposer")]: false });
      put(g, 1101, "DataList", { $items: [{ [k("Credit", "Type")]: 3, [k("Credit", "Role")]: "", [k("Credit", "Performer")]: ref(3001) }] });
      put(g, 7101, "Track", { [k("Track", "Title")]: "Pink Moon", [k("Track", "MediaNumber")]: 1, [k("Track", "TrackNumber")]: 1, [k("Track", "IsHidden")]: false,
        [k("Track", "Credits")]: ref(1101) });
      put(g, 7200, "DataList", { $items: [ref(7101)] });
      put(g, 7000, "Album", { [k("Album", "Tracks")]: ref(7200) });
      return { success: true, status: "Success", payload: new BinaryWriter().integer(1).integer(7000).toBuffer() }; } } };
  const lines = [];
  const inTurn = (fn) => fn();
  // o.swap: the connection is a new one (the same server) by the time the albums are asked for.
  const s2 = Object.assign({}, s);
  let swapped = false;
  const link = { session: () => (swapped ? s2 : s) };
  const off = () => o.off || null;
  const levels = createStreamingLevels({ link, inTurn, off, log: (l) => lines.push(l), answerMs: 150 });
  // The list of artists read (o.swap: the connection a new one after it), then its albums.
  const listed = { list: levels.list, kindOf: levels.kindOf,
    listAt: async (/** @type {any} */ sv, /** @type {any} */ p, /** @type {any} */ only) => { const r = await levels.listAt(sv, p, only); swapped = !!o.swap; return r; } };
  const artist = createStreamingArtist({ levels: listed, log: (l) => lines.push(l) });
  const album = createStreamingAlbum({ levels, artist, link, inTurn, off, log: (l) => lines.push(l), answerMs: 150 });
  return { album, artist, levels, calls, lines, g };
}
const FAV = [["Your Favorites", 4], ["Artists", 0]];

test("an artist of a list: Play Artist, then its albums by GetPerformerMainAlbumLites(PerformerId), as MakeAlbumItem makes them", async () => {
  const { album, calls, lines } = rig();
  const r = await album.level("tidal", [...FAV, ["Nick Drake", 0]], 0, 60);
  assert.deepEqual(r, { title: "Nick Drake", count: 4, offset: 0, page: { kind: "other", menu: "Play Artist",
    self: { title: "Nick Drake", subtitle: null, hint: "list", image_key: "face", pos: 0 }, actions: [...ACTIONS], tracks: [], shown: 4 },
  items: [{ title: "Pink Moon", subtitle: "Nick Drake", hint: "list", image_key: "face", pos: 1 },
    { title: "Bryter Layter", subtitle: "Nick Drake", hint: "list", image_key: null, pos: 2 },
    { title: "Pink Moon", subtitle: "Nick Drake", hint: "list", image_key: null, pos: 3 }] });
  assert.deepEqual(ACTIONS.map((a) => [a.kind, a.title]), [["shuffle", "Shuffle"], ["radio", "Start Radio"]]);
  assert.deepEqual(calls.map((c) => [c.oid, c.sig, c.args, c.opts]), [
    [10n, STREAM_SIG.tidal.favoriteArtists, new BinaryWriter().integer(0).integer(4700).toBuffer().toString("hex"), { timeoutMs: 15000, quiet: true }],
    [10n, STREAM_SIG.tidal.performerAlbums, new BinaryWriter().long(5000000042n).toBuffer().toString("hex"), { timeoutMs: 15000, quiet: true }]]);
  assert.ok(lines.includes('[streaming] artist "Nick Drake": 3 albums from your server'), JSON.stringify(lines));
  await album.level("tidal", [...FAV, ["Nick Drake", 0]], 0, 60);
  assert.equal(calls.length, 2, "opened again within the minute: both reads kept");
});

test("an album opened from the artist's page: the one shown at its place (after the menu), by GetAlbum", async () => {
  const { album, calls } = rig();
  const r = await album.level("qobuz", [["My Qobuz", 3], ["Favorite Artists", 1], ["Nick Drake", 0], ["Pink Moon", 1]], 0, 60);
  assert.deepEqual([r.title, r.page.kind, r.page.self.pos, r.page.tracks.map((t) => t.title)], ["Pink Moon", "album", 1, ["1. Pink Moon"]]);
  assert.equal(calls[2].args, new BinaryWriter().long(601n).toBuffer().toString("hex"), "Pink Moon's object");
  const b = await album.level("qobuz", [["My Qobuz", 3], ["Favorite Artists", 1], ["Nick Drake", 0], ["Bryter Layter", 9]], 0, 60);
  assert.equal(calls[3].args, new BinaryWriter().long(602n).toBuffer().toString("hex"), "by its title when the place is wrong");
  assert.equal(b.page.self.pos, 9);
  await album.level("qobuz", [["My Qobuz", 3], ["Favorite Artists", 1], ["Nick Drake", 0], ["Pink Moon", 3]], 0, 60);
  assert.equal(calls[4].args, new BinaryWriter().long(603n).toBuffer().toString("hex"), "two of one title: the one at its place (after the menu)");
});

test("two artists of one name: the one at the place asked for, else the first", async () => {
  const { album, calls } = rig();
  await album.level("tidal", [...FAV, ["Nick Drake", 0]], 0, 60);
  const r = await album.level("tidal", [...FAV, ["Nick Drake", 2]], 0, 60);
  assert.equal(calls[2].args, new BinaryWriter().long(77n).toBuffer().toString("hex"), "the second Nick Drake's albums, not the first's kept");
  assert.equal(r.page.self.pos, 2);
  const { album: b, calls: c } = rig();
  const q = await b.level("tidal", [...FAV, ["Nick Drake", 1]], 0, 60);
  assert.equal(c[1].args, new BinaryWriter().long(5000000042n).toBuffer().toString("hex"), "the first, when the place holds another");
  assert.equal(q.page.self.pos, 1, "at the place asked for, as the official walk takes it");
});

test("not sent, the official page's: no PerformerId, off, the albums refused, not an artist of a list", async () => {
  for (const [o, path, why] of [
    [{}, [...FAV, ["John Martyn", 1]], /without the id/], [{ id: 0n }, [...FAV, ["Nick Drake", 0]], /without the id/],
    [{ off: "Native mode is off." }, [...FAV, ["Nick Drake", 0]], /off/], [{ refuse: true }, [...FAV, ["Nick Drake", 0]], /refused the list/],
    [{}, [...FAV, ["Nobody", 0]], /isn't on the list/], [{ albums: [] }, [...FAV, ["Nick Drake", 0]], /no albums/],
    [{ albums: Array(MOST + 1).fill(601) }, [...FAV, ["Nick Drake", 0]], /501 albums/], [{ swap: true }, [...FAV, ["Nick Drake", 0]], /connection to your server changed/],
  ]) {
    const r = await rig(o).album.level("tidal", path, 0, 60);
    assert.ok("notSent" in r && why.test(r.notSent), `${why}: ${JSON.stringify(r)}`);
  }
  const { artist } = rig();
  assert.equal(artist.isArtist("tidal", [["What's New", 0], ["Albums", 0], ["New", 0], ["Blue", 0]]), false);
  assert.equal(artist.isArtist("tidal", [["What's New", 0], ["Playlists", 1], ["New", 0], ["Chill", 0]]), false, "a playlist of a list");
  assert.equal(artist.isArtist("tidal", [["Your Favorites", 4], ["Artists", 0], ["Nick Drake", 0]]), true);
  assert.ok(/Not an artist/.test((await artist.albumsOf("tidal", [["What's New", 0]])).notSent));
});

test("an artist no longer held: said so, the official page's", async () => {
  const { album, g } = rig();
  await album.level("tidal", [...FAV, ["Nick Drake", 0]], 0, 60);
  g.objects.delete("304");
  const r = await album.level("tidal", [...FAV, ["Gone", 3]], 0, 60);
  assert.ok("notSent" in r && /no longer held/.test(r.notSent), JSON.stringify(r));
});

test("the list of artists stays kept while artist after artist is opened from it", async () => {
  const { levels, calls } = rig();
  const fav = { call: "favoriteArtists", kind: "artist", count: 4700 };
  for (let i = 1; i <= 13; i++) {
    await levels.list("tidal", /** @type {any} */ (fav));
    await levels.list("tidal", { call: "performerAlbums", kind: "album", count: MOST, performer: BigInt(i) });
  }
  assert.equal(calls.filter((c) => c.sig.includes("GetFavoriteArtists")).length, 1, "read once, the 13 artists' albums notwithstanding");
});

test("a PerformerId as the graph has it: a long, a whole number; 0 or none: null; not come: undefined", () => {
  const g = new ObjectGraph();
  put(g, 1, "PerformerLite", { [k("PerformerLite", "PerformerId")]: 7n, [k("PerformerLite", "RoonPerformerId")]: 9n });
  put(g, 2, "PerformerLite", { [k("PerformerLite", "PerformerId")]: 8 });
  put(g, 3, "PerformerLite", { [k("PerformerLite", "RoonPerformerId")]: 9n });
  put(g, 5, "PerformerLite", { [k("PerformerLite", "PerformerId")]: 0n });
  put(g, 6, "PerformerLite", { [k("PerformerLite", "PerformerId")]: 0 });
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((o) => performerOf(g, ref(o))).concat(performerOf(g, null)), [7n, 8n, null, undefined, null, null, null]);
});

test("2.0.10-t18 (§19.17): a play's album of an artist's page: the artists and the artist's albums kept, nothing read", async () => {
  const { album, calls } = rig();
  const at = [...FAV, ["Nick Drake", 0], ["Pink Moon", 1]];
  assert.match((await album.held("tidal", at, true)).notSent, /isn't kept/);
  assert.equal(calls.length, 0, "the artists read for a play");
  await album.level("tidal", FAV, 0, 60);
  assert.match((await album.held("tidal", at, true)).notSent, /isn't kept/);
  assert.equal(calls.length, 1, "the artist's albums read for a play");
  await album.level("tidal", at, 0, 60);
  assert.equal(calls.length, 3);
  assert.equal((await album.held("tidal", at, true)).album, 7000n);
  assert.match((await album.held("tidal", [...FAV, ["Nick Drake", 0], ["Pink Moon", 2]], true)).notSent, /has moved/);
  assert.equal(calls.length, 3);
});

test("2.0.10-t24 (§19.23): an artist's Play Artist goes by the list's artist, kept, at its very place, by reference; nothing read", async () => {
  const { artist, calls } = rig();
  assert.match((await artist.performerAt("tidal", [...FAV, ["Nick Drake", 0]])).notSent, /isn't kept/);
  assert.equal(calls.length, 0, "nothing read for a play");
  const one = rig();
  await one.album.level("tidal", FAV, 0, 60);
  const read = one.calls.length;
  const nick = await one.artist.performerAt("tidal", [...FAV, ["Nick Drake", 0]]);
  assert.deepEqual([nick.oid, nick.title, nick.session && nick.session.graph === one.g], [301n, "Nick Drake", true]);
  assert.match((await one.artist.performerAt("qobuz", [...FAV, ["Nick Drake", 0]])).notSent, /Not an artist of a list/, "another service's tree: not its list of artists");
  assert.equal((await one.artist.performerAt("tidal", [...FAV, ["Nick Drake", 2]])).oid, 303n, "the other of that name, at its place");
  assert.match((await one.artist.performerAt("tidal", [...FAV, ["Nick Drake", 1]])).notSent, /has moved/, "at its very place, not the first of its name");
  assert.match((await one.artist.performerAt("tidal", FAV)).notSent, /Not an artist of a list/);
  assert.equal(one.calls.length, read, "nothing read for any of them");
});
