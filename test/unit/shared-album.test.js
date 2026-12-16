"use strict";
// ---------------------------------------------------------------------------
// lib/shared-album.js (2.1.1-t18): the share card's genres for an album the library holds twice (#680).
//
// The owner's report: the share card for Gillian Welch's "Revival" had no genres, Nils Frahm's had. "Revival" was in
// the library twice (a local copy and a Qobuz copy Roon had not grouped), and neither copy's card showed any. The card
// asked find() for the album, find() never guesses, and two copies were two candidates, so it declined and the card
// asked for the genres of no album. Two copies of ONE record — the same title, the same whole credit — are not a
// guess. Two records that only share a title and an artist still are.
//
// The rungs run on the SHIPPING helpers from index.js (test/lib/shared-album-load.js), never stubs.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadWithSharedAlbum } = require("../lib/shared-album-load");

/**
 * A library of `albums` ({ title, subtitle, roon?, api? }): srcKeys from the shipping albumKeys, the ambiguous
 * identities derived as rebuildAmbiguousAlbumKeys derives them, and `api` as the official API's genres.
 * @param {any[]} albums
 */
function library(albums) {
  const list = albums.map((a, i) => Object.assign({ offset: i, image_key: "img" + i }, a));
  const ambiguous = new Set();
  const F = loadWithSharedAlbum(
    ["libraryLookup", "albumTitleVariants", "albumKeys", "albumKey", "creditHasArtist", "canonText", "canonArtist",
     "normalize", "namesEqualLoose"],
    {
      albumIndex: { albums: list, builtAt: 1 },
      ambiguousAlbumKeys: ambiguous,
      _libLookup: { builtAt: -1, byKey: null, byTitle: null, byAkey: null, canon: null },
      applyCreditIdentities: () => {},
      canonArtistOf: null,
      splitCreditIntoArtists: (s) => [String(s || "")],
      // Shape-faithful, as import-tracks.test.js's: { c, first, names }, the credit split on "," "and" "&".
      creditIdentities: (s) => {
        const c = String(s || "").toLowerCase().replace(/[^a-z0-9&,]+/g, " ").replace(/\s+/g, " ").trim();
        const names = c ? c.split(/\s*(?:,| and | & )\s*/).map((n) => n.replace(/[&,]/g, "").trim()).filter(Boolean) : [];
        const whole = c.replace(/[&,]/g, " ").replace(/\s+/g, " ").trim();
        return { c: whole, first: names[0] || whole, names: names.length ? names : (whole ? [whole] : []) };
      },
    },
    (al) => al.api || []);
  for (const al of list) al.srcKeys = F.albumKeys(al.title, al.subtitle);
  const seen = new Map();
  for (const al of list) {
    for (const k of al.srcKeys) {
      const owner = seen.get(k);
      if (owner === undefined) seen.set(k, al.offset);
      else if (owner !== al.offset) ambiguous.add(k);
    }
  }
  return { sa: F.sharedAlbum, list };
}

const LOCAL = { title: "Revival", subtitle: "Gillian Welch", roon: { genres: ["Folk", "Country"] }, api: ["Americana"] };
const QOBUZ = { title: "Revival", subtitle: "Gillian Welch", roon: null, api: ["Americana", "Folk"] };

test("THE one (#680): an album held twice has its genres on the share card", () => {
  const { sa } = library([LOCAL, QOBUZ]);
  assert.equal(sa.find("Revival", "Gillian Welch"), null, "find() still declines: the import must not pick a copy");
  assert.deepEqual(sa.cardGenres("Revival", "Gillian Welch"), ["Folk", "Country"],
    "two copies of one record gave the card no genres");
});

test("Roon's own genres come first, from every copy that has them, each once", () => {
  const other = { title: "Revival", subtitle: "Gillian Welch", roon: { genres: ["Country", "Bluegrass"] } };
  const { sa } = library([LOCAL, other]);
  assert.deepEqual(sa.cardGenres("Revival", "Gillian Welch"), ["Folk", "Country", "Bluegrass"]);
});

test("with no copy's Roon genres, the official API's, each once", () => {
  const { sa } = library([Object.assign({}, LOCAL, { roon: null }), QOBUZ]);
  assert.deepEqual(sa.cardGenres("Revival", "Gillian Welch"), ["Americana", "Folk"]);
});

test("three copies are still one record; another artist's Revival neither stops it nor joins it", () => {
  const { sa } = library([LOCAL, QOBUZ, Object.assign({}, QOBUZ), { title: "Revival", subtitle: "Eminem", roon: { genres: ["Hip-Hop"] } }]);
  assert.deepEqual(sa.cardGenres("Revival", "Gillian Welch"), ["Folk", "Country"]);
  assert.deepEqual(sa.copiesOf("Revival", "Gillian Welch").length, 3);
  assert.deepEqual(sa.cardGenres("Revival", "Eminem"), ["Hip-Hop"], "the one Eminem record is found as before");
});

test("two RECORDS sharing a title and an artist are still a guess: no genres", () => {
  const duo = { title: "Revival", subtitle: "Gillian Welch & David Rawlings", roon: { genres: ["Bluegrass"] } };
  const { sa } = library([LOCAL, duo]);
  assert.equal(sa.find("Revival", "Gillian Welch"), null);
  assert.deepEqual(sa.copiesOf("Revival", "Gillian Welch"), []);
  assert.deepEqual(sa.cardGenres("Revival", "Gillian Welch"), []);
});

test("two compilations sharing a title are not one record by their credit: no genres", () => {
  const a = { title: "Now Hear This", subtitle: "Various Artists", roon: { genres: ["Pop"] } };
  const b = { title: "Now Hear This", subtitle: "Various Artists", roon: { genres: ["Dance"] } };
  const { sa } = library([a, b]);
  assert.deepEqual(sa.copiesOf("Now Hear This", "Various Artists"), []);
  assert.deepEqual(sa.cardGenres("Now Hear This", "Various Artists"), []);
});

test("an edition is another record's name: the one titled precisely is found, and only its genres", () => {
  const deluxe = { title: "Revival (Deluxe)", subtitle: "Gillian Welch", roon: { genres: ["Rock"] } };
  const { sa } = library([LOCAL, deluxe]);
  assert.deepEqual(sa.cardGenres("Revival", "Gillian Welch"), ["Folk", "Country"]);
  assert.deepEqual(sa.copiesOf("Revival", "Gillian Welch"), [], "one album titled precisely is no copies");
  const twice = library([deluxe, Object.assign({}, deluxe)]).sa;
  assert.deepEqual(twice.cardGenres("Revival", "Gillian Welch"), [], "two Deluxe copies are not the record named");
  assert.deepEqual(twice.cardGenres("Revival (Deluxe)", "Gillian Welch"), ["Rock"]);
});

test("one album: Roon's own genres, else the official API's, as before", () => {
  assert.deepEqual(library([LOCAL]).sa.cardGenres("Revival", "Gillian Welch"), ["Folk", "Country"]);
  assert.deepEqual(library([QOBUZ]).sa.cardGenres("Revival", "Gillian Welch"), ["Americana", "Folk"]);
  assert.deepEqual(library([QOBUZ]).sa.cardGenres("Pink Moon", "Nick Drake"), [], "an album not held has none");
  assert.deepEqual(library([LOCAL, QOBUZ]).sa.cardGenres("Revival", ""), [], "no artist: nothing to confirm copies by");
});
