"use strict";
// ---------------------------------------------------------------------------
// Scrolling after 2.0.10-t27 (the owner, 2026-12-15: "Scrolling in the Rouen apps (both) is awful since the
// bounce/stretch fix"; dev/design/android-app.md §4.26). t27 set `overscroll-behavior: none` on every element. Chrome
// stops a scroll at the first scroll container whose overscroll-behavior on that axis is not `auto`, whether or not
// that container can scroll that way. So a finger that started on a Home row (a carousel, which scrolls sideways) or on
// any box that clips with overflow: hidden (the covers, the cards) moved nothing: Home scrolled only from the gaps.
//
// What this pins, on the shipping page: on Home, every box that no finger scrolls up or down (a sideways row, a box
// that clips) leaves overscroll-behavior-y at `auto`, so a vertical scroll passes through it to the screen. The two
// counts are the controls: with no row drawn or no clipping box seen, "nothing blocks" would be vacuously true.
// How a device draws an edge is not testable here (test/README.md).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const REL = (i) => ({ artist: "Artist " + i, album: "Record " + i, cover: "https://e.invalid/" + i + ".jpg", year: 2026, in_library: true,
  library_title: "Record " + i, library_subtitle: "Artist " + i, image_key: "k" + i, offset: i, services: [] });
const ALBUM = (i) => ({ title: "Record " + i, subtitle: "Artist " + i, image_key: "k" + i, offset: i });
const ROWS = ["discover", "random", "library"].map((id) => ({ id, on: true }));

const STUB = `
try { localStorage.setItem("rra-zone", "z1"); } catch (e) { /* storage optional: the zone falls back to the first */ }
window.__installFetch(function (u) {
  if (u.indexOf("/api/settings/home-rows") > -1) return window.__json({ rows: ${JSON.stringify(ROWS)} });
  if (u.indexOf("/api/discover") > -1) return window.__json({ enabled: true, releases: ${JSON.stringify([1, 2, 3, 4, 5, 6].map(REL))} });
  if (u.indexOf("/api/random-albums") > -1) return window.__json({ albums: ${JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8].map(ALBUM))}, total: 8, filtered: false });
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [{ zone_id: "z1", display_name: "Zone", state: "stopped", outputs: [] }] });
  if (u.indexOf("/api/zone-state") > -1) return window.__json({ zone: null });
  if (u.indexOf("/api/queue") > -1) return window.__json({ items: [] });
  if (u.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (u.indexOf("/api/") > -1) return window.__json({});
  return undefined;
});`;

const DRIVER = `
  await window.__sleep(900);
  var name = function (el) { return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\\s+/).join(".") : ""); };
  var blocking = [], rows = [], clipped = 0;
  Array.prototype.forEach.call(document.querySelectorAll("body *"), function (el) {
    if (!el.getClientRects().length) return;
    var cs = getComputedStyle(el);
    var sideways = (cs.overflowX === "auto" || cs.overflowX === "scroll") &&
      el.scrollWidth > el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
    var clips = cs.overflowY === "hidden";
    if (sideways) rows.push(name(el));
    if (clips) clipped++;
    if ((sideways || clips) && cs.overscrollBehaviorY !== "auto") blocking.push(name(el) + " (" + cs.overscrollBehaviorY + ")");
  });
  T("chain", { blocking: blocking.length, first: blocking.slice(0, 8), rows: rows, clipped: clipped });
  // And the panels that scroll on their own still neither bounce nor stretch: no sheet loaded after no-overscroll.css
  // brings their own contain back.
  var panels = {};
  ["vs-card", "sp-card", "random-pick-box", "tm-genres-list"].forEach(function (c) {
    var el = document.createElement("div"); el.className = c; document.body.appendChild(el);
    panels[c] = getComputedStyle(el).overscrollBehaviorY; el.remove();
  });
  T("panels", panels);
`;

test("THE one for the owner: on Home, no sideways row and no clipping box stops a vertical scroll", () => {
  if (!harness.available) return;
  const r = harness.renderPage({ name: "scroll-chain", windowSize: "390x844", budgetMs: 15000, stub: STUB, driver: DRIVER });
  harness.assertNoPageError(assert, r);
  assert.ok(r.chain.rows.some((n) => /home-carousel/.test(n)), "control: no Home row drawn that scrolls sideways: " + JSON.stringify(r.chain.rows));
  assert.ok(r.chain.clipped > 0, "control: no box that clips was seen");
  assert.equal(r.chain.blocking, 0, "THE one: these stop a vertical scroll that starts on them: " + r.chain.first.join(", "));
});

test("the panels that scroll on their own keep no bounce and no stretch (t27's ask)", () => {
  if (!harness.available) return;
  const r = harness.renderPage({ name: "scroll-chain-panels", windowSize: "390x844", budgetMs: 15000, stub: STUB, driver: DRIVER });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.panels, { "vs-card": "none", "sp-card": "none", "random-pick-box": "none", "tm-genres-list": "none" });
});
