"use strict";
// lib/qobuz-review.js (2.0.9): an album's Qobuz review, from Qobuz's API first and its website only when the API
// fails. The owner, 2026-12-12: the album views' reviews had gone, on the web page and in the app alike; the owner's
// log showed Qobuz's website answering Rouen's search with HTTP 403.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createQobuzReview, API } = require("../../lib/qobuz-review");
const { lookupOnce } = require("../../lib/lookup-once");

const normalize = (/** @type {string} */ s) => String(s || "").toLowerCase().normalize("NFKD")
  .replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
const stripHtml = (/** @type {string} */ s) => String(s || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/?p[^>]*>/gi, "\n\n")
  .replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim();

const REVIEW = "<p>Recorded as the band came apart, <b>Rumours</b> turned private heartbreak into the most polished pop of "
  + "its decade, and sold forty million copies doing it.</p><p>© Stephen Thomas Erlewine /TiVo</p>";

/** @param {Error} e */
const refused = () => Object.assign(new Error("HTTP 403"), {});

/**
 * A Qobuz that answers by address: `api` maps an endpoint ("album/search", "album/get") to an answer or an Error;
 * `site` the website's pages the same way (an Error: refused). Every request is kept, with its headers.
 * @param {{ api?: Record<string, any>, site?: Record<string, any>, token?: string | null }} o
 */
function rig(o) {
  /** @type {Array<{ kind: string, url: string, headers: Record<string, string> }>} */
  const asked = [];
  const answer = (/** @type {any} */ v) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(typeof v === "function" ? v() : v));
  const review = createQobuzReview({
    httpJson: (url, headers) => {
      asked.push({ kind: "api", url, headers });
      const ep = url.slice(API.length).split("?")[0];
      return answer(o.api && ep in o.api ? o.api[ep] : new Error("HTTP 404"));
    },
    httpText: (url, headers) => {
      asked.push({ kind: "site", url, headers });
      const page = url.includes("/search?") ? "search" : "album";
      return answer(o.site && page in o.site ? o.site[page] : refused());
    },
    wait: async () => {},
    appId: () => "942852567",
    token: () => (o.token === undefined ? null : o.token),
    normalize, stripHtml, browserUa: "UA",
  });
  return { review, asked };
}

const RUMOURS = { id: "0603497899", title: "Rumours", version: null, artist: { name: "Fleetwood Mac" } };
const RUMOURS_GET = { id: "0603497899", title: "Rumours", artist: { name: "Fleetwood Mac" }, description: REVIEW,
  label: { name: "Warner Records" }, release_date_original: "1977-02-04" };

test("THE one (the owner's log): the website refuses (403), and the review comes from Qobuz's API", async () => {
  const { review, asked } = rig({ api: { "album/search": { albums: { items: [RUMOURS] } }, "album/get": RUMOURS_GET } });
  const r = await review.lookup("Rumours", "Fleetwood Mac");
  assert.ok(r, "an answer");
  assert.match(String(r.description), /^Recorded as the band came apart, Rumours turned private heartbreak/);
  assert.doesNotMatch(String(r.description), /TiVo|Erlewine/, "the attribution line is off");
  assert.equal(r.year, "1977");
  assert.equal(r.label, "Warner Records");
  assert.equal(r.source, "Qobuz");
  assert.match(String(r.url), /0603497899/);
  assert.deepEqual(asked.filter((a) => a.kind === "site"), [], "the refusing website is not asked once the API answered");
});

test("the API's album is the one by this artist, with this title — not the first it lists", async () => {
  const other = { id: "111", title: "Rumours", artist: { name: "The Rumour Mill" } };
  const live = { id: "222", title: "Greatest Hits", artist: { name: "Fleetwood Mac" } };
  const { review, asked } = rig({ api: { "album/search": { albums: { items: [other, live, RUMOURS] } }, "album/get": RUMOURS_GET } });
  await review.lookup("Rumours", "Fleetwood Mac");
  const get = asked.find((a) => a.url.includes("album/get"));
  assert.ok(get && /album_id=0603497899/.test(get.url), get && get.url);
});

test("the API has no such album: nothing from Qobuz, and the refusing website is not asked", async () => {
  const { review, asked } = rig({ api: { "album/search": { albums: { items: [{ id: "9", title: "Tusk", artist: { name: "Fleetwood Mac" } }] } } } });
  assert.equal(await review.lookup("Rumours", "Fleetwood Mac"), null);
  assert.deepEqual(asked.map((a) => a.kind), ["api"]);
});

test("the API fails: the website, as before", async () => {
  const site = {
    search: '<a href="/us-en/album/rumours-fleetwood-mac/0603497899">Rumours</a>',
    album: "<h2>Album Review: Fleetwood Mac - Rumours</h2><p>Recorded as the band came apart, it turned heartbreak into the most "
      + "polished pop of its decade.</p><h3>About the album</h3>Released on 2/4/1977 by <a>Warner Records</a>",
  };
  const { review } = rig({ api: { "album/search": new Error("HTTP 400") }, site });
  const r = await review.lookup("Rumours", "Fleetwood Mac");
  assert.ok(r);
  assert.match(String(r.description), /^Recorded as the band came apart/);
  assert.equal(r.label, "Warner Records");
  assert.equal(r.year, "1977");
});

test("the API down (503) and the website refusing (403): the 503 is thrown, and \"no review\" is not remembered", async () => {
  const { review } = rig({ api: { "album/search": new Error("HTTP 503") } });
  await assert.rejects(() => review.lookup("Rumours", "Fleetwood Mac"), /HTTP 503/);
  // Through the cache the album view and the labels scan use: asked again next time, and the scan sees the outage.
  const store = new Map();
  assert.equal(await lookupOnce(store, "k", () => review.lookup("Rumours", "Fleetwood Mac")), null);
  assert.equal(store.has("k"), false, "a failure that may pass is not kept as \"no review\"");
  await assert.rejects(() => lookupOnce(store, "k", () => review.lookup("Rumours", "Fleetwood Mac"), { throwPassing: true }), /HTTP 503/);
});

test("the API's album found, its details down (500): the website is tried, and the failure that may pass thrown", async () => {
  const { review, asked } = rig({ api: { "album/search": { albums: { items: [RUMOURS] } }, "album/get": new Error("HTTP 500") } });
  await assert.rejects(() => review.lookup("Rumours", "Fleetwood Mac"), /HTTP 500/);
  assert.ok(asked.some((a) => a.kind === "site"));
});

test("the API refusing for good (400) and the website too (403): a refusal, remembered as no review", async () => {
  const { review } = rig({ api: { "album/search": new Error("HTTP 400") } });
  const store = new Map();
  assert.equal(await lookupOnce(store, "k", () => review.lookup("Rumours", "Fleetwood Mac")), null);
  assert.equal(store.has("k"), true);
});

test("a signed-in user's token refused (401, expired): asked again without it, and the review still comes", async () => {
  const { review, asked } = rig({ token: "stale", api: {
    "album/search": () => (asked[asked.length - 1].headers["X-User-Auth-Token"] ? Promise.reject(new Error("HTTP 401")) : { albums: { items: [RUMOURS] } }),
    "album/get": () => (asked[asked.length - 1].headers["X-User-Auth-Token"] ? Promise.reject(new Error("HTTP 401")) : RUMOURS_GET),
  } });
  const r = await review.lookup("Rumours", "Fleetwood Mac");
  assert.ok(r && r.description);
  assert.deepEqual(asked.map((a) => a.kind), ["api", "api", "api", "api"], "each read once with the token, once without; the website never");
});

test("titles whose words are the same (\"Led Zeppelin II\", \"Led Zeppelin\"): the one exactly as asked wins", async () => {
  const one = { id: "1", title: "Led Zeppelin", artist: { name: "Led Zeppelin" } };
  const four = { id: "4", title: "Led Zeppelin IV", artist: { name: "Led Zeppelin" } };
  const two = { id: "2", title: "Led Zeppelin II", artist: { name: "Led Zeppelin" } };
  const { review, asked } = rig({ api: { "album/search": { albums: { items: [one, four, two] } }, "album/get": { id: "2", description: null } } });
  await review.lookup("Led Zeppelin II", "Led Zeppelin");
  const get = asked.find((a) => a.url.includes("album/get"));
  assert.ok(get && /album_id=2(&|$)/.test(get.url), get && get.url);
});

test("a year from the day the album went on Qobuz is read as a date (seconds since 1970), never as its digits", async () => {
  const get = Object.assign({}, RUMOURS_GET, { release_date_original: null, released_at: 223862400 });
  const { review } = rig({ api: { "album/search": { albums: { items: [RUMOURS] } }, "album/get": get } });
  assert.equal((await review.lookup("Rumours", "Fleetwood Mac")).year, "1977");
});

test("the app_id always; the user's own token only when Rouen is signed in to Qobuz", async () => {
  const api = { "album/search": { albums: { items: [RUMOURS] } }, "album/get": RUMOURS_GET };
  const out = rig({ api });
  await out.review.lookup("Rumours", "Fleetwood Mac");
  for (const a of out.asked) {
    assert.match(a.url, /[?&]app_id=942852567(&|$)/);
    assert.equal(a.headers["X-App-Id"], "942852567");
    assert.equal("X-User-Auth-Token" in a.headers, false);
  }
  const signed = rig({ api, token: "tok" });
  await signed.review.lookup("Rumours", "Fleetwood Mac");
  for (const a of signed.asked) assert.equal(a.headers["X-User-Auth-Token"], "tok");
});

test("the API's review opening with a dash in its prose is kept: its artist was checked on the record, not read from the text", async () => {
  const text = "Released in 1977 \u2013 at the height of the band's troubles, it turned heartbreak into the decade's most polished pop.";
  const get = Object.assign({}, RUMOURS_GET, { description: `<p>${text}</p>` });
  const { review } = rig({ api: { "album/search": { albums: { items: [RUMOURS] } }, "album/get": get } });
  assert.equal((await review.lookup("Rumours", "Fleetwood Mac")).description, text);
});

test("the API's review with this artist's dateline (\"Fleetwood Mac - Rumours\"): the dateline is taken off", async () => {
  const get = Object.assign({}, RUMOURS_GET, { description: "<p>Fleetwood Mac - Rumours Recorded as the band came apart, it turned heartbreak into the most polished pop.</p>" });
  const { review } = rig({ api: { "album/search": { albums: { items: [RUMOURS] } }, "album/get": get } });
  assert.match(String((await review.lookup("Rumours", "Fleetwood Mac")).description), /^Recorded as the band came apart/);
});

test("the website's review whose heading names another act is not this album's: nothing from Qobuz", async () => {
  const site = {
    search: '<a href="/us-en/album/rumours-fleetwood-mac/0603497899">Rumours</a>',
    album: "<h2>Album Review: The Guess Who - Rumours</h2><p>A long paragraph about a different band entirely and their record, "
      + "at length.</p><h3>About the album</h3>",
  };
  const { review } = rig({ api: { "album/search": new Error("HTTP 400") }, site });
  assert.equal(await review.lookup("Rumours", "Fleetwood Mac"), null);
});

test("an edition's title (\"Rumours (Super Deluxe)\") still finds the album by its words", async () => {
  const deluxe = { id: "333", title: "Rumours", version: "Super Deluxe", artist: { name: "Fleetwood Mac" } };
  const { review, asked } = rig({ api: { "album/search": { albums: { items: [deluxe] } }, "album/get": RUMOURS_GET } });
  await review.lookup("Rumours (Super Deluxe)", "Fleetwood Mac");
  assert.ok(asked.some((a) => /album_id=333/.test(a.url)));
});
