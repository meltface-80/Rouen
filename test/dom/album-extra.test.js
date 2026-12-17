"use strict";
// ---------------------------------------------------------------------------
// 2.1.2-t4: an album page's Extra (public/album-extra.js and .css, album-phone.js's tab, app-back.js's step;
// dev/design/album-extra.md §4–§5), with t5's booklet in it: its tile and its slide (the booklet's own viewer is
// test/dom/album-booklet.test.js's). The owner, 2026-12-16: "Additional album cover artwork. … Phone: an Extra tab.
// Tablet portrait: a grid under the tracks. Landscape: an Extra button next to Share. A swipe viewer, full width in
// portrait and full height in landscape." And 2.1.2-t7's every format: "Must be able to show any image file."
//
// The page runs from file://, where no /api/ picture comes: an image's src setter is stood in for (STUB), so each of
// the Extra routes' pictures "shows" (a 1x1 PNG) unless window.__fails names it ("view:scan2.tiff"); the address is
// kept on the image (data-url), and each asked by an image not in the page (a picture fetched) in window.__imgAsked.
//
// The shipping page at 390x844 (the EXTRA tab and the viewer), 820x1180 (a section under the tracks) and 1180x820 and
// 844x390 (the button beside Share). The listing is /api/album/files as lib/routes/album-files.js answers it; the
// server's own read is test/unit/album-files.test.js's.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = { zone_id: "z1", display_name: "Living Room", state: "stopped", settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }], now_playing: null };
const ALBUM = { offset: 0, title: "Hounds of Love", subtitle: "Kate Bush", image_key: "k" };
const NAMES = ["Running Up That Hill", "Hounds of Love", "The Big Sky", "Mother Stands for Comfort"];
const ITEMS = [
  { id: "Booklet.pdf", kind: "pdf", name: "Booklet", folder: "", bytes: 900000 },
  { id: "Back.jpg", kind: "image", name: "Back", folder: "", bytes: 400000 },
  { id: "Scans/Inlay 1.jpg", kind: "image", name: "Inlay 1", folder: "Scans", bytes: 500000 },
  { id: "Scans/Inlay 2.jpg", kind: "image", name: "Inlay 2", folder: "Scans", bytes: 500000 },
  { id: "Scans/Disc.png", kind: "image", name: "Disc", folder: "Scans", bytes: 300000 },
  { id: "Scans/Obi strip, the long name of it.jpg", kind: "image", name: "Obi strip, the long name of it", folder: "Scans", bytes: 200000 },
];

const ANY = [
  { id: "scan.tif", kind: "image", name: "scan", folder: "", bytes: 9000000, show: "jpeg" },
  { id: "scan2.tiff", kind: "image", name: "scan2", folder: "", bytes: 9000000, show: "jpeg" },
  { id: "odd.bmp", kind: "image", name: "odd", folder: "", bytes: 900000, show: "file" },
  { id: "Art/photo.JXL", kind: "image", name: "photo", folder: "Art", bytes: 900000, show: "file" },
  { id: "thumbonly.png", kind: "image", name: "thumbonly", folder: "", bytes: 900000, show: "file" },
];
const FAILS = ["view:scan2.tiff", "file:odd.bmp", "thumb:Art/photo.JXL", "file:Art/photo.JXL", "view:Art/photo.JXL",
  "file:thumbonly.png", "view:thumbonly.png"];

const STUB = `
(function () {
  var PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  var d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  window.__fails = []; window.__imgAsked = [];
  Object.defineProperty(HTMLImageElement.prototype, "src", { configurable: true, get: function () { return d.get.call(this); },
    set: function (v) {
      v = String(v);
      var m = /\\/api\\/album\\/file(\\/thumb|\\/view)?\\?(.*)$/.exec(v);
      if (!m) { d.set.call(this, v); return; }
      var as = m[1] === "/thumb" ? "thumb" : m[1] === "/view" ? "view" : "file", id = new URLSearchParams(m[2]).get("id");
      this.setAttribute("data-url", v);
      if (!this.isConnected) window.__imgAsked.push(as + ":" + id);   // an ask, not a slide shown what was asked
      d.set.call(this, window.__fails.indexOf(as + ":" + id) > -1 ? "file:///no/such/picture.png" : PNG);
    } });
})();
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
try { localStorage.setItem("rra-zone", "z1"); } catch (e) {}
window.__items = ${JSON.stringify(ITEMS)}; window.__asked = []; window.__versions = [];
window.__installFetch(function (url) {
  if (url.indexOf("/api/album/files") > -1) {
    window.__asked.push(url);
    if (url.indexOf("Broken") > -1) return window.__json({ error: "no" }, 500);
    if (url.indexOf("Aerial") > -1) return window.__json({ items: [${JSON.stringify(ITEMS[0])}] });
    if (url.indexOf("Any+Picture") > -1) return window.__json({ items: ${JSON.stringify(ANY)} });
    return window.__json({ items: url.indexOf("Hounds") > -1 ? window.__items : [] });
  }
  if (url.indexOf("/api/album/versions") > -1) return window.__json({ status: "ok", complete: true, versions: window.__versions });
  if (url.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (url.indexOf("/api/album/extras") > -1) return window.__json({ album: {} });
  if (url.indexOf("/api/album/credits") > -1) return window.__json({ credits: [], status: "ok" });
  if (url.indexOf("/api/album/track-times") > -1) return window.__json({ status: "none", tracks: [] });
  if (url.indexOf("/api/album/more") > -1) return window.__json({ artist: "Kate Bush", by: [], appears: [] });
  if (url.indexOf("/api/lastfm/") > -1) return window.__json({ enabled: false });
  if (url.indexOf("/api/album") > -1) return window.__json(Object.assign(${JSON.stringify(ALBUM)}, { actions: [{ kind: "play_now", title: "Play Now" }],
    tracks: ${JSON.stringify(NAMES)}.map(function (t) { return { title: t, subtitle: "Kate Bush" }; }) }));
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/queue") > -1) return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1) return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1) return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [${JSON.stringify(ALBUM)}], total: 1, filtered: false });
  return undefined;
});`;

const LOOK = `
  var st = document.createElement("style"); st.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
  document.head.appendChild(st);
  function $(s) { return document.querySelector(s); }
  function seen(e) { if (!e) return false; var q = e.getBoundingClientRect(); return q.width > 0 && q.height > 0 && getComputedStyle(e).visibility !== "hidden"; }
  function words(e) { return e ? (e.textContent || "").replace(/\\s+/g, " ").trim() : null; }
  function bx(e) { if (!e) return null; var q = e.getBoundingClientRect(); return { l: Math.round(q.left), t: Math.round(q.top), r: Math.round(q.right), b: Math.round(q.bottom), w: Math.round(q.width), h: Math.round(q.height) }; }
  function tiles() { return Array.prototype.map.call(document.querySelectorAll("#album-extra .extra-tile"), function (t) {
    var img = t.querySelector("img"); return { name: words(t.querySelector(".extra-name")), src: img && img.getAttribute("data-url"), box: bx(t), seen: seen(t),
      nopic: seen(t.querySelector(".extra-nopic svg")) }; }); }
  function tabs() { return Array.prototype.filter.call(document.querySelectorAll("#album-tabs .album-tab"), seen).map(function (b) { return b.dataset.tab; }); }
  function xv() { var w = $(".xv-wrap"); if (!w) return null; var im = document.querySelectorAll(".xv-img");
    return { role: w.getAttribute("role"), modal: w.getAttribute("aria-modal"), count: words($(".xv-count")), box: bx(w),
      asked: Array.prototype.map.call(im, function (i) { var u = i.getAttribute("data-url"); return u ? new URLSearchParams(u.split("?")[1]).get("id") : null; }),
      focus: document.activeElement && document.activeElement.className, back: $(".xv-close") && $(".xv-close").getAttribute("aria-label") }; }
  function key(k) { document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }
  async function drag(dx, ms, on) {
    var w = on || $(".xv-wrap"), x0 = innerWidth / 2, y = innerHeight / 2;
    function ev(type, x) { w.dispatchEvent(new PointerEvent(type, { pointerId: 7, isPrimary: true, clientX: x, clientY: y, bubbles: true })); }
    ev("pointerdown", x0); ev("pointermove", x0 + dx / 2); await window.__sleep(ms); ev("pointermove", x0 + dx); ev("pointerup", x0 + dx);
    await window.__sleep(100);
  }
  async function open(album) { window.__openAlbum(album, { source: "search" }); await window.__sleep(1800); }
  await window.__sleep(600);
`;

const PHONE = LOOK + `
  window.__versions = [{ id: "o1", group: "library", name: "Hounds of Love", version: null, format: "FLAC", tracks: 12, where: "Library", hidden: false, current: true },
    { id: "s2", group: "streaming", name: "Hounds of Love (2018 Remaster)", version: null, format: "FLAC", tracks: 12, where: "TIDAL", hidden: false, current: false }];
  await open(${JSON.stringify(ALBUM)});
  var bar = $("#album-tabs");
  T("opened", { tabs: tabs(), extra: $("#album-modal").dataset.extra, section: seen($("#album-extra")), tracks: seen($("#modal-tracks li")),
    asked: window.__asked.slice(-1)[0] || null, button: seen($("#modal-extra-btn")),
    fit: Array.prototype.filter.call(bar.querySelectorAll(".album-tab"), seen).map(function (b) { var q = b.getBoundingClientRect(); return [Math.round(q.left), Math.round(q.right)]; }),
    vw: innerWidth, scroll: [bar.scrollWidth, bar.clientWidth], bar: [Math.round(bar.getBoundingClientRect().left), Math.round(bar.getBoundingClientRect().right)] });
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(200);
  T("tab", { tiles: tiles(), tracks: seen($("#modal-tracks li")), heading: seen($("#album-extra > .section-label")), selected: $('#album-tabs [data-tab="extra"]').getAttribute("aria-selected"),
    aside: getComputedStyle($("#modal-aside")).display,
    book: { sym: seen($("#album-extra .extra-booklet .extra-book svg")), label: $("#album-extra .extra-booklet").getAttribute("aria-label") } });

  document.querySelectorAll("#album-extra .extra-tile")[2].click(); await window.__sleep(300);
  var mb = $("#mini-transport"), mbb = mb && mb.getBoundingClientRect();
  var over = document.elementFromPoint(innerWidth / 2, innerHeight - 30);
  T("viewer", Object.assign(xv(), { vw: innerWidth, vh: innerHeight, overBar: !!(over && over.closest(".xv-wrap")), fit: getComputedStyle($(".xv-img")).objectFit,
    img: bx(document.querySelectorAll(".xv-img")[1]) }));
  key("ArrowRight"); await window.__sleep(100); var r1 = xv().count;
  key("ArrowLeft"); key("ArrowLeft"); key("ArrowLeft"); await window.__sleep(100); var l1 = xv().count;
  // Focus somehow behind it (a click on the page under it): Tab brings it back to ‹.
  document.getElementById("modal-close-btn").focus(); key("Tab"); var tabbed = document.activeElement && document.activeElement.className;
  // On the booklet's slide, Tab goes between ‹ and Open booklet.
  key("Tab"); var tab2 = document.activeElement && document.activeElement.className; key("Tab"); var tab3 = document.activeElement && document.activeElement.className;
  var bk = $(".xv-strip").children[0];
  T("keys", { right: r1, left: l1, tabbed: tabbed, tabs: [tab2, tab3], album: !$("#album-modal").classList.contains("hidden"),
    slide: { name: words(bk.querySelector(".xv-book-name")), open: words(bk.querySelector(".xv-open")), sym: !!bk.querySelector("svg.xv-book-sym"), img: !!bk.querySelector("img") } });
  await drag(-200, 50); var s1 = xv().count;
  await drag(-30, 400); var s2 = xv().count;
  await drag(200, 50); var s3 = xv().count;
  await drag(-60, 20); var s4 = xv().count;
  await drag(60, 20); var s5 = xv().count;
  await drag(60, 600); var s6 = xv().count;
  T("swipe", [s1, s2, s3, s4, s5, s6]);

  // A press on a button is that button's: a drag from Open booklet turns no page. Zoomed in by a pinch (the scale held
  // here), a finger pans and turns no page; the viewer still hears the zoom after the page under it changed, and lets
  // go of it once closed.
  for (var i = 0; i < 6; i++) key("ArrowLeft");
  await window.__sleep(100);
  await drag(-200, 50, $(".xv-strip").children[0].querySelector(".xv-open")); var z0 = xv().count;
  var sc = 1, let = 0, vvp = window.visualViewport, rm = vvp.removeEventListener;
  Object.defineProperty(vvp, "scale", { configurable: true, get: function () { return sc; } });
  vvp.removeEventListener = function (t) { if (t === "resize") let++; return rm.apply(this, arguments); };
  var d = document.createElement("div"); document.body.appendChild(d); d.remove(); await window.__sleep(50);
  sc = 2; vvp.dispatchEvent(new Event("resize")); var zt = $(".xv-wrap").style.touchAction;
  await drag(-200, 50); var z1 = xv().count;
  sc = 1; vvp.dispatchEvent(new Event("resize")); var zt2 = $(".xv-wrap").style.touchAction;
  await drag(-200, 50); var z2 = xv().count; var held = let;
  key("Escape"); await window.__sleep(150);
  T("zoom", { button: z0, zoomed: zt, zoomedDrag: z1, unzoomed: zt2, drag: z2, heldOpen: held, letGo: let > held });
  vvp.removeEventListener = rm; delete vvp.scale;
  T("escaped", { viewer: !!$(".xv-wrap"), album: !$("#album-modal").classList.contains("hidden"), focus: document.activeElement && document.activeElement.className });

  // Android's back: the viewer first, then the album.
  document.querySelectorAll("#album-extra .extra-tile")[1].click(); await window.__sleep(200);
  var b1 = window.RouenBack.back(); await window.__sleep(150);
  T("back", { said: b1, viewer: !!$(".xv-wrap"), album: !$("#album-modal").classList.contains("hidden") });
  // ‹ closes it too.
  document.querySelectorAll("#album-extra .extra-tile")[1].click(); await window.__sleep(200);
  $(".xv-close").click(); await window.__sleep(150);
  T("closeBtn", { viewer: !!$(".xv-wrap"), album: !$("#album-modal").classList.contains("hidden") });

  // On the EXTRA tab, the album's Extra gone when read again: back on Tracks, the tab hidden.
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(150);
  window.__items = []; await window.RouenAlbumExtra.load(); await window.__sleep(200);
  T("gone", { tabs: tabs(), selected: $('#album-tabs [data-tab="tracks"]').getAttribute("aria-selected"), tracks: seen($("#modal-tracks li")) });
  window.__items = ${JSON.stringify(ITEMS)};

  // Another album with nothing extra: no tab, back on Tracks; one whose read failed: the same.
  window.__versions = [];
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 3, title: "The Dreaming" }));
  T("none", { tabs: tabs(), extra: $("#album-modal").dataset.extra, tracks: seen($("#modal-tracks li")), section: seen($("#album-extra")), tiles: tiles().length });
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 4, title: "Broken" }));
  T("failed", { tabs: tabs(), extra: $("#album-modal").dataset.extra });
  // A booklet alone: Extra, its one tile the booklet.
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 5, title: "Aerial" }));
  T("booklets", { tabs: tabs(), extra: $("#album-modal").dataset.extra, tiles: tiles().map(function (t) { return t.name; }) });
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 6 }));
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(150);
  document.querySelectorAll("#album-extra .extra-tile")[1].click(); await window.__sleep(200);
  document.getElementById("modal-close-btn").click(); await window.__sleep(300);
  T("closed", { viewer: !!$(".xv-wrap"), extra: $("#album-modal").dataset.extra || "" });
`;

// 2.1.2-t7: every format. Each picture's slide, once every slide has been shown: the address it shows, or what it says.
const ANYPIC = LOOK + `
  window.__fails = ${JSON.stringify(FAILS)};
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 7, title: "Any Picture" }));
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(300);
  T("anyTiles", tiles().map(function (t) { return { name: t.name, src: t.src ? new URLSearchParams(t.src.split("?")[1]).get("id") : null, nopic: t.nopic }; }));
  document.querySelectorAll("#album-extra .extra-tile")[0].click(); await window.__sleep(300);
  for (var i = 0; i < 5; i++) { key("ArrowRight"); await window.__sleep(250); }
  T("anySlides", Array.prototype.map.call($(".xv-strip").children, function (sl) {
    var im = sl.querySelector("img"), u = im && im.getAttribute("data-url");
    if (u) { var m = /\\/api\\/album\\/file(\\/thumb|\\/view)?\\?/.exec(u); return (m[1] ? m[1].slice(1) : "file") + ":" + new URLSearchParams(u.split("?")[1]).get("id"); }
    return { name: words(sl.querySelector(".xv-book-name")), why: words(sl.querySelector(".xv-cannot-why")), sym: seen(sl.querySelector("svg.xv-book-sym")),
      button: !!sl.querySelector("button") };
  }));
  T("anyCount", words($(".xv-count")));
  T("anyAsked", window.__imgAsked.filter(function (a) { return !/^thumb:/.test(a); }));
`;

const TABLET = LOOK + `
  await open(${JSON.stringify(ALBUM)});
  var list = $("#modal-tracks").getBoundingClientRect(), sec = $("#album-extra").getBoundingClientRect();
  var ts = tiles();
  T("tablet", { section: seen($("#album-extra")), heading: words($("#album-extra > .section-label")), under: Math.round(sec.top - list.bottom),
    sameColumn: Math.round(sec.left) === Math.round(list.left), tabs: seen($("#album-tabs")), button: seen($("#modal-extra-btn")),
    row: ts.filter(function (t) { return t.box.t === ts[0].box.t; }).length, square: ts[0].box.w, names: ts.map(function (t) { return t.name; }),
    src: ts[1].src, clipped: (function () { var n = document.querySelectorAll("#album-extra .extra-name")[5]; return n.scrollWidth > n.clientWidth && getComputedStyle(n).textOverflow; })() });
`;

const LANDSCAPE = LOOK + `
  await open(${JSON.stringify(ALBUM)});
  var b = bx($("#modal-extra-btn")), s = bx($("#modal-share-btn"));
  T("land", { button: seen($("#modal-extra-btn")), section: seen($("#album-extra")), b: b, s: s, label: $("#modal-extra-btn").getAttribute("aria-label"),
    bg: getComputedStyle($("#modal-extra-btn")).backgroundColor === getComputedStyle($("#modal-share-btn")).backgroundColor });
  $("#modal-extra-btn").click(); await window.__sleep(300);
  T("landViewer", Object.assign(xv(), { vw: innerWidth, vh: innerHeight, img: bx(document.querySelectorAll(".xv-img")[0]),
    first: { book: seen($(".xv-strip").children[0].querySelector(".xv-book")), open: seen($(".xv-strip").children[0].querySelector(".xv-open")) } }));
  key("Escape"); await window.__sleep(150);
  // Tracks being chosen: the selection's menu takes that place, and the button gives way.
  var panel = $("#album-modal .modal-panel"), fake = document.createElement("div");
  fake.className = "sel-menu-wrap in-modal"; panel.appendChild(fake);
  T("selecting", seen($("#modal-extra-btn")));
  fake.remove();
  T("after", { button: seen($("#modal-extra-btn")), focus: document.activeElement && document.activeElement.id });
`;

test("Extra on a phone: the EXTRA tab, the viewer, its keys, swipes and back", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: PHONE, name: "album-extra", windowSize: "390x844", budgetMs: 60000 });
  harness.assertNoPageError(assert, r);

  await t.test("THE ONE: an album with artwork beyond its cover has the EXTRA tab, last; its grid, three across, the booklet first", () => {
    assert.deepEqual(r.opened.tabs, ["tracks", "credits", "about", "versions", "extra"], "after VERSIONS");
    assert.deepEqual([r.opened.extra, r.opened.section, r.opened.tracks, r.opened.button], ["some", false, true, false], "opened on Tracks, no button");
    assert.match(r.opened.asked, /\/api\/album\/files\?title=Hounds\+of\+Love&artist=Kate\+Bush$/);
    assert.equal(r.tab.selected, "true");
    assert.deepEqual([r.tab.tracks, r.tab.heading, r.tab.aside], [false, false, "none"], "the tab shows the grid alone");
    assert.deepEqual(r.tab.tiles.map((x) => x.name), ["Booklet", "Back", "Inlay 1", "Inlay 2", "Disc", "Obi strip, the long name of it"], "the server's order");
    assert.equal(r.tab.tiles.filter((x) => x.box.t === r.tab.tiles[0].box.t).length, 3, "three across");
    assert.deepEqual([r.tab.tiles[0].box.w, r.tab.tiles[0].box.h], [r.tab.tiles[1].box.w, r.tab.tiles[1].box.h], "the booklet's tile a picture's size");
    assert.deepEqual([r.tab.tiles[0].src, r.tab.book], [null, { sym: true, label: "Booklet, booklet" }], "the booklet's symbol, no thumbnail");
    assert.equal(r.tab.tiles[2].src, "/api/album/file/thumb?title=Hounds+of+Love&artist=Kate+Bush&id=Scans%2FInlay+1.jpg");
  });

  await t.test("five tabs fit a phone's width: none cut off at either edge", () => {
    for (const [l, rr] of r.opened.fit) assert.ok(l >= 0 && rr <= r.opened.vw, JSON.stringify(r.opened.fit));
    // Centred in the bar: as much room before the first as after the last (album-phone.md item 8).
    const f = r.opened.fit, b = r.opened.bar;
    assert.ok(Math.abs((f[0][0] - b[0]) - (b[1] - f[f.length - 1][1])) <= 1, "centred: " + JSON.stringify([f, b]));
  });

  await t.test("a tile opens the viewer at it: over everything, the mini bar too; the picture contained; it and both sides asked", () => {
    const v = r.viewer;
    assert.deepEqual([v.role, v.modal, v.count, v.back], ["dialog", "true", "3 of 6", "Back"]);
    assert.deepEqual([v.box.l, v.box.t, v.box.w, v.box.h], [0, 0, v.vw, v.vh]);
    assert.equal(v.overBar, true);
    assert.equal(v.fit, "contain");
    assert.deepEqual([v.img.l, v.img.w], [0, v.vw], "the full width upright");
    assert.deepEqual(v.asked, ["Back.jpg", "Scans/Inlay 1.jpg", "Scans/Inlay 2.jpg", null, null], "the one shown and each side, no more");
    assert.match(v.focus, /xv-close/);
  });

  await t.test("the arrow keys turn, and stop at the ends; Tab stays on ‹ and the booklet's Open; the album stays under it", () => {
    assert.deepEqual([r.keys.right, r.keys.left], ["4 of 6", "1 of 6"]);
    assert.match(r.keys.tabbed, /xv-close/);
    assert.match(r.keys.tabs[0], /xv-open/);
    assert.match(r.keys.tabs[1], /xv-close/);
    assert.equal(r.keys.album, true);
  });

  await t.test("the booklet is the first slide: its symbol, its name and Open booklet, no picture", () => {
    assert.deepEqual(r.keys.slide, { name: "Booklet", open: "Open booklet", sym: true, img: false });
  });

  await t.test("a swipe past a quarter turns; a short slow one springs back; a flick turns, either way", () => {
    assert.deepEqual(r.swipe, ["2 of 6", "2 of 6", "1 of 6", "2 of 6", "1 of 6", "1 of 6"]);
  });

  await t.test("the album's Extra gone while its tab is shown: back on Tracks, the tab hidden", () => {
    assert.deepEqual(r.gone, { tabs: ["tracks", "credits", "about", "versions"], selected: "true", tracks: true });
  });

  await t.test("Escape closes the viewer, not the album; focus back on the tile", () => {
    assert.deepEqual([r.escaped.viewer, r.escaped.album], [false, true]);
    assert.match(r.escaped.focus, /extra-tile/);
  });

  await t.test("Android's back closes the viewer first; ‹ closes it too", () => {
    assert.deepEqual(r.back, { said: "closed", viewer: false, album: true });
    assert.deepEqual(r.closeBtn, { viewer: false, album: true });
  });

  await t.test("a drag from a button turns no page; zoomed in, a finger pans; the zoom heard while open, let go when closed", () => {
    assert.deepEqual(r.zoom, { button: "1 of 6", zoomed: "manipulation", zoomedDrag: "1 of 6", unzoomed: "pinch-zoom", drag: "2 of 6",
      heldOpen: 0, letGo: true });
  });

  await t.test("nothing extra, a read that failed: no tab, back on Tracks, nothing said; a booklet alone is Extra", () => {
    assert.deepEqual(r.none, { tabs: ["tracks", "credits", "about"], extra: "none", tracks: true, section: false, tiles: 0 });
    assert.deepEqual(r.failed, { tabs: ["tracks", "credits", "about"], extra: "none" });
    assert.deepEqual(r.booklets, { tabs: ["tracks", "credits", "about", "extra"], extra: "some", tiles: ["Booklet"] });
  });

  await t.test("the album closed with the viewer open: the viewer goes, nothing left saying it has some", () => {
    assert.deepEqual(r.closed, { viewer: false, extra: "" });
  });
});

test("2.1.2-t7: every picture format: the file or the server's JPEG, the other when the browser can't, and said when neither", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: ANYPIC, name: "album-extra-any", windowSize: "390x844" });
  harness.assertNoPageError(assert, r);

  await t.test("THE ONE: each picture shown the first way that shows, in its show's order; one no way shows says so", () => {
    assert.deepEqual(r.anySlides, [
      "view:scan.tif",
      "file:scan2.tiff",
      "view:odd.bmp",
      { name: "photo", why: "This picture can't be shown here (.jxl)", sym: true, button: false },
      "thumb:thumbonly.png",
    ]);
    assert.equal(r.anyCount, "5 of 5", "the one that can't be shown stays in the count");
  });

  await t.test("show \"jpeg\" asks the server's JPEG first, \"file\" the file; the second way only when the first didn't show", () => {
    const of = (id) => r.anyAsked.filter((a) => a.endsWith(":" + id));
    assert.deepEqual(of("scan.tif"), ["view:scan.tif"]);
    assert.deepEqual(of("scan2.tiff"), ["view:scan2.tiff", "file:scan2.tiff"]);
    assert.deepEqual(of("odd.bmp"), ["file:odd.bmp", "view:odd.bmp"]);
    assert.deepEqual(of("Art/photo.JXL"), ["file:Art/photo.JXL", "view:Art/photo.JXL"]);
  });

  await t.test("a tile whose thumbnail can't be shown is the picture's symbol over its name", () => {
    assert.deepEqual(r.anyTiles, [
      { name: "scan", src: "scan.tif", nopic: false },
      { name: "scan2", src: "scan2.tiff", nopic: false },
      { name: "odd", src: "odd.bmp", nopic: false },
      { name: "photo", src: null, nopic: true },
      { name: "thumbonly", src: "thumbonly.png", nopic: false },
    ]);
  });
});

test("Extra on a tablet upright: a section under the tracks, four across", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: TABLET, name: "album-extra-tablet", windowSize: "820x1180" });
  harness.assertNoPageError(assert, r);
  const x = r.tablet;
  assert.deepEqual([x.section, x.heading, x.tabs, x.button], [true, "Extra", false, false]);
  assert.ok(x.under >= 0 && x.under <= 40, "right under the tracks: " + x.under);
  assert.equal(x.sameColumn, true, "in the tracks' column");
  assert.equal(x.row, 4, "four across");
  assert.ok(x.square > 60, "tiles of a size to see: " + x.square);
  assert.equal(x.clipped, "ellipsis", "a long name cut with an ellipsis");
});

for (const [size, name] of [["1180x820", "three columns"], ["844x390", "a phone on its side"]]) {
  test(`Extra in landscape (${name}): a button beside Share, the viewer the screen's height`, async (t) => {
    if (!harness.available) { t.skip("no chromium binary available"); return; }
    const r = harness.renderPage({ stub: STUB, driver: LANDSCAPE, name: "album-extra-" + size, windowSize: size });
    harness.assertNoPageError(assert, r);
    const { b, s } = r.land;
    assert.deepEqual([r.land.button, r.land.section, r.land.label], [true, false, "Extra artwork"]);
    assert.deepEqual([b.t, b.w, b.h], [s.t, s.w, s.h], "Share's size, on its line");
    assert.equal(s.l - b.r, 10, "beside it, one gap to its left");
    assert.equal(r.land.bg, true, "Share's look");
    assert.deepEqual([r.landViewer.count, r.landViewer.box.w, r.landViewer.box.h], ["1 of 6", r.landViewer.vw, r.landViewer.vh]);
    assert.deepEqual(r.landViewer.first, { book: true, open: true }, "the button's first slide is the booklet's, the way to it on its side");
    assert.deepEqual([r.landViewer.img.t, r.landViewer.img.h], [0, r.landViewer.vh], "the full height on its side");
    assert.equal(r.selecting, false, "gives way to the selection's menu");
    assert.equal(r.after.button, true);
    assert.equal(r.after.focus, "modal-extra-btn", "focus back on the button");
  });
}
