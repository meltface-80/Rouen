"use strict";
// 2.0.9: Roon's own review in the album extras (lib/routes/album-extras.js; dev/design/native-remote.md §16.8): the album
// view, the share card and the shelf show album.description, credited by album.description_source.
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountAlbumExtras } = require("../../lib/routes/album-extras");
const { createShareTrace } = require("../../lib/share-trace");

function rig(roonReview, settings = {}, fetched = { album: { description: null, description_source: null, year: "1959", label: "Columbia" }, artist: null, urls: {} }, roonDiscReview = undefined) {
  const routes = {};
  mountAlbumExtras({ get: (p, fn) => { routes["GET " + p] = fn; }, post: (p, fn) => { routes["POST " + p] = fn; } }, {
    normalize: (s) => String(s).toLowerCase(), lookUpAlbumDay: async () => false, fetchAlbumYear: async () => null,
    fetchAlbumBios: async () => fetched, notePageYear: () => {}, storedReleaseDate: () => null, albumReleaseOf: () => null,
    labelOf: () => null, TYPE_NAMES: {}, ALBUM_PAGE_DAY_WAIT_MS: 10, loadPersistedSettings: () => settings,
    enabledServices: () => [], enabledReviews: () => [],
    shareLinks: { serviceLinks: () => [], reviewLinks: () => [], localeFromAcceptLanguage: () => "en" },
    trace: createShareTrace(), roonReview, roonDiscReview, REVIEW_WAIT_MS: 40,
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
  assert.match(src("index.js"), /roonReview: \(t, a\) => \(roonDirect\.active\(\) \? roonDirect\.review\.read\(t, a\) : null\),/);
  assert.match(src("index.js"), /roonDiscReview: \(t, a\) => \(roonDirect\.active\(\) \? roonDirect\.discReview\.read\(t, a\) : null\) \}\);/,
    "a disc's own (2.1.2-t17, box-sets.md §4.1)");
  assert.match(src("lib/roon-direct/services.js"), /const review = createReview\(\{ link, inTurn, log, off, on: c\.on, known, keyOf: deps\.keyOf \}\);/);
  assert.match(src("lib/roon-direct/services.js"), /const discReview = createDiscReview\(\{ review, search: streamingSearch, link, keyOf: deps\.keyOf, log \}\);/);
  assert.match(src("lib/roon-direct/services.js"), /reviewProbe, review, discReview, appearsOn/);
  assert.equal((src("lib/roon-direct/stage1.js").match(/reviewProbe, review, discReview, appearsOn/g) || []).length, 2, "taken from the services and handed on");
});

const disc = { read: true, review: { text: "Their second.", source: "TiVo", author: "Stephen Thomas Erlewine" } };

test("2.1.2-t17: a box set's disc's page: the disc's own review, the album it is (box-sets.md §4.1), asked beside the box's", async () => {
  const asked = [];
  const r = rig(async (t, a) => { asked.push(["box", t, a]); return tivo; }, {}, undefined, async (t, a) => { asked.push(["disc", t, a]); return disc; });
  const got = await r.call({ title: "Box of Fire", artist: "Aerosmith", day: "1", disc: "Get Your Wings" });
  assert.deepEqual(asked, [["box", "Box of Fire", "Aerosmith"], ["disc", "Get Your Wings", "Aerosmith"]]);
  assert.equal(got.album.description, "Their second.");
  assert.equal(got.album.description_source, "Stephen Thomas Erlewine · TiVo");
  assert.equal(got.album.label, "Columbia", "the rest is the box's, as before");
});

test("2.1.2-t17: the box's review when the disc's has none (or an empty one), fails, throws, or comes after the wait", async () => {
  for (const roonDiscReview of [async () => ({ read: true, review: null }), async () => ({ read: true, review: { text: "", source: null, author: null } }),
    async () => ({ read: false, why: "busy" }),
    async () => { throw new Error("boom"); }, () => null, () => new Promise((res) => { setTimeout(() => res(disc), 400); })]) {
    const got = await rig(async () => tivo, {}, undefined, roonDiscReview).call({ title: "Box of Fire", artist: "Aerosmith", day: "1", disc: "Get Your Wings" });
    assert.equal(got.album.description, "A landmark.");
  }
  const t0 = Date.now();
  await rig(async () => tivo, {}, undefined, () => new Promise((res) => { setTimeout(() => res(disc), 400); }))
    .call({ title: "Box of Fire", artist: "Aerosmith", day: "1", disc: "Get Your Wings" });
  assert.ok(Date.now() - t0 < 300, "no longer than the wait");
  const neither = await rig(async () => ({ read: true, review: null }), {}, undefined, async () => ({ read: true, review: null }))
    .call({ title: "Box of Fire", artist: "Aerosmith", day: "1", disc: "Get Your Wings" });
  assert.equal(neither.album.description, null);
});

test("2.1.2-t17: not asked without a disc, for a disc titled as the box, or while the box's isn't asked", async () => {
  const asked = [];
  const discOf = async (t) => { asked.push(t); return disc; };
  const r = rig(async () => tivo, {}, undefined, discOf);
  for (const q of [{ title: "Box of Fire", artist: "Aerosmith", day: "1" }, { title: "Box of Fire", artist: "Aerosmith", day: "1", disc: "" },
    { title: "Box of Fire", artist: "Aerosmith", day: "1", disc: " box of fire " }]) {
    assert.equal((await r.call(q)).album.description, "A landmark.");
  }
  assert.deepEqual(asked, []);
  const off = rig(() => null, {}, undefined, discOf);
  assert.equal((await off.call({ title: "Box of Fire", artist: "Aerosmith", day: "1", disc: "Get Your Wings" })).album.description, null,
    "native mode off: the box's is none, and the disc's isn't asked");
  const card = rig(async () => tivo, { shareCardReview: false }, undefined, discOf);
  await card.call({ title: "Box of Fire", artist: "Aerosmith", for: "card", disc: "Get Your Wings" });
  assert.deepEqual(asked, []);
});
