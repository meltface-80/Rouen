"use strict";
// ---------------------------------------------------------------------------
// 2.1.2-t17 (lib/roon-direct/disc-review.js, dev/design/box-sets.md §4.1): a box set's disc's own review, Roon's review
// of the album the disc is (its title, the box's artist): the library's album first (review.js read), else the first of
// a search of Roon's own's albums (its top albums, then its Albums list, each its versions' first) whose title and
// artist are the disc's by Rouen's album keys, its review read as a library album's (review.js readObject) while the
// search is held (streaming-search.js held). Read only.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { createDiscReview, matchIn, albumsIn } = require("../../lib/roon-direct/disc-review");
const { loadIndexFunctions } = require("../lib/extract");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });
// The key native mode is given (index.js createStage1's keyOf): albumKeys' first, the title and artist as they are.
const keys = loadIndexFunctions(["albumKeys", "albumTitleVariants", "canonText", "canonArtist", "normalize"], {});
const keyOf = (t, a) => keys.albumKeys(t, a)[0] || null;

/** A search's albums, each an AlbumLiteVersions whose first is the one shown: [oid, title, performedBy]. */
function albums(g, rows, base = 300) {
  return rows.map(([oid, title, by], i) => {
    put(g, oid, "AlbumLite", { [k("AlbumLite", "Title")]: title, [k("AlbumLite", "PerformedBy")]: by });
    put(g, base + i * 10 + 1, "DataList", { $items: [ref(oid)], $count: 1 });
    put(g, base + i * 10, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(base + i * 10 + 1) });
    return ref(base + i * 10);
  });
}

const tivo = { text: "Their second, and their breakthrough.", source: "TiVo", author: "Stephen Thomas Erlewine" };

function rig(o = {}) {
  const g = new ObjectGraph();
  const s = { graph: g };
  const refs = o.refs || albums(g, o.rows || [[101, "Get Your Wings (Remastered)", "Aerosmith"], [102, "GET YOUR WINGS", "[[77|Aerosmith]]"],
    [103, "Get Your Wings", "Aerosmith"]]);
  const asked = [], searched = [], objects = [], lines = [], whileHeld = [];
  let holding = false;
  const review = {
    read: async (t, a) => { asked.push([t, a]); return o.lib || { read: false, missing: true, why: "no album" }; },
    readObject: async (on, oid) => { objects.push([on, oid]); whileHeld.push(holding); if (o.hold) await o.hold; return o.found || { read: true, review: tivo }; },
  };
  // The search's result: a top album (o.top: a row) before its Albums list, a composer its top hit (o.composer).
  const result = { [k("UnifiedSearchResults", "TopComposer")]: o.composer ? ref(701) : null,
    [k("UnifiedSearchResults", "TopAlbum")]: o.top ? albums(g, [o.top], 800)[0] : null,
    [k("UnifiedSearchResults", "Albums")]: ref(990) };
  put(g, 990, "DataList", { $items: refs, $count: refs.length });
  // swapInSearch: the search answered on another connection than the one the disc was asked on (a reconnect between).
  const search = { held: async (terms, read, use) => {
    searched.push(terms);
    if (o.notSent) return { notSent: o.notSent };
    holding = true;
    try { return { value: await use(o.swapInSearch ? { graph: g } : s, read(g, result)) }; } finally { holding = false; }
  } };
  const disc = createDiscReview({ review, search, link: o.noLink ? null : { session: () => s }, keyOf, log: (l) => lines.push(l), answerMs: 60 });
  return { disc, asked, searched, objects, lines, s, g, whileHeld };
}

test("THE one: not in the library, the first of the search's albums titled as the disc by the box's artist, its review read", async () => {
  const r = rig();
  const got = await r.disc.read("Get Your Wings", "Aerosmith");
  assert.deepEqual(got, { read: true, review: tivo });
  assert.deepEqual(r.asked, [["Get Your Wings", "Aerosmith"]], "the library's first");
  assert.deepEqual(r.searched, ["Get Your Wings Aerosmith"], "the terms: title then artist, as the streaming screen sends them");
  assert.deepEqual(r.objects, [[r.s, "102"]], "case, marks and punctuation aside; \"(Remastered)\" before it is another album");
  assert.deepEqual(r.whileHeld, [true], "read while the search is held");
});

test("a composer's top hit (a classical box's disc) still has its Albums list; a top album comes before it", async () => {
  const r = rig({ composer: true });
  assert.deepEqual(await r.disc.read("Get Your Wings", "Aerosmith"), { read: true, review: tivo });
  assert.deepEqual(r.objects, [[r.s, "102"]]);
  const t = rig({ top: [201, "Get Your Wings", "Aerosmith"] });
  await t.disc.read("Get Your Wings", "Aerosmith");
  assert.deepEqual(t.objects, [[t.s, "201"]], "the top album first");
});

test("the library's album when it has one: its review or none, and no search", async () => {
  const lib = { read: true, review: { text: "The library's.", source: "TiVo", author: null } };
  const r = rig({ lib });
  assert.deepEqual(await r.disc.read("Get Your Wings", "Aerosmith"), lib);
  assert.deepEqual(r.searched, []);
  const none = rig({ lib: { read: true, review: null } });
  assert.deepEqual(await none.disc.read("Get Your Wings", "Aerosmith"), { read: true, review: null }, "the album found has none: none (the box's then)");
  assert.deepEqual(none.searched, []);
});

test("not readable now (off, not connected, not read yet): as review.js says, and no search", async () => {
  for (const lib of [{ read: false, why: "Native mode is off." }, { read: false, wait: true, why: "Native mode isn't connected to your server right now." }]) {
    const r = rig({ lib });
    assert.deepEqual(await r.disc.read("Get Your Wings", "Aerosmith"), lib);
    assert.deepEqual(r.searched, []);
  }
});

test("no album of the disc's title and artist: none, kept; the next open asks nothing", async () => {
  const r = rig({ rows: [[101, "Get Your Wings (Remastered)", "Aerosmith"], [102, "Get Your Wings", "Aerosmith Tribute Band"]] });
  assert.deepEqual(await r.disc.read("Get Your Wings", "Aerosmith"), { read: true, review: null });
  assert.deepEqual(r.objects, [], "no nearest match taken");
  assert.match(r.lines.join("\n"), /no album "Get Your Wings" by Aerosmith/);
  assert.deepEqual(await r.disc.read("Get Your Wings", "Aerosmith"), { read: true, review: null });
  assert.equal(r.searched.length, 1, "kept per connection");
  const found = rig();
  await found.disc.read("Get Your Wings", "Aerosmith");
  await found.disc.read("get your wings", "AEROSMITH");
  assert.equal(found.objects.length, 1, "a review found is kept too, by the disc's key");
});

test("a search not sent, a connection changed, a read refused: said, not kept, asked again", async () => {
  const no = rig({ notSent: "Your server was busy (a library read) for longer than a search waits." });
  assert.deepEqual(await no.disc.read("Get Your Wings", "Aerosmith"), { read: false, why: "Your server was busy (a library read) for longer than a search waits." });
  await no.disc.read("Get Your Wings", "Aerosmith");
  assert.equal(no.searched.length, 2, "not kept");
  const swapped = rig({ swapInSearch: true });
  assert.deepEqual(await swapped.disc.read("Get Your Wings", "Aerosmith"), { read: false, wait: true, why: "The connection to your server changed." });
  assert.deepEqual(swapped.objects, []);
  const refused = rig({ found: { read: false, why: "Your server refused the review's read: InvalidArgument" } });
  assert.equal((await refused.disc.read("Get Your Wings", "Aerosmith")).read, false);
  await refused.disc.read("Get Your Wings", "Aerosmith");
  assert.equal(refused.objects.length, 2, "asked again");
  const off = rig({ noLink: true });
  assert.equal((await off.disc.read("Get Your Wings", "Aerosmith")).wait, true, "no connection to search on");
  assert.deepEqual(off.searched, []);
});

test("the search's albums not all come within the wait: for now, not kept, nothing read", async () => {
  const r = rig({ refs: [ref(99999)] });
  const t0 = Date.now();
  assert.deepEqual(await r.disc.read("Get Your Wings", "Aerosmith"), { read: false, wait: true, why: "The search's albums didn't all come within the wait." });
  assert.ok(Date.now() - t0 >= 50, "waited for them");
  assert.deepEqual(r.objects, []);
  await r.disc.read("Get Your Wings", "Aerosmith");
  assert.equal(r.searched.length, 2, "asked again");
});

test("two opens at once share one search and one read", async () => {
  let open;
  const r = rig({ hold: new Promise((res) => { open = res; }) });
  const both = Promise.all([r.disc.read("Get Your Wings", "Aerosmith"), r.disc.read("Get Your Wings", "Aerosmith")]);
  await new Promise((res) => { setTimeout(res, 20); });
  open();
  const [a, b] = await both;
  assert.deepEqual(a, b);
  assert.equal(r.searched.length, 1);
  assert.equal(r.objects.length, 1);
});

test("matchIn: in the search's order, waiting on one before it that hasn't come; one held by value or empty passed over", () => {
  const g = new ObjectGraph();
  const refs = albums(g, [[101, "Rocks", "Aerosmith"], [102, "Rocks", "Aerosmith"]]);
  assert.equal(matchIn(g, refs, keyOf("Rocks", "Aerosmith"), keyOf), "101", "the first");
  g.objects.get("101").loaded = false;
  assert.equal(matchIn(g, refs, keyOf("Rocks", "Aerosmith"), keyOf), undefined, "not the second while the first hasn't come");
  put(g, 900, "DataList", { $items: [], $count: 0 });
  put(g, 901, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(900) });
  put(g, 910, "DataList", { $items: [{ [k("AlbumLite", "Title")]: "Rocks" }], $count: 1 });
  put(g, 911, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(910) });
  assert.equal(matchIn(g, [ref(901), ref(911), refs[1]], keyOf("Rocks", "Aerosmith"), keyOf), "102", "none, and one by value, passed over");
  assert.equal(matchIn(g, [ref(901)], keyOf("Rocks", "Aerosmith"), keyOf), null);
  assert.equal(matchIn(g, [ref(12345)], keyOf("Rocks", "Aerosmith"), keyOf), undefined, "versions not come yet");
});

test("albumsIn: the top albums, then the Albums list; undefined while the list hasn't all come", () => {
  const g = new ObjectGraph();
  const r = (fields) => Object.fromEntries(Object.entries(fields).map(([m, v]) => [k("UnifiedSearchResults", m), v]));
  put(g, 50, "DataList", { $items: [ref(1), ref(2)], $count: 2 });
  assert.deepEqual(albumsIn(g, r({ TopAlbum: ref(7), TopLibraryAlbum: ref(8), TopPerformer: ref(9), Albums: ref(50) })), [ref(7), ref(8), ref(1), ref(2)]);
  assert.deepEqual(albumsIn(g, r({ TopAlbum: null, TopComposer: ref(9), Albums: ref(50) })), [ref(1), ref(2)], "another top hit is no album");
  assert.deepEqual(albumsIn(g, r({ Albums: null })), [], "none");
  assert.equal(albumsIn(g, r({ Albums: ref(51) })), undefined, "not come");
  put(g, 52, "DataList", { $items: [ref(1)], $count: 2 });
  assert.equal(albumsIn(g, r({ Albums: ref(52) })), undefined, "more to come");
});
