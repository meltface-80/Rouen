"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t42: the Library wall's first page kept on the device (dev/design/device-cache.md §3.2), on the real wall.
//
// Owner, 2026-12-15: "The apps need better caching for covers, track lists and UI elements". Opening the Library
// cleared the wall to skeletons until its first page came, every time. Now the first page as last read is drawn the
// moment the wall opens, then read again behind and painted over tile by tile: tiles that are the same stay (the same
// elements), so nothing flickers. A tile tapped before the live page comes opens the album by its title and artist.
// The logic's own cases (views, 503s, errors, storage) are test/unit/lib-wall-pages.test.js; the profile switch that
// drops the page is test/dom/profiles.test.js.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ALBUMS = Array.from({ length: 70 }, (_, i) =>
  ({ offset: i, title: "Album " + i, subtitle: "Artist " + (i % 7), image_key: "k" + i }));

const STUB = `
window.__lib = { albums: ${JSON.stringify(ALBUMS)}, delay: 0, status: 200 };
window.__installFetch(function (url) {
  if (url.indexOf("/api/library/facets") > -1)
    return window.__json({ total: window.__lib.albums.length, dated: 0, decades: [], sources: [], hasPlays: true });
  if (url.indexOf("/api/library/albums") > -1) {
    var q = new URLSearchParams(url.split("?")[1]);
    var off = +q.get("offset"), count = +q.get("count");
    var lib = window.__lib;
    var pre = (q.get("prefix") || "").toLowerCase();
    var all = lib.albums.filter(function (a) {
      return !pre || a.title.toLowerCase().indexOf(pre) === 0 || a.subtitle.toLowerCase().indexOf(pre) === 0; });
    var answer = function () {
      return lib.status === 200 ? window.__json({ albums: all.slice(off, off + count), offset: off, total: all.length })
        : window.__json({ error: "Reading your library…" }, lib.status);
    };
    if (!lib.delay) return answer();
    return new Promise(function (r) { setTimeout(function () { r(answer()); }, lib.delay); });
  }
  if (url.indexOf("/api/album?") > -1) return new Promise(function () {});   // the album view stays at Loading…
  if (url.indexOf("/api/zones") > -1)
    return window.__json({ zones: [{ zone_id: "z1", display_name: "Zone", state: "stopped", outputs: [] }] });
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: null });
  if (url.indexOf("/api/queue") > -1)      return window.__json({ items: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  return undefined;
});
try { localStorage.removeItem("rra-library-view"); localStorage.removeItem("rra-libwall-v1"); } catch (e) {}
`;

const DRIVER = `
  await window.__sleep(600);
  var grid = document.getElementById("album-grid");
  function tiles() { return Array.prototype.filter.call(grid.children, function (c) { return c.__tileKey; }); }
  function names() { return tiles().map(function (t) { return JSON.parse(t.__tileKey.slice(8))[1]; }); }
  function count() { return document.getElementById("album-count").textContent; }
  function openWall() { document.getElementById("home-library-title").click(); }

  // Never kept: the first open waits for its page, as before.
  window.__lib.delay = 1500;
  openWall();
  await window.__sleep(400);
  T("first", { tiles: tiles().length, skeletons: grid.children.length });
  await window.__sleep(1800);
  var kept = JSON.parse(localStorage.getItem(window.RouenLibWallPages.KEPT));
  T("firstLive", { tiles: tiles().length, kept: kept.albums.length, total: kept.total, view: kept.view });

  // Back to Home, the library changed, the wall opened again.
  window.__showHome();
  await window.__sleep(300);
  window.__lib.albums = window.__lib.albums.slice();
  window.__lib.albums[1] = Object.assign({}, window.__lib.albums[1], { title: "Album 1 (Remastered)" });
  window.__lib.albums.push({ offset: 70, title: "Album 70", subtitle: "Artist 0", image_key: "k70" });
  openWall();
  await window.__sleep(400);
  var at = tiles();
  at.forEach(function (t, i) { t.__mark = i; });
  T("kept", { tiles: at.length, first: names().slice(0, 3), count: count(),
    banner: document.getElementById("status-banner").classList.contains("hidden") });
  await window.__sleep(1800);
  var now = tiles().slice(0, 60);
  T("live", { tiles: tiles().length, first: names().slice(0, 3), count: count(),
    same: now.filter(function (t, i) { return t.__mark === i; }).length,
    changed: now[1].__mark === undefined,
    kept: JSON.parse(localStorage.getItem(window.RouenLibWallPages.KEPT)).albums[1].title });

  // A "Starts with…" filter (its page never kept: the wall never opens under one), then cleared: the wall's page back
  // at once, as the view changes back to the one it was kept for.
  document.querySelector(".topbar-row .lib-filter-btn").click();
  await window.__sleep(200);
  var input = document.querySelector(".lib-filter-input");
  input.value = "Artist 3";
  input.dispatchEvent(new Event("input"));
  await window.__sleep(1800);
  T("filtered", { tiles: tiles().length, keptView: JSON.parse(localStorage.getItem(window.RouenLibWallPages.KEPT)).view });
  document.querySelector(".lib-filter-clear").click();
  await window.__sleep(400);
  T("cleared", { tiles: tiles().length, first: names().slice(0, 2) });
  await window.__sleep(1800);

  // A kept tile tapped before the live page comes.
  window.__showHome();
  await window.__sleep(300);
  window.__lib.delay = 4000;
  window.__calls.length = 0;
  openWall();
  await window.__sleep(400);
  tiles()[1].click();
  await window.__sleep(300);
  var ask = window.__calls.filter(function (u) { return u.indexOf("/api/album?") > -1; })[0] || "";
  var p = new URLSearchParams(ask.split("?")[1] || "");
  T("tap", { title: p.get("title"), subtitle: p.get("subtitle"), open: !!window.__currentAlbum });
`;

function run(name, windowSize) {
  const r = harness.renderPage({ name, windowSize, stub: STUB, driver: DRIVER, budgetMs: 30000 });
  harness.assertNoPageError(assert, r);
  return r;
}

for (const [label, size] of [["phone", "390x844"], ["desktop", "1440x900"]]) {
  test(`the Library wall's first page kept and drawn at once (${label}, device-cache.md §3.2)`, async (t) => {
    if (!harness.available) return;
    const r = run("library-wall-kept-" + label, size);
    await t.test("never kept: the first open waits for its page", () => {
      assert.equal(r.first.tiles, 0, "tiles drawn before any page was read");
      assert.ok(r.first.skeletons > 0, "precondition: no skeletons while the page was on its way");
      assert.ok(r.firstLive.tiles >= 60);
      assert.equal(r.firstLive.kept, 60, "the first page not kept, or more than it");
      assert.equal(r.firstLive.total, 70);
      assert.match(r.firstLive.view, /sort=/);
    });
    await t.test("THE one: the kept page drawn the moment the wall opens", () => {
      assert.equal(r.kept.tiles, 60, "the wall waited for its page again: " + r.kept.tiles + " tiles while it was on its way");
      assert.deepEqual(r.kept.first, ["Album 0", "Album 1", "Album 2"]);
      assert.equal(r.kept.count, "Library · 70 albums", "the count is not the kept page's");
      assert.equal(r.kept.banner, true);
    });
    await t.test("the live page painted over it: the same tiles stay, the changed one is drawn anew", () => {
      assert.deepEqual(r.live.first, ["Album 0", "Album 1 (Remastered)", "Album 2"]);
      assert.equal(r.live.same, 59, "tiles that are the same were drawn again (the wall flickers): " + r.live.same + " of 59 stayed");
      assert.equal(r.live.changed, true);
      assert.equal(r.live.count, "Library · 71 albums");
      assert.ok(r.live.tiles >= 60 && r.live.tiles <= 71, "the live page added to the kept one: " + r.live.tiles);
      assert.equal(r.live.kept, "Album 1 (Remastered)", "the live page not kept in place of the old");
    });
    await t.test("a \"Starts with…\" filter, cleared: the kept page drawn at once", () => {
      assert.equal(r.filtered.tiles, 10, "precondition: the filter did not find Artist 3's ten albums");
      assert.doesNotMatch(r.filtered.keptView, /prefix/, "the filter's page kept over the one the wall opens with");
      assert.equal(r.cleared.tiles, 60, "the wall waited for its page again when the filter was cleared");
      assert.deepEqual(r.cleared.first, ["Album 0", "Album 1 (Remastered)"]);
    });
    await t.test("a kept tile tapped before the live page comes opens its album by title and artist", () => {
      assert.deepEqual(r.tap, { title: "Album 1 (Remastered)", subtitle: "Artist 1", open: true });
    });
  });
}
