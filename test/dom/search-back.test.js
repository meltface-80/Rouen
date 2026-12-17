"use strict";
// ---------------------------------------------------------------------------
// #132 (2.1.2; the owner, 2026-12-16: "when I tap on an album from the search results and then go back it must be
// back to the search results and not the library or home screen"). The search closes AND clears on a tap away from
// it (v1.7.50, search-toggle.test.js), and the tap on a result was one, and so was the album page's Back: the results
// were gone before the album opened, and Back showed Home. The results, and the album page a result opened, are the
// search's own now. A tap on blank page still closes and clears. Broken on purpose once (the old listener) and failed.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ALBUMS = [
  { offset: 0, title: "Album A", subtitle: "Artist One", image_key: "k0" },
  { offset: 1, title: "Album B", subtitle: "Artist One", image_key: "k1" },
];

const STUB = `
var ALBUMS = ${JSON.stringify(ALBUMS)};
window.__installFetch(function (url) {
  if (url.indexOf("/api/search/external") > -1) return window.__json({ pitchfork: null });
  if (url.indexOf("/api/search") > -1) return window.__json({ results: ALBUMS, artists: [{ name: "Artist One" }], labels: [] });
  if (url.indexOf("/api/album?") > -1) {
    var t = new URLSearchParams(url.split("?")[1]).get("title");
    return window.__json({ album: { title: t, subtitle: "Artist One" }, tracks: [{ title: "One", subtitle: "Artist One" }],
      actions: [{ kind: "play_now", title: "Play Now" }], offset: 0 });
  }
  if (url.indexOf("/api/album-extras") > -1 || url.indexOf("/api/album/") > -1) return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [], total: 0, filtered: false });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [{ zone_id: "z1", display_name: "Zone", state: "stopped", outputs: [] }] });
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: null });
  if (url.indexOf("/api/queue") > -1) return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1) return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1) return window.__json({});
  return undefined;
});
`;

const DRIVER = `
  var input = function () { return document.getElementById("search-input"); };
  var modal = function () { return document.getElementById("album-modal"); };
  function tiles() { return Array.prototype.slice.call(document.querySelectorAll("#album-grid button.album")); }
  function state() {
    return { open: document.getElementById("search-row").classList.contains("open"), query: input().value,
      results: tiles().length, home: !document.getElementById("home-sections").classList.contains("hidden"),
      grid: !document.getElementById("album-grid").classList.contains("hidden"), album: !modal().classList.contains("hidden") };
  }
  async function search() {
    document.getElementById("search-open").click();
    await window.__sleep(120);
    input().value = "album";
    input().dispatchEvent(new Event("input", { bubbles: true }));
    await window.__sleep(500);
  }
  await window.__sleep(400);
  await search();
  T("results", state());
  // A tap among the results that opens nothing at once (between them; a streaming result opens its album after a lookup).
  document.getElementById("album-grid").click();
  await window.__sleep(150);
  T("among", state());
  // A result tapped, as a finger does: the tap reaches the page after the tile.
  tiles()[1].click();
  await window.__sleep(600);
  T("opened", Object.assign(state(), { title: document.getElementById("modal-title").textContent }));
  // A tap inside the album page (its tracks) is no tap away from the search either; nor is one on a layer up over the
  // page that lives outside it, in the page's body (the share card, a sheet).
  var row = document.querySelector("#modal-tracks li");
  if (row) row.click();
  var layer = document.body.appendChild(document.createElement("div"));
  layer.click();
  layer.remove();
  await window.__sleep(200);
  T("overPage", state());
  document.getElementById("modal-close-btn").click();
  await window.__sleep(400);
  T("back", state());
  // The Android back button: the album page closes as its own Back does.
  if (tiles()[0]) tiles()[0].click();
  await window.__sleep(600);
  T("androidBack", [window.RouenBack.back(), state()]);
  // Back again: the search itself, as before.
  T("androidBack2", [window.RouenBack.back(), state()]);
  // A tap on blank page still closes and clears (v1.7.50).
  await search();
  document.body.click();
  await window.__sleep(200);
  T("tapAway", state());
  // An artist in the results goes to the artist's page: the search ends there, the field with it, as before.
  window.__showArtistAlbums = function (name) { window.__artist = name; };
  await search();
  document.querySelector("#album-grid .search-chip").click();
  await window.__sleep(200);
  T("artist", [window.__artist, state().open, state().query]);
  // An open field with nothing in it is no search: any tap closes it, the album page's Back too, as before.
  document.getElementById("search-open").click();
  await window.__sleep(120);
  window.__openAlbum({ offset: 0, title: "Album A", subtitle: "Artist One", image_key: "k0" }, {});
  await window.__sleep(500);
  document.getElementById("modal-close-btn").click();
  await window.__sleep(200);
  T("emptyField", state());
`;

test("#132: Back from an album opened from search returns to the search results", { concurrency: 1 }, async (t) => {
  const r = harness.renderPage({ stub: STUB, driver: DRIVER, name: "search-back", windowSize: "390x844", chromeArgs: harness.MOUSE });
  harness.assertNoPageError(assert, r);
  const shown = { open: true, query: "album", results: 2, home: false, grid: true };

  await t.test("the results come", () => {
    assert.deepEqual(r.results, Object.assign({ album: false }, shown));
    assert.deepEqual(r.among, Object.assign({ album: false }, shown), "a tap among the results ended the search");
  });

  await t.test("THE one: a result's album opens over the results, and Back returns to them", () => {
    assert.deepEqual(r.opened, Object.assign({ album: true, title: r.opened.title }, shown),
      "the tap on a result closed the search under the album it opened");
    assert.deepEqual(r.overPage, Object.assign({ album: true }, shown), "a tap on the album page, or over it, ended the search");
    assert.deepEqual(r.back, Object.assign({ album: false }, shown), "Back went to Home, not to the search results");
  });

  await t.test("the Android back button does the same, and a second press then ends the search", () => {
    assert.deepEqual(r.androidBack, ["closed", Object.assign({ album: false }, shown)]);
    assert.equal(r.androidBack2[0], "closed");
    assert.deepEqual(r.androidBack2[1], { open: false, query: "", results: 0, home: true, grid: false, album: false });
  });

  await t.test("a tap on blank page still closes and clears the search", () => {
    assert.deepEqual(r.tapAway, { open: false, query: "", results: 0, home: true, grid: false, album: false });
  });

  await t.test("an artist in the results ends the search and closes the field, as before", () => {
    assert.deepEqual(r.artist, ["Artist One", false, ""]);
  });

  await t.test("an open field with nothing in it still closes on any tap, the album page's Back too", () => {
    assert.deepEqual(r.emptyField, { open: false, query: "", results: 0, home: true, grid: false, album: false });
  });
});
