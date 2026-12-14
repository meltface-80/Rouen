"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t12 (lib/roon-direct/playlist-items.js with rowOf, dev/design/native-remote.md §19.11): a page of a playlist's
// items read with each item's row, waited for as its title is: a row whose album comes late is waited for, a row
// that never comes is null and the page not complete.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { SIG } = require("../../lib/roon-direct/methods");
const { readItemsPage } = require("../../lib/roon-direct/playlist-items");
const { rowOf } = require("../../lib/roon-direct/playlist-rows");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;

function rig(o = {}) {
  const graph = new ObjectGraph();
  const push = (oid, type, fields) => { const x = { oid: BigInt(oid), typeName: A + type, loaded: true, typeId: 1, fields }; graph.objects.set(String(oid), x); graph.onObject(x); };
  const album = () => push(900, "Album", { [k("Album", "PerformedBy")]: "Pink Floyd", [k("Album", "IsVariousArtists")]: false });
  const g = { defineType: () => 7, uncertain: () => "", callNoReply: () => {},
    call: async (oid, sig) => {
      if (sig === SIG.playlistItems) { push(700, "VirtualQuery", { [k("VirtualQuery", "Count")]: 2 }); return { success: true, payload: Buffer.from([0x85, 0x3c]) }; }
      if (sig === SIG.playlistItemsRetainPage) {
        push(3001, "PerformerLite", { [k("PerformerLite", "Name")]: "Pink Floyd" });
        push(1101, "DataList", { $items: [{ [k("Credit", "Type")]: 1, [k("Credit", "Performer")]: { $ref: 3001n } }] });
        ["Dogs", "Pigs"].forEach((t, i) => {
          push(1001 + i, "Track", { [k("Track", "Title")]: t, [k("Track", "Credits")]: { $ref: 1101n }, [k("Track", "Album")]: { $ref: 900n } });
          push(800 + i, "PlaylistItem", { [k("PlaylistItem", "Track")]: { $ref: BigInt(1001 + i) } });
        });
        if (!o.never) setTimeout(album, 40);
        return { success: true };
      }
      return { success: true };
    } };
  return { s: { g, graph } };
}

test("each row waited for: an album that comes late is waited for, and the rows are the page's", async () => {
  const { s } = rig();
  const r = await readItemsPage(s, { pid: Buffer.alloc(16), known: null, timeoutMs: 1000, page: 0, want: 100, rowOf }, 55n);
  assert.equal(r.complete, true);
  assert.deepEqual(r.rows.map((x) => x && [x.track, x.title, x.subtitle]), [["1001", "Dogs", "Pink Floyd"], ["1002", "Pigs", "Pink Floyd"]]);
});

test("a row that never comes: null, and the page not complete; without rowOf no rows", async () => {
  const never = await readItemsPage(rig({ never: true }).s, { pid: Buffer.alloc(16), known: null, timeoutMs: 150, page: 0, want: 100, rowOf }, 55n);
  assert.deepEqual([never.complete, never.rows], [false, [null, null]]);
  const plain = await readItemsPage(rig({ never: true }).s, { pid: Buffer.alloc(16), known: null, timeoutMs: 150, page: 0, want: 100 }, 55n);
  assert.deepEqual([plain.complete, "rows" in plain], [true, false], "the titles were all that was waited for");
});
