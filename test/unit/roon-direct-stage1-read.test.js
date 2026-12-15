"use strict";
// ---------------------------------------------------------------------------
// Stage 1's read (lib/roon-direct/albums.js, dev/design/roon-native.md §10.2):
// the whole album list, against a fake Core over real TCP. What a read
// returns, that it is whole or a failure — never part of the library — and
// that every page is released and the query disposed whatever happens. The
// fake is not evidence of a real Core (§6); the owner's run is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { startFakeCore } = require("../lib/fake-roon-core");
const { readAlbums } = require("../../lib/roon-direct/albums");
const { dotnetGuidBytes } = require("../../lib/roon-direct/brokerid");
const { CORE_ID, LIBRARY, fast, assertTidy } = require("../lib/roon-direct-fixtures");

const SOURCES = ["local", "tidal", "qobuz"];
/** n albums, the sources in turn: more than two pages of 100 at 250. */
const many = (n) => Array.from({ length: n }, (_, i) => ({ title: `Album ${i}`, artist: `Artist ${i % 7}`, source: SOURCES[i % 3], tracks: 1 }));

async function read(t, albums, faults, extra) {
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, faults });
  t.after(() => core.close());
  const out = await readAlbums(Object.assign({ host: "127.0.0.1", port: core.port, coreId: CORE_ID }, fast, extra));
  await core.idle();
  return { core, out };
}

test("the whole list, every page: each album's title, artist, ContentSource and cover key", async (t) => {
  const albums = many(250);
  albums[4].favorite = true;          // v1.9.27: hearted in Roon, for Rouen's profile (another profile's says no)
  albums[5].favorite = false;         // …and not, though another profile has it
  const { core, out } = await read(t, albums);
  assert.equal(out.ok, true, out.why);
  assert.equal(out.count, 250);
  assert.equal(out.pages, 3);
  assert.equal(out.albums.length, 250, "THE one: every album of the Count, not a page of them");
  const a = out.albums.find((x) => x.title === "Album 4");
  assert.deepEqual(a, { oid: "50004", title: "Album 4", artist: "Artist 4", contentSource: 128, imageKey: "img4",
    albumId: "7000000000004", favorite: true, favBy: { cafebabe: true, deadbeef: false }, format: null, genres: null, tags: null,
    importDate: null, added: null, released: null, originalRelease: null, releaseDate: null, hidden: false },
    "no format, genres, tags or dates sent: null, not guessed (v1.9.70-t5, 2.0.6-t7, 2.0.6-t15, 2.0.10-t10)");
  assert.equal(out.albums.find((x) => x.title === "Album 5").favorite, false, "THE one for v1.9.27: another profile's heart was taken as Rouen's");
  // Every profile's from the same read (profiles.md §5, 2.0.7-t4): the other profile's heart, as its own.
  assert.equal(out.albums.find((x) => x.title === "Album 5").favBy.deadbeef, true, "another Roon profile's heart not read");
  assert.notEqual(out.albums.find((x) => x.title === "Album 6").favBy.cafebabe, true, "a heart nobody set read as one");
  assert.deepEqual([...new Set(out.albums.map((x) => x.contentSource))].sort(), [1, 128, 256]);
  assert.deepEqual(core.rec.albumQueries, ["all"], "one query, with no criterion");
  assertTidy(core.rec, out);
});

test("each page's albums are let go once read: a whole library fits a graph capped below it", async (t) => {
  // 450 albums and their rows are 900 objects; a page of them, under 300.
  const { core, out } = await read(t, many(450), undefined, { maxObjects: 400 });
  assert.equal(out.ok, true, "THE one: the graph kept every page's albums — " + out.why);
  assert.equal(out.albums.length, 450);
  assertTidy(core.rec, out);
});

test("albums with no ContentSource: read, with none (the matching leaves them to Rouen)", async (t) => {
  const { out } = await read(t, LIBRARY, { noContentSource: true });
  assert.equal(out.ok, true, out.why);
  assert.ok(out.albums.every((a) => a.contentSource === null));
});

test("a page that comes short: a failure, and no albums at all", async (t) => {
  const { core, out } = await read(t, many(250), { shortAlbumPages: true });
  assert.equal(out.ok, false);
  assert.match(out.why, /^The album list came short: \d+ of 250 albums arrived/);
  assert.equal("albums" in out, false, "THE one: a partial read must never pass for the library");
  assertTidy(core.rec, out);
});

test("more albums than the Count (the library changed while it was read): a failure", async (t) => {
  const { core, out } = await read(t, many(150), { extraRow: true });
  assert.equal(out.ok, false, "THE one: a list that is not the Count's is not the library");
  assert.match(out.why, /^The album list did not match its count: 151 albums for 150\./);
  assertTidy(core.rec, out);
});

test("albums whose fields never come: a failure, every page still released", async (t) => {
  const { core, out } = await read(t, LIBRARY, { lateAlbumFieldsMs: 5000 });
  assert.equal(out.ok, false);
  assert.match(out.why, /came short/);
  assertTidy(core.rec, out);
});

test("a page the Core refuses: a failure that says so, and nothing released that was not held", async (t) => {
  const { core, out } = await read(t, many(150), { refuseAlbumPages: true });
  assert.equal(out.ok, false);
  assert.match(out.why, /^The Core refused page 0/);
  assert.deepEqual(core.rec.released, []);
  assertTidy(core.rec, out);
});

test("the album query refused: a failure, and the query never opened is not disposed", async (t) => {
  const { core, out } = await read(t, LIBRARY, { refuseAlbumQuery: "all" });
  assert.equal(out.ok, false);
  assert.match(out.why, /refused the unfiltered album query/);
  assert.deepEqual(core.rec.disposed, []);
});

test("a Core that refuses the connection: a failure naming why", async (t) => {
  const core = await startFakeCore({ brokerId: Buffer.alloc(16, 9), albums: LIBRARY });
  t.after(() => core.close());
  const out = await readAlbums(Object.assign({ host: "127.0.0.1", port: core.port, coreId: CORE_ID }, fast));
  assert.equal(out.ok, false);
  assert.match(out.why, /^The Core refused the connection/);
});

test("no core id from pairing: nothing is tried", async () => {
  const out = await readAlbums({ host: "127.0.0.1", coreId: "" });
  assert.equal(out.ok, false);
  assert.match(out.why, /no core id/);
});

test("a Count that never comes, from a Library that holds albums: a failure, never an empty library", async (t) => {
  const { core, out } = await read(t, LIBRARY, { sparseCount: true });
  assert.equal(out.ok, false, "THE one: a missing Count is not a library of nothing");
  assert.match(out.why, /^The album list's count never arrived, though the Library holds 8 albums\./);
  assertTidy(core.rec, out);
});

test("an album with an empty title: arrived once its ContentSource has", async (t) => {
  const { out } = await read(t, [{ title: "", artist: "Nobody", source: "qobuz", tracks: 1 }].concat(LIBRARY));
  assert.equal(out.ok, true, out.why);
  assert.equal(out.albums.length, 9);
});

test("an empty library: a whole read of nothing", async (t) => {
  const { core, out } = await read(t, []);
  assert.equal(out.ok, true, out.why);
  assert.deepEqual(out.albums, []);
  assertTidy(core.rec, out);
});

test("v1.9.70-t5 (shelf-focus.md §2): each album's AlbumFormat and genres as its page carries them, the AlbumFormat let go once read", async (t) => {
  const albums = many(150);
  albums[3].format = { file: 1, rate: 96000, bits: 24, channels: 2 };
  albums[3].genres = ["Rock", "Hard Rock"];
  albums[120].format = { file: 13, rate: 2822400, bits: 1, channels: 6, streaming: true };   // on the second page
  albums[120].genres = ["Rock"];
  const { core, out } = await read(t, albums, undefined, { maxObjects: 2000 });
  assert.equal(out.ok, true, out.why);
  const a3 = out.albums.find((x) => x.title === "Album 3"), a120 = out.albums.find((x) => x.title === "Album 120");
  assert.deepEqual(a3.format, { file: 1, rate: 96000, bits: 24, channels: 2, mqa: null, lossy: null, streaming: false, mixed: false, text: null });
  assert.deepEqual(a3.genres, ["Rock", "Hard Rock"]);
  assert.deepEqual([a120.format.file, a120.format.rate, a120.format.channels, a120.format.streaming], [13, 2822400, 6, true]);
  assert.deepEqual(a120.genres, ["Rock"], "a GenreLite sent once a connection, named again by reference on a later page");
  // THE one for v1.9.70-t7: the genres a DataList by reference, as the owner's server sends them; read, every album came with none.
  assert.deepEqual([out.albums.find((x) => x.title === "Album 4").format, out.albums.find((x) => x.title === "Album 4").genres], [null, null]);
  assertTidy(core.rec, out);
});

test("v1.9.70-t5: every album's AlbumFormat and genres' list let go with it — a whole library with both fits a graph capped below it", async (t) => {
  const albums = many(450).map((a, i) => Object.assign(a, { format: { file: 1, rate: 44100, bits: 16, channels: 2 }, genres: [i % 2 ? "Rock" : "Jazz"] }));
  // A page of 100 holds about 400 objects at once (its rows, albums, formats and genres' lists); kept, the 450 albums'
  // formats or lists alone would take it past 650.
  const { out } = await read(t, albums, undefined, { maxObjects: 650 });
  assert.equal(out.ok, true, "THE one: the AlbumFormats or the genres' lists were kept, one an album — " + out.why);
  assert.equal(out.albums.filter((a) => a.format && a.format.rate === 44100).length, 450);
  assert.deepEqual([out.albums[0].genres, out.albums[1].genres, out.albums[449].genres], [["Jazz"], ["Rock"], ["Rock"]]);
});

// 2.0.9 (native-remote.md §4): the owner's objects view, 2026-12-12, right after a reconnect: 88,003 objects held,
// 58,847 of them each album's own lists (its Discs, PerformerLites and TagLites) that the read never let go, and the
// connection at the cap again minutes later. Nothing reads them; each read let go of the album and kept its lists.
test("THE one (2.0.9): every album's own lists let go with it — a whole library with three each fits a graph capped below them", async (t) => {
  // A page of 100 holds about 500 objects at once (rows, albums, three lists each); the 450 albums' 1,350 lists, kept,
  // would take the read past 900.
  const { out } = await read(t, many(450), { ownLists: true }, { maxObjects: 900 });
  assert.equal(out.ok, true, "THE one: the albums' own lists were kept, three an album — " + out.why);
  assert.equal(out.albums.length, 450);
  // 2.0.10-t10 (native-remote.md §19.9): its tag list read with it before it goes, here empty: read, and no tags.
  assert.deepEqual([out.albums[0].tags, out.albums[449].tags], [[], []], "an album's tags not read with it");
});

test("v1.9.70-t7 (the review): genres sent as a list in the album itself, the form v1.9.70-t5 read, are read still", async (t) => {
  const albums = many(150);
  albums[3].genres = ["Rock", "Hard Rock"];
  albums[120].genres = ["Rock"];
  const { out } = await read(t, albums, { inlineGenres: true }, { maxObjects: 2000 });
  assert.equal(out.ok, true, out.why);
  assert.deepEqual(["Album 3", "Album 120", "Album 4"].map((n) => out.albums.find((x) => x.title === n).genres), [["Rock", "Hard Rock"], ["Rock"], null]);
});

test("v1.9.70-t7 (the review): a genres' list the server shares between albums, sent once a connection, is every one's genres", async (t) => {
  const albums = many(150);
  for (const i of [2, 3, 120]) albums[i].genres = ["Folk", "Jazz"];   // one list, three albums, two pages
  albums[5].genres = ["Rock"];
  const { out } = await read(t, albums, { sharedGenres: true }, { maxObjects: 2000 });
  assert.equal(out.ok, true, out.why);
  const genresOf = (/** @type {string} */ title) => out.albums.find((x) => x.title === title).genres;
  assert.deepEqual(["Album 2", "Album 3", "Album 120", "Album 5"].map(genresOf), [["Folk", "Jazz"], ["Folk", "Jazz"], ["Folk", "Jazz"], ["Rock"]],
    "THE one: the shared list, let go after the first album read, is still the later albums' genres");
});

test("v1.9.70-t5 (the review): an AlbumFormat the server shares between albums, sent once a connection, is every one's format", async (t) => {
  const albums = many(150);
  for (const i of [2, 3, 120]) albums[i].format = { file: 1, rate: 96000, bits: 24, channels: 2 };   // one object, three albums, two pages
  albums[5].format = { file: 4, rate: 44100, bits: 16, channels: 2 };
  const { out } = await read(t, albums, { sharedFormats: true }, { maxObjects: 2000 });
  assert.equal(out.ok, true, out.why);
  const rateOf = (/** @type {string} */ title) => { const a = out.albums.find((x) => x.title === title); return a.format && a.format.rate; };
  assert.deepEqual(["Album 2", "Album 3", "Album 120", "Album 5"].map(rateOf), [96000, 96000, 96000, 44100],
    "THE one: the shared AlbumFormat, let go after the first album read, is still the later albums' format");
});

// 2.0.6-t7 (dev/design/recently-added.md §3.2): an album's ImportDate, as the server sends it, kept raw on its record —
// sent whole, and again on a second read of the same connection, where the server sends only rows and the album is the
// one known from the first.
test("an album's ImportDate and release dates are kept, and read as dates, on a first read and on a second read of the same connection", async (t) => {
  const { connectFirst, readRoot } = require("../../lib/roon-direct/session");
  const { guarded } = require("../../lib/roon-direct/methods");
  const { brokerIdCandidates } = require("../../lib/roon-direct/brokerid");
  const { readAlbumsOn } = require("../../lib/roon-direct/albums");
  const albums = many(5);
  albums[2].importDate = "5250997338147387904";   // the owner's server's "When It Falls": a DateTime's ToBinary, past a Number's precision
  albums[2].originalReleaseDate = (2001 << 16) | (6 << 8);   // 2.0.6-t15: a NullDate, June 2001
  albums[2].releaseDate = (2001 << 16) | (6 << 8) | 4;       // …told to the day by its ReleaseDate
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, faults: { sentOnce: true } });
  t.after(() => core.close());
  const first = await connectFirst({ host: "127.0.0.1", port: core.port, timeoutMs: fast.timeoutMs, candidates: brokerIdCandidates({ coreId: CORE_ID }) });
  assert.ok(first.session);
  t.after(() => first.session.close());
  const s = { g: guarded(first.session.remoting), graph: first.session.graph, root: await readRoot(guarded(first.session.remoting), first.session.graph, fast.settleMs) };
  const one = await readAlbumsOn(s, fast);
  assert.equal(one.ok, true, one.why);
  assert.equal(one.albums.find((x) => x.title === "Album 2").importDate, "5250997338147387904", "THE one: kept whole, not through a Number");
  assert.equal(one.albums.find((x) => x.title === "Album 1").importDate, null, "not sent: null");
  // 2.0.6-t15 (recently-added.md §4–5): read as dates, as the owner's server declares them.
  assert.equal(new Date(one.albums.find((x) => x.title === "Album 2").added).toISOString(), "2026-11-24T15:46:12.000Z");
  assert.equal(one.albums.find((x) => x.title === "Album 2").released, "2001-06-04");
  assert.equal(one.albums.find((x) => x.title === "Album 1").added, null);
  assert.equal(one.albums.find((x) => x.title === "Album 1").released, null);
  const known = new Map(one.albums.map((x) => [x.oid, x]));
  const two = await readAlbumsOn(s, Object.assign({ known }, fast));
  assert.equal(two.ok, true, two.why);
  assert.equal(two.albums.find((x) => x.title === "Album 2").importDate, "5250997338147387904", "rows alone: the album as known, its date kept");
  assert.equal(two.albums.find((x) => x.title === "Album 2").released, "2001-06-04", "…and its release date");
  assert.equal(new Date(two.albums.find((x) => x.title === "Album 2").added).toISOString(), "2026-11-24T15:46:12.000Z");
});

// The review (2.0.6-t15): an update the server pushes may carry one of the two release dates alone. It is read with the
// other as known on this connection, never as the album's only date — a remaster's ReleaseDate pushed alone must not
// become the album's date over its known original.
test("an update carrying one release date alone is read with the other as known", () => {
  const { datesOf } = require("../../lib/roon-direct/album-record");
  const { BinaryWriter } = require("../../lib/roon-direct/wire");
  const nd = (y, m, d) => new BinaryWriter().integer((y << 16) | (m << 8) | d).toBuffer();
  const known = { originalRelease: "1973-03-28", releaseDate: "1973-03-28", released: "1973-03-28" };
  const push = (fields) => ({ fields });
  assert.deepEqual(datesOf(push({ "Sooloos.NullDate Sooloos.Broker.Api.AlbumLite::ReleaseDate": nd(2014, 10, 27) }), known),
    { originalRelease: "1973-03-28", releaseDate: "2014-10-27", released: "1973-03-28" }, "THE one: the remaster's date took the album's");
  assert.deepEqual(datesOf(push({ "Sooloos.NullDate Sooloos.Broker.Api.AlbumLite::OriginalReleaseDate": nd(1972, 0, 0) }), known),
    { originalRelease: "1972", releaseDate: "1973-03-28", released: "1972" }, "a corrected original");
  assert.deepEqual(datesOf(push({}), known), known, "an update of other fields: the dates as known");
  assert.deepEqual(datesOf(push({}), null), { originalRelease: null, releaseDate: null, released: null });
});
