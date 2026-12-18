"use strict";
// ---------------------------------------------------------------------------
// The box set's page as the shipping app draws it, for test/dom/album-discs.test.js (its Discs and each disc's page)
// and test/dom/album-disc-lines.test.js (its own list split by disc): the box is /api/album's answer as the server
// sends it in native mode (`box`, each track's `disc`), its files as /api/album/files lists them, and the helpers the
// drivers share. Moved out of album-discs.test.js unchanged in 2.1.2, but for the hooks the lines' test sets:
// window.__tracks (the box's tracks, [title, disc] each), window.__secs(i) (a track's length), window.__boxFiles (the
// box's own files and its discs' covers), window.__boxStatus (their answer's HTTP status: a 503 while set),
// window.__discBox (the box's discs, each { n, title }) and window.__zone (the zone as Roon tells it, for what it plays);
// and window.__extras (each /api/album/extras asked) with window.__reviews (its review by the disc asked, "" for none, 2.1.2-t17).
// ---------------------------------------------------------------------------

const ZONE = { zone_id: "z1", display_name: "Living Room", state: "stopped", settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }], now_playing: null };
const BOX = { offset: 2, title: "Box of Fire", subtitle: "Aerosmith", image_key: "kb" };
const PLAIN = { offset: 9, title: "Two Sides", subtitle: "Someone", image_key: "kp" };
// The box's tracks in its order, each with its disc (an index into its discs, from 1), and their lengths (300s up).
const TRACKS = [["Make It", 1], ["Somebody", 1], ["Dream On", 1], ["Same Old Song and Dance", 2], ["Lord of the Thighs", 2],
  ["Toys in the Attic", 3], ["Dream On", 3]];
const DISCS = { discs: ["Disc 1: Aerosmith", "Disc 2: Get Your Wings", "Disc 3"],
  box: [{ n: 1, title: "Aerosmith" }, { n: 2, title: "Get Your Wings" }, { n: 3, title: null }] };
// Its files as /api/album/files lists them: the box's own (box=1, with each disc's cover), a disc's (disc=N, its cover).
const FILES = {
  all: { items: [{ id: "b1", name: "Box Covers/front.jpg", kind: "image" }, { id: "c1", name: "CD1/Scans/front.jpg", kind: "image" }] },
  // Disc 2's cover a picture its thumbnail can't be made of (a .heic): the box's cover from Roon stays.
  box: { items: [{ id: "b1", name: "Box Covers/front.jpg", kind: "image" }], discs: { 1: "c1", 2: "c2bad", 3: "c3" } },
  1: { items: [{ id: "c1", name: "Scans/front.jpg", kind: "image" }], cover: "c1" },
  2: { items: [], cover: null },
  3: { items: [{ id: "c3", name: "folder.tif", kind: "image", show: "jpeg" }], cover: "c3" },
};
const ACTIONS = ["play_now", "play_next", "queue", "shuffle", "radio"].map((kind) => ({ kind, title: kind }));

const STUB = `
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
try { localStorage.setItem("rra-zone", "z1"); } catch (e) {}
// The Android app, so Download to this phone is offered where it may be (album-actions.js).
window.RouenPhone = { settings: function () { return JSON.stringify({ network: "home", places: [] }); }, albums: function () { return "[]"; },
  album: function () { return '{"state":"none"}'; }, albumState: function () { return '{"state":"none"}'; },
  albumDownload: function () { return "{}"; }, albumRemove: function () { return "{}"; },
  localState: function () { return JSON.stringify({ state: "stopped" }); }, localQueue: function () { return "[]"; } };
// A picture preloaded loads at once (the page is a file: no server answers /api/album/file).
// One that cannot be shown (c2bad) fails.
window.Image = function () { var o = {}; Object.defineProperty(o, "src", { set: function (v) { o._src = v; setTimeout(function () {
  if (/c2bad/.test(v)) { if (o.onerror) o.onerror(); } else if (o.onload) o.onload(); }, 0); },
  get: function () { return o._src; } }); return o; };
window.__played = []; window.__files = []; window.__albums = []; window.__hold = false; window.__credits = []; window.__hearted = []; window.__nobox = false;
var FILES = ${JSON.stringify(FILES)}, TRACKS = ${JSON.stringify(TRACKS)}, DISCS = ${JSON.stringify(DISCS)};
window.__installFetch(function (url, opts) {
  if (url.indexOf("/api/phone/album") > -1) return window.__json({ title: "Box of Fire", artist: "Aerosmith", tracks: [{ n: 1 }] });
  if (url.indexOf("/api/album/files") > -1) { window.__files.push(url);
    var q = new URLSearchParams(url.split("?")[1]);
    if (q.get("box") === "1") return window.__json(window.__boxFiles || FILES.box, window.__boxStatus || 200);
    if (q.get("disc") && window.__discReading) return window.__json({ items: [], reading: window.__discReading });
    return window.__json(q.get("disc") ? FILES[q.get("disc")] : FILES.all); }
  if (url.indexOf("/api/play-track") > -1 || url.indexOf("/api/play") > -1) {
    window.__played.push({ url: url.split("?")[0], body: JSON.parse(opts.body) }); return window.__json({ ok: true }); }
  if (url.indexOf("/api/album/versions") > -1) return window.__json({ status: "ok", complete: true, versions: [] });
  if (url.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (url.indexOf("/api/album/extras") > -1) { window.__extras = (window.__extras || []).concat([url]);
    var asked = new URLSearchParams(url.split("?")[1]).get("disc") || "";
    return window.__json({ album: window.__reviews ? { description: window.__reviews[asked] || null, description_source: "TiVo" } : {} }); }
  if (url.indexOf("/api/hearts/tracks") > -1) { window.__hearted.push(JSON.parse(opts.body)); return window.__json({ ok: true }); }
  if (url.indexOf("/api/album/credits") > -1) { window.__credits.push(url); return window.__json({ credits: [{ name: "Steven Tyler", parts: ["Vocals"] }], status: "ok" }); }
  if (url.indexOf("/api/album/track-times") > -1) return window.__json({ status: "ok",
    tracks: (window.__tracks || TRACKS).map(function (t, i) { return { title: t[0], seconds: (window.__secs || function (k) { return 300 + k * 60; })(i) }; }) });
  if (url.indexOf("/api/album/more") > -1) return window.__json({ artist: "Aerosmith", by: [], appears: [] });
  if (url.indexOf("/api/hearts/album") > -1) { window.__hearts = (window.__hearts || []).concat([url]);
    return window.__json({ available: true, favorite: false, tracks: true }); }
  if (url.indexOf("/api/lastfm/") > -1) return window.__json({ enabled: false });
  if (url.indexOf("/api/album") > -1) {
    window.__albums.push(url);
    var plain = url.indexOf("offset=9") > -1;
    var answer = plain ? Object.assign(${JSON.stringify(PLAIN)}, { actions: ${JSON.stringify(ACTIONS)}, discs: ["Disc 1", "Disc 2"], box: [{ n: 1, title: null }, { n: 2, title: null }],
        tracks: [{ title: "Side A", subtitle: "Someone", disc: 1 }, { title: "Side B", subtitle: "Someone", disc: 2 }] })
      : window.__nobox ? Object.assign(${JSON.stringify(BOX)}, { actions: ${JSON.stringify(ACTIONS)}, discs: null,
        tracks: TRACKS.map(function (t) { return { title: t[0], subtitle: "Aerosmith" }; }) })
      : Object.assign(${JSON.stringify(BOX)}, { actions: ${JSON.stringify(ACTIONS)}, discs: DISCS.discs, box: window.__discBox || DISCS.box,
        tracks: (window.__tracks || TRACKS).map(function (t) { return { title: t[0], subtitle: "Aerosmith", disc: t[1] }; }) });
    if (window.__hold) return new Promise(function (res) { window.__go = function () { res(window.__json(answer)); }; });
    return window.__json(answer);
  }
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: window.__zone || ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [window.__zone || ${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/queue") > -1) return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1) return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1) return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [${JSON.stringify(BOX)}], total: 1, filtered: false });
  return undefined;
});`;

const LOOK = `
  var st = document.createElement("style"); st.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
  document.head.appendChild(st);
  function $(s) { return document.querySelector(s); }
  function all(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }
  function seen(e) { if (!e) return false; var q = e.getBoundingClientRect(); return q.width > 0 && q.height > 0 && getComputedStyle(e).visibility !== "hidden"; }
  function words(e) { return e ? (e.textContent || "").replace(/\\s+/g, " ").trim() : null; }
  function q(u) { var p = new URLSearchParams(String(u || "").split("?")[1] || ""); p.delete("title"); p.delete("artist"); return p.toString(); }
  function rows() { return all("#album-discs .disc-row").map(function (r) {
    return [words(r.querySelector(".disc-name")), words(r.querySelector(".disc-line")), r.querySelector(".disc-mark") ? words(r.querySelector(".disc-mark")) : null,
      r.tagName, seen(r), (r.querySelector(".disc-cover").getAttribute("src") || "").split("?")[0], q(r.querySelector(".disc-cover").getAttribute("src"))]; }); }
  function dtab() { var b = $('#album-tabs [data-tab="discs"]'); return b ? { seen: seen(b), selected: b.getAttribute("aria-selected") } : null; }
  function tab(n) { var b = $('#album-tabs [data-tab="' + n + '"]'); if (b && seen(b)) b.click(); }
  function tracks() { return all("#modal-tracks li.t-row").map(function (li) { return [words(li.querySelector(".t-title")), words(li.querySelector(".t-len"))]; }); }
  // The disc's line: the artist line's last, drawn by its ::after (album-discs.css).
  function line() { var a = getComputedStyle($("#modal-subtitle"), "::after"); return a.display === "block" && a.content !== "none" ? JSON.parse(a.content) : null; }
  function page() { return { title: words($("#modal-title")), sub: words($("#modal-subtitle")), line: line(), open: !$("#album-modal").classList.contains("hidden") }; }
  function extra() { return all("#album-extra .extra-tile").map(function (x) { return words(x.querySelector(".extra-name")); }); }
  function menu() { $("#modal-actions .overflow-btn:not(.heart-btn)").click(); var m = all("#modal-actions .sel-menu-item").filter(seen).map(words); document.body.click(); return m; }
  function played(n) { return window.__played.slice(-n).map(function (p) { return [p.url, p.body.offset, p.body.track === undefined ? null : p.body.track,
    p.body.title, p.body.kind, p.body.album_title || null]; }); }
  async function open(album) { window.__openAlbum(album, { source: "search" }); await window.__sleep(1800); }
  async function disc(i) { tab("discs"); await window.__sleep(150); all("#album-discs .disc-row")[i].click(); await window.__sleep(1500); }
  async function back() { $("#modal-close-btn").click(); await window.__sleep(1500); }
  await window.__sleep(600);
`;

module.exports = { ZONE, BOX, PLAIN, TRACKS, DISCS, FILES, ACTIONS, STUB, LOOK };
