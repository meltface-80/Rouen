"use strict";
// ---------------------------------------------------------------------------
// 2.1.4-t3: where an album is in the music folder (lib/labels/local-dirs.js's dirOf): the walk's record, and while a
// walk runs, the folders it has found so far (dev/design/music-folder.md). A first walk of a network share took 1 h 46 min
// (a Windows log, 2026-12-17), and until it ended no album had a folder: the album page's Extra, the credits' tags and
// the phone's downloads had nothing to read, for the albums already walked too. And the /api/album/files route says how
// far a first walk has got when it finds no folder (album-extra.md §4).
// keyOf, which moved out of index.js unchanged as wfAlbumKey, is test/unit/wfalbumkey.test.js's.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadIndexFunctions } = require("../lib/extract");
const { createLocalDirs } = require("../../lib/labels/local-dirs");
const { mountAlbumFiles } = require("../../lib/routes/album-files");

const K = loadIndexFunctions(["albumKeys", "albumKey", "albumTitleVariants", "canonText", "canonArtist", "normalize"], {});

/** The lookup over a record and a running walk's folders (null: no walk running). */
function lookup(/** @type {Array<[string, string]>} */ record, /** @type {Array<[string, string]> | null} */ walking) {
  const dirs = new Map(record), soFar = walking && new Map(walking);
  return createLocalDirs({ dirs: () => dirs, albumKeys: K.albumKeys, canonArtist: K.canonArtist, AK: require("../../lib/albumkeys"),
    soFar: (keys) => { if (!soFar) return null; for (const k of keys) if (soFar.has(k)) return /** @type {string} */ (soFar.get(k)); return null; } });
}

test("THE ONE: an album a running walk has found has its folder before the walk ends", () => {
  const ld = lookup([], [[K.albumKey("Sonny Clark Trio", "Sonny Clark"), "\\\\NAS\\Music\\Sonny Clark\\Trio"]]);
  assert.equal(ld.dirOf("Sonny Clark Trio", "Sonny Clark"), "\\\\NAS\\Music\\Sonny Clark\\Trio");
  assert.equal(ld.dirOf("Cool Struttin'", "Sonny Clark"), null, "an album the walk hasn't reached has none yet");
  assert.equal(lookup([], null).dirOf("Sonny Clark Trio", "Sonny Clark"), null, "no record and no walk: none");
});

test("the record answers first; a running walk only for an album the record hasn't", () => {
  const k = K.albumKey("Hounds of Love", "Kate Bush");
  const ld = lookup([[k, "/music/Kate Bush/Hounds of Love"]], [[k, "/music/moved/Hounds of Love"],
    [K.albumKey("Aerial", "Kate Bush"), "/music/Kate Bush/Aerial"]]);
  assert.equal(ld.dirOf("Hounds of Love", "Kate Bush"), "/music/Kate Bush/Hounds of Love", "the record's, not the walk's");
  assert.equal(ld.dirOf("Aerial", "Kate Bush"), "/music/Kate Bush/Aerial", "a new album, found by the walk under way");
});

test("never by the title alone from a walk under way: one folder of a title so far may not be the only one", () => {
  // With no artist, the record's title-only rung answers when the title is ONE folder's; until the walk ends that can't
  // be known. Its folders are found by the album's own keys only.
  const ld = lookup([], [[K.albumKey("Greatest Hits", "Queen"), "/music/Queen/Greatest Hits"]]);
  assert.equal(ld.dirOf("Greatest Hits", ""), null);
  const whole = lookup([[K.albumKey("Greatest Hits", "Queen"), "/music/Queen/Greatest Hits"]], null);
  assert.equal(whole.dirOf("Greatest Hits", ""), "/music/Queen/Greatest Hits", "the record's own title-only rung is kept");
});

/** GET /api/album/files on a stand-in app, the album found at dir for "Album" only. */
async function files(/** @type {string | null} */ dir, /** @type {any} */ reading) {
  /** @type {Record<string, Function>} */
  const routes = {};
  mountAlbumFiles({ get: (/** @type {string} */ p, /** @type {Function} */ fn) => { routes[p] = fn; } },
    { dirOf: (t) => (t === "Album" ? dir : null), root: "/music", thumbsDir: "/nowhere/album-thumbs", ffmpeg: () => "ffmpeg",
      cache: /** @type {any} */ ({ itemsOf: async () => [], coversOf: async () => ({}), rootOf: async (/** @type {string} */ d) => d }),
      reading: reading === undefined ? undefined : () => reading });
  /** @type {any} */
  let out = null;
  const res = { set() { return res; }, json(/** @type {any} */ j) { out = j; return res; } };
  await routes["/api/album/files"]({ query: { title: "Other", artist: "Artist" } }, res);
  const other = out;
  await routes["/api/album/files"]({ query: { title: "Album", artist: "Artist" } }, res);
  return { other, album: out };
}

test("GET /api/album/files: not found while a first walk reads the music folder says how far it has got", async () => {
  const walking = await files("/music/Artist/Album", { folders: 1200, of: 63461 });
  assert.deepEqual(walking.other, { items: [], reading: { folders: 1200, of: 63461 } }, "an album not found yet: none yet, and why");
  assert.deepEqual(walking.album, { items: [] }, "an album found, with nothing in its folder, has none: no reading");
  assert.deepEqual((await files(null, null)).other, { items: [] }, "no first walk running: none");
  assert.deepEqual((await files(null, undefined)).other, { items: [] }, "a route mounted without it: none");
});
