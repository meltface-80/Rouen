"use strict";
// ---------------------------------------------------------------------------
// v1.9.70-t5 (dev/design/shelf-focus.md §2–§3): the Shelf's genres, formats and favourites from Roon itself, with
// native mode's library in force — the owner: "Genres must come from Roon using reverse code". Each album record
// carries its server album (lib/roon-direct/library.js, not enumerable); the Shelf's answer (lib/shelf-routes.js)
// takes the genres from it, sends its format facts and favourite, and says how many albums carried each.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountShelf } = require("../../lib/shelf-routes");
const { nativeView } = require("../../lib/roon-direct/library");
const { adopt } = require("../../lib/roon-direct/album-facts");

const makeRecord = (it, offset) => ({ offset, title: it.title, subtitle: it.subtitle, image_key: it.image_key,
  nTitle: it.title.toLowerCase(), nArtist: it.subtitle.toLowerCase() });
const roon = (title, artist, o = {}) => Object.assign({ oid: "1", title, artist, contentSource: 1, imageKey: null, albumId: "9", favorite: false,
  format: null, genres: null }, o);
const PUB = { albums: [makeRecord({ title: "Paranoid", subtitle: "Black Sabbath", image_key: "p" }, 0)], count: 1 };

test("each native record carries its server album, not enumerable: read live, never saved with the snapshot", () => {
  const a = roon("Paranoid", "Black Sabbath", { genres: ["Rock", "Heavy Metal"], favorite: true });
  const v = nativeView([a], PUB, makeRecord);
  const rec = /** @type {any} */ (v.albums[0]);
  assert.equal(rec.roon, a);
  assert.ok(!Object.keys(rec).includes("roon"));
  assert.ok(!JSON.stringify(rec).includes("Heavy Metal"), "kept out of anything the record is saved as");
});

function shelfWith(records, genresOf, key = () => "k", heartsOf, whose, formatFocus, formatInfo) {
  const routes = new Map();
  mountShelf({ get: (p, h) => routes.set(p, h) }, { publicDir: "/p", canServe: () => true, ensureIndex: async () => {}, isIndexBuilt: () => true,
    stateKey: key, libraryRev: () => "1", libraryView: () => records, genresOf: genresOf || ((al) => al.g || []), firstOf: (al) => al.subtitle.toLowerCase(),
    yearOf: () => null, heartsOf, whose, formatFocus, formatInfo });
  return (query = {}) => new Promise((resolve) => { routes.get("/api/shelf/albums")({ query }, { status() { return this; }, json: resolve }); });
}

test("THE one: Roon's own genres, formats and favourites on the Shelf, with how many albums carried each", async () => {
  const hearted = roon("Paranoid", "Black Sabbath", { genres: ["Rock", "Heavy Metal"], favorite: true,
    format: { file: 1, rate: 96000, bits: 24, channels: 2, mqa: null, lossy: null, streaming: false, mixed: false, text: null } });
  const plain = roon("Blue", "Joni Mitchell", { genres: ["Folk"] });
  const v = nativeView([hearted, plain], { albums: [], count: 1 }, makeRecord);
  let factsRev = 0;   // stage1.js's, in index.js's state key
  const get = shelfWith(v.albums, () => ["From the official API"], () => "k." + factsRev);
  const j = await get();
  assert.deepEqual(j.genres.map((g) => g.name).sort(), ["Folk", "Heavy Metal", "Rock"], "Roon's genres, not the official API's");
  const p = j.albums.find((a) => a.t === "Paranoid"), b = j.albums.find((a) => a.t === "Blue");
  assert.deepEqual([p.fs, p.fv, b.fs, b.fv], [{ f: [1], r: [96000], b: [24], c: ["2.0"] }, 1, null, 0]);
  assert.ok(!("fx" in p), "fx is no longer sent (shelf-focus.md §4.2)");
  assert.deepEqual(j.facts, { native: true, albums: 2, withFormat: 1, withGenres: 2, favourites: 1,
    formats: { from: "album-format", at: null, total: null, facets: [] } });
  // Its format sets (shelf-focus.md §4.2): with no read of Roon's Focus, its AlbumFormat's one value in each.
  assert.deepEqual([p.fs, b.fs], [{ f: [1], r: [96000], b: [24], c: ["2.0"] }, null]);
  // A heart changed where the native list keeps it, and counted (stage1.js): the next answer says so.
  plain.favorite = true;
  factsRev++;
  assert.equal((await get()).albums.find((a) => a.t === "Blue").fv, 1, "never a copy gone stale");
});

// P2 (2.0.7-t4, profiles.md §5): the Shelf's hearts are the asking device's Roon profile's, and the state key holds
// whose they are (index.js), so one device's answer is never another's.
test("P2: the Shelf's favourites are the asking device's Roon profile's, and each profile's answer is kept", async () => {
  const a = roon("Paranoid", "Black Sabbath", { favorite: true, favBy: { cafebabe: true, deadbeef: false } });
  const b = roon("Blue", "Joni Mitchell", { favorite: false, favBy: { cafebabe: false, deadbeef: true } });
  const v = nativeView([a, b], { albums: [], count: 1 }, makeRecord);
  let acting = "deadbeef", rev = 0, built = 0;
  // As index.js wires it: the state key holds factsRev and whose hearts; heartsOf as stage1.js's heartsFor.
  // heartsOf is asked only when an answer is made: how many times one was made.
  const get = shelfWith(v.albums, null, () => "k." + rev + "." + acting,
    () => { built++; const w = acting; return (r) => (w === "cafebabe" ? r.favorite : r.favBy[w] === true); }, () => acting);
  let j = await get();
  assert.deepEqual([j.albums.find((x) => x.t === "Paranoid").fv, j.albums.find((x) => x.t === "Blue").fv], [0, 1],
    "THE one: the chosen profile's hearts shown to a linked device");
  b.favBy.deadbeef = false;
  rev++;   // the heart counted (stage1.js), as factsRev moves
  j = await get();
  assert.equal(j.facts.favourites, 0, "the favourites counted the chosen profile's");
  acting = "cafebabe";
  j = await get();
  assert.deepEqual([j.albums.find((x) => x.t === "Paranoid").fv, j.albums.find((x) => x.t === "Blue").fv, j.facts.favourites], [1, 0, 1]);
  // The review: devices on two profiles, asking in turn, are each answered from their own kept answer.
  const was = built;
  for (const p of ["deadbeef", "cafebabe", "deadbeef", "cafebabe"]) { acting = p; await get(); }
  assert.equal(built, was, "each profile's answer thrown away by the other's");
  // A read that gives another profile's heart moved is a change the screens must hear of (album-facts.js).
  const held = [roon("Blue", "Joni Mitchell", { favBy: { deadbeef: false } })];
  assert.equal(adopt(held, [roon("Blue", "Joni Mitchell", { favBy: { deadbeef: true } })]), true, "another profile's heart not a change");
  assert.equal(adopt(held, [roon("Blue", "Joni Mitchell", { favBy: { deadbeef: true } })]), false);
  assert.equal(held[0].favBy.deadbeef, true);
});

test("the official list's records (native mode off): its own genres, no format or favourite, and said so", async () => {
  const get = shelfWith([{ offset: 1, title: "Blue", subtitle: "Joni Mitchell", image_key: null, g: ["Folk"] }]);
  const j = await get();
  assert.deepEqual([j.genres.map((g) => g.name), j.albums[0].fs, j.albums[0].fv], [["Folk"], null, 0]);
  assert.equal(j.facts.native, false);
});

test("the review: genres sent empty are no genres in the tally; the facts are in the signature, so a page holding the shelf is told they moved", async () => {
  const rec = { offset: 1, title: "Blue", subtitle: "Joni Mitchell", image_key: null, g: [] };
  const native = Object.defineProperty(Object.assign({}, rec), "roon", { value: roon("Blue", "Joni Mitchell", { genres: [] }) });
  const records = [native];
  let key = "k1";
  const get = shelfWith(records, undefined, () => key);
  const j = await get();
  assert.deepEqual([j.facts.native, j.facts.withGenres], [true, 0], "THE one: the page says the server sent no genres");
  records.splice(0, 1, rec); key = "k2";   // native mode off: the same shelf drawn, from the official list
  const k = await get({ sig: j.sig });
  assert.notEqual(k.same, true, "the page is sent the new facts, not told the shelf is the same");
  assert.equal(k.facts.native, false);
});

// 2.0.9-t15. The owner, 2026-12-12, with a log: opening the Shelf on a phone froze the server for three and a half
// minutes. Each album's heart asked who the device acts for, and that asked for the server's profiles, which looked
// through every object the connection held (about 107,000) for the Account: twice per album, 16,897 albums. Who acts
// is the same for every album of one answer, so it is asked once per answer.
test("THE one: an answer asks whose hearts once, not once per album", async () => {
  const many = [];
  for (let i = 0; i < 500; i++) many.push(roon("Album " + i, "Artist " + i, { favorite: i % 2 === 0 }));
  const v = nativeView(many, { albums: [], count: 1 }, makeRecord);
  let asked = 0, per = 0;
  const get = shelfWith(v.albums, null, () => "k", () => { asked++; return (r) => { per++; return r.favorite; }; });
  const j = await get();
  assert.equal(asked, 1, "THE one: whose hearts asked " + asked + " times for one answer of 500 albums");
  assert.ok(per >= 500, "each album's heart read from the one answer");
  assert.equal(j.facts.favourites, 250);
});

// 2.0.10-t3 (shelf-focus.md §4.2): each album's sets as Roon's own Focus counts them, for the facets that read believed;
// the rest from its AlbumFormat; and the page told which.
test("THE one for §4.2: an album under every value Roon's Focus has it under, the facets not believed from its AlbumFormat", async () => {
  const sacd = roon("Kind of Blue", "Miles Davis", { albumId: "11",
    format: { file: 13, rate: 2822400, bits: 1, channels: 2, mqa: null, lossy: null, streaming: false, mixed: false, text: null } });
  const unseen = roon("Blue", "Joni Mitchell", { albumId: "22",
    format: { file: 1, rate: 44100, bits: 16, channels: 2, mqa: null, lossy: null, streaming: false, mixed: false, text: null } });
  const v = nativeView([sacd, unseen], { albums: [], count: 1 }, makeRecord);
  // Roon's Focus read: Format and Channels believed, Sample rate's counts differed (not kept); Blue added since.
  const focus = { of: (id) => (id === "11" ? { f: [13], c: ["2.0", "5.1"] } : null), facets: ["f", "b", "c"] };
  const get = shelfWith(v.albums, null, () => "k", undefined, undefined, () => focus, () => ({ facets: ["f", "b", "c"], at: 5, total: 2 }));
  const j = await get();
  const k = j.albums.find((a) => a.t === "Kind of Blue"), b = j.albums.find((a) => a.t === "Blue");
  assert.deepEqual(k.fs, { f: [13], r: [2822400], b: [], c: ["2.0", "5.1"] },
    "THE one: under both layouts; the rate, not believed, its AlbumFormat's; a believed facet that gave it none, none");
  assert.deepEqual(b.fs, { f: [1], r: [44100], b: [16], c: ["2.0"] }, "an album the read didn't see: its AlbumFormat's");
  assert.deepEqual(j.facts.formats, { from: "roon-focus", at: 5, total: 2, facets: ["f", "b", "c"] });
});
