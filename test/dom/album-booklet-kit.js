"use strict";
// The booklet tests' page (test/dom/album-booklet*.test.js; public/album-booklet.js, dev/design/album-extra.md §6): an
// album whose Extra holds a booklet made here, three pages of one colour each, /api/album/file answering as Rouen's
// sendFile does (in parts or whole, as a test asks), and the helpers the drivers use (LOOK). Moved here unchanged
// from album-booklet.test.js in 2.1.2-t18, when the booklet's older browsers had tests of their own.

const ZONE = { zone_id: "z1", display_name: "Living Room", state: "stopped", settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }], now_playing: null };
const ALBUM = { offset: 0, title: "Hounds of Love", subtitle: "Kate Bush", image_key: "k" };
const ITEMS = [
  { id: "Booklet.pdf", kind: "pdf", name: "Booklet", folder: "", bytes: 2700000 },
  { id: "Back.jpg", kind: "image", name: "Back", folder: "", bytes: 400000 },
  { id: "Scans/Inlay 1.jpg", kind: "image", name: "Inlay 1", folder: "Scans", bytes: 500000 },
];

const STUB = `
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
try { localStorage.setItem("rra-zone", "z1"); } catch (e) {}
// A PDF of the pages given, each one colour: the catalog, the page tree and the pages first, every page's drawing
// beside it but the last page's, which is behind pad bytes no page uses, with as many again before the end.
function makePdf(pages, pad) {
  var parts = ["%PDF-1.4\\n"], offs = [], n = pages.length, last = 2 + 2 * n + 2, len = 9;
  function put(t) { parts.push(t); len += t.length; }
  function obj(i, body) { offs[i] = len; put(i + " 0 obj\\n" + body + "\\nendobj\\n"); }
  function padding(i) { obj(i, "<< /Length " + pad + " >>\\nstream\\n" + new Array(pad + 1).join("x") + "\\nendstream"); }
  function drawing(k) { var p = pages[k], d = p.rgb.join(" ") + " rg 0 0 " + p.w + " " + p.h + " re f";
    obj(4 + k * 2, "<< /Length " + d.length + " >>\\nstream\\n" + d + "\\nendstream"); }
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [" + pages.map(function (p, k) { return (3 + k * 2) + " 0 R"; }).join(" ") + "] /Count " + n + " >>");
  pages.forEach(function (p, k) {
    obj(3 + k * 2, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + p.w + " " + p.h + "] /Contents " + (4 + k * 2) + " 0 R /Resources << >> >>");
    if (k < n - 1) drawing(k);
  });
  padding(last - 1); drawing(n - 1); padding(last);
  var x = len, t = "xref\\n0 " + (last + 1) + "\\n0000000000 65535 f \\n";
  for (var i = 1; i <= last; i++) t += String(offs[i]).padStart(10, "0") + " 00000 n \\n";
  put(t + "trailer\\n<< /Size " + (last + 1) + " /Root 1 0 R >>\\nstartxref\\n" + x + "\\n%%EOF\\n");
  return new TextEncoder().encode(parts.join(""));
}
window.__pdf = makePdf([{ w: 200, h: 300, rgb: [1, 0, 0] }, { w: 300, h: 200, rgb: [0, 0, 1] }, { w: 200, h: 300, rgb: [0, 1, 0] }], 1300000);
window.__mode = "range"; window.__ranges = []; window.__files = []; window.__hold = false; window.__held = [];
// The colours pdf.js fills with: whether a page was drawn at all, the canvas it was drawn on kept or not.
window.__fills = []; window.__failNext = 0; window.__noCanvas = false; window.__opl = [];
// The pages pdf.js asks its worker for the drawing steps of: a page asked again was let go whole (cleanup()).
(function (pm) { Worker.prototype.postMessage = function (m) { if (m && m.action === "GetOperatorList") window.__opl.push(m.data.pageIndex); return pm.apply(this, arguments); }; })(Worker.prototype.postMessage);
// A canvas the device won't give (iOS past its canvas memory): a page's, before it is shown.
(function (gc) { HTMLCanvasElement.prototype.getContext = function () {
  if (window.__noCanvas && this.classList.contains("bv-page") && !this.isConnected) return null;
  return gc.apply(this, arguments); }; })(HTMLCanvasElement.prototype.getContext);
(function (fill) { CanvasRenderingContext2D.prototype.fill = function () { window.__fills.push(String(this.fillStyle)); return fill.apply(this, arguments); }; })(CanvasRenderingContext2D.prototype.fill);
window.__items = ${JSON.stringify(ITEMS)};
function pdfAnswer(opts) {
  var h = (opts && opts.headers) || {}, range = h.Range || h.range || "";
  window.__ranges.push(range);
  if (window.__mode === "404") return Promise.resolve(new Response("no", { status: 404 }));
  if (window.__mode === "junk") return Promise.resolve(new Response("this is not a PDF at all", { status: 200, headers: { "Content-Type": "application/pdf" } }));
  var all = window.__pdf, m = /bytes=(\\d+)-(\\d+)/.exec(range);
  if (window.__mode === "whole" || !m) return Promise.resolve(new Response(all, { status: 200, headers: { "Content-Type": "application/pdf", "Content-Length": String(all.length) } }));
  var a = Number(m[1]), b = Math.min(Number(m[2]), all.length - 1);
  // A part that fails once (Rouen busy, a drop on the way), as many times as asked.
  if (window.__failNext > 0 && a > 0) { window.__failNext--; return Promise.resolve(new Response("busy", { status: 503 })); }
  // Held: a part asked after the first that doesn't come until the test lets it.
  if (window.__hold && a > 0) return new Promise(function (ok) { window.__held.push(function () { ok(pdfAnswer(opts)); }); });
  return Promise.resolve(new Response(all.slice(a, b + 1), { status: 206, headers: { "Content-Type": "application/pdf",
    "Content-Range": "bytes " + a + "-" + b + "/" + all.length, "Content-Length": String(b - a + 1) } }));
}
window.__installFetch(function (url, opts) {
  if (url.indexOf("/api/album/file?") > -1) { window.__files.push(url); return pdfAnswer(opts); }
  if (url.indexOf("/api/album/files") > -1) return window.__json({ items: url.indexOf("Hounds") > -1 ? window.__items : [] });
  if (url.indexOf("/api/album/versions") > -1) return window.__json({ status: "ok", complete: true, versions: [] });
  if (url.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (url.indexOf("/api/album/extras") > -1) return window.__json({ album: {} });
  if (url.indexOf("/api/album/credits") > -1) return window.__json({ credits: [], status: "ok" });
  if (url.indexOf("/api/album/track-times") > -1) return window.__json({ status: "none", tracks: [] });
  if (url.indexOf("/api/album/more") > -1) return window.__json({ artist: "Kate Bush", by: [], appears: [] });
  if (url.indexOf("/api/lastfm/") > -1) return window.__json({ enabled: false });
  if (url.indexOf("/api/album") > -1) return window.__json(Object.assign(${JSON.stringify(ALBUM)}, { actions: [{ kind: "play_now", title: "Play Now" }],
    tracks: [{ title: "Running Up That Hill", subtitle: "Kate Bush" }, { title: "Cloudbusting", subtitle: "Kate Bush" }] }));
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/queue") > -1) return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1) return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1) return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [${JSON.stringify(ALBUM)}], total: 1, filtered: false });
  return undefined;
});`;

const LOOK = `
  var st = document.createElement("style"); st.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
  document.head.appendChild(st);
  function $(s) { return document.querySelector(s); }
  function seen(e) { if (!e) return false; var q = e.getBoundingClientRect(); return q.width > 0 && q.height > 0 && getComputedStyle(e).visibility !== "hidden"; }
  function words(e) { return e ? (e.textContent || "").replace(/\\s+/g, " ").trim() : null; }
  function key(k) { document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }
  async function until(f, n) { for (var i = 0; i < (n || 2500) && !f(); i++) await window.__sleep(10); return !!f(); }
  async function drag(dx) {
    var w = $(".bv-wrap"), x0 = innerWidth / 2, y = innerHeight / 2;
    function ev(type, x) { w.dispatchEvent(new PointerEvent(type, { pointerId: 9, isPrimary: true, clientX: x, clientY: y, bubbles: true })); }
    ev("pointerdown", x0); ev("pointermove", x0 + dx / 2); await window.__sleep(30); ev("pointermove", x0 + dx); ev("pointerup", x0 + dx);
    await window.__sleep(60);
  }
  // Each page's slide: whether it is drawn, the colour at its middle, and its size on screen.
  function pages() { return Array.prototype.map.call(document.querySelectorAll(".bv-slide"), function (s) {
    var c = s.querySelector("canvas"); if (!c) return null;
    var d = c.getContext("2d").getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data, q = c.getBoundingClientRect();
    return { rgb: [d[0], d[1], d[2]], w: Math.round(q.width), h: Math.round(q.height), px: [c.width, c.height] }; }); }
  function bv() { var w = $(".bv-wrap"); if (!w) return null;
    var m = $(".bv-msg");
    return { role: w.getAttribute("role"), modal: w.getAttribute("aria-modal"), label: w.getAttribute("aria-label"), count: words($(".bv-count")),
      msg: m && seen(m) ? words(m) : null, focus: document.activeElement && document.activeElement.className, back: $(".bv-close").getAttribute("aria-label") }; }
  async function open(album) { window.__openAlbum(album, { source: "search" }); await window.__sleep(1800); }
  function tile(k) { return document.querySelectorAll("#album-extra .extra-tile")[k]; }
  await window.__sleep(600);
`;

module.exports = { ZONE, ALBUM, ITEMS, STUB, LOOK };
