"use strict";
// ---------------------------------------------------------------------------
// #683, 2.1.1-t20: the Library Focus's Tag section (dev/design/shelf-focus.md §4.4).
//
// The sheet draws only the facets the client knows (public/lib-view.js LIB_FACET_IDS): one the server sends that the
// client's list lacks is skipped without a word. So what is pinned here is the client's half: the Tag section the
// server sends is shown where the server puts it, its chips include and exclude, the choice reaches the wall's query
// and is kept, a kept tag the server didn't list is still a chip, and the caption says where tags come from. The
// server always applies the Tag facet and sends it with no values when no album has a tag: then the section shows
// only while a tag is chosen, so a kept tag is never a filter the sheet can't show.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const FACETS = {
  total: 626,
  coverage: { genre: 610, tag: 12 },
  sources_derived: false,
  hasPlays: true,
  facets: [
    { id: "genre", label: "Genre", total_values: 1, values: [{ value: "Jazz", label: "Jazz", count: 88 }] },
    { id: "tag", label: "Tag", total_values: 2, values: [
      { value: "Late night", label: "Late night", count: 9 },
      { value: "Jazz club", label: "Jazz club", count: 4 },
    ] },
  ],
};
const ALBUMS = [{ offset: 0, title: "Album A", subtitle: "Artist One", image_key: "k0" }];
const ZONE = { zone_id: "z1", display_name: "Zone", state: "stopped", outputs: [],
  settings: { shuffle: false, loop: "disabled", auto_radio: false }, now_playing: null };

const NO_TAGS = { total: 626, coverage: { genre: 610, tag: 0 }, sources_derived: false, hasPlays: true,
  facets: [FACETS.facets[0], { id: "tag", label: "Tag", total_values: 0, values: [] }] };

const stub = (facets) => `
var ALBUMS = ${JSON.stringify(ALBUMS)};
var FACETS = ${JSON.stringify(facets)};
var ZONE = ${JSON.stringify(ZONE)};
try {
  // A tag kept from before that the server no longer lists (renamed in Roon since): still a filter, so still a chip.
  localStorage.setItem("rra-library-view", JSON.stringify({ v: 2, sort: "album", dir: "asc", seed: 1, played: "any",
    tag: ["Road trip"] }));
} catch (e) {}
window.__calls = [];
window.__installFetch(function (url) {
  window.__calls.push(url);
  if (url.indexOf("/api/library/facets") > -1) return window.__json(FACETS);
  if (url.indexOf("/api/library/albums") > -1) return window.__json({ albums: ALBUMS, offset: 0, total: ALBUMS.length });
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: ALBUMS, total: ALBUMS.length, filtered: false });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [ZONE] });
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ZONE });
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
  function lastTags() {
    var hits = window.__calls.filter(function (u) { return u.indexOf("/api/library/albums") > -1; });
    if (!hits.length) return null;
    return new URLSearchParams(hits[hits.length - 1].split("?")[1] || "").getAll("tag");
  }
  function heads() { return Array.prototype.slice.call(document.querySelectorAll(".lib-sheet-section-head")); }
  function label(h) { return h.querySelector(".lib-sheet-section-label").textContent; }
  function tagHead() { return heads().filter(function (h) { return label(h) === "Tag"; })[0]; }
  function chips() {
    var h = tagHead();
    return h ? Array.prototype.slice.call(h.parentElement.querySelectorAll(".lib-chip")) : [];
  }
  function chip(text) { return chips().filter(function (c) { return c.textContent.indexOf(text) === 0; })[0]; }
  function foot(text) {
    return Array.prototype.filter.call(document.querySelectorAll(".lib-sheet-foot button"),
      function (b) { return b.textContent === text; })[0];
  }
  function openFocus() { document.querySelector(".library-controls .lib-ctl-focus").click(); }

  document.getElementById("home-library-title").click();
  await window.__sleep(400);
  T("kept_query", lastTags());
  openFocus();
  await window.__sleep(500);
  T("sections", heads().map(label));
  T("kept_open", tagHead() ? tagHead().getAttribute("aria-expanded") : null);
  T("kept_chips", chips().map(function (c) { return c.textContent + "|" + c.className; }));
  T("caption", tagHead() ? tagHead().parentElement.textContent : null);

  chip("Road trip").click();   // on -> not
  chip("Road trip").click();   // not -> off: gone
  await window.__sleep(150);
  chip("Late night").click();  // include
  await window.__sleep(150);
  foot("Show albums").click();
  await window.__sleep(400);
  T("include_query", lastTags());
  T("badge", (document.querySelector(".lib-ctl-focus .lib-ctl-badge") || {}).textContent);

  openFocus();
  await window.__sleep(500);
  chip("Late night").click();  // exclude
  await window.__sleep(150);
  foot("Show albums").click();
  await window.__sleep(400);
  T("exclude_query", lastTags());
  var kept = null;
  try { kept = JSON.parse(localStorage.getItem("rra-library-view") || "null"); } catch (e) {}
  T("stored", kept && kept.tag);
`;

test("#683: the Library Focus's Tag section", { concurrency: 1 }, async (t) => {
  if (!harness.available) {
    t.skip("no chromium binary found — set CHROMIUM_BIN to run DOM tests");
    return;
  }
  const r = harness.renderPage({ stub: stub(FACETS), driver: DRIVER, name: "focus-tag", windowSize: "390x844" });
  harness.assertNoPageError(assert, r);

  await t.test("THE one: the Tag section the server sends is shown, where it puts it", () => {
    assert.deepEqual(r.sections, ["Listening", "Genre", "Tag"], "the client skipped the server's Tag facet");
  });

  await t.test("a kept tag is asked for, and shown as a chip though the server didn't list it", () => {
    assert.deepEqual(r.kept_query, ["Road trip"]);
    assert.equal(r.kept_open, "true", "a section holding a filter must open on its own");
    assert.deepEqual(r.kept_chips, ["Late night (9)|lib-chip", "Jazz club (4)|lib-chip", "Road trip|lib-chip is-on"]);
  });

  await t.test("the caption says how many albums have a tag, and where tags come from", () => {
    assert.match(String(r.caption), /12 of 626 albums\. Tags are the ones you've given albums in Roon/);
  });

  await t.test("a chip includes, then excludes, and the wall is asked for it", () => {
    assert.deepEqual(r.include_query, ["Late night"]);
    assert.equal(r.badge, "1");
    assert.deepEqual(r.exclude_query, ["!Late night"]);
    assert.deepEqual(r.stored, ["!Late night"], "the choice isn't kept with the Library's view");
  });
});

// No album has a tag (native mode down, or every tag removed in Roon) and one is kept: the wall is asked for it, the
// section is there with the chip to clear, and once cleared the section goes.
const EMPTY_DRIVER = `
  await window.__sleep(400);
  function heads() { return Array.prototype.slice.call(document.querySelectorAll(".lib-sheet-section-head")); }
  function label(h) { return h.querySelector(".lib-sheet-section-label").textContent; }
  function tagHead() { return heads().filter(function (h) { return label(h) === "Tag"; })[0]; }
  function chips() {
    var h = tagHead();
    return h ? Array.prototype.slice.call(h.parentElement.querySelectorAll(".lib-chip")) : [];
  }
  function openFocus() { document.querySelector(".library-controls .lib-ctl-focus").click(); }
  document.getElementById("home-library-title").click();
  await window.__sleep(400);
  T("badge_kept", (document.querySelector(".lib-ctl-focus .lib-ctl-badge") || {}).textContent);
  openFocus();
  await window.__sleep(500);
  T("sections_kept", heads().map(label));
  T("chips_kept", chips().map(function (c) { return c.textContent + "|" + c.className; }));
  T("caption_kept", tagHead() ? tagHead().parentElement.textContent : null);
  chips()[0].click();   // on -> not
  chips()[0].click();   // not -> off
  await window.__sleep(150);
  Array.prototype.filter.call(document.querySelectorAll(".lib-sheet-foot button"),
    function (b) { return b.textContent === "Show albums"; })[0].click();
  await window.__sleep(400);
  openFocus();
  await window.__sleep(500);
  T("sections_cleared", heads().map(label));
`;

test("#683: no album tagged, a kept tag is still shown, to clear", { concurrency: 1 }, async (t) => {
  if (!harness.available) {
    t.skip("no chromium binary found — set CHROMIUM_BIN to run DOM tests");
    return;
  }
  const r = harness.renderPage({ stub: stub(NO_TAGS), driver: EMPTY_DRIVER, name: "focus-tag-empty", windowSize: "390x844" });
  harness.assertNoPageError(assert, r);

  await t.test("THE one: the kept tag is counted, and its section is there with its chip", () => {
    assert.equal(r.badge_kept, "1");
    assert.deepEqual(r.sections_kept, ["Listening", "Genre", "Tag"], "a kept tag filters from a sheet with no Tag section");
    assert.deepEqual(r.chips_kept, ["Road trip|lib-chip is-on"]);
    assert.match(String(r.caption_kept), /0 of 626 albums\. Tags are the ones/, "the empty wall isn't explained");
  });

  await t.test("cleared, an empty Tag section isn't offered", () => {
    assert.deepEqual(r.sections_cleared, ["Listening", "Genre"]);
  });
});
