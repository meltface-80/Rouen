"use strict";
// ---------------------------------------------------------------------------
// v2.0.3-t16: an album's versions on its page (public/album-versions.js and .css, album-phone.js's tab;
// dev/design/album-versions.md). The owner, 2026-11-09: "I also want versions"; 2026-11-10: streaming versions listed
// too. 2.1.2-t11 (#133), the owner: "They must open the proper album view screens. All screen types and sizes": a
// version's tap opens its own album page (public/album-version-page.js, album-play.js), Back the page it came from.
//
// The shipping page at 390x844 (the VERSIONS tab) and 1280x800 (a section). The versions are the owner's read of The
// Dark Side of the Moon as /api/album/versions says it; the server's read is test/unit/roon-direct-versions.test.js's.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = { zone_id: "z1", display_name: "Living Room", state: "stopped", settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }], now_playing: null };
const ALBUM = { offset: 0, title: "The Dark Side of the Moon", subtitle: "Pink Floyd", image_key: "k" };
const NAMES = ["Speak to Me", "Breathe (In the Air)", "On the Run", "Time"];
const v = (id, group, name, format, where, hidden, current) => ({ id, group, name, version: null, format, tracks: 10, where, hidden, current });
const DSOTM = [v("o226343", "library", "50th Anniversary", "FLAC 192kHz 24-bit", "Library", false, true),
  v("l2270255", "library", "The Dark Side of the Moon (1973)", "FLAC 96kHz 24-bit", "Library", true, false),
  v("s201918", "streaming", "The Dark Side Of The Moon (50th Anniversary; 2023 Remaster)", "FLAC 192kHz 24-bit", "TIDAL", false, false)];
const LATE = v("s201662", "streaming", "Version 4", "FLAC 96kHz 24-bit", "TIDAL", false, false);
// Each version's page as /api/album/version-page answers it: its own title, cover and tracks (the 1973 copy five, the
// remaster three), with their lengths.
const PAGES = {
  l2270255: { title: "The Dark Side of the Moon", tracks: NAMES.concat(["Money"]) },
  s201918: { title: "The Dark Side Of The Moon (50th Anniversary; 2023 Remaster)", tracks: NAMES.slice(0, 3) },
};
const ACTIONS = ["play_now", "play_next", "queue", "shuffle", "radio"].map((kind) => ({ kind, title: kind }));

const STUB = `
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
try { localStorage.setItem("rra-zone", "z1"); } catch (e) {}
window.__versions = ${JSON.stringify(DSOTM)}; window.__complete = true; window.__asked = []; window.__pages = []; window.__played = [];
window.__pageWait = 0; window.__albums = [];
var PAGES = ${JSON.stringify(PAGES)};
window.__installFetch(function (url, opts) {
  if (url.indexOf("/api/album/version-page") > -1) {
    window.__pages.push(url);
    if (window.__pageWait > 0) { window.__pageWait--; return window.__json({ error: "Your server didn't answer in time; asking again.", pending: true }, 503); }
    var id = new URLSearchParams(url.split("?")[1]).get("id"), p = PAGES[id];
    return window.__json({ album: { title: p.title, subtitle: "Pink Floyd", image_key: "k-" + id }, discs: null, actions: ${JSON.stringify(ACTIONS)},
      version: { id: id }, tracks: p.tracks.map(function (t, i) { return { title: t, subtitle: "Pink Floyd", seconds: 200 + i }; }) });
  }
  if (url.indexOf("/api/album/version-play") > -1 || url.indexOf("/api/album/version-track-play") > -1) {
    window.__played.push({ url: url, body: JSON.parse(opts.body) });
    return window.__json({ ok: true, action: "Play Now" });
  }
  // The album's own play: its place found again by the server (moved), which the next play then uses.
  if (url.indexOf("/api/play") > -1 && url.indexOf("/api/play-track") < 0) { window.__played.push({ url: url, body: JSON.parse(opts.body) }); return window.__json({ ok: true, offset: 5 }); }
  if (url.indexOf("/api/album/versions") > -1) { window.__asked.push(url); return window.__json({ status: "ok", complete: window.__complete, versions: url.indexOf("Meddle") > -1 ? [] : window.__versions }); }
  if (url.indexOf("/api/album/files") > -1) return window.__json({ items: [{ id: "f1", name: "back.jpg", kind: "image" }] });
  if (url.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (url.indexOf("/api/album/extras") > -1) return window.__json({ album: {} });
  if (url.indexOf("/api/album/credits") > -1) return window.__json({ credits: [], status: "ok" });
  if (url.indexOf("/api/album/track-times") > -1) { if (!window.__timesHold) return window.__json({ error: "not here" }, 404); // nothing kept, so the race below asks
    return new Promise(function (res) { window.__timesGo = function () { res(window.__json({ status: "ok", tracks: ${JSON.stringify(NAMES.concat(["Money"]))}.map(function (t, i) { return { title: t, seconds: 900 + i }; }) })); }; }); }
  if (url.indexOf("/api/album/more") > -1) return window.__json({ artist: "Pink Floyd", by: [], appears: [] });
  if (url.indexOf("/api/hearts/album") > -1) return window.__json({ status: "ok", on: false });
  if (url.indexOf("/api/lastfm/") > -1) return window.__json({ enabled: false });
  if (url.indexOf("/api/album") > -1) { window.__albums.push(url); return window.__json(Object.assign(${JSON.stringify(ALBUM)}, { actions: [{ kind: "play_now", title: "Play Now" }],
    tracks: ${JSON.stringify(NAMES)}.map(function (t) { return { title: t, subtitle: "Pink Floyd" }; }) })); }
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
  function all(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }
  function seen(e) { if (!e) return false; var q = e.getBoundingClientRect(); return q.width > 0 && q.height > 0 && getComputedStyle(e).visibility !== "hidden"; }
  function words(e) { return e ? (e.textContent || "").replace(/\\s+/g, " ").trim() : null; }
  function rows() { return all("#album-versions .version-row").map(function (r) {
    return [words(r.querySelector(".version-name")), words(r.querySelector(".version-line")), r.querySelector(".version-mark") ? words(r.querySelector(".version-mark")) : null, r.tagName, seen(r)]; }); }
  function vtab() { var b = $('#album-tabs [data-tab="versions"]'); return b ? { seen: seen(b), selected: b.getAttribute("aria-selected") } : null; }
  function tab(n) { var b = $('#album-tabs [data-tab="' + n + '"]'); if (b && seen(b)) b.click(); }
  function tracks() { return all("#modal-tracks li.t-row").map(function (li) { return [words(li.querySelector(".t-title")), words(li.querySelector(".t-len"))]; }); }
  // The version's line: the artist line's last, drawn by its ::after (album-versions.css).
  function line() { var a = getComputedStyle($("#modal-subtitle"), "::after"); return a.display === "block" && a.content !== "none" ? JSON.parse(a.content) : null; }
  function page() { return { title: words($("#modal-title")), sub: words($("#modal-subtitle")), line: line(), open: !$("#album-modal").classList.contains("hidden") }; }
  async function open(album) { window.__openAlbum(album, { source: "search" }); await window.__sleep(1800); }
  async function version(i) { tab("versions"); await window.__sleep(150); all("#album-versions .version-row")[i].click(); await window.__sleep(1500); }
  async function back() { $("#modal-close-btn").click(); await window.__sleep(1500); }
  await window.__sleep(600);
`;

const PHONE = LOOK + `
  await open(${JSON.stringify(ALBUM)});
  T("opened", { tab: vtab(), section: seen($("#album-versions")), asked: window.__asked.slice(-1)[0] || null, tracks: seen($("#modal-tracks li")),
    extra: $("#album-modal").dataset.extra || "" });
  tab("versions"); await window.__sleep(150);
  T("tab", { tab: vtab(), rows: rows(), tracks: seen($("#modal-tracks li")), heading: seen($("#album-versions > .section-label")) });

  // The 1973 copy: its own page, on Tracks; its own tracks and their lengths; its plays, not the album's.
  await version(1);
  $("#modal-actions .overflow-btn:not(.heart-btn)").click(); await window.__sleep(150);
  T("page", Object.assign(page(), { asked: window.__pages.slice(-1)[0], tab: vtab(), tracks: tracks(), pills: all("#modal-actions .action-btn").map(words),
    more: all("#modal-actions .sel-menu-item").filter(seen).map(words), heart: !!$("#modal-actions .heart-btn"), extra: $("#album-modal").dataset.extra || "" }));
  document.body.click(); await window.__sleep(100);
  $("#modal-actions .action-btn").click(); await window.__sleep(300);
  T("played", { sent: window.__played.slice(-1)[0], toast: words($("#toast")) });
  all("#modal-tracks li.t-row")[1].click(); await window.__sleep(100);
  all("#modal-tracks li.t-row")[1].querySelectorAll(".t-act")[1].click(); await window.__sleep(300);
  T("track", { sent: window.__played.slice(-1)[0], toast: words($("#toast")), open: !!$("#modal-tracks li.is-open") });

  // Tracks selected on it: no Add to playlist and no hearts, each of which names the album, not this copy (§3.3).
  var marks = all("#modal-tracks .t-row");
  marks[2].dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); await window.__sleep(700);
  marks[2].dispatchEvent(new MouseEvent("mouseup", { bubbles: true })); marks[2].dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await window.__sleep(80); marks[0].querySelector(".t-mark").click(); await window.__sleep(80);
  $("#select-menu-btn").click(); await window.__sleep(120);
  var shown = all("#select-menu .sel-menu-item").filter(function (b) { return !b.classList.contains("hidden"); }).map(words);
  var lists = function () { return window.__calls.filter(function (u) { return u.indexOf("/api/user-playlists") > -1; }).length; }, lists0 = lists();
  $('#select-menu [data-sel-act="add"]').click(); await window.__sleep(200);
  T("selMenu", { shown: shown, forced: words($("#toast")), sheet: lists() - lists0 });
  $('#select-menu [data-sel-act="clear"]').click(); await window.__sleep(100);

  // Its Versions: this one marked; the album's own row opens the album again.
  tab("versions"); await window.__sleep(150);
  T("itsRows", rows().map(function (r) { return [r[2], r[3]]; }));
  var albums0 = window.__albums.length;
  all("#album-versions .version-row")[0].click(); await window.__sleep(1500);
  T("main", Object.assign(page(), { asked: window.__albums.length - albums0, tab: vtab(), tracks: tracks().length, extra: $("#album-modal").dataset.extra || "" }));
  $("#modal-actions .action-btn").click(); await window.__sleep(300);
  $("#modal-actions .action-btn").click(); await window.__sleep(300);
  T("mainPlays", window.__played.slice(-2).map(function (p) { return [p.url, p.body.offset, p.body.title, p.body.kind]; }));

  // Back from a version's page: the album it was opened from.
  await version(1);
  T("again", tracks());
  await back();
  T("back", Object.assign(page(), { tracks: tracks().length }));

  // Not yet (the server slow): said, asked again, then its page; the 1973 copy's kept rows never shown meanwhile.
  window.__pageWait = 1;
  var asked0 = window.__pages.length;
  await version(2);
  T("pending", { tracks: tracks(), actions: words($("#modal-actions")) });
  await window.__sleep(4500);
  T("arrived", Object.assign(page(), { tracks: tracks(), asked: window.__pages.length - asked0 }));
  // From a version opened on another version's page, Back is the album; and the album's own Back closes it.
  await version(1); await version(2);
  T("second", { tab: vtab(), title: words($("#modal-title")) });
  await back();
  T("backTwice", page());
  await back();
  T("closed1", page());

  // An album opened from a filtered list is that list's again, by its row on a version's page or by Back (the review).
  window.__openAlbum(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 4 }), { source: "library", filter: { type: "genre", value: "Rock" } });
  await window.__sleep(1800);
  await version(1);
  tab("versions"); await window.__sleep(150);
  all("#album-versions .version-row")[0].click(); await window.__sleep(1500);
  var viaRow = window.__albums.slice(-1)[0];
  await version(1); await version(2); await back();
  T("filtered", { viaRow: viaRow, viaBack: window.__albums.slice(-1)[0], title: words($("#modal-title")) });
  await back();

  // The album's lengths, still coming when a version opens, are never that version's (the review: same title, same key).
  window.__timesHold = true;
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 3 }));
  await version(1);
  window.__timesGo(); await window.__sleep(600);
  T("racing", tracks());
  await back(); await back(); window.__timesHold = false;

  // About with nothing more known says so, the versions being Versions' own (the review).
  await open(${JSON.stringify(ALBUM)});
  tab("about"); await window.__sleep(150);
  T("about", seen($("#album-tab-empty")) ? words($("#album-tab-empty")) : null);

  // An album with only itself: no tab, and on Tracks.
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 7, title: "Meddle" }));
  T("none", { tab: vtab(), section: seen($("#album-versions")), tracks: seen($("#modal-tracks li")) });

  // Still loading: asked again after five seconds, and the late one shown.
  window.__complete = false; window.__versions = ${JSON.stringify(DSOTM)};
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 8 }));
  var n0 = window.__asked.length;
  window.__complete = true; window.__versions = ${JSON.stringify(DSOTM.concat([LATE]))};
  await window.__sleep(5600);
  tab("versions"); await window.__sleep(150);
  T("late", { askedAgain: window.__asked.length - n0, rows: rows().length });

  // Closed while still loading: nothing more asked, nothing left saying it has versions (the review).
  window.__complete = false;
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 9 }));
  $("#modal-close-btn").click(); await window.__sleep(300);
  var n1 = window.__asked.length;
  await window.__sleep(11000);
  T("closed", { asked: window.__asked.length - n1, versions: $("#album-modal").dataset.versions || "" });
`;

const WIDE = LOOK + `
  await open(${JSON.stringify(ALBUM)});
  T("wide", { section: seen($("#album-versions")), heading: words($("#album-versions > .section-label")), rows: rows().length, tabs: seen($("#album-tabs")) });
  await version(1);
  T("widePage", Object.assign(page(), { tracks: tracks().length, rows: rows().map(function (r) { return [r[2], r[3], r[4]]; }) }));
  await back();
  T("wideBack", page());
`;

test("versions: a phone's VERSIONS tab; a version opens its own album page, played as that copy; Back", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: PHONE, name: "album-versions", windowSize: "390x844", budgetMs: 120000 });
  harness.assertNoPageError(assert, r);

  await t.test("THE one: the tab there once the album has another version; its rows as Roon groups them, marked", () => {
    assert.deepEqual(r.opened.tab, { seen: true, selected: "false" }, "opened on Tracks, the Versions tab beside it");
    assert.equal(r.opened.tracks, true);
    assert.equal(r.opened.extra, "some", "the album's own Extra");
    assert.match(r.opened.asked, /\/api\/album\/versions\?title=The\+Dark\+Side\+of\+the\+Moon&artist=Pink\+Floyd$/);
    assert.deepEqual(r.tab.tab, { seen: true, selected: "true" });
    assert.deepEqual(r.tab.rows, [
      ["50th Anniversary", "FLAC 192kHz 24-bit · 10 tracks · Library", "This version", "DIV", true],
      // 2.0.3-t21, the owner: "No need to show hidden or anything similar" — a duplicate is a version like any other.
      ["The Dark Side of the Moon (1973)", "FLAC 96kHz 24-bit · 10 tracks · Library", null, "BUTTON", true],
      ["The Dark Side Of The Moon (50th Anniversary; 2023 Remaster)", "FLAC 192kHz 24-bit · 10 tracks · TIDAL", null, "BUTTON", true]]);
    assert.deepEqual([r.tab.tracks, r.tab.heading], [false, false], "the tab shows the versions alone, without a heading");
  });

  await t.test("a version's page: the album view, on Tracks, its line under the artist, its own tracks and lengths", () => {
    assert.match(r.page.asked, /\/api\/album\/version-page\?title=The\+Dark\+Side\+of\+the\+Moon&artist=Pink\+Floyd&id=l2270255$/);
    assert.deepEqual([r.page.title, r.page.sub, r.page.line, r.page.open], ["The Dark Side of the Moon", "Pink Floyd",
      "The Dark Side of the Moon (1973) · FLAC 96kHz 24-bit · 10 tracks · Library", true]);
    assert.deepEqual(r.page.tab, { seen: true, selected: "false" });
    assert.deepEqual(r.page.tracks, [["Speak to Me", "3:20"], ["Breathe (In the Air)", "3:21"], ["On the Run", "3:22"], ["Time", "3:23"], ["Money", "3:24"]]);
    assert.deepEqual(r.page.pills, ["Play Now", "Queue"]);
    assert.deepEqual([r.page.more, r.page.heart, r.page.extra], [["Play Next", "Shuffle", "Radio"], false, ""],
      "no heart, Listen later, download or Extra: they'd be the album's");
  });

  await t.test("Play Now plays that copy on the zone chosen; a track's Play next, that copy's track", () => {
    assert.deepEqual(r.played.sent, { url: "/api/album/version-play",
      body: { title: "The Dark Side of the Moon", artist: "Pink Floyd", id: "l2270255", zone_id: "z1", kind: "play_now" } });
    assert.equal(r.played.toast, "Playing → Living Room");
    assert.deepEqual(r.track.sent, { url: "/api/album/version-track-play", body: { title: "The Dark Side of the Moon", artist: "Pink Floyd",
      id: "l2270255", track: 1, track_title: "Breathe (In the Air)", zone_id: "z1", kind: "play_next" } });
    assert.deepEqual([r.track.toast, r.track.open], ["Playing next: Breathe (In the Air) → Living Room", false]);
  });

  await t.test("its Versions: this one marked; the album's row opens the album again, as itself", () => {
    assert.deepEqual(r.itsRows, [[null, "BUTTON"], ["This version", "DIV"], [null, "BUTTON"]]);
    assert.deepEqual([r.main.title, r.main.line, r.main.asked, r.main.tracks, r.main.extra], ["The Dark Side of the Moon", null, 1, 4, "some"]);
    assert.deepEqual(r.main.tab, { seen: true, selected: "false" }, "on Tracks");
    assert.deepEqual(r.mainPlays, [["/api/play", 0, "The Dark Side of the Moon", "play_now"], ["/api/play", 5, "The Dark Side of the Moon", "play_now"]],
      "the album's own plays, by its place, the server's corrected place kept");
    assert.deepEqual(r.again, [["Speak to Me", "3:20"], ["Breathe (In the Air)", "3:21"], ["On the Run", "3:22"], ["Time", "3:23"], ["Money", "3:24"]],
      "opened again: its kept rows, their lengths once its page comes");
    assert.deepEqual([r.back.title, r.back.line, r.back.open, r.back.tracks], ["The Dark Side of the Moon", null, true, 4], "Back: the album");
  });

  await t.test("not yet: asked again, then its page; never another version's kept rows meanwhile", () => {
    assert.deepEqual(r.pending.tracks, [], "the remaster's page not yet come: no rows, not the 1973 copy's five");
    assert.equal(r.pending.actions, "Loading…");
    assert.deepEqual(r.arrived.tracks, [["Speak to Me", "3:20"], ["Breathe (In the Air)", "3:21"], ["On the Run", "3:22"]]);
    assert.equal(r.arrived.asked, 2);
    assert.equal(r.arrived.title, "The Dark Side Of The Moon (50th Anniversary; 2023 Remaster)", "a version's page takes its own title");
    assert.equal(r.arrived.line, "The Dark Side Of The Moon (50th Anniversary; 2023 Remaster) · FLAC 192kHz 24-bit · 10 tracks · TIDAL");
  });

  await t.test("Back from a version opened on another version's page: the album; the album's Back closes it", () => {
    assert.deepEqual(r.second, { tab: { seen: true, selected: "false" }, title: "The Dark Side Of The Moon (50th Anniversary; 2023 Remaster)" },
      "a version opened from another's Versions tab opens on Tracks");
    assert.deepEqual([r.backTwice.title, r.backTwice.line, r.backTwice.open], ["The Dark Side of the Moon", null, true]);
    assert.equal(r.closed1.open, false);
    assert.match(r.filtered.viaRow, /^\/api\/album\?offset=\d+&.*&filter_type=genre&filter_value=Rock$/, "the album's row: its own list");
    assert.match(r.filtered.viaBack, /^\/api\/album\?offset=\d+&.*&filter_type=genre&filter_value=Rock$/, "Back from a version's version");
    assert.equal(r.filtered.title, "The Dark Side of the Moon");
    assert.deepEqual(r.selMenu, { shown: ["Play now", "Play next", "Add to end of queue", "Clear selection"],
      forced: "A version's tracks can't be added to a playlist", sheet: 0 }, "tracks selected on a version's page; its add, reached anyway, refused");
    assert.deepEqual(r.racing, [["Speak to Me", "3:20"], ["Breathe (In the Air)", "3:21"], ["On the Run", "3:22"], ["Time", "3:23"], ["Money", "3:24"]],
      "the version's own lengths, never the album's (15:00…) that came after it opened");
  });

  await t.test("About with nothing more known says so", () => {
    assert.equal(r.about, "Nothing more is known about this album yet");
  });

  await t.test("closed while still loading: nothing more asked, and no versions said", () => {
    assert.deepEqual(r.closed, { asked: 0, versions: "" });
  });

  await t.test("an album with only itself: no Versions tab, no section, on Tracks", () => {
    assert.deepEqual(r.none, { tab: { seen: false, selected: "false" }, section: false, tracks: true });
  });

  await t.test("still loading: asked again after five seconds, the late streaming version shown", () => {
    assert.ok(r.late.askedAgain >= 1);
    assert.equal(r.late.rows, 4);
  });
});

test("versions: from 720px up a section of the side column; a version's page there too, and Back", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: WIDE, name: "album-versions-wide", windowSize: "1280x800" });
  harness.assertNoPageError(assert, r);
  assert.deepEqual([r.wide.section, r.wide.heading, r.wide.rows, r.wide.tabs], [true, "Versions", 3, false]);
  assert.deepEqual([r.widePage.title, r.widePage.line, r.widePage.tracks],
    ["The Dark Side of the Moon", "The Dark Side of the Moon (1973) · FLAC 96kHz 24-bit · 10 tracks · Library", 5]);
  assert.deepEqual(r.widePage.rows, [[null, "BUTTON", true], ["This version", "DIV", true], [null, "BUTTON", true]]);
  assert.deepEqual([r.wideBack.title, r.wideBack.line, r.wideBack.open], ["The Dark Side of the Moon", null, true]);
});
