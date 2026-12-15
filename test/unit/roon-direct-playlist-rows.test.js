"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t12 (lib/roon-direct/playlist-rows.js, dev/design/native-remote.md §19.11): a playlist's row as the server's
// own browse makes it (Universe.cs MakePlaylistItemItem = MakeTrackItem with the album artist and the picture): the
// Track's title, its credits' line, then the album's PerformedBy only when a credit before had its merge key and the
// album is not Various Artists, made distinct; the album's picture by the server's key; undefined while anything is to come.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { rowOf } = require("../../lib/roon-direct/playlist-rows");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });

/** A graph: performers 3001…, a track 1001 crediting them, its album 900 by `by`, the album's image 950. */
function rig(o = {}) {
  const g = new ObjectGraph();
  const names = o.names || ["Pink Floyd"];
  names.forEach((n, i) => put(g, 3001 + i, "PerformerLite", { [k("PerformerLite", "Name")]: n, [k("PerformerLite", "IsVariousArtists")]: false,
    [k("PerformerLite", "IsUnknownComposer")]: false }));
  put(g, 1101, "DataList", { $items: names.map((_, i) => ({ [k("Credit", "Type")]: 1, [k("Credit", "Role")]: "", [k("Credit", "Performer")]: ref(3001 + i) })) });
  if (!o.noImage) put(g, 950, "Image", { [k("Image", "Url")]: "broker:///image/abc123.jpg" });
  if (!o.lateAlbum) put(g, 900, "Album", { [k("Album", "PerformedBy")]: o.by ?? "Pink Floyd", [k("Album", "IsVariousArtists")]: !!o.various,
    [k("Album", "Image")]: ref(950) });
  put(g, 1001, "Track", { [k("Track", "Title")]: "Dogs", [k("Track", "Credits")]: ref(1101), [k("Track", "Album")]: ref(900) });
  put(g, 800, "PlaylistItem", { [k("PlaylistItem", "Track")]: ref(1001) });
  return { g, item: g.get(800n) };
}

test("the row: the title, the credits' line, the album's picture by its key, the track by its object", () => {
  const { g, item } = rig({ names: ["Roger Waters", "David Gilmour"], by: "Pink Floyd" });
  assert.deepEqual(rowOf(g, item), { track: "1001", title: "Dogs", subtitle: "Roger Waters, David Gilmour", image: "abc123" },
    "an album artist no credit named is left out, as MakeTrackItem's !seen.Add() leaves it");
});

test("the album artist: added only after a credit with its merge key, made distinct, never for Various Artists", () => {
  assert.equal(rowOf(...Object.values(rig({ names: ["Pink Floyd"], by: "Pink Floyd" }))).subtitle, "Pink Floyd", "the same name: once");
  assert.equal(rowOf(...Object.values(rig({ names: ["Pink Floyd"], by: "Pink Floyd!" }))).subtitle, "Pink Floyd, Pink Floyd!",
    "the same merge key, another spelling: both, as the server writes it");
  assert.equal(rowOf(...Object.values(rig({ names: ["Pink Floyd"], by: "Pink Floyd!", various: true }))).subtitle, "Pink Floyd");
  assert.equal(rowOf(...Object.values(rig({ names: [], by: "Pink Floyd" }))).subtitle, "Various Artists", "nobody named");
});

test("anything still to come: undefined; no picture: null", () => {
  assert.equal(rowOf(...Object.values(rig({ lateAlbum: true }))), undefined, "the album");
  assert.equal(rowOf(...Object.values(rig({ noImage: true }))), undefined, "the album's picture");
  const { g } = rig();
  put(g, 801, "PlaylistItem", { [k("PlaylistItem", "Track")]: ref(1009) });
  assert.equal(rowOf(g, g.get(801n)), undefined, "the track");
  put(g, 802, "PlaylistItem", {});
  assert.equal(rowOf(g, g.get(802n)), undefined, "no track at all");
  assert.equal(rowOf(g, null), undefined);
  put(g, 900, "Album", { [k("Album", "PerformedBy")]: "Pink Floyd", [k("Album", "IsVariousArtists")]: false });
  assert.equal(rowOf(g, g.get(800n)).image, null, "an album with no picture");
});
