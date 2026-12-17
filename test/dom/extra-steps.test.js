"use strict";
// ---------------------------------------------------------------------------
// 2.1.3-t4: ‹ › at the sides of Extra's viewers (dev/design/album-extra.md §5, §6; public/album-extra.js steps). The
// owner, 2026-12-17, from the TV: "I cannot swipe between images, pages of a pdf etc. desktops need < and > on either
// side of the screen. Enough to be visible but not to get in the way of what's showing, like a full screen pdf".
//
// On anything but a touch screen (a mouse here): a faint round button at the middle of each side of the artwork's
// viewer and the booklet's, the previous on the left and the next on the right, none past either end, none with one
// item, none over a booklet still opening or one that couldn't be opened; a press turns and leaves the focus on ‹; out
// of the Tab order. On a touch screen: none.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");
const { ALBUM, STUB, LOOK } = require("./album-booklet-kit");

const TOUCH = ["--blink-settings=primaryPointerType=2,availablePointerTypes=2,primaryHoverType=1,availableHoverTypes=1"];

const STEPS = LOOK + `
  // Each arrow as shown: null when not seen; else its distance from its side, its middle against the screen's, how
  // faint, its Tab stop and its name.
  function arrows(w) {
    function one(b) { if (!b || !seen(b)) return null; var q = b.getBoundingClientRect();
      return { l: Math.round(q.left), r: Math.round(innerWidth - q.right), mid: Math.round(q.top + q.height / 2 - innerHeight / 2),
        opacity: getComputedStyle(b).opacity, tab: b.tabIndex, label: b.getAttribute("aria-label") }; }
    return { prev: one(w && w.querySelector(".xv-prev")), next: one(w && w.querySelector(".xv-next")) };
  }
  function press(w, which) { var b = w.querySelector(which); var d = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    b.dispatchEvent(d); b.click(); return d.defaultPrevented; }
`;

const DESK = STEPS + `
  await open(${JSON.stringify(ALBUM)});
  $("#modal-extra-btn").click(); await window.__sleep(200);
  var xw = $(".xv-wrap");
  T("first", { count: words($(".xv-count")), steps: arrows(xw) });
  var kept = press(xw, ".xv-next"); await window.__sleep(100);
  T("second", { count: words($(".xv-count")), steps: arrows(xw), kept: kept, focus: document.activeElement.className });
  press(xw, ".xv-next"); await window.__sleep(100);
  T("last", { count: words($(".xv-count")), steps: arrows(xw) });
  press(xw, ".xv-prev"); await window.__sleep(100);
  press(xw, ".xv-prev"); await window.__sleep(100);
  T("back", { count: words($(".xv-count")), steps: arrows(xw) });

  // The booklet, from its slide: none while it opens, then the same at its pages.
  $(".xv-strip").children[0].querySelector(".xv-open").click();
  var bw = $(".bv-wrap");
  T("opening", arrows(bw));
  T("ok", await until(function () { var b = bv(); return b && b.count === "Page 1 of 3"; }));
  T("bfirst", arrows(bw));
  press(bw, ".xv-next"); await window.__sleep(150);
  T("bsecond", { count: words($(".bv-count")), steps: arrows(bw) });
  press(bw, ".xv-next"); await window.__sleep(150);
  T("blast", { count: words($(".bv-count")), steps: arrows(bw) });
  key("Escape"); await window.__sleep(100);

  // A booklet that stops answering part way, at its second page: none over what it says, the previous neither.
  $(".xv-strip").children[0].querySelector(".xv-open").click();
  await until(function () { var b = bv(); return b && b.count === "Page 1 of 3" && pages()[1]; });
  window.__mode = "404"; key("ArrowRight");
  T("broke", { said: await until(function () { var b = bv(); return b && b.msg && b.msg.indexOf("couldn") > -1; }),
    steps: arrows($(".bv-wrap")) });
  key("Escape"); await window.__sleep(100);

  // A booklet that can't be opened: none over what it says.
  window.__mode = "junk";
  $(".xv-strip").children[0].querySelector(".xv-open").click();
  T("saysSo", await until(function () { var b = bv(); return b && b.msg && b.msg.indexOf("couldn") > -1; }));
  T("failed", arrows($(".bv-wrap")));
  key("Escape"); await window.__sleep(100);
  key("Escape"); await window.__sleep(100);

  // One picture: nowhere to go, so none.
  window.__items = [{ id: "Back.jpg", kind: "image", name: "Back", folder: "", bytes: 400000 }];
  await window.RouenAlbumExtra.load(); await window.__sleep(200);
  $("#modal-extra-btn").click(); await window.__sleep(200);
  T("one", { count: words($(".xv-count")), steps: arrows($(".xv-wrap")) });
`;

test("‹ › on a screen with a mouse: at the sides of both viewers, faint, none past either end", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: DESK, name: "extra-steps", windowSize: "1280x800", chromeArgs: harness.MOUSE, budgetMs: 600000 });
  harness.assertNoPageError(assert, r);
  const at = (side) => ({ [side]: 12, mid: 0, opacity: "0.7", tab: -1 });
  const pick = (a) => a && { [a.l === 12 ? "l" : "r"]: a.l === 12 ? a.l : a.r, mid: a.mid, opacity: a.opacity, tab: a.tab };

  await t.test("THE ONE: the artwork's viewer has › at the right's middle, faint, and no ‹ at the first", () => {
    assert.equal(r.first.count, "1 of 3");
    assert.equal(r.first.steps.prev, null, "a previous at the first");
    assert.ok(r.first.steps.next, "no next: a mouse can't turn the viewer (the owner's TV)");
    assert.deepEqual(pick(r.first.steps.next), at("r"));
    assert.equal(r.first.steps.next.label, "Next");
  });
  await t.test("a press turns, and leaves the focus on ‹; both show between the ends; none past the last", () => {
    assert.equal(r.second.count, "2 of 3");
    assert.deepEqual([pick(r.second.steps.prev), pick(r.second.steps.next)], [at("l"), at("r")]);
    assert.equal(r.second.steps.prev.label, "Previous");
    assert.equal(r.second.kept, true, "a press takes the focus from ‹");
    assert.match(r.second.focus, /xv-close/);
    assert.equal(r.last.count, "3 of 3");
    assert.deepEqual([!!r.last.steps.prev, r.last.steps.next], [true, null], "a next at the last");
    assert.deepEqual([r.back.count, r.back.steps.prev, !!r.back.steps.next], ["1 of 3", null, true], "‹ didn't turn back");
  });
  await t.test("the booklet's viewer: none while it opens, then the same at its pages", () => {
    assert.deepEqual(r.opening, { prev: null, next: null }, "arrows over 'Opening the booklet…'");
    assert.equal(r.ok, true);
    assert.deepEqual([r.bfirst.prev, pick(r.bfirst.next)], [null, at("r")]);
    assert.equal(r.bsecond.count, "Page 2 of 3");
    assert.deepEqual([pick(r.bsecond.steps.prev), pick(r.bsecond.steps.next)], [at("l"), at("r")]);
    assert.deepEqual([r.blast.count, !!r.blast.steps.prev, r.blast.steps.next], ["Page 3 of 3", true, null]);
  });
  await t.test("none over a booklet that couldn't be opened, nor with one picture", () => {
    assert.deepEqual(r.broke, { said: true, steps: { prev: null, next: null } }, "an arrow over a booklet that broke part way");
    assert.equal(r.saysSo, true);
    assert.deepEqual(r.failed, { prev: null, next: null });
    assert.deepEqual(r.one, { count: "1 of 1", steps: { prev: null, next: null } });
  });
});

const PHONE = STEPS + `
  await open(${JSON.stringify(ALBUM)});
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(200);
  tile(1).click(); await window.__sleep(200);
  T("xv", { count: words($(".xv-count")), there: !!$(".xv-wrap .xv-next"), steps: arrows($(".xv-wrap")) });
  key("Escape"); await window.__sleep(100);
  tile(0).click();
  T("ok", await until(function () { var b = bv(); return b && b.count === "Page 1 of 3"; }));
  T("bv", arrows($(".bv-wrap")));
`;

test("‹ › on a touch screen: none, a finger swipes", () => {
  if (!harness.available) return;
  const r = harness.renderPage({ stub: STUB, driver: PHONE, name: "extra-steps-touch", windowSize: "390x844", chromeArgs: TOUCH, budgetMs: 600000 });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.xv, { count: "2 of 3", there: true, steps: { prev: null, next: null } }, "arrows on a phone");
  assert.equal(r.ok, true);
  assert.deepEqual(r.bv, { prev: null, next: null }, "arrows on a phone's booklet");
});
