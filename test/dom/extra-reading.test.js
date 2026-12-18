"use strict";
// ---------------------------------------------------------------------------
// 2.1.4-t3: an album page's Extra while a first walk of the music folder is still reading it (public/album-extra.js
// and .css, album-phone.js's tab; dev/design/album-extra.md §4). A Windows user's first walk of a network share took
// 1 h 46 min (a log, 2026-12-17), and all that time Extra showed nothing at all, the same as an album with no
// pictures: "still not showing". Now, where /api/album/files answers { items: [], reading: { folders, of } }, the page
// says the folder is still being read and how far, where the grid would be, and asks again every half minute (here
// the half minute is made short) until the album's pictures come.
//
// At 390x844 (the EXTRA tab), 820x1180 (a section under the tracks) and 1180x820 (three columns: the section in the
// column beside the tracks, where an album's other sections are; no button beside Share, as there is nothing to open). Extra's other states are test/dom/album-extra.test.js's.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = { zone_id: "z1", display_name: "Living Room", state: "stopped", settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }], now_playing: null };
const ALBUM = { offset: 0, title: "Sonny Clark Trio", subtitle: "Sonny Clark", image_key: "k" };
const ITEMS = [{ id: "Booklet.pdf", kind: "pdf", name: "Booklet", folder: "", bytes: 900000 },
  { id: "Back.jpg", kind: "image", name: "Back", folder: "", bytes: 400000 }];

const STUB = `
(function () {
  var PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  var d = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  Object.defineProperty(HTMLImageElement.prototype, "src", { configurable: true, get: function () { return d.get.call(this); },
    set: function (v) { d.set.call(this, /\\/api\\/album\\/file/.test(String(v)) ? PNG : v); } });
  // Extra's half minute between asks, made short; every other wait as it is.
  var st = window.setTimeout;
  window.setTimeout = function (f, ms) { return st.call(window, f, ms === 30000 ? 400 : ms); };
})();
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
try { localStorage.setItem("rra-zone", "z1"); } catch (e) {}
window.__reading = { folders: 1200, of: 63461 }; window.__asked = 0;
window.__installFetch(function (url) {
  if (url.indexOf("/api/album/files") > -1) {
    window.__asked++;
    return window.__json(window.__reading ? { items: [], reading: window.__reading } : { items: ${JSON.stringify(ITEMS)} });
  }
  if (url.indexOf("/api/album/versions") > -1) return window.__json({ status: "ok", complete: true, versions: [] });
  if (url.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (url.indexOf("/api/album/extras") > -1) return window.__json({ album: {} });
  if (url.indexOf("/api/album/credits") > -1) return window.__json({ credits: [], status: "ok" });
  if (url.indexOf("/api/album/track-times") > -1) return window.__json({ status: "none", tracks: [] });
  if (url.indexOf("/api/album/more") > -1) return window.__json({ artist: "Sonny Clark", by: [], appears: [] });
  if (url.indexOf("/api/lastfm/") > -1) return window.__json({ enabled: false });
  if (url.indexOf("/api/album") > -1) return window.__json(Object.assign(${JSON.stringify(ALBUM)}, { actions: [{ kind: "play_now", title: "Play Now" }],
    tracks: ["Be-Bop", "I Didn't Know What Time It Was", "Two Bass Hit"].map(function (t) { return { title: t, subtitle: "Sonny Clark" }; }) }));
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
  function tabs() { return Array.prototype.filter.call(document.querySelectorAll("#album-tabs .album-tab"), seen).map(function (b) { return b.dataset.tab; }); }
  function state() { return { extra: $("#album-modal").dataset.extra, line: seen($("#album-extra .extra-reading")) ? words($("#album-extra .extra-reading")) : null,
    section: seen($("#album-extra")), tiles: document.querySelectorAll("#album-extra .extra-tile").length, button: seen($("#modal-extra-btn")),
    asked: window.__asked }; }
  async function open(album) { window.__openAlbum(album, { source: "search" }); await window.__sleep(1800); }
  await window.__sleep(600);
`;

const PHONE = LOOK + `
  await open(${JSON.stringify(ALBUM)});
  T("opened", Object.assign(state(), { tabs: tabs() }));
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(200);
  T("tab", Object.assign(state(), { tracks: seen($("#modal-tracks li")) }));
  // Now playing over the page while it waits: its half minute goes by unasked; back, it is asked again, and goes on.
  $("#album-modal").classList.add("np-mode"); await window.__sleep(900);
  var b = window.__asked; $("#album-modal").classList.remove("np-mode"); await window.__sleep(200);
  var back = window.__asked - b; await window.__sleep(700);
  T("back", { asked: back, later: window.__asked - b - back, extra: $("#album-modal").dataset.extra });
  window.__reading = { folders: 0, of: 0 }; await window.__sleep(700);
  T("listing", state());
  window.__reading = null; await window.__sleep(700);
  T("reached", Object.assign(state(), { tabs: tabs() }));
  var n = window.__asked; await window.__sleep(1000);
  T("stopped", window.__asked - n);
  // Closed while still reading: nothing more is asked.
  window.__reading = { folders: 5, of: 9 };
  await open(Object.assign({}, ${JSON.stringify(ALBUM)}, { offset: 1, title: "Cool Struttin'" }));
  document.getElementById("modal-close-btn").click(); await window.__sleep(300);
  var c = window.__asked; await window.__sleep(1000);
  T("closed", { asked: window.__asked - c, extra: $("#album-modal").dataset.extra || "" });
`;

const WIDE = LOOK + `
  await open(${JSON.stringify(ALBUM)});
  var list = $("#modal-tracks").getBoundingClientRect(), sec = $("#album-extra").getBoundingClientRect();
  T("wide", Object.assign(state(), { under: Math.round(sec.top - list.bottom), sameColumn: Math.round(sec.left) === Math.round(list.left),
    beside: Math.round(sec.right) <= Math.round(list.left) && sec.top < list.bottom, heading: words($("#album-extra > .section-label")) }));
`;

const LINE = "Rouen is still reading your music folder (1,200 of 63,461 album folders). This album's pictures and booklets show here once its folder is read.";

test("2.1.4-t3: Extra on a phone while the music folder's first walk reads: the EXTRA tab says so, and asks again", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: PHONE, name: "extra-reading", windowSize: "390x844", budgetMs: 40000 });
  harness.assertNoPageError(assert, r);
  assert.equal(r.opened.extra, "reading");
  assert.ok(r.opened.tabs.includes("extra"), "no EXTRA tab while the folder is read: " + r.opened.tabs);
  assert.equal(r.opened.button, false, "no button: there is nothing to open");
  assert.equal(r.tab.line, LINE);
  assert.deepEqual([r.tab.section, r.tab.tiles, r.tab.tracks], [true, 0, false]);
  assert.equal(r.listing.line, "Rouen is still reading your music folder. This album's pictures and booklets show here once its folder is read.",
    "while the folders are still being found, no count");
  assert.equal(r.back.asked, 1, "not asked again on coming back from Now playing");
  assert.ok(r.back.later >= 1, "not asked again after coming back from Now playing");
  assert.equal(r.back.extra, "reading");
  assert.ok(r.listing.asked > r.tab.asked, "not asked again while the folder is read");
  assert.deepEqual([r.reached.extra, r.reached.tiles, r.reached.line], ["some", 2, null], "the album's pictures, once the walk reaches it");
  assert.equal(r.stopped, 0, "asked again once its pictures came");
  assert.deepEqual(r.closed, { asked: 0, extra: "" }, "asked again after the page closed");
});

for (const [size, name, where] of [["820x1180", "a tablet upright", "under the tracks"], ["1180x820", "three columns", "beside the tracks"]]) {
  test(`2.1.4-t3: Extra while the music folder is read, ${name}: the section ${where} says so`, async (t) => {
    if (!harness.available) { t.skip("no chromium binary available"); return; }
    const r = harness.renderPage({ stub: STUB, driver: WIDE, name: "extra-reading-" + size, windowSize: size });
    harness.assertNoPageError(assert, r);
    assert.deepEqual([r.wide.extra, r.wide.section, r.wide.heading, r.wide.line, r.wide.button], ["reading", true, "Extra", LINE, false]);
    if (where === "beside the tracks") { assert.equal(r.wide.beside, true, "in the column beside the tracks"); return; }
    assert.ok(r.wide.under >= 0 && r.wide.under <= 40, "right under the tracks: " + r.wide.under);
    assert.equal(r.wide.sameColumn, true, "in the tracks' column");
  });
}
