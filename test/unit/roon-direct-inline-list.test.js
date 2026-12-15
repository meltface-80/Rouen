"use strict";
// ---------------------------------------------------------------------------
// A list sent as an inline value (2.0.10-t34, dev/design/native-remote.md §19.28): the server writes an AlbumLite's
// Genres as a DataList<string> inline, its body count-first as a pushed DataList's is, not sparse members (upstream,
// arthursoares/roon-api-reverse-engineering v0.2.0: seen live on Roon 2.74 build 1719). Until t34 objects.js read every
// inline value as sparse members, so the list came with no items, and what plays said "its album's genres couldn't be
// read whole": nothing playing alone, for any album the connection held (the owner's server log, 2026-12-15).
// The frames are built here, in the layout upstream recorded: not evidence of what a server sends.
// Each test was broken on purpose once and failed.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph, P, field } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { zonesOf } = require("../../lib/roon-direct/zone-feed");
const { genresOf } = require("../../lib/roon-direct/album-facts");

const API = "Sooloos.Broker.Api.";
const T = { LIST: 20, ALBUM: 30, STRUCT: 31 };
const ZID = "16aa01", EID = "17bb02";

/** A frame the graph ingests. @param {number} cmd @param {Buffer} body */
const frame = (cmd, body) => ({ cmd, isResponse: false, body });

/** A DEFTYPE: id, name, members (name, property type). */
function defType(g, id, name, members) {
  const w = new BinaryWriter().flexInt(id).string(name).flexInt(members.length);
  for (const [n, p] of members) w.string(n).integer(p);
  g.ingest(frame(7, w.toBuffer()));
}

/** An inline value: marker 1, its type, its body's length, the body. @param {number} tid @param {Buffer} body */
const inline = (tid, body) => new BinaryWriter().long(1n).integer(tid).integer(body.length).bytes(body).toBuffer();

/** A DataList<string> body: its count, then the strings (as many as given; fewer than `count` is one cut short). */
function strings(list, count = list.length) {
  const w = new BinaryWriter().integer(count);
  for (const s of list) w.string(s);
  return w.toBuffer();
}

/** A graph declaring DataList<string>, an AlbumLite with its Genres an Object member, and a struct of two members. */
function graph() {
  const g = new ObjectGraph();
  defType(g, T.LIST, API + "DataList<string>", []);
  defType(g, T.ALBUM, API + "AlbumLite", [[`string ${API}AlbumLite::Title`, P.String],
    [`${API}DataList<string> ${API}AlbumLite::Genres`, P.Object], [`${API}Thing ${API}AlbumLite::Thing`, P.Object]]);
  defType(g, T.STRUCT, API + "Thing", [[`string ${API}Thing::Name`, P.String], [`int ${API}Thing::Count`, P.Int]]);
  return g;
}

/** The AlbumLite pushed (PUSHOBJ) with its Title and these Genres, as the server writes them. */
function pushAlbum(g, oid, title, genresValue) {
  const w = new BinaryWriter().long(BigInt(oid)).flexInt(T.ALBUM);
  w.flexInt(1).string(title);
  w.flexInt(2).bytes(genresValue);
  w.flexInt(0);
  g.ingest(frame(3, w.toBuffer()));
  return g.get(BigInt(oid));
}

test("a DataList sent inline is read count-first, as a pushed one is: its items and its count", () => {
  const g = graph();
  const album = pushAlbum(g, 40, "Getz/Gilberto", inline(T.LIST, strings(["Jazz", "Bossa Nova"])));
  assert.deepEqual(field(album, "Genres"), { $type: API + "DataList<string>", $count: 2, $items: ["Jazz", "Bossa Nova"] });
  assert.equal(field(album, "Title"), "Getz/Gilberto", "the member after it is read too");
  const none = pushAlbum(g, 41, "Silence", inline(T.LIST, strings([])));
  assert.deepEqual(field(none, "Genres"), { $type: API + "DataList<string>", $count: 0, $items: [] });
});

test("one cut short keeps what came, its count -1 (never taken for the whole list)", () => {
  const g = graph();
  const album = pushAlbum(g, 40, "Getz/Gilberto", inline(T.LIST, strings(["Jazz"], 2)));
  assert.deepEqual(field(album, "Genres"), { $type: API + "DataList<string>", $count: -1, $items: ["Jazz"] });
});

test("an inline struct is still its sparse members", () => {
  const g = graph();
  const body = new BinaryWriter().flexInt(1).string("Bossa").flexInt(2).integer(7).flexInt(0).toBuffer();
  const w = new BinaryWriter().long(42n).flexInt(T.ALBUM).flexInt(3).bytes(inline(T.STRUCT, body)).flexInt(0);
  g.ingest(frame(3, w.toBuffer()));
  assert.deepEqual(field(g.get(42n), "Thing"), { $type: API + "Thing", [`string ${API}Thing::Name`]: "Bossa", [`int ${API}Thing::Count`]: 7 });
});

/** Every other object of a zone playing a track of album 40, laid in the graph as pushed. */
function zone(g, credits) {
  const put = (oid, type, members) => {
    const fields = {};
    for (const [k, v] of Object.entries(members)) fields[`x ${API}${type}::${k}`] = v;
    g.objects.set(String(oid), { oid: BigInt(oid), typeId: 0, typeName: API + type, fields, loaded: true });
  };
  const ref = (n) => ({ $ref: BigInt(n) });
  const credit = (type, performer) => ({ $type: API + "Credit", [`x ${API}Credit::Type`]: type, [`x ${API}Credit::Performer`]: ref(performer) });
  put(1, "Transport", { Zones: [ref(10)] });
  put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Endpoints: [ref(20)], State: 0, SeekPosition: 4, NowPlaying: ref(30) });
  put(20, "Endpoint", { EndpointId: Buffer.from(EID, "hex"), Zone: ref(10), IsAvailable: true, Name: "WPP" });
  put(30, "TransportItem", { TransportItemId: 5, Tracks: [ref(31)] });
  put(31, "TransportTrack", { Track: ref(32), IsCurrent: true });
  put(32, "TrackLite", { Title: "The Girl from Ipanema", LengthSeconds: 324, Album: ref(40), Credits: credits.map(([t, p]) => credit(t, p)) });
  put(50, "PerformerLite", { Name: "Stan Getz" });
  put(52, "PerformerLite", { Name: "Antônio Carlos Jobim" });
}

test("THE fault: what plays, its album held with its genres inline, is the server's own, composers by those genres", () => {
  const g = graph();
  pushAlbum(g, 40, "Getz/Gilberto", inline(T.LIST, strings(["Jazz", "Bossa Nova"])));
  zone(g, [[3, 50], [1, 52]]);
  const z = zonesOf(g).zones.get(ZID);
  assert.equal(z.nowPlaying, "native", z.why);
  assert.equal(z.zone.now_playing.three_line.line3, "Getz/Gilberto");
  assert.equal(z.zone.now_playing.two_line.line2, "Stan Getz / Antônio Carlos Jobim", "Jazz: its composer named too");
});

test("its genres inline but cut short: what plays is not taken as whole (whether composers count can't be said)", () => {
  const g = graph();
  pushAlbum(g, 40, "Getz/Gilberto", inline(T.LIST, strings(["Bossa Nova"], 2)));
  zone(g, [[3, 50], [1, 52]]);
  assert.equal(zonesOf(g).zones.get(ZID).nowPlaying, "unread");
});

test("the library's genres from an album with only its Genres, inline", () => {
  const g = graph();
  const album = pushAlbum(g, 40, "Getz/Gilberto", inline(T.LIST, strings(["Jazz", "Bossa Nova"])));
  assert.deepEqual(genresOf(g, album), ["Jazz", "Bossa Nova"]);
  const cut = pushAlbum(g, 41, "Getz/Gilberto", inline(T.LIST, strings(["Bossa Nova"], 2)));
  assert.equal(genresOf(g, cut), null, "cut short: not its genres (kept, they would be taken as whole)");
});
