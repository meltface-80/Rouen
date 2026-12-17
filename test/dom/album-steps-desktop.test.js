"use strict";
// ---------------------------------------------------------------------------
// The album view's previous / next on a desktop (v1.8.66; album-steps.test.js has the rest). Since 2.1.2-t10 the
// cover carries no ‹ › (the owner: "remove the < & > from the album art … as swiping does the same"), so on a screen
// without touch the arrow keys are the way to step — and they must work as the album was opened: a tile clicked with
// the mouse, or chosen with the keyboard, keeps the focus behind the card (Chrome, Edge and Firefox), and the key is
// then the tile's.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");
const { STUB, HELPERS } = require("./album-steps-kit");

test("on a desktop-width screen the cover has no arrows either, and the arrow keys step", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  // Two columns at this width: the cover is a 320px square beside the tracks,
  // not the full-bleed hero, and the dialog's own buttons sit at its corners.
  const r = harness.renderPage({
    name: "album-steps-desktop", windowSize: "1400x900", stub: STUB,
    driver: `
      ${HELPERS}
      await window.__sleep(900);
      tileIn("home-library", "Bravo").click();
      await window.__sleep(500);
      T("edges", coverEdges());
      key("ArrowRight");
      await window.__sleep(700);
      T("after", title());
    `,
  });
  harness.assertNoPageError(assert, r);
  await t.test("nothing on the cover's edges; the key steps", () => {
    assert.deepEqual(r.edges, { at: ["cover", "cover"], steps: 0 }, "a step arrow is still on the cover");
    assert.equal(r.after, "Charlie");
  });
});

test("THE REVIEW'S ONE (2.1.2-t10): the keys step when the tile that opened the album still has the focus", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({
    name: "album-steps-desktop-focus", windowSize: "1400x900", stub: STUB,
    driver: `
      ${HELPERS}
      await window.__sleep(900);
      // As a mouse click (or Enter) on the tile leaves it: focused, behind the card.
      var bravo = tileIn("home-library", "Bravo");
      bravo.focus();
      bravo.click();
      await window.__sleep(500);
      T("focus", document.activeElement === bravo);
      key("ArrowRight");
      await window.__sleep(700);
      T("first", title());
      // A step clicks the next tile without moving the focus: Bravo keeps it, and is no longer the one opened.
      key("ArrowRight");
      await window.__sleep(700);
      T("second", title());
      key("ArrowLeft");
      await window.__sleep(700);
      T("back", title());
      // Something else behind the card with the focus is not the album view's: no step.
      var other = document.getElementById("home-library-title");
      other.focus();
      T("other_focus", document.activeElement === other);
      key("ArrowLeft");
      await window.__sleep(700);
      T("other", title());
    `,
  });
  harness.assertNoPageError(assert, r);
  await t.test("forward twice and back, with the focus on the tile behind the card", () => {
    assert.equal(r.focus, true, "precondition: the tile does not have the focus, so this measures nothing");
    assert.equal(r.first, "Charlie", "the arrow key did nothing while the album's tile had the focus");
    assert.equal(r.second, "Delta");
    assert.equal(r.back, "Charlie");
  });
  await t.test("the focus on anything else behind the card keeps the keys", () => {
    assert.equal(r.other_focus, true, "precondition: the focus did not move, so this measures nothing");
    assert.equal(r.other, "Charlie");
  });
});
