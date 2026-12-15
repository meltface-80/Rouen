"use strict";
// ---------------------------------------------------------------------------
// Genres and tags from the server's own albums (lib/library-genres.js, dev/design/native-remote.md §19.9, 2.0.10-t10):
// the filter sheet's lists, Home's genre buttons and the walls they open, from the album index with no call to Roon. An
// album is in a genre when one of its genres is that genre or under it (the server's LibraryAlbumMatcher:
// album.Genres.WithAncestry()), in a tag when its own tags name it; not read, each answers null (the official way).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createLibraryGenres, albumsLine } = require("../../lib/library-genres");
const { tagsOf } = require("../../lib/roon-direct/album-facts");

// Roon's tree, as genreParentOf answers it: undefined for a genre whose parent isn't known.
const TREE = { "heavy metal": "Pop/Rock", "alternative/indie rock": "Pop/Rock", "indie pop": "Alternative/Indie Rock",
  "contemporary pop/rock": "Pop/Rock", "pop/rock": null, "jazz": null, "bebop": "Jazz", "hard bop": "Bebop", "folk": null };
const parentOf = (/** @type {string} */ n) => /** @type {any} */ (TREE)[n.toLowerCase()];

/** A record of the index carrying its server album (library.js nativeView), not enumerable. */
function rec(offset, roon, year = null) {
  const r = { offset, title: "A" + offset, subtitle: "B", year };
  if (roon) Object.defineProperty(r, "roon", { value: roon, enumerable: false });
  return r;
}
function lib(albums) {
  return createLibraryGenres({ albums: () => albums, parentOf, yearOf: (al) => al.year });
}

const LIBRARY = [
  rec(0, { genres: ["Heavy Metal"], tags: ["Vinyl"] }, 1971),
  rec(1, { genres: ["Indie Pop"], tags: [] }, 1995),
  rec(2, { genres: ["Hard Bop", "Jazz"], tags: ["vinyl", "Live"] }, 1957),
  rec(3, { genres: ["Contemporary Pop/Rock", "Pop/Rock"] }, 1999),
  rec(4, { genres: [] }, 2001),
  rec(5, { genres: null }),   // its genres didn't come
];

test("a genre holds the albums of every genre under it, as the server's own filter has it; the list is the top", () => {
  const g = lib(LIBRARY);
  assert.deepEqual(g.genres(), [{ title: "Pop/Rock", subtitle: "3 Albums" }, { title: "Jazz", subtitle: "1 Album" }]);
  assert.deepEqual(g.genresOf(LIBRARY[1]), ["Indie Pop", "Alternative/Indie Rock", "Pop/Rock"]);
  assert.deepEqual(g.topOf(LIBRARY[2]), ["Jazz"], "the top-level genres it is in, once each");
  assert.deepEqual(g.topOf(LIBRARY[4]), [], "read, and none");
  assert.equal(g.topOf(LIBRARY[5]), null, "not read: the harvest's answer stands");
  assert.deepEqual(g.pool({ type: "genre", value: "pop/rock" }).map((a) => a.offset), [0, 1, 3]);
  assert.deepEqual(g.pool({ type: "genre", value: "Bebop" }).map((a) => a.offset), [2], "a sub-genre holds what is under it");
  assert.deepEqual(g.pool({ type: "genre", value: "Heavy Metal", parent: "Pop/Rock" }).map((a) => a.offset), [0],
    "Home's sub-genre, by its name");
  assert.deepEqual(g.pool({ type: "genre", value: "Polka" }), []);
});

test("a genre whose parent isn't known is taken as one at the top; a loop in the tree ends", () => {
  const g = createLibraryGenres({ albums: () => [rec(0, { genres: ["Mystery"] }), rec(1, { genres: ["Loop A"] })],
    parentOf: (n) => ({ "loop a": "Loop B", "loop b": "Loop A" })[n.toLowerCase()], yearOf: () => null });
  assert.deepEqual(g.genres().map((x) => x.title).sort(), []
    .concat(["Mystery"]).sort(), "Loop A and B each have a parent: neither is at the top");
  assert.deepEqual(g.genresOf(rec(9, { genres: ["Loop A"] })), ["Loop A", "Loop B"]);
});

test("Home's buttons: Pop/Rock's own sub-genres, counted with what is under them, sorted into Pop and Rock/Metal", () => {
  const g = lib(LIBRARY);
  assert.deepEqual(g.groups(), { parent: "Pop/Rock",
    pop: [{ title: "Contemporary Pop/Rock", count: 1 }], rockmetal: [{ title: "Heavy Metal", count: 1 }, { title: "Alternative/Indie Rock", count: 1 }] });
  assert.deepEqual(lib([rec(0, { genres: ["Jazz"] })]).groups(), { parent: null, pop: [], rockmetal: [] });
});

test("tags: each album's own, any case, by name; a wall of one", () => {
  const g = lib(LIBRARY);
  assert.deepEqual(g.tags(), [{ title: "Live", subtitle: "1 Album" }, { title: "Vinyl", subtitle: "2 Albums" }]);
  assert.deepEqual(g.pool({ type: "tag", value: "VINYL" }).map((a) => a.offset), [0, 2]);
  assert.deepEqual(g.pool({ type: "tag", value: "Nope" }), []);
});

test("not read: null for each, so the official browse stays the way", () => {
  const official = [rec(0, null), rec(1, null)];
  for (const g of [lib(official), lib([rec(0, { genres: null, tags: null })])]) {
    assert.equal(g.genresRead(), false);
    assert.equal(g.tagsRead(), false);
    assert.equal(g.genres(), null);
    assert.equal(g.groups(), null);
    assert.equal(g.tags(), null);
    assert.equal(g.pool({ type: "genre", value: "Jazz" }), null);
    assert.equal(g.pool({ type: "tag", value: "Vinyl" }), null);
  }
  assert.equal(lib([rec(0, { genres: ["Jazz"] })]).tagsRead(), false, "genres read, tags not: each on its own");
  assert.equal(lib([rec(0, { genres: ["Jazz"] })]).pool({ type: "tag", value: "x" }), null);
});

test("the whole library and a decade from the index; a label always Roon's list; nothing yet, Roon's list", () => {
  const g = lib(LIBRARY);
  assert.equal(g.pool(null), LIBRARY);
  assert.equal(lib([]).pool(null), null, "the index still empty: Roon's own list");
  assert.deepEqual(g.pool({ type: "decade", value: "1990s" }).map((a) => a.offset), [1, 3]);
  assert.deepEqual(g.pool({ type: "decade", value: "x" }), []);
  assert.deepEqual(lib([]).pool({ type: "decade", value: "1990s" }), [], "a decade has no list of Roon's");
  assert.equal(g.pool({ type: "label", value: "Blue Note" }), null);
});

test("the official list's line: one Album, more Albums", () => {
  assert.deepEqual([albumsLine(1), albumsLine(0), albumsLine(12)], ["1 Album", "0 Albums", "12 Albums"]);
});

// album-facts.js tagsOf: an album's Tags, a DataList of TagLites by reference, read as the library read reads it.
const T = "Sooloos.Broker.Api.TagLite";
const TAGS = `Sooloos.Broker.Api.DataList<${T}> Sooloos.Broker.Api.AlbumLite::Tags`;
const TNAME = `System.String ${T}::Name`;
function graphOf(objs) {
  const g = new Map();
  for (const [id, o] of Object.entries(objs)) g.set(BigInt(id), { loaded: o.$loaded !== false, typeName: o.$typeName || T, fields: o });
  return g;
}
const ref = (id) => ({ $ref: id });

test("an album's tags by name; its list not come: null; a list read once is known again after it is let go", () => {
  const graph = graphOf({ 1: { [TNAME]: "Vinyl" }, 2: { [TNAME]: " Live " }, 9: { $typeName: `Sooloos.Broker.Api.DataList<${T}>`, $items: [ref(1), ref(2), ref(1)] } });
  const album = { fields: { [TAGS]: ref(9) } };
  assert.deepEqual(tagsOf(graph, album), ["Vinyl", "Live"]);
  graph.delete(9n);
  assert.deepEqual(tagsOf(graph, album), ["Vinyl", "Live"], "known by the list's id");
  assert.equal(tagsOf(graph, { fields: {} }), null, "no Tags member: not read");
  assert.equal(tagsOf(graphOf({}), { fields: { [TAGS]: ref(7) } }), null, "the list not come");
  assert.deepEqual(tagsOf(graph, { fields: { [TAGS]: ["Hi-Res"] } }), ["Hi-Res"], "a list inline");
});

test("a TagLite not come yet: the album's tags not read, and not kept as read short (the review)", () => {
  const graph = graphOf({ 1: { [TNAME]: "Vinyl" }, 8: { $typeName: `Sooloos.Broker.Api.DataList<${T}>`, $items: [ref(1), ref(2)] } });
  const album = { fields: { [TAGS]: ref(8) } };
  assert.equal(tagsOf(graph, album), null);
  graph.set(2n, { loaded: true, typeName: T, fields: { [TNAME]: "Live" } });
  assert.deepEqual(tagsOf(graph, album), ["Vinyl", "Live"], "read whole once it has come");
});
