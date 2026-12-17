"use strict";
// ---------------------------------------------------------------------------
// 2.1.3-t3: Favourites in the Library's Focus and as a Home row (dev/design/favourites.md). The owner, 2026-12-16: "I've
// also noticed my favourites carousel no long seems to be showing. Nor is it a focus item." Rouen had neither.
//
// Run on the shipping table: libFacetDefs, libraryView, countWithAny and the saved-playlist checks are extracted from
// index.js, the vocabulary is lib/library-focus.js and the counts are lib/routes/library-facets.js's. What can go wrong:
//   1. the chip says "Favourites (2)" and the wall shows another number;
//   2. a heart set, or another profile's device, is answered from the wall cached before it;
//   3. who acts is asked once per album (the Shelf's 2.0.9-t15 freeze);
//   4. a Dynamic Playlist of favourites plays nothing with no reason, or, moved to Roon, loses its filter;
//   5. Home has no Favourites row, or an install updated gets it somewhere other than after Listen later.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadIndexFunctions } = require("../lib/extract");
const FOCUS = require("../../lib/library-focus");
const { facetValuesOf } = require("../../lib/routes/library-facets");
const { mapFocus } = require("../../lib/roon-direct/focus-map");

/** An index record with only what the facets read; `hearts` as the read holds them per Roon profile (undefined: not read). */
function rec(offset, title, artist, hearts) {
  const nTitle = title.toLowerCase(), nArtist = artist.toLowerCase();
  return { offset, title, subtitle: artist, nTitle, nArtist, sortTitle: nTitle.replace(/^(the|a|an) /, ""),
    image_key: "k" + offset, srcKeys: [nTitle + "||" + nArtist], ...(hearts === undefined ? {} : { roon: { hearts } }) };
}

const LIB = [
  rec(0, "Kind of Blue", "Miles Davis", { p1: true }),
  rec(1, "The Wall", "Pink Floyd", { p1: true, p2: true }),
  rec(2, "Goo", "Sonic Youth", {}),           // read: no heart
  rec(3, "1999", "Prince", undefined),        // not read (native mode didn't reach it)
];
const NONE = [rec(0, "Kind of Blue", "Miles Davis", {}), rec(1, "The Wall", "Pink Floyd")];

/** The native connection's hearts as stage1.js answers them: who acts asked once per heartsFor(), counted. */
function roonDirect() {
  const r = { who: "p1", rev: 0, asked: 0, formatSets: null,
    factsRev: () => r.rev, actingFor: () => r.who,
    heartsFor: () => { r.asked++; const w = r.who; return (/** @type {any} */ roon) => !!(roon.hearts && roon.hearts[w]); } };
  return r;
}

function build(albums, built = true, rd = roonDirect()) {
  const albumIndex = { albums: albums.slice(), builtAt: built ? 1 : 0, count: built ? albums.length : 0 };
  const F = loadIndexFunctions(
    ["libraryView", "artistSortName", "libraryPrefix", "libraryPrefixMax", "albumMatchesPrefix", "normalize", "libFacetDefs",
     "albumGenresOf", "albumGenresBest", "albumFileFactsOf", "albumYearOf", "albumYearKey", "albumDateOf", "albumAddedOf",
     "countWithAny", "smartPlaylistAlbums", "smartOrderDefault", "smartOrders", "smartPlaylistUnavailable", "isIndexBuilt",
     "albumFileFacts", "albumKeys", "albumTitleVariants", "canonText", "canonArtist", "albumKey", "setAlbumFileFacts",
     "formatSourceRank", "qobuzQualityOf", "tidalQualityOf", "addHarvestedQuality"],
    { ...FOCUS, ...require("../../lib/album-quality"), seededRank: require("../../lib/seeded-draw").seededRank,
      formatFacetDefs: require("../../lib/album-format-facets").formatFacetDefs, roonDirect: rd,
      libraryGenres: { topOf: () => null }, albumIndex, albumYearCache: new Map(), albumGenreCache: new Map(),
      albumFileCache: new Map(), albumDateCache: new Map(), albumSeenCache: new Map(), albumReleaseOf: () => null,
      TYPE_NAMES: require("../../lib/release-facts").TYPE_NAMES, stmtInsertFileFacts: null, DEBUG: false, labelsEnabled: true,
      libraryMetaVersion: 0, libraryDateVersion: 0, playsVersion: 0, libraryViewCache: new Map(), LIBRARY_VIEW_CACHE_MAX: 8,
      LIB_SORTS: new Set(["album", "artist", "year", "added", "plays", "lastplayed", "random"]), albumSource: () => null,
      resolveAlbumLabelName: () => null, listenKey: (al) => String(al.title || "").toLowerCase(),
      playedAlbumKeysSince: () => new Set(), playedAlbumKeySet: () => new Set(),
      playStats: () => ({ count: new Map(), last: new Map() }), profiles: { viewer: () => null, viewerKey: () => "*" } });
  return Object.assign(F, { rd });
}

const titles = (list) => list.map((a) => a.title).sort();
const favFacet = (F, albums) => facetValuesOf(F.libFacetDefs(), albums, { chipMax: 40, addedOrder: [] }).find((f) => f.id === "fav");

test("THE one for the owner: the Library Focus offers Favourites, first, counted as the wall then shows", async (t) => {
  const F = build(LIB);

  await t.test("a Favourites facet, first in the sheet, its one chip with its count", () => {
    assert.equal(F.libFacetDefs()[0].id, "fav", "no Favourites facet, or not first");
    assert.deepEqual(favFacet(F, LIB), { id: "fav", label: "Favourites", total_values: 1,
      values: [{ value: "fav", label: "Favourites", count: 2 }] });
  });

  await t.test("the chip opens exactly the albums its count promised", () => {
    assert.deepEqual(titles(F.libraryView({ fav: ["fav"] })), ["Kind of Blue", "The Wall"]);
  });

  await t.test("tap again to exclude: no favourites, the unread album among them", () => {
    assert.deepEqual(titles(F.libraryView({ fav: ["!fav"] })), ["1999", "Goo"]);
  });

  await t.test("with another facet, AND", () => {
    assert.deepEqual(titles(F.libraryView({ fav: ["fav"], letter: ["W"] })), ["The Wall"]);
  });

  await t.test("its coverage is how many albums are favourites", () => {
    assert.equal(F.countWithAny(F.libFacetDefs(), "fav"), 2);
  });
});

test("whose favourites: asked once for a whole answer, and never answered from another's list", async (t) => {
  await t.test("THE one of 2.0.9-t15: who acts is asked once for the whole wall, not once per album", () => {
    const F = build(LIB);
    F.libraryView({ fav: ["fav"] });
    assert.equal(F.rd.asked, 1, "who acts was asked " + F.rd.asked + " times for one wall");
    F.rd.asked = 0;
    favFacet(F, LIB);
    assert.equal(F.rd.asked, 1, "who acts was asked " + F.rd.asked + " times for one count");
  });

  await t.test("a wall without Favourites chosen never asks", () => {
    const F = build(LIB);
    F.libraryView({ letter: ["W"] });
    assert.equal(F.rd.asked, 0);
  });

  await t.test("a heart set since (the count of changes moved) is answered afresh, not from the cached wall", () => {
    const F = build(LIB);
    assert.deepEqual(titles(F.libraryView({ fav: ["fav"] })), ["Kind of Blue", "The Wall"]);
    LIB[2].roon.hearts.p1 = true;
    F.rd.rev++;
    try { assert.deepEqual(titles(F.libraryView({ fav: ["fav"] })), ["Goo", "Kind of Blue", "The Wall"], "the heart set didn't show"); }
    finally { delete LIB[2].roon.hearts.p1; }
  });

  await t.test("another profile's device is answered with its own favourites", () => {
    const F = build(LIB);
    assert.deepEqual(titles(F.libraryView({ fav: ["fav"] })), ["Kind of Blue", "The Wall"]);
    F.rd.who = "p2";
    assert.deepEqual(titles(F.libraryView({ fav: ["fav"] })), ["The Wall"], "p2 was answered with p1's favourites");
  });
});

test("no favourite: the facet is still sent, and a kept choice still filters, to nothing", () => {
  const F = build(NONE);
  assert.deepEqual(favFacet(F, NONE), { id: "fav", label: "Favourites", total_values: 0, values: [] },
    "the facet was left out, so a kept choice would filter from a sheet with no Favourites section");
  assert.equal(F.libraryView({ fav: ["fav"] }).length, 0, "a kept choice stopped filtering: the wall is wider than chosen");
  assert.equal(F.libraryView({ fav: ["!fav"] }).length, NONE.length);
});

test("favFacetDef: an album native mode read, hearted for who acts; the read's own heart where none is asked", () => {
  const def = FOCUS.favFacetDef(() => null);
  assert.deepEqual(def.values({ roon: { favorite: true } }), ["fav"]);
  for (const al of [null, {}, { roon: null }, { roon: {} }, { roon: { favorite: false } }]) assert.deepEqual(def.values(al), [], JSON.stringify(al));
  let asked = 0;
  const own = FOCUS.favFacetDef(() => { asked++; return (r) => r.id === 1; });
  assert.deepEqual([{}, { roon: { id: 1, favorite: false } }, { roon: { id: 2, favorite: true } }].map((al) => own.values(al)), [[], ["fav"], []]);
  assert.equal(asked, 1);
});

test("a Dynamic Playlist of favourites", async (t) => {
  const sp = { id: "sp1", name: "Loved", view: { fav: ["fav"] }, limit: 100 };

  await t.test("plays the favourites of the device playing it", () => {
    const F = build(LIB);
    assert.equal(F.smartPlaylistUnavailable(sp), null);
    assert.deepEqual(titles(F.smartPlaylistAlbums(sp)), ["Kind of Blue", "The Wall"]);
  });

  await t.test("with no favourite it says so and plays nothing, never every album", () => {
    const F = build(NONE);
    assert.match(String(F.smartPlaylistUnavailable(sp)), /filters by favourites/);
    assert.deepEqual(F.smartPlaylistAlbums(sp), [], "the playlist played the whole library");
  });

  await t.test("one only excluding favourites, or before the index is built, is never stopped for them", () => {
    assert.equal(build(NONE).smartPlaylistUnavailable({ view: { fav: ["!fav"] } }), null);
    assert.equal(build(NONE, false).smartPlaylistUnavailable(sp), null);
  });

  await t.test("saved, it keeps its Favourites filter", () => {
    assert.ok(FOCUS.libSavedFacetIds().includes("fav"), "a saved view drops its Favourites filter");
  });

  await t.test("moved to Roon, the Favourites filter stops it, named, rather than being dropped", () => {
    const m = /** @type {any} */ (mapFocus(sp, 2, null));
    assert.ok(m.why, "the move went ahead without the Favourites filter");
    assert.ok(m.why.includes("its Favourites filter (Rouen doesn't write favourites into Roon's Focus yet)"), JSON.stringify(m.why));
  });

  await t.test("its list line reads Favourites, never the facet's value \"fav\"", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../../public/lib-view.js"), "utf8");
    const win = /** @type {any} */ ({});
    require("vm").runInNewContext(src, { window: win });
    const { describeLibView } = win.RouenLibView;
    assert.equal(describeLibView({ fav: ["fav"] }), "Favourites");
    assert.equal(describeLibView({ fav: ["!fav"], decade: ["1970"] }), "not Favourites · 1970s");
  });

  await t.test("chosen with no favourite now, its chip in the Focus sheet reads Favourites, not \"fav\"", () => {
    const src = require("fs").readFileSync(require("path").join(__dirname, "../../public/lib-view.js"), "utf8");
    const win = /** @type {any} */ ({});
    require("vm").runInNewContext(src, { window: win });
    const chips = /** @type {string[]} */ ([]);
    const ui = { section: () => ({ chips, section: {} }), chip: (/** @type {string[]} */ to, /** @type {string} */ text) => to.push(text), note: () => {} };
    const f = { total: 2, facets: [{ id: "fav", label: "Favourites", total_values: 0, values: [] }] };
    win.RouenLibView.facetSections(f, { fav: ["!fav"] }, ui);
    assert.deepEqual(chips, ["Favourites"]);
  });
});

test("the favourites' count of changes is a live revision of its own, moving Home's row", () => {
  const rd = { factsRev: () => 4 };
  const rev = (over) => loadIndexFunctions(["liveRevisions"], Object.assign({
    albumIndex: { builtAt: 1 }, libraryMetaVersion: 0, libraryDateVersion: 0, playsVersion: 0, settingsStore: { version: () => 0 },
    labelsEnabled: false, labelsIndex: { builtAt: 0, map: new Map() }, labelEditsVersion: 0, picksVersion: 0, discoverVersion: 0,
    laterVersion: 0, smartDayKey: () => "d", aotd: { revision: () => "d" }, roonDirect: rd }, over)).liveRevisions();
  assert.equal(rev().hearts, "4", "no `hearts` revision");
  assert.equal(rev({ roonDirect: { factsRev: () => 5 } }).hearts, "5");
});

test("Home: a Favourites row, after Listen later, and an install updated gains it there, switched on", () => {
  const { homeRowIds, repairHomeRows, homeRowUnavailable } = require("../../lib/routes/home-rows");
  const ids = homeRowIds();
  assert.equal(ids.indexOf("favs"), ids.indexOf("later") + 1, "THE one for the owner: no Favourites row on Home");
  const before = ["unplayed", "history", "later", "picks", "discover", "random"].map((id) => ({ id, on: true }));
  const after = repairHomeRows(before);
  assert.deepEqual(after.find((r) => r.id === "favs"), { id: "favs", on: true }, "hidden on an install updated");
  assert.deepEqual(after.map((r) => r.id).slice(0, 6), ["downloads", "unplayed", "history", "later", "favs", "picks"],
    "not after Listen later on an install updated");
  assert.equal(homeRowUnavailable("favs", false, false, false), null, "no feature switch is behind it");
});
