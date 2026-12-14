"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t12 (lib/roon-direct/playlists.js read, dev/design/native-remote.md §19.11): each playlist read carries its
// place in the server's AllPlaylists (the official list's offset), and the read says how many AllPlaylists holds, so
// one sent without its id (left out of the list) is seen to have moved the places after it.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { createPlaylists } = require("../../lib/roon-direct/playlists");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };

test("the read: each playlist's place in AllPlaylists, one with no id left out, and how many there are", async () => {
  const graph = new ObjectGraph();
  const lists = [["Sunday", "aa"], ["No id", null], ["Road trip", "bb"]];
  lists.forEach(([name, id], i) => put(graph, 900 + i, "Playlist", Object.assign({ [k("Playlist", "Name")]: name, [k("Playlist", "TrackCount")]: i + 1 },
    id ? { [k("Playlist", "PlaylistId")]: Buffer.from(id, "hex") } : {})));
  put(graph, 801, "DataList", { $count: 3, $items: lists.map((_, i) => ({ $ref: BigInt(900 + i) })) });
  put(graph, 800, "Playlists", { [k("Playlists", "AllPlaylists")]: { $ref: 801n } });
  put(graph, 3, "Library", { [k("Library", "Playlists")]: { $ref: 800n } });
  const s = { graph, root: { library: graph.get(3n) }, g: { uncertain: () => "" } };
  const p = createPlaylists({ settleMs: 50, log: () => {} });
  const r = await p.read(s);
  assert.deepEqual(r.list.map((x) => [x.name, x.at, x.tracks]), [["Sunday", 0, 1], ["Road trip", 2, 3]]);
  assert.equal(r.total, 3);
});
