"use strict";
// ---------------------------------------------------------------------------
// The Shelf as rows on a phone or a tablet held upright (dev/design/shelf-rows.md, 2.0.9-t6; Mandarin's item 569): the
// albums down the screen, each row its cover, the artist over the album, and the genre at the right edge; the album in
// front marked and at the top on entering, the gestures' help waiting. On its side and on a desktop, the 3D shelf.
// A tap on a row opens its album page at once (2.1.2-t2: the remote's own, shelf-handoff.js), as a tap on the case in
// front does once it has turned. The list is made by the REAL lib/shelf.js.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");
const { buildShelf, shelfSignature } = require("../../lib/shelf");

const GENRES = ["Jazz", "Electronic", "Pop/Rock", "Folk"];
const RECORDS = Array.from({ length: 30 }, (_, i) => ["Band " + String(i).padStart(2, "0"), "Record " + i, [GENRES[i % 4]]]);
RECORDS.push(["Miles Davis", "Kind of Blue", ["Jazz"]]);
const SHELF = buildShelf(
  RECORDS.map(([artist, title, g], i) => ({ offset: 100 + i, title, subtitle: artist, image_key: "k" + i, g, f: artist.toLowerCase() })),
  { genresOf: (al) => al.g, firstOf: (al) => al.f });
const ANSWER = Object.assign({ total: SHELF.albums.length, rev: "1", sig: shelfSignature(SHELF) }, SHELF);

const STUB = `
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
window.cancelAnimationFrame = function (id) { clearTimeout(id); };
try { localStorage.clear(); localStorage.setItem("rra-zone", "z1"); } catch (e) { /* storage is always there here */ }
window.__installFetch(function (u) {
  if (u.indexOf("/api/shelf/albums") > -1) return window.__json(${JSON.stringify(ANSWER)});
  if (u.indexOf("/api/live") > -1) return window.__json({ rev: { library: "1", settings: "1" } });
  if (u.indexOf("/api/settings/display") > -1) return window.__json({ enabled: false, seconds: 10, shelf: true });
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [{ zone_id: "z1", display_name: "Lounge", state: "stopped" }] });
  if (u.indexOf("/api/zone-state") > -1) return window.__json({ zone: { zone_id: "z1", display_name: "Lounge", state: "stopped", now_playing: null } });
  if (u.indexOf("/api/album") > -1) return window.__json({ tracks: [{ title: "So What" }] });
  return undefined;
});`;

const DRIVER = `
  var __st = document.createElement("style"); __st.textContent = "*, *::before { transition: none !important; }"; document.head.appendChild(__st);
  var S = function () { return window.__shelfState(); };
  for (var i = 0; i < 80 && !(S() && S().N); i++) await window.__sleep(100);
  await window.__sleep(600);
  var $ = function (s) { return document.querySelector(s); };
  var box = function (e) { return e.getBoundingClientRect(); };
  var visible = function (s) { var e = $(s); return !!e && getComputedStyle(e).display !== "none" && box(e).height > 0; };
  var rows = Array.prototype.slice.call(document.querySelectorAll("#rows .row"));
  var front = $("#rows .row.is-front");
  var L = $("#rows");
  var read = function (r) { return r && { artist: r.querySelector(".row-artist").textContent, album: r.querySelector(".row-album").textContent,
    genre: r.querySelector(".row-genre").textContent, cover: !!r.querySelector(".row-cover img"), label: r.getAttribute("aria-label") }; };
  var atEnd = L.scrollTop >= L.scrollHeight - L.clientHeight - 1;
  // The page gives the stage the keys itself (an album closed, the help dismissed): no brass ring round it (2.1.2-t1).
  $("#stage").focus({ preventScroll: true });
  T("ring", { keys: document.activeElement === $("#stage"), fv: $("#stage").matches(":focus-visible"), outline: getComputedStyle($("#stage")).outlineStyle });
  T("look", { rows: document.documentElement.classList.contains("shelf-rows"), stage: visible("#scene"), list: visible("#rows"),
    drawn: rows.length, fronts: document.querySelectorAll("#rows .row.is-front").length,
    front: front && front.querySelector(".row-album").textContent, title: S().title,
    frontAtTop: !!front && (Math.abs(box(front).top - box(L).top) < 8 || (atEnd && box(front).bottom <= box(L).bottom + 1)),
    height: rows[0] ? Math.round(box(rows[0]).height) : 0, help: getComputedStyle($("#help")).display !== "none" });
  if (document.documentElement.classList.contains("shelf-rows")) {
    // the stage (kept for its note) has the rows' box, and not from --foot-h: layout() writes that from the stage's own
    // ResizeObserver, so a stage sized by it resized itself there ("ResizeObserver loop", 820x1180, 2.0.9-t6)
    var sb = box($("#stage")), lb = box(L);
    $("#screen").style.setProperty("--foot-h", "300px");
    T("stage", { overRows: Math.abs(sb.top - lb.top) < 1 && Math.abs(sb.bottom - lb.bottom) < 1, moved: Math.round(box($("#stage")).bottom - sb.bottom) });
    $("#screen").style.removeProperty("--foot-h");
    L.scrollTop = window.__shelfOrder().indexOf("Kind of Blue") * 68;
    L.dispatchEvent(new Event("scroll"));   // this harness runs no frames, so a scroll set here is not announced by itself
    await window.__sleep(200);
    var kob = Array.prototype.find.call(document.querySelectorAll("#rows .row"), function (r) { return r.querySelector(".row-album").textContent === "Kind of Blue"; });
    T("kob", read(kob));
    // where the page would go, without going (the Navigation API's navigate event, cancelled)
    navigation.addEventListener("navigate", function (e) { window.__went = new URL(e.destination.url).pathname; if (e.cancelable) e.preventDefault(); });
    if (kob) { kob.click(); await window.__sleep(60); }
    var handed = JSON.parse(sessionStorage.getItem("rra-modal") || "null");
    T("opened", { went: window.__went || null, title: S().title, album: handed && handed.album.title, source: handed && handed.source });
  }
`;

test("Shelf rows on an upright phone or tablet; the 3D shelf on its side and on a desktop", { skip: !harness.available }, async (t) => {
  for (const size of ["390x844", "820x1180"]) {
    const r = harness.renderPage({ name: "shelf-rows-" + size, page: "shelf", windowSize: size, budgetMs: 30000, stub: STUB, driver: DRIVER });
    harness.assertNoPageError(assert, r);
    await t.test("THE one (the owner), " + size + ": rows, not the stage; the album in front marked and at the top", () => {
      assert.deepEqual([r.look.rows, r.look.stage, r.look.list], [true, false, true]);
      assert.ok(r.look.drawn >= 8 && r.look.drawn < 31, "rows drawn: " + r.look.drawn);
      assert.equal(r.look.fronts, 1);
      assert.equal(r.look.front, r.look.title, "the row marked is not the album in front");
      assert.equal(r.look.frontAtTop, true);
      assert.equal(r.look.height, 60);
      assert.equal(r.look.help, false, "the gestures' help shown over rows");
    });
    await t.test(size + ": no brass ring round the rows when the shelf has the keys (2.1.2-t1, the owner's iPad held upright)", () => {
      assert.deepEqual(r.ring, { keys: true, fv: true, outline: "none" });
    });
    await t.test(size + ": the stage stands over the rows, its size not taken from the bar's --foot-h", () => {
      assert.deepEqual(r.stage, { overRows: true, moved: 0 });
    });
    await t.test(size + ": a row is its cover, the artist over the album, and the genre; a tap opens its album page at once", () => {
      assert.deepEqual(r.kob, { artist: "Miles Davis", album: "Kind of Blue", genre: "Jazz", cover: true, label: "Kind of Blue by Miles Davis" });
      assert.deepEqual(r.opened, { went: "/", title: "Kind of Blue", album: "Kind of Blue", source: "shelf" });
    });
  }
  for (const size of ["844x390", "1440x900"]) {
    const r = harness.renderPage({ name: "shelf-rows-" + size, page: "shelf", windowSize: size, budgetMs: 30000, stub: STUB, driver: DRIVER });
    harness.assertNoPageError(assert, r);
    await t.test(size + ": the 3D shelf, no rows", () => assert.deepEqual([r.look.rows, r.look.stage, r.look.list], [false, true, false]));
    await t.test(size + ": no brass ring round the shelf when it has the keys (2.1.2-t1)", () => assert.deepEqual(r.ring, { keys: true, fv: true, outline: "none" }));
  }
});
