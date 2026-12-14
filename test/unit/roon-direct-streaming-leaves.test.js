"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t17 (lib/roon-direct/streaming-tree.js leafAt, streaming-levels.js listAt; dev/design/native-remote.md
// §19.16): TIDAL's levels under a mood or a genre from your server, as its browse makes them (Universe.cs
// LoadTidalMoodPlaylists, LoadTidalGenre, LoadTidalGenreNew…): each list asked for by the mood or the genre object the
// list of them sent, by reference; an album or a playlist opened from one, the server's page (§19.13, §19.15). Read only.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { STREAM_SIG } = require("../../lib/roon-direct/streaming-sig");
const { leafAt, GENRE } = require("../../lib/roon-direct/streaming-tree");
const { createStreamingLevels } = require("../../lib/roon-direct/streaming-levels");
const { createStreamingAlbum } = require("../../lib/roon-direct/streaming-album");
const { createStreamingPlaylist } = require("../../lib/roon-direct/streaming-playlist");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });
const refs = (oids) => { const w = new BinaryWriter().integer(oids.length); for (const o of oids) w.integer(1).integer(o); return w.toBuffer(); };
const partial = (oids) => { const items = refs(oids); return new BinaryWriter().integer(0).integer(items.length).bytes(items).toBuffer(); };
const bare = (oids) => { const items = refs(oids); return new BinaryWriter().integer(items.length).bytes(items).toBuffer(); };
const hex = (oid) => new BinaryWriter().long(oid).integer(0).integer(50).toBuffer().toString("hex");

/** The server: moods [Chill (801), Party (802)]; genres [Jazz (901), Folk (902)]; each mood's or genre's own lists. */
function rig(o = {}) {
  const g = new ObjectGraph();
  // The fake reader: tag 0 a PartialList, 1 a reference, 2 a mood sent inline (by value), its name the integer's.
  g.readValue = (r) => { const tag = r.integer(); if (tag === 2) return { [k("TidalMood", "Name")]: ["Chill"][r.integer()], [k("TidalMood", "Image")]: null };
    return tag === 0 ? { [k("PartialList", "Items")]: r.bytes(r.integer()) } : ref(r.integer()); };
  put(g, 1, "Broker", { [k("Broker", "Tidal")]: ref(10), [k("Broker", "Qobuz")]: ref(11) });
  for (const [oid, name] of [[801, "Chill"], [802, "Party"]]) put(g, oid, "TidalMood", { [k("TidalMood", "Name")]: name, [k("TidalMood", "Image")]: null });
  for (const [oid, name] of [[901, "Jazz"], [902, "Folk"]]) put(g, oid, "TidalGenre", { [k("TidalGenre", "Name")]: name, [k("TidalGenre", "Image")]: null });
  put(g, 401, "Playlist", { [k("Playlist", "Name")]: "Sunday Chill", [k("Playlist", "TrackCount")]: 2 });
  put(g, 402, "Playlist", { [k("Playlist", "Name")]: "Dance", [k("Playlist", "TrackCount")]: 9 });
  put(g, 601, "AlbumLite", { [k("AlbumLite", "Title")]: "Kind of Blue", [k("AlbumLite", "PerformedBy")]: "Miles Davis", [k("AlbumLite", "Image")]: null });
  const calls = [];
  const s = { graph: g, root: {}, g: { uncertain: () => "",
    call: async (oid, sig, buf) => { calls.push([sig, buf.toString("hex")]);
      const ok = (payload) => ({ success: true, status: "Success", payload });
      if (sig === STREAM_SIG.tidal.moods) { const one = new BinaryWriter().integer(1).integer(2).integer(0).toBuffer();
        return ok(o.byValue ? new BinaryWriter().integer(one.length).bytes(one).toBuffer() : bare([801, 802])); }
      if (sig === STREAM_SIG.tidal.genres) return ok(bare([901, 902]));
      if (sig === STREAM_SIG.tidal.moodPlaylists) return ok(partial(buf.equals(Buffer.from(hex(801n), "hex")) ? [401] : [402]));
      if (sig === STREAM_SIG.tidal.genreAlbums) return ok(partial([601]));
      if (sig === STREAM_SIG.tidal.genrePlaylists) return ok(partial([401, 402]));
      throw new Error("not asked: " + sig); } } };
  // o.swap: the connection a new one once the list of moods is read (the log line its read ends on).
  const s2 = Object.assign({}, s);
  let swapped = false;
  const link = { session: () => (swapped ? s2 : s) };
  const off = () => o.off || null;
  const read = [];
  const levels = createStreamingLevels({ link, inTurn: (fn) => fn(), off, log: (l) => { if (o.swap && / moods: /.test(l)) swapped = true; }, answerMs: 150 });
  const playlist = createStreamingPlaylist({ levels, rows: async (sess, oid) => { read.push(oid); return [{ title: "So What", subtitle: "Miles Davis" }]; } });
  const album = createStreamingAlbum({ levels, playlist, link, inTurn: (fn) => fn(), off, log: () => {}, answerMs: 150 });
  return { album, levels, calls, read };
}
const MOODS = [["Playlists", 3]], GENRES = [["Genres", 4]];
const row = (title, subtitle, pos) => ({ title, subtitle, hint: "list", image_key: null, pos });

test("a mood: its playlists, GetMoodPlaylists(the mood, 0, 50), the mood by reference as the list sent it", async () => {
  const { album, calls } = rig();
  assert.deepEqual(await album.level("tidal", [...MOODS, ["Party", 1]], 0, 60),
    { title: "Party", count: 1, offset: 0, items: [row("Dance", "9 Tracks", 0)], page: null });
  assert.deepEqual(calls, [[STREAM_SIG.tidal.moods, ""], [STREAM_SIG.tidal.moodPlaylists, hex(802n)]]);
  const chill = await album.level("tidal", [...MOODS, [" chill", 0]], 0, 60);
  assert.deepEqual([chill.title, chill.items], ["Chill", [row("Sunday Chill", "2 Tracks", 0)]], "each mood its own list, titled as the server named it");
  assert.equal(calls.length, 3, "the moods kept, the second mood's list asked for");
});

test("a genre: its menu (New Playlists, New Albums, New Tracks), then each list GetGenre…(the genre, 0, 50)", async () => {
  const { album, calls } = rig();
  assert.deepEqual(await album.level("tidal", [...GENRES, ["JAZZ", 0]], 0, 60),
    { title: "Jazz", count: 3, offset: 0, items: [row("New Playlists", null, 0), row("New Albums", null, 1), row("New Tracks", null, 2)], page: null });
  assert.deepEqual(GENRE.map((x) => x.title), ["New Playlists", "New Albums", "New Tracks"]);
  assert.deepEqual(await album.level("tidal", [...GENRES, ["Folk", 1], ["New Albums", 1]], 0, 60),
    { title: "New Albums", count: 1, offset: 0, items: [row("Kind of Blue", "Miles Davis", 0)], page: null });
  assert.deepEqual(calls, [[STREAM_SIG.tidal.genres, ""], [STREAM_SIG.tidal.genreAlbums, hex(902n)]]);
});

test("a playlist opened from a mood's or a genre's list: the server's page (§19.15), from that list's own object", async () => {
  const { album, read } = rig();
  const r = await album.level("tidal", [...MOODS, ["Chill", 0], ["Sunday Chill", 0]], 0, 60);
  assert.deepEqual([r.title, r.page.kind, r.page.tracks], ["Sunday Chill", "playlist", [{ title: "So What", subtitle: "Miles Davis", pos: 1 }]]);
  await album.level("tidal", [...GENRES, ["Jazz", 0], ["New Playlists", 0], ["Dance", 1]], 0, 60);
  assert.deepEqual(read, [401n, 402n]);
});

test("what each list holds, a leaf's too; a leaf only under TIDAL's moods and genres", () => {
  const { levels } = rig();
  assert.deepEqual([levels.kindOf("tidal", [...MOODS, ["Chill", 0]]), levels.kindOf("tidal", [...GENRES, ["Jazz", 0], ["New Tracks", 2]]),
    levels.kindOf("tidal", [...GENRES, ["Jazz", 0]]), levels.kindOf("tidal", MOODS), levels.kindOf("tidal", [["Your Favorites", 4], ["Artists", 0]]),
    levels.kindOf("tidal", [["What's New", 0]])],
  ["playlist", "track", null, "mood", "artist", null]);
  for (const p of [[...GENRES, ["Jazz", 0], ["Old Tracks", 0]], [["What's New", 0], ["Albums", 0], ["New", 0], ["Blue", 0]], [...MOODS],
    [...MOODS, ["Chill", 0], ["Sunday Chill", 0]]]) assert.equal(leafAt("tidal", /** @type {any} */ (p)), null, JSON.stringify(p));
  assert.equal(leafAt("qobuz", [["Playlists", 1], ["Moods", 4]]), null);
  assert.deepEqual(leafAt("tidal", [...GENRES, ["Jazz", 7], ["new tracks", 2]]),
    { title: "New Tracks", from: GENRES, step: ["Jazz", 7], call: "genreTracks", kind: "track", count: 50 });
});

test("not sent, the official level's: off, the mood or genre not on the list, the list holding it by value", async () => {
  assert.ok(/off/.test((await rig({ off: "Native mode is off." }).album.level("tidal", [...MOODS, ["Chill", 0]], 0, 60)).notSent));
  assert.ok(/"Blues" isn't on the list/.test((await rig().album.level("tidal", [...GENRES, ["Blues", 0]], 0, 60)).notSent), "a genre's menu too");
  assert.ok(/"Blues" isn't on the list/.test((await rig().album.level("tidal", [...GENRES, ["Blues", 0], ["New Albums", 1]], 0, 60)).notSent));
  // The list a page opens from (streaming-playlist.js): the mood read on one connection, its list asked for on another.
  const sw = rig({ swap: true });
  assert.ok(/connection to your server changed/.test((await sw.levels.listAt("tidal", [...MOODS, ["Chill", 0]])).notSent));
  assert.deepEqual(sw.calls.map((c) => c[0]), [STREAM_SIG.tidal.moods], "the old connection's mood never sent on the new one");
  assert.ok(/by value/.test((await rig({ byValue: true }).album.level("tidal", [...MOODS, ["Chill", 0]], 0, 60)).notSent));
  const { levels } = rig();
  assert.ok(/Not a list/.test((await levels.listAt("tidal", [...GENRES, ["Jazz", 0]])).notSent), "a genre's menu is no list");
});
