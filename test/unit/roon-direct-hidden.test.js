"use strict";
// Hidden albums shown (2.0.10-t6, dev/design/native-remote.md §19.6): the library read asks for hidden albums as Roon's
// "Show hidden" does, each keeps whether it is hidden, a hidden one is never paired with the official list, and where
// Rouen finds the library's album by title and artist the visible copy is the one meant.
const test = require("node:test");
const assert = require("node:assert/strict");
const { startFakeCore } = require("../lib/fake-roon-core");
const { createLink } = require("../../lib/roon-direct/link");
const { readAlbumsOn, albumIndex } = require("../../lib/roon-direct/albums");
const { nativeView, PAST_END } = require("../../lib/roon-direct/library");
const { buildIndex } = require("../../lib/roon-direct/source");
const { roonDatesByKey } = require("../../lib/roon-direct/album-dates");
const { createMarks } = require("../../lib/roon-direct/marks");
const { isHidden, preferVisible, visibleFirst, namedAlbums } = require("../../lib/roon-direct/hidden");
const { dotnetGuidBytes } = require("../../lib/roon-direct/brokerid");
const { CORE_ID, LIBRARY, fast } = require("../lib/roon-direct-fixtures");

const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => { setTimeout(r, 20); }); }
  return fn();
};
const key = (t, a) => (t ? `${t.toLowerCase()}|${a.toLowerCase()}` : null);

test("THE one: the library read asks for hidden albums, and each says whether it is", async (t) => {
  const albums = LIBRARY.concat([{ title: "Blue", artist: "Joni Mitchell", source: "qobuz", tracks: 10, hidden: true }]);
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, faults: { sentOnce: true } });
  const link = createLink({ core: () => ({ host: "127.0.0.1", coreId: CORE_ID }), port: core.port, timeoutMs: 1500, settleMs: 800, retryFirstMs: 100 });
  t.after(async () => { link.stop(); await core.close(); });
  link.start();
  const s = await until(() => link.session());
  const r = await readAlbumsOn(s, fast);
  assert.equal(r.ok, true, r.why);
  assert.equal(r.albums.length, albums.length, "the hidden copy left out: Roon's count with \"Show hidden\" off");
  assert.deepEqual(r.albums.filter((a) => a.title === "Blue").map((a) => [a.contentSource, a.hidden]), [[1, false], [256, true]]);
  assert.ok(r.albums.every((a) => typeof a.hidden === "boolean"));
  // Read again on the connection: rows alone (an album is sent once a connection), each as known.
  const again = await readAlbumsOn(s, Object.assign({ known: new Map(r.albums.map((a) => [a.oid, a])) }, fast));
  assert.equal(again.ok, true, again.why);
  assert.deepEqual(again.albums.filter((a) => a.title === "Blue").map((a) => a.hidden), [false, true], "known: hidden kept");
});

test("hidden.js: hidden only when said; the visible ones first, a hidden one where no visible album has its name", () => {
  assert.deepEqual([isHidden({ hidden: true }), isHidden({ hidden: false }), isHidden({}), isHidden(null), isHidden({ hidden: "yes" })],
    [true, false, false, false, false]);
  const v = { title: "Blue", artist: "Joni", hidden: false }, h = { title: "Blue", artist: "Joni", hidden: true };
  const lone = { title: "Court", artist: "Joni", hidden: true }, nameless = { title: "", artist: "?", hidden: true };
  assert.deepEqual(preferVisible([h, v]), [v]);
  assert.deepEqual(preferVisible([h, lone]), [h, lone], "none visible: all of them");
  assert.deepEqual(preferVisible([]), []);
  const kf = (a) => key(a.title, a.artist);
  const plain = { title: "", artist: "!", hidden: false };
  assert.deepEqual(visibleFirst([h, lone, v, nameless, plain], kf), [v, plain, lone, nameless], "a key of null is nobody's");
  assert.deepEqual(visibleFirst([h, lone], kf, () => false), [h, lone], "the caller says what is hidden");
  const blank = { title: "", hidden: false }, blankHidden = { title: "", hidden: true };
  assert.deepEqual(visibleFirst([blankHidden, blank], (a) => a.title), [blank, blankHidden], "\"\" is no key either (the review)");
});

test("namedAlbums: the same strings, else the same key; the visible ones of those", () => {
  const v = { title: "Blue", artist: "Joni", hidden: false }, h = { title: "Blue", artist: "Joni", hidden: true };
  const loose = { title: "BLUE", artist: "joni", hidden: false }, other = { title: "Blue", artist: "Prince" };
  assert.deepEqual(namedAlbums([h, v, other], "Blue", "Joni", key), [v]);
  assert.deepEqual(namedAlbums([h], "Blue", "Joni", key), [h], "a hidden copy alone is found");
  assert.deepEqual(namedAlbums([loose, h, other], "blue", "JONI", key), [loose, h].filter((a) => !a.hidden), "by key, then the visible");
  assert.deepEqual(namedAlbums([loose, v], "blue", "JONI", key), [loose, v], "two visible copies are still two");
  assert.deepEqual(namedAlbums([v, { title: "", artist: "Prince" }], "", "Joni", key), [], "no key: nothing by key");
});

test("the pairing: a hidden album never takes an official row, and a visible one keeps its own; Settings counts them apart", () => {
  const mk = (it, offset) => ({ offset, title: it.title, subtitle: it.subtitle, image_key: it.image_key, nTitle: it.title.toLowerCase(), nArtist: it.subtitle.toLowerCase() });
  const pub = { albums: [mk({ title: "Blue", subtitle: "Joni", image_key: "pub0" }, 0), mk({ title: "Hejira", subtitle: "Joni", image_key: "pub1" }, 1),
    mk({ title: "Court", subtitle: "Joni", image_key: "pub2" }, 2)], count: 3 };
  const ra = (o) => Object.assign({ oid: "1", title: "Blue", artist: "Joni", contentSource: 1, imageKey: null, albumId: "1", favorite: false }, o);
  const native = [ra({ oid: "9", contentSource: 256, hidden: true }), ra({ oid: "1" }), ra({ oid: "2", title: "Hejira" }), ra({ oid: "8", title: "COURT", hidden: true })];   // the same once normalised: never a loose pair either
  const v = /** @type {any} */ (nativeView(native, pub, mk));
  assert.deepEqual(v.albums.map((a) => [a.roon.oid, a.offset]), [["9", PAST_END], ["1", 0], ["2", 1], ["8", PAST_END + 1]],
    "the hidden copy, listed first, took the visible album's row");
  assert.deepEqual([v.paired, v.unpaired, v.hidden], [2, 0, 2]);
  assert.equal(v.albums[0].image_key, null, "a hidden album keeps its own cover");
});

test("albumIndex, the source index and Roon's dates: the visible copy's, a hidden one's only where it is alone", () => {
  const kf = (t, a) => key(t, a);
  const al = (oid, o) => Object.assign({ oid, title: "Blue", artist: "Joni", contentSource: 1, imageKey: "a", albumId: oid, favorite: false }, o);
  const known = new Map([["9", al("9", { hidden: true, contentSource: 256, imageKey: "q" })], ["1", al("1")], ["8", al("8", { title: "Court", hidden: true })]]);
  const ix = albumIndex(known, kf);
  assert.deepEqual([ix.get("blue|joni").oid, ix.get("court|joni").oid], ["1", "8"]);
  const src = buildIndex([...known.values()], kf);
  assert.deepEqual(src.entries.get("blue|joni"), { source: "local", sources: ["local"], imageKey: "a", title: "Blue", artist: "Joni" },
    "a hidden Qobuz copy made the album's source unknown");
  assert.equal(src.read, 3);
  const rec = (title, released, hidden) => ({ title, roon: { released, hidden } });
  const dates = roonDatesByKey([rec("Blue", "2011-06-01", true), rec("Blue", "1971-06-22", false), rec("Court", "1974", true)], (r) => r.title);
  assert.deepEqual([...dates], [["Blue", "1971-06-22"], ["Court", "1974"]], "a hidden remaster's date split the album's");
});

test("a heart: the visible copy, where a hidden one shares its name; two visible copies still can't be told apart", async () => {
  const sent = [];
  const s = { g: { uncertain: () => "", defineType: () => 1, call: async (...a) => { sent.push(a); throw new Error("connection closed: gone"); } },
    graph: { ofType: () => [{ oid: 5n }] }, root: { library: { oid: 9n }, profiles: [], profileId: Buffer.from([1, 2, 3]) } };
  const al = (oid, o) => Object.assign({ oid, title: "Blue", artist: "Joni", contentSource: 1, imageKey: null, albumId: oid, favorite: false }, o);
  const one = createMarks({ link: { session: () => s }, albums: () => [al("9", { hidden: true }), al("1")] });
  await assert.rejects(one.setAlbum("Blue", "Joni", true), /connection closed/, "refused as two albums: a hidden copy beside the visible one");
  assert.equal(sent.length, 1);
  const two = createMarks({ link: { session: () => s }, albums: () => [al("2"), al("1")] });
  assert.equal((await two.setAlbum("Blue", "Joni", true)).status, 409);
});
