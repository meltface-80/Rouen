"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t16 (lib/roon-direct/streaming-playlist.js, dev/design/native-remote.md §19.15): a TIDAL or Qobuz playlist's
// page from your server, opened from a list of playlists, as the server's browse opens a playlist (Universe.cs
// MakePlaylistItem → LoadPlaylist): "Play Playlist" (Play Now, Shuffle, Add Next, Queue, Start Radio), then its tracks,
// read whole as a library playlist's (playlist-page.js rowsOf). Read only.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { createStreamingPlaylist, ACTIONS } = require("../../lib/roon-direct/streaming-playlist");
const { createStreamingLevels } = require("../../lib/roon-direct/streaming-levels");
const { createStreamingAlbum } = require("../../lib/roon-direct/streaming-album");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });
const refs = (oids) => { const w = new BinaryWriter().integer(oids.length); for (const o of oids) w.integer(1).integer(o); return w.toBuffer(); };
const partial = (oids) => { const items = refs(oids); return new BinaryWriter().integer(0).integer(items.length).bytes(items).toBuffer(); };
const MANY = Array.from({ length: 21 }, (_, i) => 500 + i);
const ROWS = [{ title: "Pink Moon", subtitle: "Nick Drake" }, { title: "Solid Air", subtitle: "John Martyn" }];

/** The server: TIDAL's new playlists [Folk (2 tracks), Folk (another), Jazz]; rows by playlist object. */
function rig(o = {}) {
  const g = new ObjectGraph();
  g.readValue = (r) => { const tag = r.integer(); return tag === 0 ? { [k("PartialList", "Items")]: r.bytes(r.integer()) } : ref(r.integer()); };
  put(g, 1, "Broker", { [k("Broker", "Tidal")]: ref(10), [k("Broker", "Qobuz")]: ref(11) });
  put(g, 401, "Playlist", { [k("Playlist", "Name")]: "Folk", [k("Playlist", "TrackCount")]: 2 });
  put(g, 402, "Playlist", { [k("Playlist", "Name")]: "Folk", [k("Playlist", "TrackCount")]: 1 });
  put(g, 403, "Playlist", { [k("Playlist", "Name")]: "Jazz", [k("Playlist", "TrackCount")]: 0 });
  const calls = [], read = [];
  const s = { graph: g, root: {}, g: { uncertain: () => "",
    call: async (oid, sig) => { calls.push(sig); return { success: true, status: "Success", payload: partial(o.many ? MANY : [401, 402, 403]) }; } } };
  for (const oid of MANY) put(g, oid, "Playlist", { [k("Playlist", "Name")]: "Mix " + oid, [k("Playlist", "TrackCount")]: 1 });
  let t = 0;
  const lines = [];
  const link = { session: () => s };
  const off = () => o.off || null;
  const levels = createStreamingLevels({ link, inTurn: (fn) => fn(), off, log: (l) => lines.push(l), answerMs: 150 });
  const rows = async (sess, oid) => { read.push([sess === s, oid]); await new Promise((r) => { setImmediate(r); }); return o.rows ? o.rows(oid) : ROWS; };
  const playlist = createStreamingPlaylist({ levels, rows, log: (l) => lines.push(l), now: () => t });
  const album = createStreamingAlbum({ levels, playlist, link, inTurn: (fn) => fn(), off, log: (l) => lines.push(l), answerMs: 150 });
  return { album, playlist, calls, read, lines, later: (ms) => { t += ms; } };
}
const NEW = [["What's New", 0], ["Playlists", 1], ["New", 0]];

test("a playlist of a list: Play Playlist, then its tracks, read whole from the list's own playlist object", async () => {
  const { album, read, lines } = rig();
  const r = await album.level("tidal", [...NEW, ["Folk", 0]], 0, 60);
  assert.deepEqual(r, { title: "Folk", count: 3, offset: 0, items: [], page: { kind: "playlist", menu: "Play Playlist",
    self: { title: "Folk", subtitle: "2 Tracks", hint: "list", image_key: null, pos: 0 }, actions: [...ACTIONS],
    tracks: [{ title: "Pink Moon", subtitle: "Nick Drake", pos: 1 }, { title: "Solid Air", subtitle: "John Martyn", pos: 2 }], shown: 3 } });
  assert.deepEqual(ACTIONS.map((a) => [a.kind, a.title]), [["play_now", "Play Now"], ["shuffle", "Shuffle"], ["play_next", "Add Next"], ["queue", "Queue"], ["radio", "Start Radio"]]);
  assert.deepEqual(read, [[true, 401n]]);
  assert.ok(lines.includes('[streaming] playlist "Folk": 2 tracks from your server'), JSON.stringify(lines));
});

test("two playlists of one name: the one at the place asked for, else the first", async () => {
  const { album, read } = rig();
  const r = await album.level("tidal", [...NEW, ["Folk", 1]], 0, 60);
  const q = await album.level("tidal", [...NEW, ["Folk", 2]], 0, 60);
  assert.deepEqual(read.map((x) => x[1]), [402n, 401n]);
  assert.deepEqual([r.page.self.pos, q.page.self.pos], [1, 2], "self at the place asked for, as the official page's");
});

test("kept a minute, a refusal too; asked again meanwhile, the same read", async () => {
  let n = 0;
  const { album, read, later } = rig({ rows: (oid) => (oid === 403n && n++ === 0 ? { notSent: "The playlist is longer than the 10000 tracks Rouen reads.", server: true } : ROWS) });
  await Promise.all([album.level("tidal", [...NEW, ["Folk", 0]], 0, 60), album.level("tidal", [...NEW, ["Folk", 0]], 0, 60)]);
  await album.level("tidal", [...NEW, ["Folk", 0]], 0, 60);
  assert.equal(read.length, 1, "one read for three opens within the minute");
  const no = await album.level("tidal", [...NEW, ["Jazz", 2]], 0, 60);
  assert.ok(/longer than/.test(no.notSent));
  assert.ok(/\(a minute ago\)$/.test((await album.level("tidal", [...NEW, ["Jazz", 2]], 0, 60)).notSent), "not read again within the minute");
  later(60000);
  assert.equal((await album.level("tidal", [...NEW, ["Jazz", 2]], 0, 60)).page.kind, "playlist", "read again after it");
  await album.level("tidal", [...NEW, ["Folk", 0]], 0, 60);
  assert.equal(read.length, 4);
});

test("not sent, the official page's: off, not on the list, not a playlist of a list", async () => {
  assert.ok(/off/.test((await rig({ off: "Native mode is off." }).album.level("tidal", [...NEW, ["Folk", 0]], 0, 60)).notSent));
  assert.ok(/isn't on the list/.test((await rig().album.level("tidal", [...NEW, ["Blues", 0]], 0, 60)).notSent));
  const { playlist } = rig();
  assert.equal(playlist.isPlaylist("tidal", [["What's New", 0], ["Albums", 0], ["New", 0], ["Blue", 0]]), false);
  assert.equal(playlist.isPlaylist("tidal", [...NEW, ["Folk", 0]]), true);
  assert.equal(playlist.isPlaylist("tidal", [["Your Favorites", 4], ["Artists", 0], ["Nick Drake", 0]]), false, "an artist of a list");
  assert.ok(/Not a playlist/.test((await playlist.page("tidal", [["What's New", 0], ["Albums", 0], ["New", 0], ["Blue", 0]])).notSent));
});

test("not read for the connection's state now (a busy turn, too little room): asked for again next time", async () => {
  let n = 0;
  const { album, read } = rig({ rows: () => (n++ === 0 ? { notSent: "Your server was busy (a library read) for longer than a page waits." } : ROWS) });
  assert.ok(/busy/.test((await album.level("tidal", [...NEW, ["Folk", 0]], 0, 60)).notSent));
  assert.equal((await album.level("tidal", [...NEW, ["Folk", 0]], 0, 60)).page.kind, "playlist");
  assert.equal(read.length, 2);
});

test("the list holding the playlist by value, not an object: the official page's", async () => {
  const p = createStreamingPlaylist({ levels: { kindOf: () => "playlist", listAt: async () => ({ items: [{ title: "Folk", subtitle: "2 Tracks", hint: "list", image_key: null }],
    refs: [{ [k("Playlist", "Name")]: "Folk" }], s: {} }) }, rows: async () => { throw new Error("not to be read"); } });
  assert.ok(/by value/.test((await p.page("tidal", [...NEW, ["Folk", 0]])).notSent));
});

test("only the 20 latest used playlists' tracks are kept", async () => {
  const { album, read } = rig({ many: true });
  for (let i = 0; i < 20; i++) await album.level("tidal", [...NEW, ["Mix " + (500 + i), i]], 0, 60);
  await album.level("tidal", [...NEW, ["Mix 500", 0]], 0, 60);   // the first, used again: the latest used
  await album.level("tidal", [...NEW, ["Mix 520", 20]], 0, 60);   // the 21st: the least lately used goes (Mix 501)
  await album.level("tidal", [...NEW, ["Mix 500", 0]], 0, 60);
  assert.equal(read.length, 21, "the one used again kept");
  await album.level("tidal", [...NEW, ["Mix 501", 1]], 0, 60);
  assert.equal(read.length, 22, "the least lately used read again: no longer kept");
});

test("2.0.10-t18 (§19.17): what a playlist's page holds for its plays: the list's own playlist object and each row's Track", async () => {
  const TRACKED = [{ title: "Pink Moon", subtitle: "Nick Drake", track: "9001" }, { title: "Solid Air", subtitle: "John Martyn", track: "9002" }];
  const { playlist, read } = rig({ rows: () => TRACKED });
  const got = await playlist.held("tidal", [...NEW, ["Folk", 1]]);
  assert.deepEqual([got.oid, got.rows.map((r) => r.track), got.self], [402n, ["9001", "9002"], { title: "Folk", subtitle: "1 Track", hint: "list", image_key: null, pos: 1 }]);
  assert.ok(got.s && got.s.graph);
  assert.deepEqual(read.map((r) => r[1]), [402n]);
  assert.match((await playlist.held("tidal", NEW)).notSent, /Not a playlist/);
});

test("2.0.10-t18 (§19.17): a play's playlist is the one kept, whatever its age, at its very place; nothing read", async () => {
  const { album, playlist, calls, read, later } = rig();
  assert.match((await playlist.held("tidal", [...NEW, ["Folk", 0]], true)).notSent, /isn't kept/, "its list not read");
  assert.equal(calls.length, 0);
  await album.level("tidal", NEW, 0, 60);
  assert.match((await playlist.held("tidal", [...NEW, ["Folk", 0]], true)).notSent, /isn't kept/, "its rows not read");
  assert.deepEqual([calls.length, read.length], [1, 0]);
  await album.level("tidal", [...NEW, ["Folk", 0]], 0, 60);
  later(10 * 60000);
  const got = await playlist.held("tidal", [...NEW, ["Folk", 0]], true);
  assert.deepEqual([got.oid, got.rows.length], [401n, 2]);
  assert.match((await playlist.held("tidal", [...NEW, ["Folk", 2]], true)).notSent, /has moved/);
  assert.deepEqual([calls.length, read.length], [1, 1]);
});
