"use strict";
// ---------------------------------------------------------------------------
// v1.8.66: step to the previous / next album from the album view — by a
// sideways swipe on the card or the arrow keys. The chevrons on the cover's
// edges went in 2.1.2-t10 (the owner: "remove the < & > from the album art …
// as swiping does the same"; album-view-landscape.md §4.1).
//
// Asked for on the Roon forum: "When looking at a detail card, I'd love to be
// able to swipe left or right to see previous/next … it's so clunky to go back
// to the page and click the next one if you can avoid it."
//
// Previous and next are the album tiles either side of the one the card was
// opened from. A step clicks that tile, because each screen opens its albums
// its own way — Home's tiles insist on full-library offsets, a genre wall's
// resolve inside the genre — so the test checks the REQUEST each step makes,
// not only the title on screen: a step that opened the right title through the
// wrong list would play the wrong album.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const { tile, STUB, HELPERS } = require("./album-steps-kit");

test("the album view steps to the albums either side of the one it came from", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }

  const r = harness.renderPage({
    name: "album-steps-home", windowSize: "390x844", stub: STUB,
    driver: `
      ${HELPERS}
      await window.__sleep(900);
      tileIn("home-library", "Bravo").click();
      await window.__sleep(500);
      T("opened", title());
      T("edges", coverEdges());

      swipe(300, 120, 8);                     // right to left: towards the next album
      await window.__sleep(700);
      T("after_next", title());

      key("ArrowRight");
      await window.__sleep(700);
      T("after_key", title());

      swipe(300, 120, 8);                     // towards the NEXT album — there is none
      await window.__sleep(700);
      T("after_swipe_at_end", title());       // nothing after Delta
      key("ArrowRight");
      await window.__sleep(500);
      T("after_key_at_end", title());

      swipe(120, 300, 6);                     // rightwards: back to the previous album
      await window.__sleep(700);
      T("after_swipe_back", title());

      var sideways = drag(300, 250, 4);        // the card follows a sideways drag…
      T("follows_sideways", sideways.cardShift);
      sideways.lift();                         // …and springs back when it is too short to step
                                               // (50px: a step needs 18% of the width, 70px here)
      await window.__sleep(800);
      T("after_short", title());
      var pinch = drag(300, 250, 2);           // a second finger lands mid-drag…
      T("pinch_moved", pinch.cardShift);
      (function () {
        var body = modal.querySelector(".modal-body");
        var a = new Touch({ identifier: 1, target: body, clientX: 250, clientY: 422 });
        var b = new Touch({ identifier: 2, target: body, clientX: 120, clientY: 500 });
        body.dispatchEvent(new TouchEvent("touchstart", { touches: [a, b], targetTouches: [a, b],
                                                          changedTouches: [b], bubbles: true, cancelable: true }));
      })();
      T("pinch_card", modal.querySelector(".modal-body").style.transform || "");
      pinch.lift();
      await window.__sleep(500);
      T("after_pinch", title());
      var vertical = drag(260, 170, 320);      // mostly vertical: a scroll, not a step
      T("follows_vertical", vertical.cardShift);
      vertical.lift();
      await window.__sleep(500);
      T("after_vertical", title());

      swipe(10, 250, 0);                      // from the screen's very edge: the system's, not ours
      await window.__sleep(500);
      T("after_edge", title());

      T("asks", window.__albumAsks);
    `,
  });
  harness.assertNoPageError(assert, r);

  await t.test("THE REPORTED ONE (2.1.2-t10): no ‹ › on the cover, with neighbours both ways", () => {
    assert.equal(r.opened, "Bravo");
    assert.deepEqual(r.edges, { at: ["cover", "cover"], steps: 0 }, "a step arrow is still on the cover");
  });
  await t.test("a swipe and the arrow key step forward", () => {
    assert.equal(r.after_next, "Charlie");
    assert.equal(r.after_key, "Delta");
  });
  await t.test("at the end of the row there is no next — neither a swipe nor the key steps", () => {
    assert.equal(r.after_swipe_at_end, "Delta");
    assert.equal(r.after_key_at_end, "Delta");
  });
  await t.test("a swipe the other way steps back", () => {
    assert.equal(r.after_swipe_back, "Charlie");
  });
  await t.test("the card follows a sideways drag, and a short one springs back", () => {
    assert.match(r.follows_sideways, /translateX\(-?\d+px\)/, "the card did not move with the finger");
    assert.equal(r.after_short, "Charlie");
  });
  await t.test("a second finger ends the swipe and puts the card back", () => {
    assert.match(r.pinch_moved, /translateX\(-?\d+px\)/);
    assert.equal(r.pinch_card, "", "the card was left shifted when a second finger landed");
    assert.equal(r.after_pinch, "Charlie");
  });
  await t.test("a vertical drag and a drag from the screen's edge are not steps", () => {
    assert.equal(r.follows_vertical, "", "a vertical scroll dragged the card sideways");
    assert.equal(r.after_vertical, "Charlie");
    assert.equal(r.after_edge, "Charlie");
  });
  await t.test("every step opened its album the way Home's tiles do (full-library offsets)", () => {
    assert.deepEqual(r.asks.map(a => [a.offset, a.title, a.filter]),
      [["11", "Bravo", null], ["12", "Charlie", null], ["13", "Delta", null], ["12", "Charlie", null]]);
  });
});

test("a step on a genre wall opens the album inside the genre, as its tile does", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({
    name: "album-steps-genre", windowSize: "390x844", stub: STUB,
    driver: `
      ${HELPERS}
      await window.__sleep(900);
      window.__applyFilter({ type: "genre", value: "Jazz" });
      await window.__sleep(900);
      var tiles = document.querySelectorAll("#album-grid .album");
      tiles[0].click();
      await window.__sleep(500);
      swipe(300, 120, 8);
      await window.__sleep(700);
      T("title", title());
      T("asks", window.__albumAsks);
    `,
  });
  harness.assertNoPageError(assert, r);
  await t.test("the second album was asked for through the genre", () => {
    assert.equal(r.title, "Blue Train");
    assert.deepEqual(r.asks.map(a => [a.offset, a.filter]), [["70", "genre"], ["71", "genre"]],
      "a step bypassed the tile's own opener and asked for the album outside its list");
  });
});

// native-remote.md §19.9 (2.0.10-t10): a genre wall drawn from the album index says its offsets are the whole library's
// (whole), and its tiles open, and step, with no filter: each album the server's own.
test("a genre wall whose draw says whole opens and steps its albums in the whole library", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({
    name: "album-steps-genre-whole", windowSize: "390x844", stub: STUB,
    driver: `
      ${HELPERS}
      await window.__sleep(900);
      window.__whole = true;
      window.__applyFilter({ type: "genre", value: "Jazz" });
      await window.__sleep(900);
      var tiles = document.querySelectorAll("#album-grid .album");
      tiles[0].click();
      await window.__sleep(500);
      swipe(300, 120, 8);
      await window.__sleep(700);
      T("title", title());
      T("asks", window.__albumAsks);
    `,
  });
  harness.assertNoPageError(assert, r);
  await t.test("each asked for with no filter", () => {
    assert.equal(r.title, "Blue Train");
    assert.deepEqual(r.asks.map(a => [a.offset, a.filter]), [["70", null], ["71", null]],
      "a whole-library offset was sent with the genre's filter, and would be looked for in Roon's genre list");
  });
});

test("only albums are stepped to, and never from Now playing", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({
    name: "album-steps-edges", windowSize: "390x844", stub: STUB,
    driver: `
      ${HELPERS}
      await window.__sleep(900);
      // The strip under the greeting (v1.8.75): Random Album, then Album of
      // the day, and nothing else — so Album of the day has no neighbour.
      tileIn("home-today", "Today").click();
      await window.__sleep(500);
      // A step onto the Random Album tile would press it: a random album would start playing.
      var unheard = 0, playUnheard = window.__playUnheard;
      window.__playUnheard = function () { unheard++; };
      key("ArrowLeft"); await window.__sleep(400); swipe(120, 300, 6); await window.__sleep(500);
      window.__playUnheard = playUnheard;
      T("aotd_unheard", unheard);
      T("aotd_prev", title());
      key("ArrowRight"); await window.__sleep(400); swipe(300, 120, 8); await window.__sleep(500);
      T("aotd_next", title());
      document.querySelector("#album-modal [data-close]").click();
      await window.__sleep(300);
      // The Not-played row holds albums only: its first steps to its second.
      tileIn("home-unplayed", "Alpha").click();
      await window.__sleep(500);
      key("ArrowLeft"); await window.__sleep(400); swipe(120, 300, 6); await window.__sleep(500);
      T("after_aotd", title());
      // A sheet over the card (an import, an add-to-playlist): the keys are its.
      window.__openImportSheet();
      await window.__sleep(300);
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await window.__sleep(500);
      T("under_sheet", title());
      document.querySelector(".lib-sheet-backdrop").remove();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await window.__sleep(500);
      T("sheet_gone", title());
      // A track selection being made (long press on a row): a stray swipe or
      // arrow key must not take the user's picks off the screen.
      var row = document.querySelector("#modal-tracks li");
      row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      await window.__sleep(700);
      row.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      await window.__sleep(100);
      T("selecting", modal.querySelectorAll("#modal-tracks .t-mark").length > 0 &&
                     getComputedStyle(modal.querySelector("#modal-tracks .t-mark")).display !== "none");
      // Back, the one way Bravo (the row's last) has to go; then forward. No album is asked for.
      var asked = window.__albumAsks.length;
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      await window.__sleep(300);
      swipe(100, 300, 0);
      await window.__sleep(500);
      T("sel_back", title());
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await window.__sleep(300);
      swipe(300, 100, 0);
      await window.__sleep(500);
      T("sel_title", title());
      T("sel_asks", window.__albumAsks.length - asked);
      document.querySelector("#album-modal [data-close]").click();
      await window.__sleep(300);
      // Now playing is the zone's screen, not a list.
      var bar = document.getElementById("mini-transport");
      for (var w = 0; w < 40 && bar.classList.contains("hidden"); w++) await window.__sleep(100);
      document.querySelector(".mt-info").click();
      await window.__sleep(600);
      T("np_mode", modal.classList.contains("np-mode"));
      T("np_steps", document.querySelectorAll("#modal-prev, #modal-next, .modal-step").length);
      var before = title();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      await window.__sleep(500);
      T("np_after_key", title() === before);
    `,
  });
  harness.assertNoPageError(assert, r);
  await t.test("the Random Album tile is not an album to step to", () => {
    assert.equal(r.aotd_unheard, 0, "a step pressed the Random Album tile, which plays a random album");
    assert.equal(r.aotd_prev, "Today", "Album of the day stepped back onto the Random Album tile");
    assert.equal(r.aotd_next, "Today");
    assert.equal(r.after_aotd, "Alpha", "the first album of the row stepped back to something");
  });
  await t.test("no step while a track selection is being made", () => {
    assert.equal(r.selecting, true, "the long press did not start a selection, so this measures nothing");
    assert.equal(r.sel_back, "Bravo", "a step back took the selection being made off the screen");
    assert.equal(r.sel_title, "Bravo", "a step took the selection being made off the screen");
    assert.equal(r.sel_asks, 0, "an album was opened while a selection was being made");
  });
  await t.test("the arrow keys do not change the album under a sheet opened over it", () => {
    assert.equal(r.under_sheet, "Alpha", "the album changed underneath an open sheet");
    assert.equal(r.sheet_gone, "Bravo");
  });
  await t.test("Now playing has no steps", () => {
    assert.equal(r.np_mode, true);
    assert.equal(r.np_steps, 0);
    assert.equal(r.np_after_key, true);
  });
});

// Home's Listen later row mixes albums with picks Roon does not have, whose tiles open the Listen later screen: a step
// passes over them, as it does over everything in a list that is not an album (app.js: __albumNav).
test("a step passes over a tile that is not an album", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const later = (title, artist, offset) => ({ key: title.toLowerCase() + "||" + artist.toLowerCase(), title, artist,
    service: offset === null ? "qobuz" : "", album_id: "", image: "", source: "picks", added_at: 1, added: false,
    service_url: null, offset, library_title: offset === null ? "" : title, library_subtitle: offset === null ? "" : artist,
    image_key: offset === null ? null : "k" + offset });
  const LATER = [later("Alpha", "Ann", 10), later("Further", "Flying Saucer Attack", null), later("Charlie", "Cy", 12)];
  const r = harness.renderPage({
    name: "album-steps-later", windowSize: "390x844", stub: "window.__later = " + JSON.stringify(LATER) + ";\n" + STUB,
    driver: `
      ${HELPERS}
      await window.__sleep(900);
      T("row", Array.prototype.map.call(document.querySelectorAll("#home-later .album-title"),
                                        function (e) { return e.textContent; }));
      tileIn("home-later", "Alpha").click();
      await window.__sleep(500);
      key("ArrowRight");
      await window.__sleep(700);
      T("next", { open: open(), title: title() });
      swipe(120, 300, 6);
      await window.__sleep(700);
      T("back", { open: open(), title: title() });
    `,
  });
  harness.assertNoPageError(assert, r);
  await t.test("from Alpha, past the pick, to Charlie and back", () => {
    assert.deepEqual(r.row, ["Alpha", "Further", "Charlie"], "precondition: the row is not as set up");
    assert.deepEqual(r.next, { open: true, title: "Charlie" }, "a step landed on the pick, not the album after it");
    assert.deepEqual(r.back, { open: true, title: "Alpha" });
  });
});

test("the steps follow the row when it changes under an open album", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({
    name: "album-steps-live", windowSize: "390x844", stub: "window.__liveOn = true;\n" + STUB,
    budgetMs: 30000,
    driver: `
      ${HELPERS}
      await window.__sleep(900);
      tileIn("home-library", "Delta").click();
      await window.__sleep(500);
      key("ArrowRight");
      await window.__sleep(500);
      T("before", title());
      // An album added to the library while Delta is open: the row behind the
      // card re-reads itself (v1.8.65) and Echo now sits after Delta.
      window.__lib = window.__lib.concat([{ offset: 14, title: "Echo", subtitle: "Ed", image_key: "k14" }]);
      window.__rev.library = "2";
      await window.__sleep(6000);
      T("row", Array.prototype.map.call(document.querySelectorAll("#home-library .album-title"),
                                        function (e) { return e.textContent; }));
      swipe(300, 120, 8);
      await window.__sleep(700);
      T("stepped", title());
    `,
  });
  harness.assertNoPageError(assert, r);
  await t.test("a next appears once there is one", () => {
    assert.equal(r.before, "Delta", "the last album of the row stepped to something");
    assert.deepEqual(r.row, ["Alpha", "Bravo", "Charlie", "Delta", "Echo"], "the row never re-read");
    assert.equal(r.stepped, "Echo", "the step still follows the row as it was when the album opened");
  });
});

test("a step keeps the album it lands on in view behind the card, clear of the top bar", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const MANY = Array.from({ length: 30 }, (_, i) => tile(100 + i, "Album " + (i + 1), "Artist " + (i + 1)));
  const r = harness.renderPage({
    name: "album-steps-reveal", windowSize: "390x844",
    stub: "window.__libOverride = " + JSON.stringify(MANY) + ";\n" + STUB,
    driver: `
      ${HELPERS}
      await window.__sleep(900);
      document.getElementById("home-library-title").click();
      await window.__sleep(1200);
      var main = document.querySelector("main");
      var tiles = document.querySelectorAll("#album-grid .album");
      T("count", tiles.length);
      tiles[10].click();
      await window.__sleep(500);
      // The open album's tile parked right at the top of the list, under the
      // translucent bar; the one before it is under the bar or above the screen.
      main.scrollTop += tiles[10].getBoundingClientRect().top - main.getBoundingClientRect().top - 2;
      swipe(120, 300, 6);
      await window.__sleep(700);
      T("title", title());
      T("bar", parseFloat(getComputedStyle(main).getPropertyValue("--topbar-h")) || 0);
      T("top", Math.round(tiles[9].getBoundingClientRect().top - main.getBoundingClientRect().top));
    `,
  });
  harness.assertNoPageError(assert, r);
  await t.test("the previous album's tile is brought out from under the top bar", () => {
    assert.equal(r.count, 30);
    assert.equal(r.title, "Album 10");
    assert.ok(r.bar > 20, "the harness reported no top bar height (" + r.bar + "), so this measures nothing");
    assert.ok(r.top >= r.bar, "the tile was revealed at " + r.top + "px, under the " + r.bar + "px top bar");
  });
});
