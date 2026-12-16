"use strict";
// ---------------------------------------------------------------------------
// #683, 2.1.1-t20: the Library Focus's Tag facet, from each album's own Roon tags (dev/design/shelf-focus.md §4.4).
//
// Run on the shipping table: libFacetDefs, libraryView, countWithAny and the saved-playlist checks are extracted from
// index.js, the vocabulary is lib/library-focus.js and the counts are lib/routes/library-facets.js's, so the chip's
// count and the wall it opens are the same code the server runs. What can go wrong, silently:
//   1. the sheet says "Late night (2)" and the wall shows another number;
//   2. a tag kept from when tags were read stops filtering (a wall wider than chosen), or filters from a sheet with no
//      Tag section to clear it from;
//   3. a Dynamic Playlist filtering by tag plays every album, or nothing with no reason, once none is read;
//   4. moved to Roon, the playlist loses its tag filter.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadIndexFunctions } = require("../lib/extract");
const FOCUS = require("../../lib/library-focus");
const { facetValuesOf } = require("../../lib/routes/library-facets");
const { mapFocus } = require("../../lib/roon-direct/focus-map");

/** An index record with only what the facets read; `tags` as native mode reads them (undefined: not read). */
function rec(offset, title, artist, tags) {
  const nTitle = title.toLowerCase(), nArtist = artist.toLowerCase();
  return { offset, title, subtitle: artist, nTitle, nArtist, sortTitle: nTitle.replace(/^(the|a|an) /, ""),
    image_key: "k" + offset, srcKeys: [nTitle + "||" + nArtist], ...(tags === undefined ? {} : { roon: { tags } }) };
}

const TAGGED = [
  rec(0, "Kind of Blue", "Miles Davis", ["Late night", "Jazz club"]),
  rec(1, "The Wall", "Pink Floyd", ["Late night"]),
  rec(2, "Goo", "Sonic Youth", []),           // read: no tag
  rec(3, "1999", "Prince", undefined),        // not read (native mode didn't reach it)
];
const UNTAGGED = [rec(0, "Kind of Blue", "Miles Davis", []), rec(1, "The Wall", "Pink Floyd", null), rec(2, "Goo", "Sonic Youth")];

function build(albums, built = true) {
  const albumIndex = { albums: albums.slice(), builtAt: built ? 1 : 0, count: built ? albums.length : 0 };
  return loadIndexFunctions(
    ["libraryView", "artistSortName", "libraryPrefix", "libraryPrefixMax", "albumMatchesPrefix", "normalize", "libFacetDefs",
     "albumGenresOf", "albumGenresBest", "albumFileFactsOf", "albumYearOf", "albumYearKey", "albumDateOf", "albumAddedOf",
     "countWithAny", "smartPlaylistAlbums", "smartOrderDefault", "smartOrders", "smartPlaylistUnavailable", "isIndexBuilt",
     "albumFileFacts", "albumKeys", "albumTitleVariants", "canonText", "canonArtist", "albumKey", "setAlbumFileFacts",
     "formatSourceRank", "qobuzQualityOf", "tidalQualityOf", "addHarvestedQuality"],
    { ...FOCUS, ...require("../../lib/album-quality"), seededRank: require("../../lib/seeded-draw").seededRank,
      formatFacetDefs: require("../../lib/album-format-facets").formatFacetDefs, roonDirect: { formatSets: null },
      libraryGenres: { topOf: () => null }, albumIndex, albumYearCache: new Map(), albumGenreCache: new Map(),
      albumFileCache: new Map(), albumDateCache: new Map(), albumSeenCache: new Map(), albumReleaseOf: () => null,
      TYPE_NAMES: require("../../lib/release-facts").TYPE_NAMES, stmtInsertFileFacts: null, DEBUG: false, labelsEnabled: true,
      libraryMetaVersion: 0, libraryDateVersion: 0, playsVersion: 0, libraryViewCache: new Map(), LIBRARY_VIEW_CACHE_MAX: 8,
      LIB_SORTS: new Set(["album", "artist", "year", "added", "plays", "lastplayed", "random"]), albumSource: () => null,
      resolveAlbumLabelName: () => null, listenKey: (al) => String(al.title || "").toLowerCase(),
      playedAlbumKeysSince: () => new Set(), playedAlbumKeySet: () => new Set(),
      playStats: () => ({ count: new Map(), last: new Map() }), profiles: { viewer: () => null, viewerKey: () => "*" } });
}

const titles = (list) => list.map((a) => a.title).sort();
const tagFacet = (F, albums) => facetValuesOf(F.libFacetDefs(), albums, { chipMax: 40, addedOrder: [] }).find((f) => f.id === "tag");

test("#683 THE one: the Library Focus offers each album's Roon tags, counted as the wall then filters them", async (t) => {
  const F = build(TAGGED);

  await t.test("a Tag facet, after Genre, its chips commonest first with their counts", () => {
    const ids = F.libFacetDefs().map((d) => d.id);
    assert.equal(ids[ids.indexOf("genre") + 1], "tag", "no Tag facet, or not beside Genre");
    assert.deepEqual(tagFacet(F, TAGGED), { id: "tag", label: "Tag", total_values: 2,
      values: [{ value: "Late night", label: "Late night", count: 2 }, { value: "Jazz club", label: "Jazz club", count: 1 }] });
  });

  await t.test("each chip opens exactly the albums its count promised", () => {
    for (const v of tagFacet(F, TAGGED).values) {
      assert.equal(F.libraryView({ tag: [v.value] }).length, v.count, `"${v.value}": the sheet and the wall disagree`);
    }
    assert.deepEqual(titles(F.libraryView({ tag: ["Late night"] })), ["Kind of Blue", "The Wall"]);
  });

  await t.test("tap again to exclude, as every facet: untagged and unread albums pass an exclude", () => {
    assert.deepEqual(titles(F.libraryView({ tag: ["!Late night"] })), ["1999", "Goo"]);
    assert.deepEqual(titles(F.libraryView({ tag: ["Late night", "!Jazz club"] })), ["The Wall"]);
  });

  await t.test("with another facet, AND; within the Tag facet, OR", () => {
    assert.deepEqual(titles(F.libraryView({ tag: ["Jazz club", "Late night"] })), ["Kind of Blue", "The Wall"]);
    assert.deepEqual(titles(F.libraryView({ tag: ["Late night"], letter: ["W"] })), ["The Wall"]);
  });

  await t.test("its coverage counts albums, not tags", () => {
    assert.equal(F.countWithAny(F.libFacetDefs(), "tag"), 2);
  });
});

test("#683: no album tagged, a tag kept from before still filters, and the sheet is sent its facet to clear it from", () => {
  const F = build(UNTAGGED);
  assert.deepEqual(tagFacet(F, UNTAGGED), { id: "tag", label: "Tag", total_values: 0, values: [] },
    "the facet was left out, so a kept tag would filter from a sheet with no Tag section");
  assert.equal(F.libraryView({ tag: ["Late night"] }).length, 0, "a kept tag stopped filtering: the wall is wider than chosen");
  assert.equal(F.libraryView({ tag: ["!Late night"] }).length, UNTAGGED.length, "excluding a tag nothing has excludes nothing");
  // Any other facet with no values is still left out: the sheet never offers one that would return nothing.
  assert.ok(!facetValuesOf(F.libFacetDefs(), UNTAGGED, { chipMax: 40, addedOrder: [] }).some((f) => f.id === "decade"));
});

test("#683: an album's tags are its own Roon tags, each once", () => {
  assert.deepEqual(FOCUS.tagsOf({ roon: { tags: [" Late night ", "Late night", "", 7, null, "Jazz club"] } }), ["Late night", "Jazz club"]);
  for (const al of [null, {}, { roon: null }, { roon: {} }, { roon: { tags: null } }, { roon: { tags: "Late night" } }]) {
    assert.deepEqual(FOCUS.tagsOf(al), [], JSON.stringify(al));
  }
});

test("#683: a Dynamic Playlist filtering by tag", async (t) => {
  const sp = { id: "sp1", name: "Late", view: { tag: ["Late night"] }, limit: 100 };

  await t.test("plays its tag's albums while they are read", () => {
    const F = build(TAGGED);
    assert.equal(F.smartPlaylistUnavailable(sp), null);
    assert.deepEqual(titles(F.smartPlaylistAlbums(sp)), ["Kind of Blue", "The Wall"]);
  });

  await t.test("THE one: with no tag read it says so and plays nothing, never every album", () => {
    const F = build(UNTAGGED);
    assert.match(String(F.smartPlaylistUnavailable(sp)), /filters by tag/);
    assert.match(String(F.smartPlaylistUnavailable(sp)), /native mode/);
    assert.deepEqual(F.smartPlaylistAlbums(sp), [], "the playlist played the whole library");
  });

  await t.test("before the index is built it isn't called unavailable, and plays nothing wider", () => {
    const F = build(UNTAGGED, false);
    assert.equal(F.smartPlaylistUnavailable(sp), null, "unavailable said while the library was still being read");
    assert.deepEqual(F.smartPlaylistAlbums(sp), []);
  });

  await t.test("both routes ask once the index is built, so a playlist opened at startup still says why", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../../index.js"), "utf8");
    for (const r of ['app.get("/api/smart-playlist", ', 'app.get("/api/smart-playlist/albums", ']) {
      const at = src.indexOf(r), body = src.slice(at, src.indexOf("\n});", at));
      const built = body.indexOf("if (!isIndexBuilt()) return res.status(503)"), asked = body.indexOf("smartPlaylistUnavailable(sp)");
      assert.ok(at >= 0 && built >= 0 && asked > built, r + ": asked before the index is built, when no album has a tag yet");
      assert.equal(body.split("smartPlaylistUnavailable(sp)").length, 2, r + ": asked once");
    }
  });

  await t.test("one with no tag filter, or only excluding tags, is never stopped for tags", () => {
    const F = build(UNTAGGED);
    assert.equal(F.smartPlaylistUnavailable({ view: { genre: ["Jazz"], tag: [] } }), null);
    assert.equal(F.smartPlaylistUnavailable({ view: { tag: ["!Late night"] } }), null, "excluding a tag nothing has plays all");
  });

  await t.test("moved to Roon, the tag filter stops it, named, rather than being dropped", () => {
    const m = /** @type {any} */ (mapFocus({ name: "Late", view: { tag: ["Late night"] }, limit: 100 }, 2, null));
    assert.ok(m.why, "the move went ahead without the tag filter");
    assert.ok(m.why.includes("its Tag filter (Rouen doesn't write tags into Roon's Focus yet)"), JSON.stringify(m.why));
  });
});

test("#683: /api/library/facets lists the Tag facet and says how many albums have a tag", async () => {
  const { mountLibraryFacets } = require("../../lib/routes/library-facets");
  const F = build(TAGGED);
  /** @type {Record<string, Function>} */
  const routes = {};
  mountLibraryFacets({ get: (path, h) => { routes[path] = h; } }, { ready: () => true, ensureIndex: async () => {},
    albums: () => TAGGED, defs: () => F.libFacetDefs(), chipMax: () => 40, addedOrder: () => [], countWithAny: F.countWithAny,
    withAdded: () => 0, sourcesDerived: () => false, sourcesWhy: () => "", played: () => [], hasPlays: () => false, formatSets: () => null });
  let body = null;
  await routes["/api/library/facets"]({}, { json: (b) => { body = b; }, status: () => ({ json: (b) => { body = b; } }) });
  assert.ok(body && body.facets.some((f) => f.id === "tag"), JSON.stringify(body));
  assert.equal(body.coverage.tag, 2, "the sheet can't say how many albums have a tag");
});
