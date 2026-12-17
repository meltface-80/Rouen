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

const { BOX, PLAIN, TRACKS, STUB, LOOK } = require("./album-discs-kit");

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

  // Two discs, neither named (the owner, 2.1.3-t1): Discs as a box's, each disc by its number; a tap opens it.
  await open(${JSON.stringify(PLAIN)});
  tab("discs"); await window.__sleep(150);
  T("plain", { tab: dtab(), discs: $("#album-modal").dataset.discs || "", tracks: tracks().length,
    rows: rows().map(function (r) { return [r[0], r[1]]; }), files: window.__files.slice(-1).map(q) });
  all("#album-discs .disc-row")[1].click(); await window.__sleep(900);
  T("plainDisc", page());
  await back();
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

  await t.test("two discs, neither named: Discs as a box's, each by its number; its page \"Disc 2\"; Extra the set's own", () => {
    assert.deepEqual(r.plain, { tab: { seen: true, selected: "true" }, discs: "some", tracks: 2,
      rows: [["Disc 1", "Disc 1 · 1 track"], ["Disc 2", "Disc 2 · 1 track"]], files: ["box=1"] });
    assert.equal(r.plainDisc.title, "Disc 2");
    assert.equal(r.plainDisc.line, "Disc 2 of Two Sides");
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

// 2.1.2-t17 (box-sets.md §4.1; the owner, 2026-12-17: "can we see that albums review instead of the box sets"): a
// disc's page asks for its extras with its own title beside the box's, and shows the review the answer gives; a disc
// without a title of its own, and the box's page, ask as any album.
const REVIEWS = LOOK + `
  window.__reviews = { "": "The box's review.", "Get Your Wings": "Their second, and their breakthrough." };
  function asked() { var u = window.__extras.slice(-1)[0]; var p = new URLSearchParams(u.split("?")[1]); return [p.get("title"), p.get("artist"), p.get("disc")]; }
  function said() { return words($("#album-bio-text")); }
  await open(${JSON.stringify(BOX)});
  T("box", { asked: asked(), said: said() });
  await disc(1);
  T("named", { title: words($("#modal-title")), asked: asked(), said: said() });
  await back();
  await disc(2);
  T("unnamed", { title: words($("#modal-title")), asked: asked(), said: said() });
`;

test("box sets: a disc's page shows the review of the album it is; an unnamed disc and the box, the box's (2.1.2-t17)", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: REVIEWS, name: "album-discs-review", windowSize: "390x844" });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.box, { asked: ["Box of Fire", "Aerosmith", null], said: "The box's review." });
  assert.deepEqual(r.named, { title: "Get Your Wings", asked: ["Box of Fire", "Aerosmith", "Get Your Wings"], said: "Their second, and their breakthrough." },
    "the disc's own title beside the box's: the server reads the disc's review, else the box's");
  assert.deepEqual(r.unnamed, { title: "Disc 3", asked: ["Box of Fire", "Aerosmith", null], said: "The box's review." }, "\"Disc 3\" is no album's title");
});
