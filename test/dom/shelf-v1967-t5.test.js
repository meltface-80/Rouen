"use strict";
// ---------------------------------------------------------------------------
// v1.9.67-t5 (the owner, 2026-10-26/27; dev/design/album-view.md): the Order tab's By catalogue №. The list is made
// by the REAL lib/shelf.js, so its shape is the server's. (t5's Shelf album view, unfolding from the turned case, went
// in 2.1.2-t2: an album opens on the album page, shelf-handoff.test.js.)
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");
const { buildShelf, shelfSignature } = require("../../lib/shelf");
const { KINDS } = require("../../lib/release-facts");

// [artist, title, genres, label, catalogue number, type, year]
const RECORDS = [
  ["Aphex Twin", "Richard D. James Album", ["Electronic"], "Warp", "WARP 43", "album", 1996],
  ["Aphex Twin", "Windowlicker", ["Electronic"], "Warp", "WAP 105", "ep", 1999],
  ["Autechre", "Tri Repetae", ["Electronic"], "Warp", "WARP 38", "album", 1995],
  ["Boards of Canada", "Music Has the Right to Children", ["Electronic"], "Warp", "WARP 55", "album", 1998],
  ["Burial", "Untrue", ["Electronic"], "Hyperdub", "HDBCD002", "album", 2007],
  ["Burial", "Archangel", ["Electronic"], "Hyperdub", "HDB008", "single", 2007],
  ["Kode9 & The Spaceape", "Memories of the Future", ["Electronic"], "Hyperdub", "HDBCD001", "album", 2006],
  ["Bonobo", "Black Sands", ["Electronic"], "Ninja Tune", "ZEN 148", "album", 2010],
  ["Amon Tobin", "Supermodified", ["Electronic"], "Ninja Tune", "ZEN 49", "album", 2000],
  ["Gas", "Pop", ["Electronic"], "Kompakt", "KOMPAKT 360", "album", 2000],
  ["Miles Davis", "Kind of Blue", ["Jazz"], "Columbia", "CL 1355", ["album", "live"], 1959],
  ["Radiohead", "Kid A", ["Pop/Rock", "Electronic"], null, null, "album", 2000],
  ["Sade", "Diamond Life", ["R&B"], null, null, null, 1984],
  ["Various", "Trainspotting", ["Pop/Rock"], "EMI", null, "soundtrack", 1996],
];
const canon = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/^the /, "");
const SHELF = buildShelf(
  RECORDS.map(([artist, title, g, l, c, ty, y], i) => ({ offset: 100 + i, title, subtitle: artist, image_key: "k" + i, g, f: canon(artist), l, c, ty, y })),
  { genresOf: (al) => al.g, firstOf: (al) => al.f, yearOf: (al) => al.y, labelOf: (al) => al.l, catOf: (al) => al.c, typeOf: (al) => al.ty });
const ANSWER = Object.assign({ total: SHELF.albums.length, rev: "1.0", sig: shelfSignature(SHELF), kinds: KINDS }, SHELF);
const ZONE = { zone_id: "z1", display_name: "Living Room", state: "paused" };
const TRACKS = { tracks: [{ title: "Untitled" }, { title: "Archangel" }, { title: "Near Dark" }, { title: "Ghost Hardware" }], discs: null };

const stub = (look) => `
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
window.cancelAnimationFrame = function (id) { clearTimeout(id); };
navigation.addEventListener("navigate", function (e) { if (e.cancelable) e.preventDefault(); });
window.__posts = [];
try { localStorage.clear(); localStorage.setItem("rra-zone", "z1"); localStorage.setItem("rra-shelf-look", ${JSON.stringify(look)});
      localStorage.setItem("rra-shelf-help", JSON.stringify({ seen: "1.9.67", never: true })); } catch (e) { /* always there here */ }
window.__installFetch(function (u, o) {
  if (o && o.method === "POST") window.__posts.push({ url: u, body: JSON.parse(o.body) });
  if (u.indexOf("/api/shelf/albums") > -1) return window.__json(${JSON.stringify(ANSWER)});
  if (u.indexOf("/api/live") > -1) return window.__json({ rev: { library: "1.0", settings: "1" } });
  if (u.indexOf("/api/settings/display") > -1) return window.__json({ enabled: false, seconds: 10 });
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (u.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (u.indexOf("/api/album?") > -1) return window.__json(${JSON.stringify(TRACKS)});
  if (u.indexOf("/api/update/status") > -1) return window.__json({ current: "1.9.67-t5" });
  if (u.indexOf("/api/play") > -1) return window.__json({ ok: true });
  return undefined;
});`;
const HELPERS = `
  var __st = document.createElement("style");
  __st.textContent = "*, *::before, *::after { transition: none !important; animation: none !important; }";
  document.head.appendChild(__st);
  var S = function () { return window.__shelfState(); };
  for (var i = 0; i < 80 && !(S() && S().N); i++) await window.__sleep(100);
  await window.__sleep(400);
  var stage = document.getElementById("stage");
  function $(s) { return document.querySelector(s); }
  function tile(cat, id) { return $('.tile[data-cat="' + cat + '"][data-id="' + id + '"]'); }
  function tabTo(t) { $('.tab[data-tab="' + t + '"]').click(); }
  function texts(sel) { return Array.prototype.map.call(document.querySelectorAll(sel), function (e) { return e.textContent; }); }
  async function idle() { for (var i = 0; i < 200 && S().mode !== "idle"; i++) await window.__sleep(50); return S(); }
  var pid = 20;
  function pe(type, x, y, id) { stage.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, pointerType: "touch", isPrimary: true })); }
  function tap(x, y) { var id = ++pid; pe("pointerdown", x, y, id); pe("pointerup", x, y, id); }
  async function slide(x, y, dx) { var id = ++pid; pe("pointerdown", x, y, id); for (var k = 1; k <= 6; k++) { pe("pointermove", x + dx * k / 6, y, id); await window.__sleep(16); } pe("pointerup", x + dx, y, id); await window.__sleep(80); }
  function mid(el) { var r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  function front() { return $('.it[data-v="' + Math.round(S().p) + '"]'); }
  function box(el) { var b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; }
  var shown = function (sel) { var el = $(sel); return !!el && !el.classList.contains("hidden"); };
  function disp(sel) { return getComputedStyle($(sel)).display; }
`;
const render = (name, look, driver, size) => harness.renderPage({ name, page: "shelf", windowSize: size || "1440x900", budgetMs: 40000, stub: stub(look), driver: HELPERS + driver });
const byCat = (x, y) => {
  if (!x.c !== !y.c) return x.c ? -1 : 1;
  const n = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  return n.compare(x.c || "", y.c || "") || n.compare(x.t, y.t);
};

test("Order: By catalogue № — the numbers in order across every label, the unnumbered last by artist, no tabs, a chip (v1.9.67-t5)", { skip: !harness.available }, async (t) => {
  const r = render("shelf-t5-catno", "spines", `
    tabTo("order");
    T("tiles", texts('.tile[data-cat="order"] .t-name'));
    tile("order", "catno").click(); await idle(); await window.__sleep(200);
    T("byCat", { list: window.__shelfOrder(), tabs: document.querySelectorAll(".it .side.l .sp-tab").length, chips: texts("#chips .chip > span"), order: $("#shelf-order").textContent,
                 pressed: tile("order", "catno").getAttribute("aria-pressed") });
    tile("order", "artist").click(); await idle();
    T("back", { order: $("#shelf-order").textContent, chips: texts("#chips .chip > span") });
  `);
  harness.assertNoPageError(assert, r);
  await t.test("THE one: the order, between By label and By year", () => {
    assert.deepEqual(r.tiles, ["A → Z by artist", "By label and catalogue №", "By catalogue №", "By year", "Random order"]);
    assert.deepEqual(r.byCat.list, SHELF.albums.slice().sort(byCat).map((a) => a.t));
    assert.equal(r.byCat.tabs, 0);
    assert.deepEqual([r.byCat.chips, r.byCat.order, r.byCat.pressed], [["By catalogue №"], "By catalogue №", "true"]);
  });
  await t.test("the artist order again: no chip", () => assert.deepEqual(r.back, { order: "A → Z by artist", chips: [] }));
});
