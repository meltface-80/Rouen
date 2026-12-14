"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t4: a library album played by the server's own PlayAlbum first, else the official way (lib/album-play.js,
// dev/design/native-remote.md §19.4). Taken only for a play on a zone, at a whole-library offset (no filter, or a
// decade's), whose record is the album named and carries the server's own; anything not sent, or refused, goes the
// official way; a play sent and not answered is an error, never sent again the official way.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAlbumPlay } = require("../../lib/album-play");

const roonOf = (title) => ({ oid: "1" + title.length, title });
/** Records as index.js's albumIndex holds them: the server's own album not enumerable. */
function rec(offset, title, subtitle, own = true) {
  const r = { offset, title, subtitle, image_key: "k" + offset };
  if (own) Object.defineProperty(r, "roon", { value: roonOf(title), enumerable: false, configurable: true });
  return r;
}

function rig(o = {}) {
  const albums = [rec(0, "Animals", "Pink Floyd"), rec(1, "Meddle", "Pink Floyd"), rec(2, "Wish You Were Here", "Pink Floyd", false)];
  const official = [], native = [], lines = [];
  const play = o.noPlay ? null : {
    album(album, zoneId, kind) {
      native.push({ album, zoneId, kind });
      return o.threw ? Promise.reject(new TypeError("zone fields malformed")) : Promise.resolve(o.answer || { ok: true, invoked: "Queue" });
    },
  };
  if (o.official) albums.forEach((a) => { delete a.roon; });
  const { playAlbumByOffset, oneByOne } = createAlbumPlay({
    official: async (...args) => { official.push(args); return { invoked: "official", offset: args[0] }; },
    play: () => play, albums: () => albums, log: (l) => lines.push(l),
    matches: (item, expect) => item.title === expect.title && (!expect.subtitle || item.subtitle === expect.subtitle),
  });
  return { playAlbumByOffset, oneByOne, official, native, lines, albums };
}

test("the server's own way: the record's own album, on the zone asked, as the kind asked; nothing official", async () => {
  const { playAlbumByOffset, official, native, albums } = rig();
  const r = await playAlbumByOffset(1, "z1", "queue", null, { title: "Meddle", subtitle: "Pink Floyd" });
  assert.deepEqual(native, [{ album: albums[1].roon, zoneId: "z1", kind: "queue" }]);
  assert.equal(official.length, 0);
  assert.deepEqual(r, { album: { title: "Meddle", subtitle: "Pink Floyd", image_key: "k1" }, tracks: [], actions: [],
    invoked: "Queue", offset: 1, native: true });
  const decade = rig();
  await decade.playAlbumByOffset(0, "z1", "play_now", { type: "decade", value: "1970s" }, null);
  assert.deepEqual([decade.native.length, decade.official.length], [1, 0], "a decade's offsets are the whole library's; no name asked, none checked");
});

// 2.0.10-t24 (native-remote.md §19.23): Start Radio is the server's own too, by PlaySwim on the record's own album.
test("Start Radio: the server's own way, on the record's own album", async () => {
  const { playAlbumByOffset, official, native, albums } = rig({ answer: { ok: true, invoked: "Start Radio" } });
  const r = await playAlbumByOffset(0, "z1", "radio", null, { title: "Animals", subtitle: "Pink Floyd" });
  assert.deepEqual([native, official.length, r.invoked, r.native], [[{ album: albums[0].roon, zoneId: "z1", kind: "radio" }], 0, "Start Radio", true]);
});

test("the official way, with the same arguments, whenever the server's own can't be taken", async () => {
  const E = { title: "Animals", subtitle: "Pink Floyd" };
  const cases = [
    ["opened, not played", [0, null, null, null, E], {}],
    ["no zone", [0, null, "queue", null, E], {}],
    ["a kind the server's way doesn't play", [0, "z1", "start_radio", null, E], {}],
    ["a genre's offset", [0, "z1", "queue", { type: "genre", value: "Rock" }, E], {}],
    ["the album at the offset isn't the one named", [1, "z1", "queue", null, E], {}],
    ["no album at the offset", [9, "z1", "queue", null, null], {}],
    ["a record without the server's own album", [2, "z1", "queue", null, null], {}],
    ["the server's way not there", [0, "z1", "queue", null, E], { noPlay: true }],
  ];
  for (const [what, args, o] of cases) {
    const { playAlbumByOffset, official, native } = rig(o);
    const r = await playAlbumByOffset(...args);
    assert.equal(native.length, 0, what);
    assert.deepEqual(official, [args], what);
    assert.equal(r.invoked, "official", what);
  }
});

test("not sent or refused: played the official way, and the log says why", async () => {
  const { playAlbumByOffset, official, native, lines } = rig({ answer: { notSent: 'Your server refused to play it ("InvalidArgument").' } });
  const r = await playAlbumByOffset(0, "z1", "play_next", null, { title: "Animals" });
  assert.equal(native.length, 1);
  assert.deepEqual(official, [[0, "z1", "play_next", null, { title: "Animals" }]]);
  assert.equal(r.invoked, "official");
  assert.deepEqual(lines, ['[play] the official way for "Animals": Your server refused to play it ("InvalidArgument").']);
});

test("sent and not answered: an error, never played again the official way", async () => {
  const { playAlbumByOffset, official } = rig({ answer: { error: "Your server didn't answer the play (no answer in 15 s)." } });
  await assert.rejects(playAlbumByOffset(0, "z1", "queue", null, null), /didn't answer the play/);
  assert.equal(official.length, 0, "an Add Next or a Queue sent twice would land twice");
});

test("the server's way is asked for at once: plays asked one after another reach it in that order", () => {
  const { playAlbumByOffset, native } = rig();
  void playAlbumByOffset(1, "z1", "queue", null, null);
  void playAlbumByOffset(0, "z1", "queue", null, null);
  assert.deepEqual(native.map((n) => n.album.title), ["Meddle", "Animals"], "asked synchronously, before any await");
});

test("a throw before anything was sent: played the official way, and the log says why", async () => {
  const { playAlbumByOffset, official, lines } = rig({ threw: true });
  const r = await playAlbumByOffset(0, "z1", "queue", null, null);
  assert.equal(r.invoked, "official");
  assert.equal(official.length, 1);
  assert.deepEqual(lines, ['[play] the official way for "Animals": it failed before sending (zone fields malformed)']);
});

test("one by one while the library shown is the server's own; four at once otherwise, as before", () => {
  assert.equal(rig().oneByOne(), true);
  assert.equal(rig({ official: true }).oneByOne(), false, "the official API's library: no server album to play");
  assert.equal(rig({ noPlay: true }).oneByOne(), false);
});
