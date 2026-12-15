"use strict";
// lib/album-tracks.js (2.0.10-t26, native-remote.md §19.25): an album's tracks as rows for a smart playlist's track list
// and the albums added to a Rouen playlist, from /api/album's answer, the server's own or the official.
const test = require("node:test");
const assert = require("node:assert/strict");
const { trackRows, createAlbumTracks } = require("../../lib/album-tracks");

test("one disc: the row's place, and its number counted from 1", () => {
  assert.deepEqual(trackRows({ tracks: [{ title: "So What", subtitle: "Miles Davis" }, { title: "Freddie Freeloader" }] }), [
    { track_index: 0, title: "So What", subtitle: "Miles Davis", track_no: 1 },
    { track_index: 1, title: "Freddie Freeloader", subtitle: "", track_no: 2 },
  ]);
});

test("a set: each disc counts from 1 again; track_index runs on through the album, as a track play takes it", () => {
  const rows = trackRows({ tracks: [{ title: "a", disc: 1 }, { title: "b", disc: 1 }, { title: "c", disc: 2 }, { title: "d", disc: 2 }, { title: "e", disc: 2 }] });
  assert.deepEqual(rows.map((r) => [r.track_index, r.track_no]), [[0, 1], [1, 2], [2, 1], [3, 2], [4, 3]]);
});

test("nothing read: no rows", () => {
  assert.deepEqual(trackRows(null), []);
  assert.deepEqual(trackRows({}), []);
});

test("createAlbumTracks: the server's own album first; else the official read's rows exactly as it gives them", async () => {
  const asked = [];
  const t = createAlbumTracks({
    native: async (offset, expect) => { asked.push(["native", offset, expect.title]); return offset === 1 ? { offset: 1, tracks: [{ title: "x", disc: 1 }] } : null; },
    official: async (offset, expect, zone) => { asked.push(["official", offset, expect.title, zone]);
      return { offset: offset + 3, rows: [{ track_index: 0, title: "y", subtitle: "", track_no: 7 }] }; } });
  assert.deepEqual(await t.read(1, { title: "A" }, "z"), { offset: 1, rows: [{ track_index: 0, title: "x", subtitle: "", track_no: 1 }], native: true });
  assert.deepEqual(await t.read(2, { title: "B" }, "z"), { offset: 5, rows: [{ track_index: 0, title: "y", subtitle: "", track_no: 7 }], native: false },
    "the official read's own numbering and its relocated offset");
  assert.deepEqual(asked, [["native", 1, "A"], ["native", 2, "B"], ["official", 2, "B", "z"]]);
});
