"use strict";
// ---------------------------------------------------------------------------
// 2.1.3-t3: Favourites as a Home row and as a Library Focus item (dev/design/favourites.md). The owner, 2026-12-16:
// "I've also noticed my favourites carousel no long seems to be showing. Nor is it a focus item." Rouen had neither.
//
// The client's half: the row is on Home after Listen later, asks the Library's own query with the Favourites Focus,
// newest in the library first; it says why when empty rather than hide; its title opens the Library focused on
// Favourites alone; a heart set anywhere reads it again; Settings → Home Screen names it. And the Focus sheet shows the
// Favourites section the server sends, first, its chip including then excluding.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ALB = (i) => ({ offset: i, title: "Loved " + i, subtitle: "Artist " + i, image_key: "k" + i });
const ZONE = { zone_id: "z1", display_name: "Zone", state: "stopped", outputs: [],
  settings: { shuffle: false, loop: "disabled", auto_radio: false }, now_playing: null };
const ON = ["unplayed", "history", "later", "favs", "picks", "discover", "random", "library", "lotw", "genres"].map((id) => ({ id, on: true }));
const FACETS = { total: 626, coverage: { genre: 610 }, sources_derived: false, hasPlays: true, facets: [
  { id: "fav", label: "Favourites", total_values: 1, values: [{ value: "fav", label: "Favourites", count: 2 }] },
  { id: "genre", label: "Genre", total_values: 1, values: [{ value: "Jazz", label: "Jazz", count: 88 }] },
] };

const stub = (favs, rows) => `
window.__favs = ${JSON.stringify(favs)};
window.__hearts = "1";
window.__calls = [];
try {
  localStorage.setItem("rra-zone", "z1");
  // The wall as it was left: in Artist order, a tag chosen. Focused on Favourites, the tag goes and the order stays.
  localStorage.setItem("rra-library-view", JSON.stringify({ v: 2, sort: "artist", dir: "asc", seed: 1, played: "never", tag: ["Road trip"] }));
} catch (e) { /* storage optional: the defaults stand */ }
window.__installFetch(function (u) {
  window.__calls.push(u);
  if (u.indexOf("/api/settings/home-rows") > -1) return window.__json({ rows: ${JSON.stringify(rows)} });
  if (u.indexOf("/api/live") > -1) return window.__json({ rev: { hearts: window.__hearts, library: "1" } });
  if (u.indexOf("/api/library/facets") > -1) return window.__json(${JSON.stringify(FACETS)});
  if (u.indexOf("/api/library/albums") > -1 && u.indexOf("fav=fav") > -1) return window.__json({ albums: window.__favs, offset: 0, total: window.__favs.length });
  if (u.indexOf("/api/library/albums") > -1) return window.__json({ albums: [${JSON.stringify(ALB(90))}], offset: 0, total: 1 });
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (u.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (u.indexOf("/api/queue") > -1) return window.__json({ items: [] });
  if (u.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (u.indexOf("/api/") > -1) return window.__json({});
  return undefined;
});`;

const HELPERS = `
  function sec() { return document.querySelector('#home-sections [data-row="favs"]'); }
  function shown(el) { return !!el && !el.classList.contains("hidden") && getComputedStyle(el).display !== "none"; }
  function favAsks() { return window.__calls.filter(function (u) { return u.indexOf("/api/library/albums") > -1 && u.indexOf("fav=fav") > -1; }); }
  function params(u) { var p = new URLSearchParams((u || "").split("?")[1] || ""); var o = {}; p.forEach(function (v, k) { (o[k] = o[k] || []).push(v); }); return o; }
`;

test("THE one for the owner: Favourites is a row on Home, after Listen later, newest in the library first; its title opens the Library focused on Favourites", () => {
  if (!harness.available) return;
  const r = harness.renderPage({ name: "home-favourites", windowSize: "390x844", budgetMs: 15000,
    stub: stub([ALB(1), ALB(2), ALB(3)], ON), driver: HELPERS + `
    await window.__sleep(900);
    var s = sec();
    T("row", s ? { shown: shown(s), title: s.querySelector(".home-section-title").textContent,
      tiles: s.querySelectorAll("#home-favs .album").length, first: (s.querySelector("#home-favs .album") || {}).getAttribute("aria-label"),
      after: s.previousElementSibling ? s.previousElementSibling.dataset.row : null } : null);
    T("asked", params(favAsks()[0]));
    T("named", typeof window.__homeRowTitles === "function" ? window.__homeRowTitles().favs : null);
    var before = window.__calls.length;
    if (s) s.querySelector(".home-section-title").click();
    await window.__sleep(700);
    var wall = window.__calls.slice(before).filter(function (u) { return u.indexOf("/api/library/albums") > -1; });
    T("wall", params(wall[wall.length - 1]));
    var kept = null;
    try { kept = JSON.parse(localStorage.getItem("rra-library-view") || "null"); } catch (e) { kept = null; }
    T("kept", kept && { fav: kept.fav, tag: kept.tag, played: kept.played, sort: kept.sort });
    T("badge", (document.querySelector(".lib-ctl-focus .lib-ctl-badge") || {}).textContent || null);
  ` });
  harness.assertNoPageError(assert, r);
  assert.ok(r.row, "THE one: no Favourites row on Home");
  assert.deepEqual(r.row, { shown: true, title: "Favourites", tiles: 3, first: "Loved 1 by Artist 1", after: "later" });
  assert.deepEqual([r.asked.sort, r.asked.dir, r.asked.fav, r.asked.count], [["added"], ["desc"], ["fav"], ["30"]],
    "not the Library's query with Favourites, newest in the library first");
  assert.equal(r.named, "Favourites", "Settings → Home Screen doesn't name the row");
  assert.deepEqual([r.wall.fav, r.wall.tag, r.wall.played, r.wall.sort], [["fav"], undefined, undefined, ["artist"]],
    "the title didn't open the wall focused on Favourites alone, in the wall's own order");
  assert.deepEqual(r.kept, { fav: ["fav"], tag: [], played: "any", sort: "artist" }, "the focus wasn't kept as a Focus choice is");
  assert.equal(r.badge, "1");
});

test("Favourites' row: none yet says why rather than hide; a heart set anywhere reads it again; switched off, it is neither shown nor asked", () => {
  if (!harness.available) return;
  const r = harness.renderPage({ name: "home-favourites-none", windowSize: "390x844", budgetMs: 20000,
    stub: stub([], ON), driver: HELPERS + `
    await window.__sleep(900);
    T("none", { shown: shown(sec()), tiles: sec().querySelectorAll(".album").length, note: sec().querySelector("#home-favs").textContent });
    window.__favs = [${JSON.stringify(ALB(7))}];
    window.__hearts = "2";
    await window.__sleep(4500);
    T("hearted", sec().querySelectorAll("#home-favs .album").length);
  ` });
  harness.assertNoPageError(assert, r);
  assert.deepEqual([r.none.shown, r.none.tiles], [true, 0], "the row hid itself, as the owner saw it");
  assert.match(r.none.note, /^No favourites yet\. Heart an album in Roon/);
  assert.equal(r.hearted, 1, "a heart set didn't reach the row");
  const off = harness.renderPage({ name: "home-favourites-off", windowSize: "390x844", budgetMs: 15000,
    stub: stub([ALB(1)], ON.map((x) => (x.id === "favs" ? { id: x.id, on: false } : x))), driver: HELPERS + `
    await window.__sleep(900);
    window.__hearts = "2";
    var asked = favAsks().length;
    await window.__sleep(4000);
    T("off", { shown: shown(sec()), more: favAsks().length - asked });
  ` });
  harness.assertNoPageError(assert, off);
  assert.deepEqual(off.off, { shown: false, more: 0 }, "switched off in Settings → Home Screen, yet shown or asked");
});

test("the Library Focus's Favourites: first after Listening, its one chip including then excluding", () => {
  if (!harness.available) return;
  const r = harness.renderPage({ name: "focus-favourites", windowSize: "390x844", budgetMs: 15000,
    stub: stub([ALB(1)], ON), driver: HELPERS + `
    await window.__sleep(500);
    function heads() { return Array.prototype.slice.call(document.querySelectorAll(".lib-sheet-section-head")); }
    function label(h) { return h.querySelector(".lib-sheet-section-label").textContent; }
    function favChip() { var h = heads().filter(function (x) { return label(x) === "Favourites"; })[0]; return h ? h.parentElement.querySelector(".lib-chip") : null; }
    function showAlbums() { Array.prototype.filter.call(document.querySelectorAll(".lib-sheet-foot button"), function (b) { return b.textContent === "Show albums"; })[0].click(); }
    function lastWall() { var w = window.__calls.filter(function (u) { return u.indexOf("/api/library/albums") > -1; }); return params(w[w.length - 1]).fav; }
    document.getElementById("home-library-title").click();
    await window.__sleep(400);
    document.querySelector(".library-controls .lib-ctl-focus").click();
    await window.__sleep(500);
    T("sections", heads().map(label));
    var h = heads().filter(function (x) { return label(x) === "Favourites"; })[0];
    if (h && h.getAttribute("aria-expanded") !== "true") { h.click(); await window.__sleep(150); }
    T("chip", favChip() ? favChip().textContent : null);
    T("foot", (document.querySelector(".lib-sheet-note") || {}).textContent);
    favChip().click();
    await window.__sleep(150);
    showAlbums();
    await window.__sleep(400);
    T("include", lastWall());
    document.querySelector(".library-controls .lib-ctl-focus").click();
    await window.__sleep(500);
    favChip().click();
    await window.__sleep(150);
    showAlbums();
    await window.__sleep(400);
    T("exclude", lastWall());
  ` });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.sections.slice(0, 2), ["Listening", "Favourites"], "no Favourites section, or not first");
  assert.equal(r.chip, "Favourites (2)");
  assert.doesNotMatch(String(r.foot), /favourites/i, "the sheet still says Roon's favourites can't be read");
  assert.deepEqual(r.include, ["fav"]);
  assert.deepEqual(r.exclude, ["!fav"]);
});

// A server not up yet, or failing a moment: the row asks again by itself, and the layout is read again once it answers.
const DOWN = (layoutDown, favsDown) => `
window.__up = ${!layoutDown};
window.__favFail = ${favsDown};
window.__rouenFavsSoonMs = 1500;
window.__calls = [];
window.__installFetch(function (u) {
  window.__calls.push(u);
  if (u.indexOf("/api/settings/home-rows") > -1) return window.__up ? window.__json({ rows: ${JSON.stringify(ON)} }) : window.__json({ error: "starting" }, 503);
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: window.__up });
  if (u.indexOf("/api/live") > -1) return window.__json({ rev: { hearts: "1", library: "1" } });
  if (u.indexOf("/api/library/albums") > -1 && u.indexOf("fav=fav") > -1) {
    return window.__favFail ? window.__json({ error: "boom" }, 500) : window.__json({ albums: [${JSON.stringify(ALB(4))}], offset: 0, total: 1 });
  }
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [] });
  if (u.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (u.indexOf("/api/") > -1) return window.__json({});
  return undefined;
});`;

test("Favourites' row: a failed ask is asked again by itself, with no heart or library change to prompt it", () => {
  if (!harness.available) return;
  const r = harness.renderPage({ name: "home-favourites-retry", windowSize: "390x844", budgetMs: 15000,
    stub: DOWN(false, true), driver: HELPERS + `
    await window.__sleep(900);
    T("failed", { shown: shown(sec()), note: sec().querySelector("#home-favs").textContent });
    window.__favFail = false;
    await window.__sleep(3000);
    T("again", sec().querySelectorAll("#home-favs .album").length);
  ` });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.failed, { shown: true, note: "Couldn’t load." });
  assert.equal(r.again, 1, "the row stayed on its failure until a heart or the library changed");
});

test("opened while the server restarts (an in-app update): Favourites shows once the server answers, not after a reload", () => {
  if (!harness.available) return;
  const r = harness.renderPage({ name: "home-favourites-start", windowSize: "390x844", budgetMs: 15000,
    stub: DOWN(true, false), driver: HELPERS + `
    await window.__sleep(1000);
    T("down", shown(sec()));
    window.__up = true;
    await window.__sleep(4000);
    T("up", { shown: shown(sec()), tiles: sec().querySelectorAll("#home-favs .album").length,
      after: sec().previousElementSibling ? sec().previousElementSibling.dataset.row : null });
  ` });
  harness.assertNoPageError(assert, r);
  assert.equal(r.down, false);
  assert.deepEqual(r.up, { shown: true, tiles: 1, after: "later" }, "the layout read while the server was down stood: the row stays hidden");
});
