"use strict";
// ---------------------------------------------------------------------------
// 2.1.2: a box set's Discs and each disc's own page (public/album-discs.js and .css, album-phone.js's tab, album-play.js,
// album-extra.js; dev/design/box-sets.md). The owner, 2026-12-17: "The box set is the main album. It'll list on the tabs
// Disc and it'll act like versions … Each CD when tapped on will open as a album view screen and show the individual
// Extra with that CD album art".
//
// The shipping page at 390x844 (the DISCS tab), 320x640 (six tabs on a narrow phone) and 1280x800 (a section). The box
// is /api/album's answer as the server sends it in native mode (`box`, each track's `disc`); the server's read is
// test/unit/roon-direct-album-page.test.js's and its files test/unit/album-files-box.test.js's.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = { zone_id: "z1", display_name: "Living Room", state: "stopped", settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }], now_playing: null };
const BOX = { offset: 2, title: "Box of Fire", subtitle: "Aerosmith", image_key: "kb" };
const PLAIN = { offset: 9, title: "Two Sides", subtitle: "Someone", image_key: "kp" };
// The box's tracks in its order, each with its disc (an index into its discs, from 1), and their lengths (300s up).
const TRACKS = [["Make It", 1], ["Somebody", 1], ["Dream On", 1], ["Same Old Song and Dance", 2], ["Lord of the Thighs", 2],
  ["Toys in the Attic", 3], ["Dream On", 3]];
const DISCS = { discs: ["Disc 1: Aerosmith", "Disc 2: Get Your Wings", "Disc 3"],
  box: [{ n: 1, title: "Aerosmith" }, { n: 2, title: "Get Your Wings" }, { n: 3, title: null }] };
// Its files as /api/album/files lists them: the box's own (box=1, with each disc's cover), a disc's (disc=N, its cover).
const FILES = {
  all: { items: [{ id: "b1", name: "Box Covers/front.jpg", kind: "image" }, { id: "c1", name: "CD1/Scans/front.jpg", kind: "image" }] },
  // Disc 2's cover a picture its thumbnail can't be made of (a .heic): the box's cover from Roon stays.
  box: { items: [{ id: "b1", name: "Box Covers/front.jpg", kind: "image" }], discs: { 1: "c1", 2: "c2bad", 3: "c3" } },
  1: { items: [{ id: "c1", name: "Scans/front.jpg", kind: "image" }], cover: "c1" },
  2: { items: [], cover: null },
  3: { items: [{ id: "c3", name: "folder.tif", kind: "image", show: "jpeg" }], cover: "c3" },
};
const ACTIONS = ["play_now", "play_next", "queue", "shuffle", "radio"].map((kind) => ({ kind, title: kind }));

const STUB = `
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
try { localStorage.setItem("rra-zone", "z1"); } catch (e) {}
// The Android app, so Download to this phone is offered where it may be (album-actions.js).
window.RouenPhone = { settings: function () { return JSON.stringify({ network: "home", places: [] }); }, albums: function () { return "[]"; },
  album: function () { return '{"state":"none"}'; }, albumState: function () { return '{"state":"none"}'; },
  albumDownload: function () { return "{}"; }, albumRemove: function () { return "{}"; },
  localState: function () { return JSON.stringify({ state: "stopped" }); }, localQueue: function () { return "[]"; } };
// A picture preloaded loads at once (the page is a file: no server answers /api/album/file).
// One that cannot be shown (c2bad) fails.
window.Image = function () { var o = {}; Object.defineProperty(o, "src", { set: function (v) { o._src = v; setTimeout(function () {
  if (/c2bad/.test(v)) { if (o.onerror) o.onerror(); } else if (o.onload) o.onload(); }, 0); },
  get: function () { return o._src; } }); return o; };
window.__played = []; window.__files = []; window.__albums = []; window.__hold = false; window.__credits = []; window.__hearted = []; window.__nobox = false;
var FILES = ${JSON.stringify(FILES)}, TRACKS = ${JSON.stringify(TRACKS)}, DISCS = ${JSON.stringify(DISCS)};
window.__installFetch(function (url, opts) {
  if (url.indexOf("/api/phone/album") > -1) return window.__json({ title: "Box of Fire", artist: "Aerosmith", tracks: [{ n: 1 }] });
  if (url.indexOf("/api/album/files") > -1) { window.__files.push(url);
    var q = new URLSearchParams(url.split("?")[1]);
    return window.__json(q.get("disc") ? FILES[q.get("disc")] : q.get("box") === "1" ? FILES.box : FILES.all); }
  if (url.indexOf("/api/play-track") > -1 || url.indexOf("/api/play") > -1) {
    window.__played.push({ url: url.split("?")[0], body: JSON.parse(opts.body) }); return window.__json({ ok: true }); }
  if (url.indexOf("/api/album/versions") > -1) return window.__json({ status: "ok", complete: true, versions: [] });
  if (url.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (url.indexOf("/api/album/extras") > -1) return window.__json({ album: {} });
  if (url.indexOf("/api/hearts/tracks") > -1) { window.__hearted.push(JSON.parse(opts.body)); return window.__json({ ok: true }); }
  if (url.indexOf("/api/album/credits") > -1) { window.__credits.push(url); return window.__json({ credits: [{ name: "Steven Tyler", parts: ["Vocals"] }], status: "ok" }); }
  if (url.indexOf("/api/album/track-times") > -1) return window.__json({ status: "ok",
    tracks: TRACKS.map(function (t, i) { return { title: t[0], seconds: 300 + i * 60 }; }) });
  if (url.indexOf("/api/album/more") > -1) return window.__json({ artist: "Aerosmith", by: [], appears: [] });
  if (url.indexOf("/api/hearts/album") > -1) { window.__hearts = (window.__hearts || []).concat([url]);
    return window.__json({ available: true, favorite: false, tracks: true }); }
  if (url.indexOf("/api/lastfm/") > -1) return window.__json({ enabled: false });
  if (url.indexOf("/api/album") > -1) {
    window.__albums.push(url);
    var plain = url.indexOf("offset=9") > -1;
    var answer = plain ? Object.assign(${JSON.stringify(PLAIN)}, { actions: ${JSON.stringify(ACTIONS)}, discs: ["Disc 1", "Disc 2"], box: null,
        tracks: [{ title: "Side A", subtitle: "Someone", disc: 1 }, { title: "Side B", subtitle: "Someone", disc: 2 }] })
      : window.__nobox ? Object.assign(${JSON.stringify(BOX)}, { actions: ${JSON.stringify(ACTIONS)}, discs: null,
        tracks: TRACKS.map(function (t) { return { title: t[0], subtitle: "Aerosmith" }; }) })
      : Object.assign(${JSON.stringify(BOX)}, { actions: ${JSON.stringify(ACTIONS)}, discs: DISCS.discs, box: DISCS.box,
        tracks: TRACKS.map(function (t) { return { title: t[0], subtitle: "Aerosmith", disc: t[1] }; }) });
    if (window.__hold) return new Promise(function (res) { window.__go = function () { res(window.__json(answer)); }; });
    return window.__json(answer);
  }
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/queue") > -1) return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1) return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1) return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [${JSON.stringify(BOX)}], total: 1, filtered: false });
  return undefined;
});`;

const LOOK = `
  var st = document.createElement("style"); st.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
  document.head.appendChild(st);
  function $(s) { return document.querySelector(s); }
  function all(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }
  function seen(e) { if (!e) return false; var q = e.getBoundingClientRect(); return q.width > 0 && q.height > 0 && getComputedStyle(e).visibility !== "hidden"; }
  function words(e) { return e ? (e.textContent || "").replace(/\\s+/g, " ").trim() : null; }
  function q(u) { var p = new URLSearchParams(String(u || "").split("?")[1] || ""); p.delete("title"); p.delete("artist"); return p.toString(); }
  function rows() { return all("#album-discs .disc-row").map(function (r) {
    return [words(r.querySelector(".disc-name")), words(r.querySelector(".disc-line")), r.querySelector(".disc-mark") ? words(r.querySelector(".disc-mark")) : null,
      r.tagName, seen(r), (r.querySelector(".disc-cover").getAttribute("src") || "").split("?")[0], q(r.querySelector(".disc-cover").getAttribute("src"))]; }); }
  function dtab() { var b = $('#album-tabs [data-tab="discs"]'); return b ? { seen: seen(b), selected: b.getAttribute("aria-selected") } : null; }
  function tab(n) { var b = $('#album-tabs [data-tab="' + n + '"]'); if (b && seen(b)) b.click(); }
  function tracks() { return all("#modal-tracks li.t-row").map(function (li) { return [words(li.querySelector(".t-title")), words(li.querySelector(".t-len"))]; }); }
  // The disc's line: the artist line's last, drawn by its ::after (album-discs.css).
  function line() { var a = getComputedStyle($("#modal-subtitle"), "::after"); return a.display === "block" && a.content !== "none" ? JSON.parse(a.content) : null; }
  function page() { return { title: words($("#modal-title")), sub: words($("#modal-subtitle")), line: line(), open: !$("#album-modal").classList.contains("hidden") }; }
  function extra() { return all("#album-extra .extra-tile").map(function (x) { return words(x.querySelector(".extra-name")); }); }
  function menu() { $("#modal-actions .overflow-btn:not(.heart-btn)").click(); var m = all("#modal-actions .sel-menu-item").filter(seen).map(words); document.body.click(); return m; }
  function played(n) { return window.__played.slice(-n).map(function (p) { return [p.url, p.body.offset, p.body.track === undefined ? null : p.body.track,
    p.body.title, p.body.kind, p.body.album_title || null]; }); }
  async function open(album) { window.__openAlbum(album, { source: "search" }); await window.__sleep(1800); }
  async function disc(i) { tab("discs"); await window.__sleep(150); all("#album-discs .disc-row")[i].click(); await window.__sleep(1500); }
  async function back() { $("#modal-close-btn").click(); await window.__sleep(1500); }
  await window.__sleep(600);
`;

const PHONE = LOOK + `
  await open(${JSON.stringify(BOX)});
  T("box", Object.assign(page(), { tab: dtab(), discs: $("#album-modal").dataset.discs || "", tracks: tracks().length, extra: $("#album-modal").dataset.extra || "",
    files: window.__files.map(q), download: menu().filter(function (m) { return /Download/.test(m); }).length, heart: !!$("#modal-actions .heart-btn"), tiles: extra() }));
  tab("discs"); await window.__sleep(150);
  T("tab", { tab: dtab(), rows: rows(), tracks: seen($("#modal-tracks li")), heading: seen($("#album-discs > .section-label")) });

  // Disc 2: its own page, on Tracks; its tracks and lengths; its line; its plays, the box's tracks by their place.
  window.__files = [];
  await disc(1);
  T("disc", Object.assign(page(), { tab: dtab(), credits: new URLSearchParams(window.__credits.slice(-1)[0].split("?")[1]).get("tracks"), tracks: tracks(), pills: all("#modal-actions .action-btn").map(words), more: menu(),
    heart: !!$("#modal-actions .heart-btn"), hearts: q(window.__hearts.slice(-1)[0]) + "|" + window.__hearts.slice(-1)[0].split("?")[1].split("&").slice(0, 2).join("&"),
    files: window.__files.map(q), extra: $("#album-modal").dataset.extra || "" }));
  $("#modal-actions .action-btn").click(); await window.__sleep(400);
  T("playNow", played(2));
  all("#modal-actions .action-btn")[1].click(); await window.__sleep(400);
  T("queue", played(2));
  $("#modal-actions .overflow-btn:not(.heart-btn)").click(); await window.__sleep(100);
  var random = Math.random; Math.random = function () { return 0; };   // the draw that moves every track (Fisher-Yates)
  all("#modal-actions .sel-menu-item").filter(function (b) { return words(b) === "Shuffle"; })[0].click(); await window.__sleep(400);
  Math.random = random;
  T("shuffle", played(2));
  $("#modal-actions .overflow-btn:not(.heart-btn)").click(); await window.__sleep(100);
  all("#modal-actions .sel-menu-item").filter(function (b) { return words(b) === "Radio"; })[0].click(); await window.__sleep(400);
  T("radio", played(1));
  all("#modal-tracks li.t-row")[1].click(); await window.__sleep(100);
  all("#modal-tracks li.t-row")[1].querySelectorAll(".t-act")[1].click(); await window.__sleep(400);
  T("track", { sent: played(1), toast: words($("#toast")) });
  // A track selected and added to a playlist: the box's track, by its place in the box.
  window.RouenPlaylists.openAddSheet = function (entries) { window.__sheet = entries; };
  var marks = all("#modal-tracks .t-row");
  marks[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); await window.__sleep(700);
  marks[1].dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); marks[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await window.__sleep(80);
  $("#select-menu-btn").click(); await window.__sleep(120);
  $('#select-menu [data-sel-act="add"]').click(); await window.__sleep(200);
  T("added", (window.__sheet || []).map(function (e) { return [e.album_offset, e.album_title, e.track_index, e.title]; }));
  if ($('#select-menu [data-sel-act="clear"]')) $('#select-menu [data-sel-act="clear"]').click();
  await window.__sleep(100);
  // And hearted: the box's track, by its place in the box's list.
  marks = all("#modal-tracks .t-row");
  marks[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); await window.__sleep(700);
  marks[1].dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); marks[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await window.__sleep(80);
  $("#select-menu-btn").click(); await window.__sleep(120);
  var on = $('#select-menu [data-heart-act="on"]');
  if (on && !on.classList.contains("hidden")) on.click();
  await window.__sleep(300);
  T("hearted", window.__hearted.map(function (b) { return [b.titles, b.picks, b.on]; }));
  if ($("#select-menu-btn") && seen($("#select-menu-btn"))) { $("#select-menu-btn").click(); await window.__sleep(80);
    if ($('#select-menu [data-sel-act="clear"]')) $('#select-menu [data-sel-act="clear"]').click(); await window.__sleep(100); }

  // Its Discs: this one marked; another disc's page from it, its cover its folder's; Back, the box.
  tab("discs"); await window.__sleep(150);
  T("itsRows", rows().map(function (r) { return [r[2], r[3]]; }));
  window.__files = [];
  await disc(2);
  T("disc3", Object.assign(page(), { tracks: tracks(), img: q($("#modal-img").getAttribute("src")),
    path: ($("#modal-img").getAttribute("src") || "").split("?")[0], files: window.__files.map(q), tiles: extra() }));
  window.__files = [];
  await back();
  T("back", Object.assign(page(), { tracks: tracks().length, tab: dtab(), files: window.__files.map(q), img: ($("#modal-img").getAttribute("src") || "").split("?")[0] }));
  await back();
  T("closed", page());

  // Opened again with its page slow: the disc's own kept rows meanwhile, never the box's.
  await open(${JSON.stringify(BOX)});
  window.__hold = true;
  tab("discs"); await window.__sleep(150);
  all("#album-discs .disc-row")[1].click(); await window.__sleep(900);
  T("keptDisc", tracks().map(function (t) { return t[0]; }));
  window.__go(); await window.__sleep(600);
  window.__hold = false;
  await back();
  T("keptBox", tracks().length);
  await back();

  // Two discs, none named: an album as it was, with no Discs.
  await open(${JSON.stringify(PLAIN)});
  T("plain", { tab: dtab(), discs: $("#album-modal").dataset.discs || "", section: seen($("#album-discs")), tracks: tracks().length,
    files: window.__files.slice(-1).map(q) });
`;

const NARROW = LOOK + `
  await open(${JSON.stringify(BOX)});
  var bar = $("#album-tabs"), shown = all("#album-tabs [data-tab]").filter(seen), b = bar.getBoundingClientRect();
  T("narrow", { tabs: shown.map(function (x) { return x.getAttribute("data-tab"); }), first: Math.round(shown[0].getBoundingClientRect().left - b.left),
    scroll: bar.scrollLeft, wider: bar.scrollWidth > bar.clientWidth });
  bar.scrollLeft = bar.scrollWidth;
  T("narrowEnd", { last: Math.round(shown[shown.length - 1].getBoundingClientRect().right - b.right), scroll: bar.scrollLeft });
`;

const WIDE = LOOK + `
  await open(${JSON.stringify(BOX)});
  T("wide", { section: seen($("#album-discs")), heading: words($("#album-discs > .section-label")), rows: rows().length, tabs: seen($("#album-tabs")),
    after: ($("#album-discs").previousElementSibling || {}).id || null, credits: seen($("#album-credits")) });
  // The section made after the credits (an album opened before this script had loaded, on a slow phone): put after them.
  $("#modal-aside").insertBefore($("#album-discs"), $("#modal-aside").firstChild);
  await disc(0);
  T("widePage", Object.assign(page(), { tracks: tracks().length, rows: rows().map(function (r) { return [r[2], r[3], r[4]]; }),
    after: ($("#album-discs").previousElementSibling || {}).id || null }));
  await back();
  T("wideBack", page());
  // A disc's page drawn again over itself (Now playing and back, a reopen): its own cover put back.
  await disc(2);
  window.__openAlbum(window.__currentAlbum, { source: "search" }); await window.__sleep(1500);
  T("again", { title: words($("#modal-title")), path: ($("#modal-img").getAttribute("src") || "").split("?")[0], img: q($("#modal-img").getAttribute("src")) });
  // The box's page answered without its discs (the official way, native mode off for now): the disc's page keeps its tracks.
  await open(${JSON.stringify(BOX)});
  window.__nobox = true;
  await disc(1);
  T("noBox", { tracks: tracks().map(function (x) { return x[0]; }), credits: new URLSearchParams(window.__credits.slice(-1)[0].split("?")[1]).get("tracks") });
  $("#modal-actions .action-btn").click(); await window.__sleep(400);
  T("noBoxPlay", played(2));
`;

const NAMES = TRACKS.map((t) => t[0]);

test("box sets: a phone's DISCS tab; a disc opens its own album page, played as that disc; Back to the box", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: PHONE, name: "album-discs", windowSize: "390x844", budgetMs: 90000 });
  harness.assertNoPageError(assert, r);

  await t.test("THE one: the box lists its discs on a DISCS tab, each opening its own page", () => {
    assert.deepEqual(r.box.tab, { seen: true, selected: "false" }, "opened on Tracks, the Discs tab beside it");
    assert.deepEqual([r.box.title, r.box.line, r.box.discs, r.box.tracks], ["Box of Fire", null, "some", 7]);
    assert.deepEqual(r.tab.tab, { seen: true, selected: "true" });
    assert.deepEqual(r.tab.rows, [
      ["Aerosmith", "Disc 1 · 3 tracks · 18 min", null, "BUTTON", true, "/api/album/file/thumb", "disc=1&id=c1"],
      ["Get Your Wings", "Disc 2 · 2 tracks · 17 min", null, "BUTTON", true, "/api/image/kb", "size=160"],   // its .heic failed: Roon's
      ["Disc 3", "Disc 3 · 2 tracks · 21 min", null, "BUTTON", true, "/api/album/file/thumb", "disc=3&id=c3"]],
      "each disc: its folder's cover, else the box's; its title, else Disc N; its count and length");
    assert.deepEqual([r.tab.tracks, r.tab.heading], [false, false], "the tab shows the discs alone, without a heading");
  });

  await t.test("the box's Extra is its own files (box=1) once it is known to be a box; its Download stays", () => {
    assert.equal(r.box.files[0], "", "asked for all before /api/album answered");
    assert.ok(r.box.files.includes("box=1"), "then the box's own: " + r.box.files.join(" | "));
    assert.equal(r.box.extra, "some");
    assert.equal(r.box.tiles.length, 1, "Extra shows the box's own file, not disc 1's scans: " + r.box.tiles.join(", "));
    assert.deepEqual([r.box.download, r.box.heart], [1, true]);
  });

  await t.test("a disc's page: the album view on Tracks, its title, 'Disc 2 of Box of Fire', its tracks and lengths", () => {
    assert.deepEqual([r.disc.title, r.disc.sub, r.disc.line, r.disc.open], ["Get Your Wings", "Aerosmith", "Disc 2 of Box of Fire", true]);
    assert.deepEqual(r.disc.tab, { seen: true, selected: "false" });
    assert.deepEqual(r.disc.tracks, [["Same Old Song and Dance", "8:00"], ["Lord of the Thighs", "9:00"]]);
    assert.deepEqual(r.disc.pills, ["Play Now", "Queue"]);
    assert.deepEqual([r.disc.more.filter((m) => /Download/.test(m)), r.disc.heart], [[], true],
      "the box's heart; no Download yet (box-sets.md §4: that disc alone, in a following build)");
    assert.equal(r.disc.hearts, "|title=Box%20of%20Fire&artist=Aerosmith", "the heart asked of the box");
    assert.ok(r.disc.files.includes("disc=2") && r.disc.files.every((f) => f === "disc=2" || f === "box=1"),
      "its Extra and cover disc 2's files, its Discs rows' covers the box's; never all of them: " + r.disc.files.join(" | "));
    assert.equal(r.disc.credits, "7", "Credits asked with the box's track count, as they are kept for the box");
    assert.equal(r.disc.extra, "none", "nothing in disc 2's folder: no Extra (the box's own Box Covers are not this disc's)");
  });

  await t.test("its plays send the disc's tracks by their place in the box, in order; Shuffle in another; Radio the box", () => {
    assert.deepEqual(r.playNow, [["/api/play-track", 2, 3, "Same Old Song and Dance", "play_now", "Box of Fire"],
      ["/api/play-track", 2, 4, "Lord of the Thighs", "queue", "Box of Fire"]]);
    assert.deepEqual(r.queue, [["/api/play-track", 2, 3, "Same Old Song and Dance", "queue", "Box of Fire"],
      ["/api/play-track", 2, 4, "Lord of the Thighs", "queue", "Box of Fire"]]);
    assert.deepEqual(r.shuffle.map((p) => [p[2], p[4]]), [[4, "play_now"], [3, "queue"]], "the disc's two, drawn in another order");
    assert.deepEqual(r.radio, [["/api/play", 2, null, "Box of Fire", "radio", null]], "Radio: the box's");
    assert.deepEqual(r.track.sent, [["/api/play-track", 2, 4, "Lord of the Thighs", "play_next", "Box of Fire"]], "a row: its track's place in the box");
    assert.equal(r.track.toast, "Playing next: Lord of the Thighs → Living Room");
    assert.deepEqual(r.added, [[2, "Box of Fire", 4, "Lord of the Thighs"]], "added to a playlist: the box's track by its place in the box");
    assert.deepEqual(r.hearted, [[NAMES, [4], true]], "hearted: the box's track by its place in the box's whole list");
  });

  await t.test("its Discs: this one marked; another disc from it, with its folder's cover; Back to the box", () => {
    assert.deepEqual(r.itsRows, [[null, "BUTTON"], ["This disc", "DIV"], [null, "BUTTON"]]);
    assert.deepEqual([r.disc3.title, r.disc3.line], ["Disc 3", "Disc 3 of Box of Fire"]);
    assert.deepEqual(r.disc3.tracks, [["Toys in the Attic", "10:00"], ["Dream On", "11:00"]], "a title on two discs: this disc's length, not disc 1's (7:00)");
    assert.deepEqual([r.disc3.path, r.disc3.img], ["/api/album/file/view", "disc=3&id=c3"], "a .tif cover shown as its JPEG view");
    assert.equal(r.disc3.tiles.length, 1, "Extra: disc 3's folder.tif alone");
    assert.deepEqual([r.back.title, r.back.line, r.back.open, r.back.tracks], ["Box of Fire", null, true, 7], "Back: the box, not disc 2");
    assert.deepEqual(r.back.tab, { seen: true, selected: "false" });
    assert.ok(r.back.files.length && r.back.files.every((f) => f === "box=1"), "the box's Extra again: " + r.back.files.join(" | "));
    assert.equal(r.closed.open, false, "the box's Back closes it");
  });

  await t.test("kept rows: a disc's own while its page is slow, never the box's", () => {
    assert.deepEqual(r.keptDisc, NAMES.slice(3, 5));
    assert.equal(r.keptBox, 7);
  });

  await t.test("two discs, none named: no Discs, and Extra all its files", () => {
    assert.deepEqual(r.plain, { tab: { seen: false, selected: "false" }, discs: "none", section: false, tracks: 2, files: [""] });
  });
});

test("box sets: the tabs on a 320px phone scroll from the first, and to the last, never cut off", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: NARROW, name: "album-discs-narrow", windowSize: "320x640" });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.narrow.tabs, ["tracks", "discs", "credits", "about", "extra"]);
  assert.equal(r.narrow.wider, true, "the tabs are wider than the bar");
  assert.equal(r.narrow.scroll, 0);
  assert.ok(r.narrow.first >= 0, "the first tab starts inside the bar: " + r.narrow.first);
  assert.ok(r.narrowEnd.scroll > 0 && r.narrowEnd.last <= 0, "scrolled to the end, the last tab ends inside the bar: " + JSON.stringify(r.narrowEnd));
});

test("box sets: from 720px up a section of the side column after Credits; a disc's page there too, and Back", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: WIDE, name: "album-discs-wide", windowSize: "1280x800" });
  harness.assertNoPageError(assert, r);
  assert.deepEqual([r.wide.section, r.wide.heading, r.wide.rows, r.wide.tabs], [true, "Discs", 3, false]);
  assert.deepEqual([r.wide.after, r.wide.credits], ["album-credits", true], "straight after the credits");
  assert.deepEqual([r.widePage.title, r.widePage.line, r.widePage.tracks], ["Aerosmith", "Disc 1 of Box of Fire", 3]);
  assert.deepEqual(r.widePage.rows, [["This disc", "DIV", true], [null, "BUTTON", true], [null, "BUTTON", true]]);
  assert.equal(r.widePage.after, "album-credits", "made after the credits, still put after them");
  assert.deepEqual([r.wideBack.title, r.wideBack.line, r.wideBack.open], ["Box of Fire", null, true]);
  assert.deepEqual(r.again, { title: "Disc 3", path: "/api/album/file/view", img: "disc=3&id=c3" }, "drawn again: its own cover, not the box's");
  assert.deepEqual(r.noBox.tracks, ["Same Old Song and Dance", "Lord of the Thighs"], "no discs in the answer: its tracks as it was opened with");
  assert.equal(r.noBox.credits, "7", "and the box's track count still known from that answer");
  assert.deepEqual(r.noBoxPlay.map((p) => [p[2], p[4]]), [[3, "play_now"], [4, "queue"]]);
});
