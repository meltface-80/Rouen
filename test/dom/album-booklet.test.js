"use strict";
// ---------------------------------------------------------------------------
// 2.1.2-t5: an album's booklet (public/album-booklet.js, its look in album-extra.css, app-back.js's step;
// dev/design/album-extra.md §6). The owner, 2026-12-16: "If a user has a pdf booklet in their local folders, it would
// be good to view it. … The booklet tile has a booklet symbol and opens a paged PDF viewer"; on a screen on its side,
// the booklet is the first slide in Extra's viewer ("First slide in the viewer").
//
// The real pdf.js (public/vendor/pdfjs/) draws a PDF made here: three pages of one colour each, red, blue (a page on
// its side) and green, the last page's drawing between two streams of 1.3 MB no page uses, so the booklet is read in
// parts, what no page needs is never asked, and the last page's drawing is asked only when it is drawn. /api/album/file answers Range as Rouen's sendFile does (lib/routes/album-files.js), or not, as a
// test asks. The page runs under virtual time, so each wait here is a bounded loop until what is waited for is so.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const { ALBUM, STUB, LOOK } = require("./album-booklet-kit");

const PHONE = LOOK + `
  await open(${JSON.stringify(ALBUM)});
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(200);
  tile(0).click();
  T("opening", bv());
  T("ready", await until(function () { var b = bv(); return b && b.count === "Page 1 of 3" && pages()[0] && pages()[1]; }));
  T("first", { bv: bv(), pages: pages(), vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio, file: window.__files[0],
    ranges: window.__ranges.slice(), total: window.__pdf.length });
  key("ArrowRight"); await until(function () { return pages()[2]; });
  T("right", { count: bv().count, pages: pages(), green: window.__fills.indexOf("#00ff00") > -1 });
  key("ArrowRight"); key("ArrowRight"); await window.__sleep(100);
  T("end", { count: bv().count, pages: pages().map(function (p) { return !!p; }) });
  await drag(200); await until(function () { return pages()[0]; });
  T("swiped", { count: bv().count, drawn: pages().map(function (p) { return !!p; }), opl: window.__opl.slice() });
  document.getElementById("modal-close-btn").focus(); key("Tab");
  T("tab", document.activeElement && document.activeElement.className);
  var asked = window.__ranges.slice();
  key("Escape"); await window.__sleep(150);
  T("escaped", { bv: !!$(".bv-wrap"), xv: !!$(".xv-wrap"), album: !$("#album-modal").classList.contains("hidden"),
    focus: document.activeElement && document.activeElement.className, asked: asked });

  // Android's back closes it; so does ‹.
  tile(0).click(); await until(function () { var b = bv(); return b && b.count; });
  var said = window.RouenBack.back(); await window.__sleep(100);
  T("back", { said: said, bv: !!$(".bv-wrap"), album: !$("#album-modal").classList.contains("hidden") });
  tile(0).click(); await window.__sleep(50); $(".bv-close").click(); await window.__sleep(50);
  T("closeBtn", { bv: !!$(".bv-wrap"), album: !$("#album-modal").classList.contains("hidden") });

  // From the artwork's viewer: its first slide's Open booklet, the booklet over it; back closes the booklet alone.
  tile(1).click(); await window.__sleep(200);
  key("ArrowLeft"); await window.__sleep(100);
  var openBtn = $(".xv-strip").children[0].querySelector(".xv-open");
  openBtn.click(); await until(function () { var b = bv(); return b && b.count === "Page 1 of 3"; });
  var top = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  T("over", { both: !!$(".xv-wrap") && !!$(".bv-wrap"), top: !!(top && top.closest(".bv-wrap")) });
  var said2 = window.RouenBack.back(); await window.__sleep(100);
  T("backOver", { said: said2, bv: !!$(".bv-wrap"), xv: !!$(".xv-wrap"), focus: document.activeElement && document.activeElement.className });
  openBtn.click(); await window.__sleep(100); key("Escape"); await window.__sleep(100);
  T("escOver", { bv: !!$(".bv-wrap"), xv: !!$(".xv-wrap") });
  key("Escape"); await window.__sleep(100);

  // A server that sends the whole file for the first ask: that is used.
  window.__mode = "whole"; window.__ranges = [];
  tile(0).click(); T("whole", { ok: await until(function () { var b = bv(); return b && b.count === "Page 1 of 3" && pages()[0]; }), asks: window.__ranges.length });
  key("Escape"); await window.__sleep(100);

  // A booklet that can't be read: said so, and closable.
  window.__mode = "404"; tile(0).click();
  T("missing", { said: await until(function () { var b = bv(); return b && b.msg === "This booklet couldn't be opened"; }), bv: bv() });
  $(".bv-close").click(); await window.__sleep(50);
  window.__mode = "junk"; tile(0).click();
  T("junk", { said: await until(function () { var b = bv(); return b && b.msg === "This booklet couldn't be opened"; }), count: bv() && bv().count });
  key("Escape"); await window.__sleep(100);
  T("junkClosed", !!$(".bv-wrap"));

  // A booklet that stops answering part way, page 3's drawing not yet read: said so, its count gone with it.
  window.__mode = "range"; tile(0).click();
  await until(function () { var b = bv(); return b && b.count === "Page 1 of 3" && pages()[1]; });
  window.__mode = "404"; key("ArrowRight");
  T("broke", { said: await until(function () { var b = bv(); return b && b.msg === "This booklet couldn't be opened"; }), count: bv().count,
    veil: getComputedStyle($(".bv-msg")).backgroundColor });
  key("ArrowLeft"); await window.__sleep(100);
  T("brokeTurned", { count: bv().count, msg: bv().msg });
  key("Escape"); await window.__sleep(100);

  // A part that fails once comes on the next ask: page 3 drawn, nothing said.
  window.__mode = "range"; tile(0).click();
  await until(function () { var b = bv(); return b && b.count === "Page 1 of 3" && pages()[1]; });
  window.__failNext = 1; key("ArrowRight");
  T("blip", { drawn: await until(function () { return pages()[2]; }), msg: bv().msg, count: bv().count, left: window.__failNext });
  key("Escape"); await window.__sleep(100);

  // A page the device won't give a canvas for: said on its slide alone, the booklet carrying on; tried again when
  // turned to, and drawn once it can be.
  tile(0).click();
  await until(function () { var b = bv(); return b && b.count === "Page 1 of 3" && pages()[1]; });
  window.__noCanvas = true; key("ArrowRight");
  function note(k) { var n = $(".bv-strip").children[k].querySelector(".bv-note"); return n ? words(n) : null; }
  var noted = await until(function () { return note(2); });
  T("undrawn", { noted: noted, note: note(2), others: [note(0), note(1)], count: bv().count, msg: bv().msg,
    veil: getComputedStyle($(".bv-strip").children[2].querySelector(".bv-note")).backgroundColor });
  key("ArrowRight"); await window.__sleep(200);
  T("undrawnAt", { note: note(2), count: bv().count });
  // Turned away out of reach, the page is let go, its note too; turned back to, it is drawn.
  window.__noCanvas = false; key("ArrowLeft"); key("ArrowLeft"); await window.__sleep(50);
  T("noteGone", { note: note(2), count: bv().count });
  key("ArrowRight");
  T("redrawn", { drawn: await until(function () { return pages()[2] && !note(2); }), count: bv().count, rgb: pages()[2] && pages()[2].rgb });
  key("Escape"); await window.__sleep(100);

  // Page 3 let go while it is being drawn, its drawing not yet come: stopped, and nothing said.
  window.__mode = "range"; tile(0).click();
  await until(function () { var b = bv(); return b && b.count === "Page 1 of 3" && pages()[1]; });
  window.__hold = true; window.__fills = []; key("ArrowRight");
  var waited = await until(function () { return window.__held.length > 0; });
  key("ArrowLeft"); await window.__sleep(200);
  // Its drawing let come: given every chance to be drawn (pdf.js's worker keeps its own time), it isn't.
  window.__hold = false; window.__held.splice(0).forEach(function (f) { f(); });
  var green = await until(function () { return window.__fills.indexOf("#00ff00") > -1; }, 6000);
  T("cancelled", { waited: waited, count: bv().count, msg: bv().msg, drawn: pages().map(function (p) { return !!p; }), green: green });
  key("Escape"); await window.__sleep(100);

  // The album closed with the booklet open: the booklet goes too.
  window.__mode = "range"; tile(0).click(); await until(function () { var b = bv(); return b && b.count; });
  document.getElementById("modal-close-btn").click(); await window.__sleep(300);
  T("albumClosed", { bv: !!$(".bv-wrap"), album: !$("#album-modal").classList.contains("hidden") });
`;

const LANDSCAPE = LOOK + `
  await open(${JSON.stringify(ALBUM)});
  $("#modal-extra-btn").click(); await window.__sleep(200);
  $(".xv-strip").children[0].querySelector(".xv-open").click();
  T("ok", await until(function () { var b = bv(); return b && b.count === "Page 1 of 3" && pages()[0] && pages()[1]; }));
  T("land", { pages: pages(), vw: innerWidth, vh: innerHeight, dpr: devicePixelRatio });
`;

test("a booklet on a phone: paged by pdf.js, read in parts, its keys, swipes and back", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: PHONE, name: "album-booklet", windowSize: "390x844", budgetMs: 600000 });
  harness.assertNoPageError(assert, r);

  await t.test("THE ONE: the booklet's tile opens it, paged: page 1 drawn red, the next ahead, the full width upright", () => {
    assert.deepEqual(r.opening, { role: "dialog", modal: "true", label: "Booklet, booklet", count: "", msg: "Opening the booklet…",
      focus: "bv-close icon-btn", back: "Back" });
    assert.equal(r.ready, true, "Page 1 of 3, drawn");
    const [one, two, three] = r.first.pages;
    assert.deepEqual(one.rgb, [255, 0, 0], "page 1 is red");
    assert.deepEqual(two.rgb, [0, 0, 255], "page 2, drawn ahead, is blue");
    assert.equal(three, null, "page 3 not yet");
    assert.deepEqual([one.w, one.h], [r.first.vw, Math.floor(r.first.vw * 1.5)], "the full width upright, its shape kept");
    assert.deepEqual(one.px, [Math.floor(r.first.vw * r.first.dpr), Math.floor(r.first.vw * 1.5 * r.first.dpr)], "at the screen's density");
    assert.equal(r.first.bv.msg, null);
  });

  await t.test("read in parts: the first megabyte, then only what the pages need; the padding no page uses never asked", () => {
    assert.match(r.first.file, /\/api\/album\/file\?title=Hounds\+of\+Love&artist=Kate\+Bush&id=Booklet\.pdf$/);
    assert.equal(r.first.ranges[0], "bytes=0-1048575");
    const parts = r.escaped.asked.map((x) => /bytes=(\d+)-(\d+)/.exec(x)).map((m) => [Number(m[1]), Number(m[2])]);
    const bytes = parts.reduce((n, [a, b]) => n + b - a + 1, 0);
    assert.ok(parts.length > 1, "more asked after the first: " + r.escaped.asked.join(" "));
    assert.ok(bytes < r.first.total * 0.8, `${bytes} of ${r.first.total} bytes asked`);
  });

  await t.test("the arrows turn, and stop at the end; a swipe turns back; pages two away let go", () => {
    assert.equal(r.right.count, "Page 2 of 3");
    assert.deepEqual(r.right.pages[2].rgb, [0, 255, 0], "page 3, drawn ahead, is green");
    assert.equal(r.right.green, true, "pdf.js's fills are seen");
    assert.deepEqual([r.right.pages[1].w, r.right.pages[1].h], [r.first.vw, Math.floor(r.first.vw / 1.5)], "a page on its side, the full width");
    assert.deepEqual(r.end, { count: "Page 3 of 3", pages: [false, true, true] }, "page 1 let go at page 3");
    assert.deepEqual({ count: r.swiped.count, drawn: r.swiped.drawn }, { count: "Page 2 of 3", drawn: [true, true, true] });
  });

  await t.test("Tab stays on ‹; Escape closes the booklet alone, focus back on its tile", () => {
    assert.match(r.tab, /bv-close/);
    assert.deepEqual([r.escaped.bv, r.escaped.xv, r.escaped.album], [false, false, true]);
    assert.match(r.escaped.focus, /extra-booklet/);
  });

  await t.test("Android's back closes it, and ‹ does", () => {
    assert.deepEqual(r.back, { said: "closed", bv: false, album: true });
    assert.deepEqual(r.closeBtn, { bv: false, album: true });
  });

  await t.test("opened from the viewer's first slide: over the viewer; back and Escape close the booklet alone, focus on Open", () => {
    assert.deepEqual(r.over, { both: true, top: true });
    assert.deepEqual([r.backOver.said, r.backOver.bv, r.backOver.xv], ["closed", false, true]);
    assert.match(r.backOver.focus, /xv-open/);
    assert.deepEqual(r.escOver, { bv: false, xv: true });
  });

  await t.test("a server that sends it whole: one ask, and it opens", () => {
    assert.deepEqual(r.whole, { ok: true, asks: 1 });
  });

  await t.test("a booklet that can't be read, or isn't a PDF: said so, no count, still closable", () => {
    assert.equal(r.missing.said, true);
    assert.equal(r.missing.bv.count, "");
    assert.equal(r.junk.said, true);
    assert.equal(r.junkClosed, false);
  });

  await t.test("a page let go is let go by pdf.js too: drawn again, its steps are asked again", () => {
    assert.equal(r.swiped.opl.filter((i) => i === 0).length, 2, "page 1's drawing asked at the start and again after it was let go: " + r.swiped.opl);
  });

  await t.test("a part that fails once comes on the next ask: the page drawn, nothing said", () => {
    assert.deepEqual(r.blip, { drawn: true, msg: null, count: "Page 2 of 3", left: 0 });
  });

  await t.test("a page that can't be drawn says so on its own slide; the rest carries on, and it is drawn once it can be", () => {
    assert.deepEqual(r.undrawn, { noted: true, note: "This page couldn't be drawn", others: [null, null], count: "Page 2 of 3", msg: null,
      veil: "rgba(0, 0, 0, 0.72)" });
    assert.deepEqual(r.undrawnAt, { note: "This page couldn't be drawn", count: "Page 3 of 3" });
    assert.deepEqual(r.noteGone, { note: null, count: "Page 1 of 3" }, "let go with its page");
    assert.deepEqual(r.redrawn, { drawn: true, count: "Page 2 of 3", rgb: [0, 255, 0] });
  });

  await t.test("a booklet that stops answering part way: said so, and the page count gone", () => {
    assert.deepEqual(r.broke, { said: true, count: "", veil: "rgba(0, 0, 0, 0.72)" }, "over a dark veil, readable over a white page");
    assert.deepEqual(r.brokeTurned, { count: "", msg: "This booklet couldn't be opened" }, "a turn doesn't bring the count back");
  });

  await t.test("a page let go while it is drawn: stopped, nothing said", () => {
    assert.deepEqual(r.cancelled, { waited: true, count: "Page 1 of 3", msg: null, drawn: [true, true, false], green: false });
  });

  await t.test("the album closed with the booklet open: the booklet goes too", () => {
    assert.deepEqual(r.albumClosed, { bv: false, album: false });
  });
});

// Density 2 on a phone on its side: drawn at twice its size on screen. Density 6 at three columns: 4920 pixels high,
// held to 4096 (SIDE).
for (const [size, name, dpr] of [["1180x820", "three columns", 6], ["844x390", "a phone on its side", 2]]) {
  test(`a booklet in landscape (${name}, density ${dpr}): from the Extra button's first slide, the screen's height`, async (t) => {
    if (!harness.available) { t.skip("no chromium binary available"); return; }
    const r = harness.renderPage({ stub: STUB, driver: LANDSCAPE, name: "album-booklet-" + size, windowSize: size, budgetMs: 200000,
      chromeArgs: [`--force-device-scale-factor=${dpr}`] });
    harness.assertNoPageError(assert, r);
    assert.equal(r.ok, true);
    const [one, two] = r.land.pages;
    assert.deepEqual(one.rgb, [255, 0, 0]);
    assert.deepEqual([one.h, one.w], [r.land.vh, Math.floor(r.land.vh / 1.5)], "the full height, its shape kept");
    assert.ok(two.w <= r.land.vw && two.h <= r.land.vh, "a page on its side fits too");
    assert.equal(r.land.dpr, dpr);
    const high = Math.min(r.land.vh * dpr, 4096);
    assert.ok(Math.abs(one.px[1] - high) <= 1 && Math.abs(one.px[0] - high / 1.5) <= 1, `${one.px} pixels for ${r.land.vh} at ${dpr}`);
  });
}
