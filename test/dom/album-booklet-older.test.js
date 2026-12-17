"use strict";
// ---------------------------------------------------------------------------
// 2.1.2-t18: a booklet on an older browser (public/album-booklet.js, dev/design/album-extra.md §6). The owner,
// 2026-12-17: a booklet "doesn't open on a iPad in Safari", nor in Chrome there (WebKit too), on iPadOS 16: "This
// booklet couldn't be opened". pdf.js 6.5's legacy build is made for Safari 18 and calls Promise.withResolvers,
// AbortSignal.any and ArrayBuffer's transfer as the browser has them, and Safari before 17.4 has none of them. The
// owner's answer: an older pdf.js for iPadOS 16.5 on, then the server's pictures of its pages, always in Rouen. 6.5
// runs only on a browser it is made for, known by URL.parse (Safari 18, Chrome 126), which Safari 17.4 to 17.7 lacks.
//
// Chromium stands in for those browsers here: what they lack is taken away before anything runs; and every pdf.js is made unable to load (its last step, setting globalThis.pdfjsLib, throws), as
// none loads on Safari before 16.4. The device itself is not testable here.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");
const { ALBUM, STUB, LOOK } = require("./album-booklet-kit");

/** Safari 16.4 to 17.3: none of what pdf.js 6.5 calls without bringing its own, nor URL.parse. */
const OLDER = `
delete URL.parse; delete Promise.withResolvers; delete AbortSignal.any;
delete ArrayBuffer.prototype.transfer; delete ArrayBuffer.prototype.transferToFixedLength;
`;

/**
 * The pdf.js builds that ran, by version, as each one's last step sets globalThis.pdfjsLib; the first `fail` of them
 * throw there instead, as a build would that can't run here (none on Safari before 16.4). What the page began with too.
 * @param {number} fail
 */
const BUILDS = (fail) => `
window.__older = [typeof URL.parse, typeof Promise.withResolvers, typeof AbortSignal.any, typeof ArrayBuffer.prototype.transfer];
window.__builds = []; window.__failBuilds = ${fail};
Object.defineProperty(globalThis, "pdfjsLib", { configurable: true, get: function () { return window.__lib; }, set: function (v) {
  window.__builds.push(v && v.version);
  if (window.__failBuilds > 0) { window.__failBuilds--; throw new Error("no pdf.js here"); }
  window.__lib = v; } });
`;
const NONE = BUILDS(99), ONCE = BUILDS(1);

/**
 * The server's pictures of the booklet's pages (lib/album-booklet-pages.js, /api/album/file/pages and /page): how many,
 * and each page with its long side the side asked, in its colour; a page in __picFail fails once; "404" as Rouen
 * Lite, which has none. The blobs given back are noted.
 */
const PICS = `
window.__pics = []; window.__picFail = []; window.__picsMode = "ok"; window.__revoked = []; window.__picHold = 0; window.__held = null;
(function (r) { URL.revokeObjectURL = function (u) { window.__revoked.push(u); return r.call(URL, u); }; })(URL.revokeObjectURL);
(function (f) { window.fetch = function (url, opts) {
  url = String(url);
  if (url.indexOf("/api/album/file/page") < 0) return f(url, opts);
  window.__pics.push(url);
  if (window.__picsMode === "404") return Promise.resolve(new Response("", { status: 404 }));
  if (url.indexOf("/api/album/file/pages?") > -1) return window.__json({ pages: 3 });
  var q = new URL(url).searchParams, n = Number(q.get("n")), side = Number(q.get("side")), i = window.__picFail.indexOf(n);
  if (i > -1) { window.__picFail.splice(i, 1); return Promise.resolve(new Response("busy", { status: 503 })); }
  if (n === window.__picHold) { window.__held = opts && opts.signal; return new Promise(function () {}); }
  var p = [[200, 300, "#f00"], [300, 200, "#00f"], [200, 300, "#0f0"]][n - 1], k = side / Math.max(p[0], p[1]);
  var c = document.createElement("canvas"); c.width = Math.round(p[0] * k); c.height = Math.round(p[1] * k);
  var g = c.getContext("2d"); g.fillStyle = p[2]; g.fillRect(0, 0, c.width, c.height);
  return new Promise(function (ok) { c.toBlob(function (b) { ok(new Response(b, { status: 200, headers: { "Content-Type": "image/png" } })); }, "image/png"); });
}; })(window.fetch);
`;

/** Each slide's picture (its colour at the middle, its size, its blob), or its note; the pdf.js builds fetched; a slide's room. */
const SHOTS = `
  function shots() { return Array.prototype.map.call(document.querySelectorAll(".bv-slide"), function (s) {
    var i = s.querySelector("img.bv-page"), n = s.querySelector(".bv-note");
    if (!i) return n ? { note: words(n) } : null;
    var c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight;
    var g = c.getContext("2d"); g.drawImage(i, 0, 0);
    var d = g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data, q = i.getBoundingClientRect();
    return { rgb: [d[0], d[1], d[2]], w: Math.round(q.width), h: Math.round(q.height), src: i.src, alt: i.alt, drag: i.draggable,
      note: n ? words(n) : null }; }); }
  function builds() { return window.__builds.slice(); }
  function room() { var s = $(".bv-slide"), cs = getComputedStyle(s);
    return { w: Math.floor(s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)),
      h: Math.floor(s.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)), dpr: devicePixelRatio }; }
`;

const OPEN = LOOK + SHOTS + `
  await open(${JSON.stringify(ALBUM)});
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(200);
  T("older", window.__older);
  tile(0).click();
  T("ready", await until(function () { var b = bv(); return (b && b.count === "Page 1 of 3" && pages()[0]) || (b && b.msg === "This booklet couldn't be opened"); }));
  T("first", { bv: bv(), pages: pages(), vw: innerWidth });
  key("ArrowRight"); await until(function () { return pages()[2]; });
  T("right", { count: bv().count, pages: pages() });
  T("builds", builds());
  T("ranges", window.__ranges.slice());
  T("pics", window.__pics ? window.__pics.length : 0);
  T("refused", window.__refused);
  T("ended", window.__ended);
`;

test("a booklet on Safari 16.4 to 17.3 (iPadOS 16.5): drawn by the older pdf.js, paged as ever", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: OLDER + BUILDS(0) + STUB + PICS, driver: OPEN, name: "album-booklet-older", windowSize: "390x844", budgetMs: 200000 });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.older, ["undefined", "undefined", "undefined", "undefined"], "the page began without them");
  assert.equal(r.first.bv.msg, null, "not \"This booklet couldn't be opened\"");
  assert.equal(r.first.bv.count, "Page 1 of 3");
  assert.deepEqual(r.first.pages[0].rgb, [255, 0, 0], "page 1 drawn red");
  assert.deepEqual([r.first.pages[0].w, r.first.pages[0].h], [r.first.vw, Math.floor(r.first.vw * 1.5)], "the full width, its shape kept");
  assert.equal(r.right.count, "Page 2 of 3");
  assert.deepEqual(r.right.pages[2].rgb, [0, 255, 0], "turned, page 3 drawn ahead");
  assert.deepEqual(r.builds, ["5.7.284"], "pdf.js 6.5 never run where it can't");
  assert.equal(r.pics, 0, "the server's pictures never asked");
});

test("any one missing alone (Safari 17.4 to 17.7 lacks URL.parse; Chrome 116 to 118, Promise.withResolvers): 5.7, 6.5 never run", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  for (const gone of ["URL.parse", "Promise.withResolvers", "AbortSignal.any", "ArrayBuffer.prototype.transfer"]) {
    const r = harness.renderPage({ stub: `delete ${gone};` + BUILDS(0) + STUB + PICS, driver: OPEN, name: "album-booklet-one-gone", windowSize: "390x844", budgetMs: 200000 });
    harness.assertNoPageError(assert, r);
    assert.equal(r.older.filter((/** @type {string} */ x) => x === "undefined").length, 1, gone);
    assert.equal(r.first.bv.count, "Page 1 of 3", gone);
    assert.deepEqual(r.builds, ["5.7.284"], gone);
  }
});

test("a pdf.js that won't load gives way to the next: drawn by it, the first part asked once, no pictures", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: ONCE + STUB + PICS, driver: OPEN, name: "album-booklet-once", windowSize: "390x844", budgetMs: 200000 });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.older, ["function", "function", "function", "function"], "a browser 6.5 is for");
  assert.equal(r.first.bv.msg, null);
  assert.equal(r.first.bv.count, "Page 1 of 3");
  assert.deepEqual(r.first.pages[0].rgb, [255, 0, 0], "page 1 drawn red, by pdf.js");
  assert.equal(r.right.count, "Page 2 of 3");
  assert.deepEqual(r.builds, ["6.5.438", "5.7.284"], "6.5 tried, then 5.7");
  assert.equal(r.ranges.filter((/** @type {string} */ x) => x === "bytes=0-1048575").length, 1, "the first megabyte asked once, for both");
  assert.equal(r.pics, 0, "the server's pictures never asked");
});

/**
 * pdf.js 6.5 loads, then can't open the booklet: its worker is told another version of pdf.js asks it, and says no,
 * once the booklet's first part has been handed to it.
 */
const MISMATCH = `
(function (W0, B0) { window.__refused = 0; window.__ended = 0; window.Worker = function (url, opts) {
  url = String(url);
  if (url.indexOf("/vendor/pdfjs/pdf.worker") < 0) return new W0(url, opts);
  var src = 'self.addEventListener("message", function (e) { var m = e.data;'
    + ' if (m && m.action === "GetDocRequest" && m.data) { m.data.apiVersion = "0"; self.postMessage({ refused: true }); } });'
    + ' await import(' + JSON.stringify(url) + ');';
  var w = new W0(URL.createObjectURL(new B0([src], { type: "text/javascript" })), { type: "module" });
  w.addEventListener("message", function (e) { if (e.data && e.data.refused) window.__refused++; });
  var end = w.terminate; w.terminate = function () { window.__ended++; return end.apply(this, arguments); };
  return w; }; window.Worker.prototype = W0.prototype; })(window.Worker, window.Blob);
`;

test("a pdf.js that can't open the booklet gives way to the next, which reads its own copy of the first part", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  // In parts, and whole: a server that sends the whole file has it handed to 6.5's worker, which keeps it.
  for (const mode of ["range", "whole"]) {
    const r = harness.renderPage({ stub: BUILDS(0) + MISMATCH + STUB + PICS + `window.__mode = "${mode}";`, driver: OPEN,
      name: "album-booklet-mismatch", windowSize: "390x844", budgetMs: 200000 });
    harness.assertNoPageError(assert, r);
    assert.equal(r.refused, 1, `${mode}: 6.5's worker was handed the booklet, and said no`);
    assert.equal(r.ended, 1, `${mode}: and was ended`);
    assert.deepEqual(r.builds, ["6.5.438", "5.7.284"], `${mode}: 6.5 loaded, couldn't open it; 5.7 did`);
    assert.equal(r.first.bv.msg, null, mode);
    assert.equal(r.first.bv.count, "Page 1 of 3", mode);
    assert.deepEqual(r.first.pages[0].rgb, [255, 0, 0], mode);
    assert.equal(r.ranges.length && r.ranges[0], "bytes=0-1048575", mode);
    assert.equal(r.ranges.filter((/** @type {string} */ x) => x === "bytes=0-1048575").length, 1, `${mode}: the first megabyte asked once`);
    assert.equal(r.pics, 0, mode);
  }
});

/**
 * pdf.js 6.5 opens the booklet, asks for a part of it, and only then fails (its worker says the document couldn't be
 * read). That part is held until the test lets it fail.
 */
const LATE = `
(function (W0, B0) { window.Worker = function (url, opts) {
  url = String(url);
  if (url.indexOf("/vendor/pdfjs/pdf.worker") < 0) return new W0(url, opts);
  var src = 'var doc = "", told = false, post = self.postMessage.bind(self);'
    + ' self.addEventListener("message", function (e) { var m = e.data; if (m && m.action === "GetDocRequest" && m.data) doc = m.data.docId; });'
    + ' self.postMessage = function (m, tr) { var r = post(m, tr); if (m && m.action === "GetRangeReader" && !told) { told = true;'
    + '   setTimeout(function () { post({ sourceName: doc + "_worker", targetName: doc, action: "DocException",'
    + '     data: { name: "UnknownErrorException", message: "late", details: "late" } }); }, 50); } return r; };'
    + ' await import(' + JSON.stringify(url) + ');';
  return new W0(URL.createObjectURL(new B0([src], { type: "text/javascript" })), { type: "module" });
}; window.Worker.prototype = W0.prototype; })(window.Worker, window.Blob);
`;
/** The first part asked after the first megabyte is held (after the page's own fetch is in place). */
const HOLD_ONE = `
(function (f) { var held = false; window.__asks = []; window.fetch = function (url, opts) {
  url = String(url);
  var r = ((opts && opts.headers) || {}).Range || "";
  if (url.indexOf("/api/album/file?") > -1 && r && r !== "bytes=0-1048575") {
    window.__asks.push(r);
    if (!held) { held = true; return new Promise(function (ok) { window.__release = function () { ok(new Response("busy", { status: 503 })); }; }); }
  }
  return f(url, opts); }; })(window.fetch);
`;

const LATE_OPEN = LOOK + SHOTS + `
  await open(${JSON.stringify(ALBUM)});
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(200);
  tile(0).click();
  T("ready", await until(function () { var b = bv(); return b && b.count === "Page 1 of 3" && pages()[0] && window.__release; }));
  var first = window.__asks[0];
  window.__release(); await window.__sleep(3000);
  T("late", { bv: bv(), page: pages()[0], again: window.__asks.filter(function (x) { return x === first; }).length, builds: builds() });
`;

test("a pdf.js that fails after asking for a part: what it asked for is dropped; the next one's booklet stays open", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: BUILDS(0) + LATE + STUB + PICS + HOLD_ONE, driver: LATE_OPEN, name: "album-booklet-late", windowSize: "390x844", budgetMs: 200000 });
  harness.assertNoPageError(assert, r);
  assert.equal(r.ready, true);
  assert.deepEqual(r.late.builds, ["6.5.438", "5.7.284"], "6.5 failed after asking; 5.7 opened it");
  assert.equal(r.late.bv.msg, null, "never \"This booklet couldn't be opened\"");
  assert.equal(r.late.bv.count, "Page 1 of 3");
  assert.deepEqual(r.late.page.rgb, [255, 0, 0]);
  assert.equal(r.late.again, 2, "that part asked by 6.5 once and by 5.7 once: 6.5's never asked again once it failed");
});

const PICTURES = LOOK + SHOTS + `
  await open(${JSON.stringify(ALBUM)});
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(200);
  window.__picFail = [2];
  tile(0).click();
  T("ready", await until(function () { var s = shots(), b = bv();
    return (b && b.msg === "This booklet couldn't be opened") || (b && b.count === "Page 1 of 3" && s[0] && s[0].rgb && s[1] && s[1].note); }));
  T("first", { bv: bv(), shots: shots(), room: room(), asks: window.__pics.slice() });
  key("ArrowRight"); await until(function () { var s = shots(); return s[1] && s[1].rgb && s[2] && s[2].rgb; });
  T("right", { count: bv().count, shots: shots(), asks: window.__pics.slice() });
  var gone = shots()[0].src;
  key("ArrowRight"); await until(function () { return !shots()[0]; });
  T("far", { count: bv().count, shots: shots(), revoked: window.__revoked.indexOf(gone) > -1 });
  // Page 1 asked again, back one, and let go again while its picture is still coming.
  window.__picHold = 1;
  key("ArrowLeft"); await until(function () { return window.__held; });
  key("ArrowRight"); await window.__sleep(100);
  T("held", { asked: !!window.__held, stopped: !!(window.__held && window.__held.aborted), count: bv().count });
  T("builds", builds());
  key("Escape"); await window.__sleep(100);
  window.__picsMode = "404";
  tile(0).click();
  T("lite", await until(function () { var b = bv(); return b && b.msg === "This booklet couldn't be opened"; }));
  T("liteBv", bv());
`;

test("where no pdf.js runs: the server's pictures of its pages, paged as ever in Rouen; none to give, said so", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: NONE + STUB + PICS, driver: PICTURES, name: "album-booklet-pictures", windowSize: "390x844", budgetMs: 200000,
    chromeArgs: ["--force-device-scale-factor=3"] });
  harness.assertNoPageError(assert, r);
  assert.equal(r.ready, true, JSON.stringify(r.first));
  assert.deepEqual(r.builds, ["6.5.438", "5.7.284"], "both builds tried first");
  const { bv, shots, room, asks } = r.first;
  assert.equal(bv.msg, null);
  assert.equal(bv.count, "Page 1 of 3");
  const side = [1024, 1600, 2400, 3200, 4096].find((x) => x >= Math.max(room.w, room.h) * room.dpr) || 4096;
  const q = asks.map((/** @type {string} */ u) => new URL(u));
  assert.equal(q[0].pathname, "/api/album/file/pages", "how many pages, asked first");
  assert.deepEqual(Object.fromEntries(q[0].searchParams), { title: "Hounds of Love", artist: "Kate Bush", id: "Booklet.pdf" }, "of the booklet opened");
  assert.deepEqual(q.slice(1).map((u) => [u.pathname, u.searchParams.get("id"), u.searchParams.get("n"), u.searchParams.get("side")]).sort(),
    [["/api/album/file/page", "Booklet.pdf", "1", String(side)], ["/api/album/file/page", "Booklet.pdf", "2", String(side)]], "page 1 and the next, at the room's side");
  assert.deepEqual(shots[0].rgb, [255, 0, 0], "page 1's picture");
  assert.equal(room.dpr, 3);
  assert.equal(side, 3200, "the room's long side at the screen's density, rounded up");
  assert.equal(shots[0].alt, "Page 1");
  assert.equal(shots[0].drag, false, "a swipe never drags the picture away");
  assert.equal(shots[0].w, room.w, "as wide as the room");
  assert.ok(Math.abs(shots[0].h - room.w * 1.5) <= 1, `its shape kept: ${shots[0].h}`);
  assert.equal(shots[0].src.slice(0, 5), "blob:");
  assert.deepEqual(shots[1], { note: "This page couldn't be drawn" }, "a page whose picture didn't come says so on its slide");
  assert.equal(r.right.count, "Page 2 of 3");
  assert.deepEqual(r.right.shots[1].rgb, [0, 0, 255], "turned to, it is asked again and shown");
  assert.equal(r.right.shots[1].note, null, "its note gone");
  assert.equal(r.right.shots[1].w, room.w);
  assert.ok(Math.abs(r.right.shots[1].h - (room.w * 2) / 3) <= 1, "on its side, as wide as the room");
  assert.deepEqual(r.right.shots[2].rgb, [0, 255, 0], "page 3 ahead");
  assert.equal(r.far.count, "Page 3 of 3");
  assert.equal(r.far.shots[0], null, "page 1, two away, let go");
  assert.equal(r.far.revoked, true, "its picture given back");
  assert.deepEqual(r.held, { asked: true, stopped: true, count: "Page 3 of 3" }, "a page let go while its picture is coming: the ask stopped");
  assert.equal(r.lite, true, "no pictures to give (Rouen Lite): said so");
  assert.equal(r.liteBv.count, "");
});

const LANDSCAPE = LOOK + SHOTS + `
  await open(${JSON.stringify(ALBUM)});
  $('#album-tabs [data-tab="extra"]').click(); await window.__sleep(200);
  tile(0).click();
  T("ready", await until(function () { var s = shots(); return s[0] && s[0].rgb && s[1] && s[1].rgb; }));
  T("first", { shots: shots(), room: room() });
`;

test("the server's pictures on a screen on its side: each page the room's full height, its shape kept", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: NONE + STUB + PICS, driver: LANDSCAPE, name: "album-booklet-pictures-side", windowSize: "844x390", budgetMs: 200000 });
  harness.assertNoPageError(assert, r);
  assert.equal(r.ready, true);
  const { shots, room } = r.first;
  assert.ok(room.w > room.h, JSON.stringify(room));
  assert.equal(shots[0].h, room.h, "upright: the full height");
  assert.ok(Math.abs(shots[0].w - (room.h * 2) / 3) <= 1, `its shape kept: ${shots[0].w}`);
  assert.equal(shots[1].h, room.h, "on its side, still narrower than the room: the full height");
  assert.ok(Math.abs(shots[1].w - room.h * 1.5) <= 1, `its shape kept: ${shots[1].w}`);
});
