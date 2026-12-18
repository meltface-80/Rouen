"use strict";
// ---------------------------------------------------------------------------
// 2.1.2: a box set's own track list split by disc (public/album-discs.js and .css, dev/design/box-sets.md §3). The
// owner, 2026-12-17, option 2: "The box set opens to a track listing but is separated into discs using a similar method
// to Roon's … the disc cover and name as break points between tracks, and a play button on that line. Each track list
// would use its own numbering. Tapping on the album cover on the break lines would open to the extras screen of art and
// booklet, the back button takes you back to the last screen."
//
// The number a row shows is its ::before's counter, which a page cannot read; each row's ::after draws the same counter
// in bars (one a number) and its width is measured, so the numbers are the page's own.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");
const { BOX, PLAIN, STUB, LOOK } = require("./album-discs-kit");

const LINES = LOOK + `
  var bars = document.createElement("style");
  bars.textContent = "@counter-style bars { system: additive; additive-symbols: 1 '|'; } " +
    "#modal-tracks li.t-row::after { content: counter(trk, bars); position: absolute; visibility: hidden; font: 10px/1 monospace; white-space: nowrap; }";
  document.head.appendChild(bars);
  var unit = (function () { var s = document.createElement("span"); s.style.cssText = "position:absolute;visibility:hidden;font:10px/1 monospace;white-space:nowrap";
    s.textContent = "||||||||||"; document.body.appendChild(s); var w = s.getBoundingClientRect().width / 10; s.remove(); return w; })();
  function num(li) { return Math.round(parseFloat(getComputedStyle(li, "::after").width) / unit); }
  function src(img) { var u = img.getAttribute("src") || ""; return u.split("?")[0] + (q(u) ? "?" + q(u) : ""); }
  // The list as drawn: a disc's line [name, line, cover, play's label, seen], or a track's [number, title].
  function list() { return all("#modal-tracks > li").map(function (li) {
    if (li.classList.contains("t-disc")) return [words(li.querySelector(".t-disc-name")), words(li.querySelector(".t-disc-line")),
      src(li.querySelector(".t-disc-cover img")), li.querySelector(".t-disc-play").getAttribute("aria-label"), seen(li)];
    return [num(li), words(li.querySelector(".t-title"))]; }); }
  function line(i) { return all("#modal-tracks > li.t-disc")[i]; }
  function where() { return { title: words($("#modal-title")), line: (function () { var a = getComputedStyle($("#modal-subtitle"), "::after");
    return a.display === "block" && a.content !== "none" ? JSON.parse(a.content) : null; })(), tab: $("#album-modal").dataset.albumTab || "" }; }
  var body = $(".modal-body");
`;

const PHONE = LINES + `
  // Disc 1's first track 50 seconds longer: 18:50, which Roon gives as 18 min.
  window.__secs = function (i) { return 300 + i * 60 + (i === 0 ? 50 : 0); };
  await open(${JSON.stringify(BOX)});
  T("box", { list: list(), tab: where().tab });

  // Disc 2's play: its two tracks, from the first, by their places in the box.
  line(1).querySelector(".t-disc-play").click(); await window.__sleep(600);
  T("play", { sent: played(5), toast: words($("#toast")) });
  // Disc 1's play, then at once disc 2's: disc 2's alone goes on, never the two discs' tracks in turn.
  window.__played = [];
  line(0).querySelector(".t-disc-play").click(); line(1).querySelector(".t-disc-play").click(); await window.__sleep(900);
  T("twoPlays", played(10));

  // Disc 3's cover, the list scrolled down to it: its page, on its Extra. Back: the box's list where it was.
  body.scrollTop = 0;
  body.scrollTop = Math.min(320, body.scrollHeight - body.clientHeight);
  var at = body.scrollTop;
  line(2).querySelector(".t-disc-cover").click(); await window.__sleep(1500);
  T("extra", Object.assign(where(), { tiles: extra(), selected: $('#album-tabs [data-tab="extra"]').getAttribute("aria-selected"),
    stored: (function () { var m = JSON.parse(sessionStorage.getItem("rra-modal") || "null"), d = m && m.album && m.album.disc;
      return d ? { n: d.n, to: d.to === undefined ? null : d.to } : null; })() }));
  // On Tracks, its Extra read again (its title drawn again, say): it stays on Tracks, opened on Extra the once.
  tab("tracks"); await window.__sleep(150);
  window.RouenAlbumExtra.load(); await window.__sleep(900);
  T("extraAgain", where().tab);
  await back();
  T("back", Object.assign(where(), { at: at, scroll: body.scrollTop, lines: all("#modal-tracks > li.t-disc").length }));

  // Disc 2's cover: nothing in its folder, so its page stays on Tracks, never on an empty Extra even for a moment.
  var tabs = [], watch = new MutationObserver(function (recs) {
    recs.forEach(function (m) { tabs.push(m.oldValue || ""); }); tabs.push($("#album-modal").dataset.albumTab || ""); });
  watch.observe($("#album-modal"), { attributes: true, attributeOldValue: true, attributeFilter: ["data-album-tab"] });
  line(1).querySelector(".t-disc-cover").click(); await window.__sleep(1500);
  watch.disconnect();
  T("noExtra", Object.assign(where(), { lines: all("#modal-tracks > li.t-disc").length, list: list(), tabs: tabs }));
  await back();

  // Disc 3's cover while the music folder's first walk hasn't reached its folder (2.1.4-t3, album-extra.md §4): its page
  // on Tracks while Extra says so, then on its Extra once its pictures come (Extra's half minute made short).
  var st0 = window.setTimeout; window.setTimeout = function (f, ms) { return st0.call(window, f, ms === 30000 ? 300 : ms); };
  window.__discReading = { folders: 3, of: 9 };
  line(2).querySelector(".t-disc-cover").click(); await window.__sleep(1500);
  var waiting = Object.assign(where(), { extra: $("#album-modal").dataset.extra });
  window.__discReading = null; await window.__sleep(900);
  T("readFirst", { waiting: waiting, then: Object.assign(where(), { extra: $("#album-modal").dataset.extra, tiles: extra().length }) });
  window.setTimeout = st0;
  await back();
  await back();

  // Opened again with its answer slow: the kept rows under their discs' lines at once.
  window.__hold = true;
  window.__openAlbum(${JSON.stringify(BOX)}, { source: "search" }); await window.__sleep(900);
  T("kept", list());
  window.__go(); await window.__sleep(900);
  window.__hold = false;
  T("keptLive", list());
  await back();

  // Opened again with the answer slow, disc 3 named in Roon since: its line over the kept rows takes the answer's name.
  window.__hold = true;
  window.__discBox = [{ n: 1, title: "Aerosmith" }, { n: 2, title: "Get Your Wings" }, { n: 3, title: "Rocks" }];
  window.__openAlbum(${JSON.stringify(BOX)}, { source: "search" }); await window.__sleep(900);
  var keptName = words(line(2).querySelector(".t-disc-name"));
  window.__go(); await window.__sleep(900);
  window.__hold = false; window.__discBox = null;
  T("keptRenamed", [keptName, words(line(2).querySelector(".t-disc-name")), line(2).querySelector(".t-disc-cover").getAttribute("aria-label"),
    line(2).querySelector(".t-disc-play").getAttribute("aria-label")]);
  await back();

  // Opened again with the answer slow, and the answer then no box's (native mode off: the official answer has no
  // discs): the kept lines at once, then gone with the answer, the list one, numbered through.
  window.__hold = true; window.__nobox = true;
  window.__openAlbum(${JSON.stringify(BOX)}, { source: "search" }); await window.__sleep(900);
  var keptLines = all("#modal-tracks > li.t-disc").length;
  window.__go(); await window.__sleep(900);
  window.__hold = false; window.__nobox = false;
  T("keptGone", { before: keptLines, list: list() });
  await back();

  // Discs whose tracks don't lie in disc order: one list, numbered through.
  window.__tracks = [["Alpha", 1], ["Beta", 2], ["Gamma", 1]];
  await open(${JSON.stringify(BOX)});
  T("unordered", list());
  await back();
  // A track no disc holds (its disc not one of the box's): one list too, numbered through.
  window.__tracks = [["Alpha", 1], ["Beta", 1], ["Gamma", 7]];
  await open(${JSON.stringify(BOX)});
  T("loose", list());
  await back();

  // An album of two discs, neither named (the owner, 2.1.3-t1): its lines too, each disc by its number.
  window.__tracks = null;
  await open(${JSON.stringify(PLAIN)});
  T("plain", list());
  await back();

  // The playing track's disc sits by the number it shows: "2" on disc 2 as on disc 1, not the box's "12".
  window.__tracks = [];
  for (var k = 1; k <= 10; k++) window.__tracks.push(["One " + k, 1]);
  window.__tracks.push(["Two 1", 2], ["Two 2", 2]);
  // Disc 2 with no cover of its own in the box's folders: its line shows the box's cover from Roon.
  window.__boxFiles = { items: [{ id: "b1", name: "Box Covers/front.jpg", kind: "image" }], discs: { 1: "c1" } };
  await open(${JSON.stringify(BOX)});
  T("roonCover", all("#modal-tracks > li.t-disc img").map(src));
  function playing(title) { window.__zone = { zone_id: "z1", display_name: "Living Room", state: "playing", settings: { shuffle: false, loop: "disabled", auto_radio: false },
    outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }], is_pause_allowed: true, is_play_allowed: true,
    now_playing: { line1: title, line2: "Aerosmith", line3: "Box of Fire", length: 200, seek_position: 3 } }; }
  function disc() { var d = $("#modal-tracks .now-disc"); return d ? [words(d.closest("li").querySelector(".t-title")), num(d.closest("li")), d.style.getPropertyValue("--nd-x")] : null; }
  playing("One 2"); await window.__sleep(2500);
  var first = disc();
  playing("Two 2"); await window.__sleep(2500);
  T("nowDisc", [first, disc()]);
  await back();

  // The box's folders not read (a 503): Roon's cover on each line; asked again, back from a disc, they come.
  window.__boxFiles = null; window.__tracks = null; window.__zone = null; window.__boxStatus = 503;
  await open(${JSON.stringify(BOX)});
  var unread = all("#modal-tracks > li.t-disc img").map(src);
  window.__boxStatus = 0;
  line(2).querySelector(".t-disc-cover").click(); await window.__sleep(1500);
  await back();
  T("coverAgain", { first: unread, then: all("#modal-tracks > li.t-disc img").map(src) });
`;

const WIDE = LINES + `
  await open(${JSON.stringify(BOX)});
  T("wide", list().filter(function (r) { return typeof r[0] === "string"; }).map(function (r) { return [r[0], r[4]]; }));
  // On its side Extra is a button beside Share: disc 3's cover opens its viewer over the disc's page.
  line(2).querySelector(".t-disc-cover").click(); await window.__sleep(1500);
  T("wideExtra", Object.assign(where(), { viewer: seen($(".xv-wrap")), slides: all(".xv-wrap .xv-slide").length }));
  await back();
  T("wideBack", Object.assign(where(), { viewer: !!$(".xv-wrap") }));
  // Disc 2, nothing in its folder: its page, no viewer.
  line(1).querySelector(".t-disc-cover").click(); await window.__sleep(1500);
  T("wideNone", Object.assign(where(), { viewer: !!$(".xv-wrap") }));
`;

const TABLET = LINES + `
  // Disc 3 long enough that its Extra, under its tracks, starts below the screen.
  window.__tracks = [["Make It", 1], ["Somebody", 1], ["Same Old Song and Dance", 2]];
  for (var k = 1; k <= 30; k++) window.__tracks.push(["Three " + k, 3]);
  await open(${JSON.stringify(BOX)});
  // Upright from 720px Extra is a section under the tracks: disc 3's cover opens its page scrolled to it.
  line(2).querySelector(".t-disc-cover").click(); await window.__sleep(1500);
  var x = $("#album-extra").getBoundingClientRect();
  T("tabletExtra", Object.assign(where(), { top: Math.round(x.top), height: Math.round(x.height), inner: innerHeight, viewer: !!$(".xv-wrap"), tiles: extra() }));
  await back();
  // Disc 3 again, left before its tracks come: the box's page isn't scrolled to its own Extra when its rows are drawn.
  window.__tracks[3] = ["Three again", 3];   // the disc's kept rows no longer its answer's: none drawn until it comes
  window.__hold = true;
  line(2).querySelector(".t-disc-cover").click(); await window.__sleep(1500);
  var rowsThen = all("#modal-tracks > li.t-row").length;
  await back();
  window.__hold = false; window.__go(); await window.__sleep(1500);
  T("tabletLeft", Object.assign(where(), { rowsThen: rowsThen, scroll: $(".modal-body").scrollTop }));
`;

test("box sets: the box's own list split by disc, as Roon's; each disc numbered from 1, played from its line", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: PHONE, name: "album-disc-lines", windowSize: "390x844", budgetMs: 90000 });
  harness.assertNoPageError(assert, r);

  await t.test("THE one: a line before each disc's tracks, its cover, name, count and length; each disc's tracks from 1", () => {
    assert.equal(r.box.tab, "tracks", "the box opens on its tracks");
    assert.deepEqual(r.box.list, [
      ["Aerosmith", "Disc 1 · 3 tracks · 18 min", "/api/album/file/thumb?disc=1&id=c1", "Play Aerosmith", true],
      [1, "Make It"], [2, "Somebody"], [3, "Dream On"],
      ["Get Your Wings", "Disc 2 · 2 tracks · 17 min", "/api/image/kb?size=160", "Play Get Your Wings", true],   // its .heic failed: Roon's
      [1, "Same Old Song and Dance"], [2, "Lord of the Thighs"],
      ["Disc 3", "Disc 3 · 2 tracks · 21 min", "/api/album/file/thumb?disc=3&id=c3", "Play Disc 3", true],
      [1, "Toys in the Attic"], [2, "Dream On"]]);
  });

  await t.test("a line's play sends that disc's tracks in order, by their places in the box", () => {
    assert.deepEqual(r.play.sent, [["/api/play-track", 2, 3, "Same Old Song and Dance", "play_now", "Box of Fire"],
      ["/api/play-track", 2, 4, "Lord of the Thighs", "queue", "Box of Fire"]]);
    assert.match(r.play.toast, /^Playing 2 tracks/);
  });

  await t.test("two discs' plays at once: the later one's tracks alone, not the two in turn", () => {
    assert.deepEqual(r.twoPlays, [["/api/play-track", 2, 0, "Make It", "play_now", "Box of Fire"],
      ["/api/play-track", 2, 3, "Same Old Song and Dance", "play_now", "Box of Fire"],
      ["/api/play-track", 2, 4, "Lord of the Thighs", "queue", "Box of Fire"]]);
  });

  await t.test("a line's cover opens the disc's page on its Extra; Back, the box's list where it was", () => {
    assert.deepEqual([r.extra.title, r.extra.line, r.extra.tab, r.extra.selected], ["Disc 3", "Disc 3 of Box of Fire", "extra", "true"]);
    assert.equal(r.extra.tiles.length, 1, "disc 3's folder.tif");
    assert.deepEqual(r.extra.stored, { n: 3, to: null }, "kept for a reload without its way in: a reload opens it as any disc's page");
    assert.equal(r.extraAgain, "tracks", "its Extra read again: on Extra the once only");
    assert.ok(r.back.at > 0, "the list was scrolled: " + r.back.at);
    assert.deepEqual([r.back.title, r.back.tab, r.back.lines], ["Box of Fire", "tracks", 3]);
    assert.ok(Math.abs(r.back.scroll - r.back.at) <= 2, `back where it was: ${r.back.scroll} for ${r.back.at}`);
  });

  await t.test("a line's cover while the first walk hasn't reached the disc: on Tracks, then on its Extra once it has something", () => {
    assert.deepEqual(r.readFirst.waiting, { title: "Disc 3", line: "Disc 3 of Box of Fire", tab: "tracks", extra: "reading" });
    assert.deepEqual([r.readFirst.then.tab, r.readFirst.then.extra, r.readFirst.then.tiles], ["extra", "some", 1],
      "its pictures came, and its page stayed on Tracks");
  });

  await t.test("a disc with no Extra opens on its Tracks; a disc's own page has no lines", () => {
    assert.deepEqual([r.noExtra.title, r.noExtra.tab, r.noExtra.lines], ["Get Your Wings", "tracks", 0]);
    assert.deepEqual(r.noExtra.list, [[1, "Same Old Song and Dance"], [2, "Lord of the Thighs"]]);
    assert.ok(!r.noExtra.tabs.includes("extra"), "never on Extra: " + r.noExtra.tabs.join(","));
  });

  await t.test("kept rows: their lines at once, before the answer; its lengths once it comes", () => {
    assert.deepEqual(r.kept.filter((x) => typeof x[0] === "string").map((x) => x.slice(0, 2)),
      [["Aerosmith", "Disc 1 · 3 tracks"], ["Get Your Wings", "Disc 2 · 2 tracks"], ["Disc 3", "Disc 3 · 2 tracks"]]);
    assert.equal(r.kept.length, 10);
    assert.deepEqual(r.keptLive, r.box.list, "the answer the same: the list as it was");
    assert.equal(r.keptGone.before, 3, "the kept lines, before the answer");
    assert.deepEqual(r.keptGone.list, [[1, "Make It"], [2, "Somebody"], [3, "Dream On"], [4, "Same Old Song and Dance"],
      [5, "Lord of the Thighs"], [6, "Toys in the Attic"], [7, "Dream On"]], "the answer no box's: no lines, numbered through");
  });

  await t.test("discs out of order, or a track no disc holds: one list, numbered through", () => {
    assert.deepEqual(r.unordered, [[1, "Alpha"], [2, "Beta"], [3, "Gamma"]]);
    assert.deepEqual(r.loose, [[1, "Alpha"], [2, "Beta"], [3, "Gamma"]]);
  });

  await t.test("two discs, neither named: a line before each, \"Disc 1\" and \"Disc 2\", each numbered from 1", () => {
    assert.deepEqual(r.plain.map((x) => (typeof x[0] === "string" ? [x[0], x[1], x[3]] : x)),
      [["Disc 1", "Disc 1 · 1 track", "Play Disc 1"], [1, "Side A"], ["Disc 2", "Disc 2 · 1 track", "Play Disc 2"], [1, "Side B"]]);
  });

  await t.test("a disc with no cover in the box's folders: its line shows the box's cover from Roon", () => {
    assert.deepEqual(r.roonCover, ["/api/album/file/thumb?disc=1&id=c1", "/api/image/kb?size=160"]);
  });

  await t.test("the box's folders not read: Roon's cover on its lines, and asked again when the box is back", () => {
    const roon = "/api/image/kb?size=160";
    assert.deepEqual(r.coverAgain.first, [roon, roon, roon]);
    assert.deepEqual(r.coverAgain.then, ["/api/album/file/thumb?disc=1&id=c1", roon, "/api/album/file/thumb?disc=3&id=c3"]);
  });

  await t.test("a disc named in Roon since its box was kept: its line takes the answer's name", () => {
    assert.deepEqual(r.keptRenamed, ["Disc 3", "Rocks", "Rocks: its pictures and booklet", "Play Rocks"], "the kept name, then the answer's");
  });

  await t.test("the playing track's disc sits by the number its row shows", () => {
    const [one, two] = r.nowDisc;
    assert.deepEqual([one[0], one[1], two[0], two[1]], ["One 2", 2, "Two 2", 2]);
    assert.ok(one[2] && one[2] === two[2], `placed for "2" both times: ${one[2]} and ${two[2]}`);
  });
});

test("box sets on a screen on its side from 720px up: the lines, and a cover opening the disc's Extra viewer", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: WIDE, name: "album-disc-lines-wide", windowSize: "1280x800" });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.wide, [["Aerosmith", true], ["Get Your Wings", true], ["Disc 3", true]]);
  assert.deepEqual([r.wideExtra.title, r.wideExtra.viewer, r.wideExtra.slides], ["Disc 3", true, 1], "disc 3's page, its viewer open");
  assert.deepEqual([r.wideBack.title, r.wideBack.viewer], ["Box of Fire", false]);
  assert.deepEqual([r.wideNone.title, r.wideNone.viewer], ["Get Your Wings", false], "nothing in its folder: no viewer");
});

test("box sets upright from 720px: a cover opens the disc's page scrolled to its Extra section, once its tracks are drawn", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: TABLET, name: "album-disc-lines-tablet", windowSize: "820x1180" });
  harness.assertNoPageError(assert, r);
  const x = r.tabletExtra;
  assert.deepEqual([x.title, x.viewer, x.tiles], ["Disc 3", false, ["folder.tif"]]);
  // Below the screen unscrolled (its 30 tracks above it); scrolled to, as far as the page goes: wholly in view.
  assert.ok(x.height > 0 && x.top >= 0 && x.top + x.height <= x.inner, `Extra in view: ${x.top}+${x.height} of ${x.inner}`);
  assert.equal(r.tabletLeft.title, "Box of Fire");
  assert.equal(r.tabletLeft.scroll, 0, "the box's list where it was, not its Extra");
});
