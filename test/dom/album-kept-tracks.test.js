"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t41 (public/album-tracks.js, public/track-cache.js, dev/design/device-cache.md §3.1): an album's track list
// as last read whole is kept on the device and drawn the moment the album opens, while /api/album is asked again.
// The owner (2026-12-15): "The apps need better caching for covers, track lists and UI elements". Before, every
// opening showed "Loading…" over an empty list until the answer came, the same album or not.
//
// What this pins: the kept rows before the answer, with the album's own buttons still waiting; the same rows live
// left as they are (the same elements, an open row still open); other rows live drawn again, ending a selection made
// on the kept ones, and kept in their place; a failed answer taking the kept rows away, a 409 forgetting them; an
// album never kept opening as before, then kept.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = {
  zone_id: "z1", display_name: "Living Room", state: "stopped",
  settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }],
  now_playing: null,
};
const album = (offset, title) => ({ offset, title, subtitle: "Joni Mitchell", image_key: null });
const SAME = album(0, "Blue"), DIFF = album(1, "Hejira"), GONE = album(2, "Mingus"), BUSY = album(3, "Court and Spark"),
  FRESH = album(4, "Ladies of the Canyon"), ROSES = album(5, "For the Roses"), SHADOWS = album(6, "Shadows and Light");
// a suggestion, opened by its name with no cover; Roon's answer names its cover
const EMPTY = album(7, "Dog Eat Dog");
const SUGGESTED = { offset: 999999, title: "The Hissing of Summer Lawns", subtitle: "Joni Mitchell", image_key: null, suggested: true };
// What the device kept, and what the server answers now.
const KEPT = { Blue: ["All I Want", "My Old Man", "Little Green"], Hejira: ["Coyote", "Amelia", "Furry Sings the Blues"],
  Mingus: ["Happy Birthday 1975"], "Court and Spark": ["Help Me"], "For the Roses": ["Banquet", "Cold Blue Steel"],
  "Shadows and Light": ["In France They Kiss on Main Street"], "Dog Eat Dog": ["Good Friends"] };
const LIVE = { Blue: ["All I Want", "My Old Man", "Little Green"], Hejira: ["Coyote", "Amelia (remastered)"],
  "Ladies of the Canyon": ["Morning Morgantown", "Conversation"], "For the Roses": ["Banquet", "Cold Blue Steel"],
  "The Hissing of Summer Lawns": ["In France They Kiss on Main Street", "Edith and the Kingpin"] };
// the same titles, the second lines changed since (credits read again)
const SUB = { "For the Roses": "Joni Mitchell, Tom Scott" };
const STATUS = { Mingus: 409, "Court and Spark": 500, "Shadows and Light": 404 };

const STUB = `
try {
  localStorage.setItem("rra-zone", "z1");
  localStorage.removeItem("rra-home-cache-v1");
  var kept = ${JSON.stringify(KEPT)}, keys = [];
  Object.keys(kept).forEach(function (t) {
    var k = JSON.stringify([t, "Joni Mitchell", ""]), v = JSON.stringify({ tracks: kept[t].map(function (x) { return [x, "Joni Mitchell"]; }) });
    keys.push([k, 11 + k.length + v.length]);
    localStorage.setItem("rra-tracks:" + k, v);
  });
  localStorage.setItem("rra-tracks-index", JSON.stringify(keys));
} catch (e) {}
window.__installFetch(function (url) {
  var title = decodeURIComponent((url.match(/[?&]title=([^&]*)/) || [])[1] || "").replace(/\\+/g, " ");
  if (url.indexOf("/api/album/") > -1) return window.__json({});
  if (url.indexOf("/api/album?") > -1) {
    var live = ${JSON.stringify(LIVE)}, status = ${JSON.stringify(STATUS)}, sub = ${JSON.stringify(SUB)};
    // the answer takes its time, as it does across Tailscale
    return new Promise(function (done) { setTimeout(function () {
      done(status[title] ? window.__json({ error: "Roon could not open " + title }, status[title])
        : window.__json({ album: { title: title, subtitle: "Joni Mitchell", image_key: title === "The Hissing of Summer Lawns" ? "k9" : undefined }, actions: [{ kind: "play_now", title: "Play Now" }],
            tracks: (live[title] || []).map(function (x) { return { title: x, subtitle: sub[title] || "Joni Mitchell" }; }) }));
    }, 1500); });
  }
  if (url.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (url.indexOf("/api/lastfm/") > -1)    return window.__json({ enabled: false });
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [], total: 0, filtered: false });
  return undefined;
});
window.__longPress = async function (el) {
  el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  await window.__sleep(700);
  el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await window.__sleep(80);
};
`;

const DRIVER = `
  var list = document.getElementById("modal-tracks"), wrap = document.querySelector(".track-list-wrap");
  function rows() { return Array.prototype.slice.call(list.querySelectorAll("li.t-row")); }
  function titles() { return rows().map(function (li) { return li.querySelector(".t-title").textContent; }); }
  function state() {
    return { rows: titles(), loading: !!document.querySelector("#modal-actions .modal-loading"),
      buttons: document.querySelectorAll("#modal-actions .action-btn").length, hidden: wrap.classList.contains("hidden"),
      selecting: list.classList.contains("is-selecting"), error: (document.querySelector("#modal-actions .modal-error") || {}).textContent || "" };
  }
  function kept(a, cover) { var v = localStorage.getItem("rra-tracks:" + JSON.stringify([a.title, a.subtitle, cover || ""])); return v ? JSON.parse(v).tracks.map(function (r) { return r[0]; }) : null; }
  await window.__sleep(700);

  window.__openAlbum(${JSON.stringify(SAME)}, { source: "search" });
  await window.__sleep(200);
  T("sameBefore", state());
  var first = rows()[0];
  rows()[1].click();
  await window.__sleep(2000);
  T("sameAfter", Object.assign(state(), { sameElement: rows()[0] === first, open: rows()[1].classList.contains("is-open") }));
  // a later failure (a re-read that does not come) leaves live rows where they are: only kept ones are taken away
  window.RouenAlbumTracks.failed(list, window.__currentAlbum, { redraw: function () {} });
  T("liveFailed", state());

  window.__openAlbum(${JSON.stringify(ROSES)}, { source: "search" });
  await window.__sleep(200);
  first = rows()[0];
  await window.__sleep(2000);
  T("subAfter", Object.assign(state(), { sameElement: rows()[0] === first,
    subs: Array.prototype.map.call(list.querySelectorAll(".t-sub"), function (e) { return e.textContent; }) }));

  window.__openAlbum(${JSON.stringify(DIFF)}, { source: "search" });
  await window.__sleep(200);
  await window.__longPress(rows()[0]);
  T("diffBefore", state());
  await window.__sleep(2000);
  T("diffAfter", Object.assign(state(), { kept: kept(${JSON.stringify(DIFF)}) }));

  window.__openAlbum(${JSON.stringify(GONE)}, { source: "search" });
  await window.__sleep(200);
  await window.__longPress(rows()[0]);
  T("goneBefore", state());
  await window.__sleep(1500);
  T("goneAfter", Object.assign(state(), { kept: kept(${JSON.stringify(GONE)}) }));

  // a 404 that comes once another album is open: forgotten all the same
  window.__openAlbum(${JSON.stringify(SHADOWS)}, { source: "search" });
  await window.__sleep(200);
  T("shadowsBefore", state());
  window.__openAlbum(${JSON.stringify(BUSY)}, { source: "search" });
  await window.__sleep(200);
  T("busyBefore", state());
  await window.__sleep(2000);
  T("busyAfter", Object.assign(state(), { kept: kept(${JSON.stringify(BUSY)}), shadows: kept(${JSON.stringify(SHADOWS)}) }));

  window.__openAlbum(${JSON.stringify(FRESH)}, { source: "search" });
  await window.__sleep(200);
  T("freshBefore", state());
  await window.__sleep(2000);
  T("freshAfter", Object.assign(state(), { kept: kept(${JSON.stringify(FRESH)}),
    index: JSON.parse(localStorage.getItem("rra-tracks-index"))[0][0] }));

  // kept rows, a selection made on them, and a live answer with no tracks at all
  window.__openAlbum(${JSON.stringify(EMPTY)}, { source: "search" });
  await window.__sleep(200);
  await window.__longPress(rows()[0]);
  T("emptyBefore", state());
  await window.__sleep(1500);
  T("emptyAfter", state());

  window.__openAlbum(${JSON.stringify(SUGGESTED)}, { source: "search" });
  await window.__sleep(2200);
  T("suggestedAfter", Object.assign(state(), { asOpened: kept(${JSON.stringify(SUGGESTED)}), byCover: kept(${JSON.stringify(SUGGESTED)}, "k9") }));
  window.__openAlbum(${JSON.stringify(SUGGESTED)}, { source: "search" });
  await window.__sleep(200);
  T("suggestedAgain", state());
  await window.__sleep(2000);
`;

for (const [size, args] of [["1440x900", harness.MOUSE], ["390x844", null]]) {
  test(`2.0.10-t41 (${size}): an album's kept track list drawn at once, the live one after`, { skip: !harness.available }, async (t) => {
    const r = harness.renderPage({ name: "album-kept-" + size, windowSize: size, stub: STUB, driver: DRIVER, chromeArgs: args || undefined, budgetMs: 30000 });
    harness.assertNoPageError(assert, r);
    await t.test("THE one: the kept rows before the answer comes; the album's own buttons still waiting", () => {
      assert.deepEqual(r.sameBefore.rows, KEPT.Blue);
      assert.equal(r.sameBefore.hidden, false, "the list shown");
      assert.deepEqual([r.sameBefore.loading, r.sameBefore.buttons], [true, 0], "Loading… until the live answer");
    });
    await t.test("the same rows live: left as they are — the same elements, the row opened before the answer still open", () => {
      assert.deepEqual(r.sameAfter.rows, LIVE.Blue);
      assert.deepEqual([r.sameAfter.sameElement, r.sameAfter.open], [true, true]);
      assert.deepEqual([r.sameAfter.loading, r.sameAfter.buttons > 0], [false, true], "the buttons came with the answer");
      assert.deepEqual([r.liveFailed.rows, r.liveFailed.hidden], [LIVE.Blue, false], "live rows stay on a later failure");
    });
    await t.test("the same titles with other second lines: drawn again with the live ones", () => {
      assert.equal(r.subAfter.sameElement, false);
      assert.deepEqual(r.subAfter.subs, [SUB["For the Roses"], SUB["For the Roses"]]);
    });
    await t.test("other rows live: drawn again, the selection made on the kept ones ended, the new list kept", () => {
      assert.deepEqual([r.diffBefore.rows, r.diffBefore.selecting], [KEPT.Hejira, true]);
      assert.deepEqual([r.diffAfter.rows, r.diffAfter.selecting], [LIVE.Hejira, false]);
      assert.deepEqual(r.diffAfter.kept, LIVE.Hejira);
    });
    await t.test("a 409: the kept rows taken away, a selection made on them ended, the list forgotten; the error said as before", () => {
      assert.deepEqual([r.goneBefore.rows, r.goneBefore.selecting], [KEPT.Mingus, true]);
      assert.deepEqual([r.goneAfter.rows, r.goneAfter.hidden, r.goneAfter.kept, r.goneAfter.selecting], [[], true, null, false]);
      assert.match(r.goneAfter.error, /Roon could not open Mingus/);
    });
    await t.test("another failure: the kept rows taken away, the list still kept for next time", () => {
      assert.deepEqual([r.busyBefore.rows, r.busyBefore.hidden], [KEPT["Court and Spark"], false], "shown, after a list hidden");
      assert.deepEqual([r.busyAfter.rows, r.busyAfter.hidden], [[], true]);
      assert.match(r.busyAfter.error, /Roon could not open Court and Spark/);
      assert.deepEqual(r.busyAfter.kept, KEPT["Court and Spark"]);
    });
    await t.test("a 404 that comes once another album is open: that album's list forgotten all the same", () => {
      assert.deepEqual(r.shadowsBefore.rows, KEPT["Shadows and Light"]);
      assert.equal(r.busyAfter.shadows, null);
    });
    await t.test("an album never kept: no rows until the answer, as before; then kept, first in the index", () => {
      assert.deepEqual([r.freshBefore.rows, r.freshBefore.loading], [[], true]);
      assert.deepEqual(r.freshAfter.rows, LIVE["Ladies of the Canyon"]);
      assert.deepEqual(r.freshAfter.kept, LIVE["Ladies of the Canyon"]);
      assert.equal(r.freshAfter.index, JSON.stringify(["Ladies of the Canyon", "Joni Mitchell", ""]));
    });
    await t.test("kept rows, then an answer with no tracks: the rows go and a selection made on them ends", () => {
      assert.deepEqual([r.emptyBefore.rows, r.emptyBefore.selecting], [KEPT["Dog Eat Dog"], true]);
      assert.deepEqual([r.emptyAfter.rows, r.emptyAfter.hidden, r.emptyAfter.selecting], [[], true, false]);
    });
    await t.test("a suggestion whose cover Roon names: kept as it was opened, and drawn at once when opened so again", () => {
      const live = LIVE["The Hissing of Summer Lawns"];
      assert.deepEqual([r.suggestedAfter.rows, r.suggestedAfter.asOpened, r.suggestedAfter.byCover], [live, live, null]);
      assert.deepEqual(r.suggestedAgain.rows, live);
    });
  });
}

