"use strict";
// lib/search-streaming.js (2.0.9, dev/design/native-remote.md §16.9): the Home search's albums from your streaming
// services, through Roon's own search, with the official search's pictures; the official search alone when Roon's own
// can't be asked.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createStreamingSearch, ROOM } = require("../../lib/search-streaming");

const normalize = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const creditHasArtist = (credit, artist) => normalize(credit).split(/ (?:and|feat) /).includes(normalize(artist)) || normalize(credit) === normalize(artist);

/** The official search: a top level with an Albums section, its albums. */
function officialRig(albums, opts = {}) {
  const calls = [];
  let level = "top";
  return {
    calls,
    browse: async (o) => { calls.push(["browse", o]); if (opts.browseThrows) throw new Error("no core"); level = o.item_key ? "albums" : "top"; return { action: "list" }; },
    load: async (o) => {
      calls.push(["load", o]);
      if (level === "top") return { items: opts.noAlbums ? [{ title: "Artists", item_key: "a" }] : [{ title: "Artists", item_key: "a" }, { title: "Albums", item_key: "al" }] };
      return { items: albums };
    },
  };
}

function rig({ hits, albums = [], library = [], room = 100000, native = true, nativeError, browseThrows, noAlbums } = {}) {
  const asked = [];
  const off = officialRig(albums, { browseThrows, noAlbums });
  const lines = [];
  let t = 0;
  const s = createStreamingSearch({
    native: () => (native ? { albumsBy: async (q) => { asked.push(q); return nativeError ? { error: nativeError } : { hits }; }, room: () => room } : null),
    browse: off.browse, load: off.load, zones: () => ({ z1: {} }),
    inLibrary: (title, artist) => library.some(([a, b]) => normalize(a) === normalize(title) && normalize(b) === normalize(artist)),
    normalize, creditHasArtist, log: (l) => lines.push(l), now: () => t,
  });
  return { s, asked, off, lines, tick: (ms) => { t += ms; } };
}

const H = (title, artist, cs, inLibrary = false, albumId = "7") => ({ title, artist, contentSource: cs, albumId, inLibrary });

test("Roon's own search: TIDAL and Qobuz albums not in the library, in Roon's order, with the official search's pictures", async () => {
  const r = rig({
    hits: [H("OK Computer", "Radiohead", 1, true), H("In Rainbows", "Radiohead", 256), H("Kid A", "Radiohead", 128),
      H("Amnesiac", "Radiohead", 256, true), H("Pablo Honey", "Radiohead", 256, false, null), H("Hail", "Radiohead", null)],
    albums: [{ title: "Kid A", subtitle: "[[1|Radiohead]]", image_key: "ik-kida" }, { title: "In Rainbows", subtitle: "Someone Else", image_key: "wrong" },
      { title: "In Rainbows", subtitle: "Radiohead", image_key: "ik-rain" }],
  });
  assert.deepEqual(await r.s.search("  radiohead "), [
    { album: "In Rainbows", artist: "Radiohead", service: "qobuz", album_id: "7", image_key: "ik-rain" },
    { album: "Kid A", artist: "Radiohead", service: "tidal", album_id: "7", image_key: "ik-kida" },
  ]);
  assert.deepEqual(r.asked, ["radiohead"]);
  const first = r.off.calls[0][1];
  assert.equal(first.hierarchy, "search");
  assert.equal(first.input, "radiohead");
  assert.equal(first.zone_or_output_id, "z1");
});

test("the same album from both services once; eight at most", async () => {
  const many = [H("A", "X", 256), H("a", "x", 128)];
  for (let i = 0; i < 12; i++) many.push(H("Album " + i, "X", 128));
  const got = await rig({ hits: many }).s.search("x y");
  assert.equal(got.length, 8);
  assert.deepEqual(got.slice(0, 2).map((f) => [f.album, f.service]), [["A", "qobuz"], ["Album 0", "tidal"]]);
});

test("Roon's own search off, refusing, or short of room: the official search's albums, less the library's, no service named", async () => {
  const albums = [{ title: "OK Computer", subtitle: "Radiohead", image_key: "k1" }, { title: "In Rainbows", subtitle: "[[9|Radiohead]]", image_key: "k2" }];
  const want = [{ album: "In Rainbows", artist: "Radiohead", service: null, album_id: null, image_key: "k2" }];
  const library = [["OK Computer", "Radiohead"]];
  assert.deepEqual(await rig({ native: false, albums, library }).s.search("radiohead"), want);
  const refused = rig({ nativeError: "Native mode isn't connected", albums, library });
  assert.deepEqual(await refused.s.search("radiohead"), want);
  assert.match(refused.lines.join("\n"), /didn't answer.*Native mode isn't connected/);
  const full = rig({ hits: [H("Kid A", "Radiohead", 128)], albums, library, room: ROOM - 1 });
  assert.deepEqual(await full.s.search("radiohead"), want);
  assert.deepEqual(full.asked, [], "Roon's own search asked with the connection short of room");
  assert.equal((await rig({ hits: [H("Kid A", "Radiohead", 128)], room: ROOM }).s.search("radiohead")).length, 1);
});

test("Roon's own search answered with nothing from a service: nothing, the official list not used instead", async () => {
  const r = rig({ hits: [H("OK Computer", "Radiohead", 1, true)], albums: [{ title: "Kid A", subtitle: "Radiohead", image_key: "k" }] });
  assert.deepEqual(await r.s.search("radiohead"), []);
});

test("neither search can answer: nothing, never a throw; no Albums section: covers none", async () => {
  assert.deepEqual(await rig({ native: false, browseThrows: true }).s.search("radiohead"), []);
  assert.deepEqual(await rig({ hits: [H("Kid A", "Radiohead", 128)], noAlbums: true }).s.search("radiohead"),
    [{ album: "Kid A", artist: "Radiohead", service: "tidal", album_id: "7", image_key: null }]);
});

test("2.0.10-t31: an answer neither search gave is not kept; the next search asks again", async () => {
  const r = rig({ native: false, browseThrows: true });
  assert.deepEqual(await r.s.search("radiohead"), []);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(await r.s.search("radiohead"), []);
  assert.equal(r.off.calls.filter((c) => c[0] === "browse").length, 2, "asked again, not the empty answer kept");
  const one = rig({ native: false, albums: [] });
  await one.s.search("radiohead");
  await new Promise((resolve) => { setImmediate(resolve); });
  await one.s.search("radiohead");
  assert.equal(one.off.calls.filter((c) => c[0] === "browse" && c[1].input).length, 1, "an answer of nothing is kept as any other");
});

test("under two characters, Roon is not asked; a query is kept five minutes, case aside", async () => {
  const r = rig({ hits: [H("Kid A", "Radiohead", 128)] });
  assert.deepEqual(await r.s.search(" r "), []);
  assert.deepEqual(r.asked, []);
  await r.s.search("Radiohead");
  await r.s.search("radiohead");
  assert.equal(r.asked.length, 1);
  r.tick(5 * 60 * 1000);
  await r.s.search("radiohead");
  assert.equal(r.asked.length, 2);
});

test("official searches run one at a time: a second query's browse waits for the first's albums", async () => {
  const order = [];
  let release;
  const gate = new Promise((res) => { release = res; });
  const s = createStreamingSearch({ native: () => null, zones: () => ({}), inLibrary: () => null, normalize, creditHasArtist,
    browse: async (o) => { order.push("browse " + o.input + (o.item_key ? " albums" : "")); return {}; },
    load: async (o) => { if (o.count === 50) { order.push("albums"); await gate; } return { items: o.count === 50 ? [] : [{ title: "Albums", item_key: "al" }] }; } });
  const a = s.search("first"), b = s.search("second");
  await new Promise((res) => { setTimeout(res, 10); });
  assert.deepEqual(order, ["browse first", "browse undefined albums", "albums"]);
  release();
  await Promise.all([a, b]);
  assert.equal(order[3], "browse second");
});
