"use strict";
// ---------------------------------------------------------------------------
// 2.0.9 (dev/design/native-remote.md §16.9): the Home search shows the albums your streaming services have for the words,
// found through Roon, below the library's. The owner, 2026-12-12: "search from the home screen should be searching my
// Roon library but also any streaming service added. And it isn't."
//
// Pinned: the section is drawn from /api/search/external's `streaming`, headed by the services it names, each row with
// Roon's picture, its artist and service; a tap leaves the search and opens THE album view for it (RouenStreaming.find)
// with the service and album id Roon gave, so its ⋯ adds that copy. Pitchfork's section still follows it.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const STREAMING = [
  { album: "In Rainbows", artist: "Radiohead", service: "qobuz", album_id: "991", image_key: "ik-rain" },
  { album: "Kid A", artist: "Radiohead", service: "tidal", album_id: "992", image_key: null },
];

const STUB = `
window.__installFetch(function (url) {
  if (url.indexOf("/api/search/external") > -1)
    return window.__json({ query: "radiohead", streaming: ${JSON.stringify(STREAMING)},
      pitchfork: [{ album: "OK Computer", artist: "Radiohead", score: 10, cover: null }] });
  if (url.indexOf("/api/search") > -1)
    return window.__json({ query: "radiohead", results: [], artists: [], labels: [], count: 0, indexed: 10 });
  if (url.indexOf("/api/library/albums") > -1) return window.__json({ albums: [], offset: 0, total: 0 });
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [], total: 0, filtered: false });
  if (url.indexOf("/api/zones") > -1)
    return window.__json({ zones: [{ zone_id: "z1", display_name: "Zone", state: "stopped", outputs: [] }] });
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: null });
  if (url.indexOf("/api/queue") > -1)      return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  return undefined;
});
`;

const DRIVER = `
  await window.__sleep(400);
  var opened = [];
  window.RouenStreaming.find = function (item) { opened.push(item); return true; };
  // The pictures asked for, as set: a file:// page can't load /api/image, and a failed load blanks the box.
  var asked = [];
  var desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
  Object.defineProperty(HTMLImageElement.prototype, "src", { configurable: true, get: desc.get,
    set: function (v) { asked.push(String(v)); desc.set.call(this, v); } });
  document.getElementById("search-open").click();
  await window.__sleep(120);
  var input = document.getElementById("search-input");
  input.value = "radiohead";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await window.__sleep(1500);
  var heads = Array.prototype.map.call(document.querySelectorAll(".ext-search-wrap .search-section-header"), function (h) { return h.textContent; });
  var rows = document.querySelectorAll(".ext-search-wrap .ext-search-row");
  T("heads", heads);
  T("titles", Array.prototype.map.call(rows, function (r) { return r.querySelector(".ext-search-title").textContent; }));
  T("subs", Array.prototype.map.call(rows, function (r) { return r.querySelector(".ext-search-sub").textContent; }));
  T("asked", asked.filter(function (u) { return u.indexOf("/api/image/") > -1; }).map(function (u) { return "/api/" + u.split("/api/")[1]; }));
  T("second_hidden", rows[1] ? rows[1].querySelector("img").style.visibility : null);
  // Not bubbled: a tap outside the search box closes it too (app.js), and this is the row's own leaving.
  if (rows[0]) rows[0].dispatchEvent(new MouseEvent("click", { bubbles: false }));
  await window.__sleep(120);
  T("opened", opened);
  T("left_search", !document.getElementById("home-sections").classList.contains("hidden"));
`;

test("Home search: your streaming services' albums, through Roon, below the library", { concurrency: 1 }, async (t) => {
  const r = harness.renderPage({ stub: STUB, driver: DRIVER, name: "search-streaming", windowSize: "390x844", chromeArgs: harness.MOUSE });
  harness.assertNoPageError(assert, r);

  await t.test("a section headed by the services it holds, before Pitchfork's", () => {
    assert.deepEqual(r.heads, ["From Qobuz and TIDAL", "Pitchfork reviews"]);
    assert.deepEqual(r.titles, ["In Rainbows", "Kid A", "OK Computer"]);
    assert.deepEqual(r.subs.slice(0, 2), ["Radiohead · Qobuz", "Radiohead · TIDAL"]);
  });

  await t.test("Roon's picture where it gave one, a blank box where it didn't", () => {
    assert.deepEqual(r.asked, ["/api/image/ik-rain?size=160"]);
    assert.equal(r.second_hidden, "hidden");
  });

  await t.test("a tap leaves the search and opens the album view for that copy", () => {
    assert.deepEqual(r.opened, [{ album: "In Rainbows", artist: "Radiohead", service: "qobuz", album_id: "991", image_key: "ik-rain" }]);
    assert.equal(r.left_search, true);
  });
});
