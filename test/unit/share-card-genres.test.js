"use strict";
// ---------------------------------------------------------------------------
// The share card's genres and its review switch (dev/design/share-card-genres.md, 2.0.9-t7): the chips' layout
// (three at most, two rows, cut with "…"), the card growing only when the words' column needs the room, the extras
// route's card object and the review it leaves out, the settings route's cardReview, and cardFields carrying the
// genres to the card. And the Pop/Rock classification moved out of index.js alongside (lib/genre-groups.js).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Genres = require("../../public/sharecard-genres.js");
const ShareCard = require("../../public/sharecard.js");
const { mountAlbumExtras } = require("../../lib/routes/album-extras");
const { mountShareSettings } = require("../../lib/routes/share-settings");
const { createShareTrace } = require("../../lib/share-trace");
const { classifyPopRock } = require("../../lib/genre-groups");
const shareLinks = require("../../lib/share-links");

// 12px a character: the chips' widths are arithmetic, not font metrics.
const ctx = (per = 12) => ({ font: "", measureText: (s) => ({ width: String(s).length * per }) });

test("the chips: three at most, each once, in rows that wrap; never a third row; one too long alone is cut", () => {
  const one = Genres.layout(ctx(), ["Jazz", " Jazz ", "", null, "Hard Bop", "Modal", "Cool"], 496);
  assert.deepEqual(one.chips.map((c) => c.text), ["Jazz", "Hard Bop", "Modal"], "three, each once, in order");
  assert.deepEqual(one.chips.map((c) => [c.x, c.y, c.w]), [[0, 0, 84], [98, 0, 132], [244, 0, 96]]);
  assert.equal(one.h, Genres.GAP + Genres.CHIP_H, "one row: the gap and a chip");
  assert.deepEqual(one.foot, [{ right: 340, h: Genres.CHIP_H + Genres.GAP }]);

  const wrap = Genres.layout(ctx(), ["Contemporary Pop/Rock", "Adult Alternative Pop/Rock", "Soft Rock"], 496);
  // 288 then 348 wide: the second starts the next row, and the third (144) would start a third, so it is left off
  assert.deepEqual(wrap.chips.map((c) => [c.text, c.x, c.y]), [["Contemporary Pop/Rock", 0, 0], ["Adult Alternative Pop/Rock", 0, 64]]);
  assert.equal(wrap.h, Genres.GAP + 2 * Genres.CHIP_H + 14);
  assert.deepEqual(wrap.foot, [{ right: 348, h: Genres.CHIP_H + 14 }, { right: 288, h: Genres.CHIP_H + Genres.GAP }], "the lowest row first");

  const third = Genres.layout(ctx(), ["Electronic Dance Music A", "Electronic Dance Music B", "Electronic Dance Music C"], 496);
  assert.deepEqual(third.chips.map((c) => c.y), [0, 64], "the chip that would start a third row is left off");

  const long = Genres.layout(ctx(), ["A genre whose name is far too long for the column it sits in"], 496);
  assert.equal(long.chips.length, 1);
  assert.match(long.chips[0].text, /…$/);
  assert.ok(long.chips[0].w <= 496);

  assert.deepEqual(Genres.layout(ctx(), undefined, 496), { chips: [], h: 0, foot: [] }, "none: nothing, no room taken");
});

test("THE one: a card with genres grows only when the words' column outgrows the cover; with none it is as before", () => {
  const base = { title: "Kind of Blue", artist: "Miles Davis", releaseRaw: "1959-08-17" };
  const plain = ShareCard.measure(ctx(), base);
  const withG = ShareCard.measure(ctx(), Object.assign({ genres: ["Jazz", "Modal"] }, base));
  assert.equal(withG.headerTextH, plain.headerTextH + Genres.GAP + Genres.CHIP_H, "the chips are in the words' column");
  assert.equal(withG.headerH, plain.headerH, "a short title and the chips still fit beside the cover");
  assert.equal(withG.cardH, plain.cardH);
  assert.equal(ShareCard.measure(ctx(), Object.assign({ genres: [] }, base)).headerTextH, plain.headerTextH, "no genres, no room");

  // A character half its font size wide, so the title and the artist wrap as a real font would: four lines each at
  // their largest sizes make the words' column taller than the cover (536 against 464, sharecard.js MAX_CARD_H's note).
  const sized = { font: "", measureText(s) { return { width: String(s).length * (parseFloat(this.font.split(" ")[1]) || 12) * 0.5 }; } };
  const tall = { title: "A Title Long Enough To Run To Four Lines At The Card's Largest Size", artist: "An Artist Whose Name Also Runs Long Enough To Wrap To Four Lines At Its Own Largest Size Too",
                 releaseRaw: "2001" };
  const t0 = ShareCard.measure(sized, tall);
  const t1 = ShareCard.measure(sized, Object.assign({ genres: ["Jazz"] }, tall));
  assert.ok(t0.headerTextH > 400, "a tall words' column: " + t0.headerTextH);
  assert.equal(t1.headerH, Math.max(464, t0.headerTextH + Genres.GAP + Genres.CHIP_H), "the header grows by what it needs");
  assert.ok(t1.cardH >= t0.cardH);
});

function extrasRig(settings) {
  const fetched = { album: { description: "A review.", description_source: "Wikipedia", year: "1959", score: 9.4 }, artist: null, urls: {} };
  const routes = {};
  mountAlbumExtras({ get: (p, fn) => { routes["GET " + p] = fn; }, post: (p, fn) => { routes["POST " + p] = fn; } }, {
    normalize: (s) => String(s).toLowerCase(), lookUpAlbumDay: async () => false, fetchAlbumYear: async () => null,
    fetchAlbumBios: async () => fetched, notePageYear: () => {}, storedReleaseDate: () => null, albumReleaseOf: () => null,
    labelDiskCache: new Map(), TYPE_NAMES: {}, ALBUM_PAGE_DAY_WAIT_MS: 10, loadPersistedSettings: () => settings,
    enabledServices: () => [], enabledReviews: () => [],
    shareLinks: { serviceLinks: () => [], reviewLinks: () => [], localeFromAcceptLanguage: () => "en" },
    trace: createShareTrace(),
    cardGenresOf: (t, a) => (t === "Kind of Blue" && a === "Miles Davis" ? ["Jazz", "Modal", "Cool", "Hard Bop"] : []),
  });
  const call = (query) => new Promise((resolve) => {
    const res = { set() { return this; }, status() { return this; }, json(b) { resolve(b); return this; } };
    routes["GET /api/album/extras"]({ query, headers: {} }, res);
  });
  return { call, fetched };
}

test("the card's answer: its genres, three at most, and the review while the switch is on; others as before", async () => {
  const on = extrasRig({});
  const card = await on.call({ title: "Kind of Blue", artist: "Miles Davis", for: "card" });
  assert.deepEqual(card.card, { genres: ["Jazz", "Modal", "Cool"], review: true });
  assert.equal(card.album.description, "A review.");
  const view = await on.call({ title: "Kind of Blue", artist: "Miles Davis", day: "1" });
  assert.equal(view.card, undefined, "the album view is answered as before");
  const unknown = await on.call({ title: "Somewhere", artist: "Nobody", for: "card" });
  assert.deepEqual(unknown.card.genres, [], "an album not found: no chips");
});

test("THE one: switched off, the card's answer has no review; the album view's does, and the fetched one is untouched", async () => {
  const off = extrasRig({ shareCardReview: false });
  const card = await off.call({ title: "Kind of Blue", artist: "Miles Davis", for: "card" });
  assert.equal(card.card.review, false);
  assert.equal(card.album.description, null);
  assert.equal(card.album.description_source, null);
  assert.equal(card.album.score, 9.4, "the score stays");
  const view = await off.call({ title: "Kind of Blue", artist: "Miles Davis", day: "1" });
  assert.equal(view.album.description, "A review.", "the album view keeps its review");
  assert.equal(off.fetched.album.description, "A review.", "the fetched answer is never changed");
});

test("the settings route: cardReview on until switched off, true or false only", () => {
  const st = {};
  const routes = {};
  mountShareSettings({ get: (p, fn) => { routes["GET " + p] = fn; }, post: (p, fn) => { routes["POST " + p] = fn; } },
    { shareLinks, load: () => st, save: (patch) => Object.assign(st, patch) });
  const call = (k, body) => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    routes[k]({ body }, res);
    return res;
  };
  assert.equal(call("GET /api/settings/share-links").body.cardReview, true);
  const saved = call("POST /api/settings/share-links", { cardReview: false });
  assert.equal(saved.code, 200);
  assert.equal(saved.body.cardReview, false);
  assert.equal(st.shareCardReview, false);
  assert.equal(st.shareServices, undefined, "the lists are not touched");
  assert.equal(call("GET /api/settings/share-links").body.cardReview, false);
  const bad = call("POST /api/settings/share-links", { cardReview: "no" });
  assert.equal(bad.code, 400);
  assert.match(bad.body.error, /cardReview must be true or false/);
  assert.equal(st.shareCardReview, false);
});

test("cardFields carries the card's genres, three at most, and none without them", () => {
  const sandbox = { window: {}, document: {}, performance: { now: () => 0 }, URLSearchParams, console, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "..", "public", "share-card-make.js"), "utf8"), sandbox);
  const { cardFields } = sandbox.window.RouenShareMake;
  assert.deepEqual([...cardFields({ card: { genres: ["Jazz", "Modal", "Cool", "Hard Bop"] } }).genres], ["Jazz", "Modal", "Cool"]);
  assert.deepEqual([...cardFields({ album: { description: "x." } }).genres], []);
  assert.deepEqual([...cardFields(null).genres], []);
});

test("Home's Pop/Rock buttons: pop, rock and metal, the soft and the catch-alls left out, biggest first (moved out)", () => {
  const items = [
    { title: "Pop/Rock", subtitle: "900 Albums" }, { title: "Albums" }, { title: "Header", hint: "header" },
    { title: "Indie Pop", subtitle: "12 Albums" }, { title: "Soft Rock", subtitle: "40 Albums" }, { title: "Psychedelic Folk-Rock", subtitle: "45 Albums" },
    { title: "Hard Rock", subtitle: "30 Albums" }, { title: "Heavy Metal", subtitle: "50 Albums" },
    { title: "Disco", subtitle: "20 Albums" }, { title: "Polka", subtitle: "5 Albums" },
  ];
  const got = classifyPopRock(items, (s) => parseInt(String(s || ""), 10) || 0);
  assert.deepEqual(got.pop.map((e) => e.title), ["Disco", "Indie Pop"]);
  assert.deepEqual(got.rockmetal.map((e) => e.title), ["Heavy Metal", "Hard Rock"]);
});
