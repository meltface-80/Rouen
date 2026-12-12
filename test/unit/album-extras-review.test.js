"use strict";
// 2.0.9: Roon's own review in the album extras (lib/routes/album-extras.js; dev/design/native-remote.md §16.8): the album
// view, the share card and the shelf show album.description, credited by album.description_source.
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountAlbumExtras } = require("../../lib/routes/album-extras");
const { createShareTrace } = require("../../lib/share-trace");

function rig(roonReview, settings = {}, fetched = { album: { description: null, description_source: null, year: "1959", label: "Columbia" }, artist: null, urls: {} }) {
  const routes = {};
  mountAlbumExtras({ get: (p, fn) => { routes["GET " + p] = fn; }, post: (p, fn) => { routes["POST " + p] = fn; } }, {
    normalize: (s) => String(s).toLowerCase(), lookUpAlbumDay: async () => false, fetchAlbumYear: async () => null,
    fetchAlbumBios: async () => fetched, notePageYear: () => {}, storedReleaseDate: () => null, albumReleaseOf: () => null,
    labelOf: () => null, TYPE_NAMES: {}, ALBUM_PAGE_DAY_WAIT_MS: 10, loadPersistedSettings: () => settings,
    enabledServices: () => [], enabledReviews: () => [],
    shareLinks: { serviceLinks: () => [], reviewLinks: () => [], localeFromAcceptLanguage: () => "en" },
    trace: createShareTrace(), roonReview, REVIEW_WAIT_MS: 40,
  });
  const call = (query) => new Promise((resolve) => {
    const res = { set() { return this; }, status() { return this; }, json(b) { resolve(b); return this; } };
    routes["GET /api/album/extras"]({ query, headers: {} }, res);
  });
  return { call, fetched };
}

const tivo = { read: true, review: { text: "A landmark.", source: "TiVo", author: "Thom Jurek" } };

test("THE one: Roon's review is the album's, credited as Roon credits it; the fetched answer untouched", async () => {
  const asked = [];
  const r = rig(async (t, a) => { asked.push([t, a]); return tivo; });
  const got = await r.call({ title: "Kind of Blue", artist: "Miles Davis", day: "1" });
  assert.deepEqual(asked, [["Kind of Blue", "Miles Davis"]]);
  assert.equal(got.album.description, "A landmark.");
  assert.equal(got.album.description_source, "Thom Jurek · TiVo");
  assert.equal(got.album.label, "Columbia", "the rest as before");
  assert.equal(got.album.url ?? null, null, "no link: the review is read here");
  assert.equal(r.fetched.album.description, null, "the fetched answer is never changed");
});

test("no review: none from Roon, native mode off, a read that failed or threw, or one slower than the wait", async () => {
  for (const roonReview of [async () => ({ read: true, review: null }), () => null, async () => ({ read: false, why: "off" }),
    async () => { throw new Error("boom"); }, () => new Promise((r) => { setTimeout(() => r(tivo), 400); }), undefined]) {
    const got = await rig(roonReview).call({ title: "Kind of Blue", artist: "Miles Davis", day: "1" });
    assert.equal(got.album.description, null);
  }
  const bare = await rig(async () => tivo, {}, null).call({ title: "Kind of Blue", artist: "Miles Davis" });
  assert.equal(bare.album.description, "A landmark.", "an album with no other facts still gets its review");
});

test("the share card: Roon's review while its switch is on, none when off; the album view keeps it", async () => {
  const on = await rig(async () => tivo).call({ title: "Kind of Blue", artist: "Miles Davis", for: "card" });
  assert.equal(on.album.description, "A landmark.");
  const off = rig(async () => tivo, { shareCardReview: false });
  const card = await off.call({ title: "Kind of Blue", artist: "Miles Davis", for: "card" });
  assert.equal(card.album.description, null);
  assert.equal(card.album.description_source, null);
  assert.equal((await off.call({ title: "Kind of Blue", artist: "Miles Davis", day: "1" })).album.description, "A landmark.");
});

test("a share card whose review switch is off neither asks for Roon's review nor waits for it", async () => {
  const asked = [];
  const slow = rig(async (t) => { asked.push(t); await new Promise((r) => { setTimeout(r, 400); }); return tivo; }, { shareCardReview: false });
  const t0 = Date.now();
  await slow.call({ title: "Kind of Blue", artist: "Miles Davis", for: "card" });
  assert.deepEqual(asked, [], "asked for a review the card throws away");
  assert.ok(Date.now() - t0 < 300);
  await slow.call({ title: "Kind of Blue", artist: "Miles Davis", day: "1" });
  assert.deepEqual(asked, ["Kind of Blue"], "the album view still asks");
});

test("wired: index.js hands the extras route native mode's review, which stage 1 and its services make", () => {
  const fs = require("node:fs"), path = require("node:path");
  const src = (f) => fs.readFileSync(path.join(__dirname, "..", "..", f), "utf8");
  assert.match(src("index.js"), /roonReview: \(t, a\) => \(roonDirect\.active\(\) \? roonDirect\.review\.read\(t, a\) : null\) \}\);/);
  assert.match(src("lib/roon-direct/services.js"), /const review = createReview\(\{ link, inTurn, log, off, on: c\.on, known, keyOf: deps\.keyOf \}\);/);
  assert.match(src("lib/roon-direct/services.js"), /reviewProbe, review, appearsOn/);
  assert.equal((src("lib/roon-direct/stage1.js").match(/reviewProbe, review, appearsOn/g) || []).length, 2, "taken from the services and handed on");
});
