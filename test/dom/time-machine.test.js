"use strict";
// ---------------------------------------------------------------------------
// Audio Time Machine on Home (dev/design/time-machine.md §3–4, 2.0.9-t1): the strip under the greeting is
// six small tiles, Random Album first, two rows of three, Album of the day at the right edge as tall as the
// tiles; a tile's tap opens its album in Random Album's sheet with the line saying why, or says there is none.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = {
  zone_id: "z1", display_name: "Lounge", state: "playing",
  settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Lounge", is_muted: false, volume: null }],
  now_playing: null,
};
const AOTD = { offset: 99, title: "Today", subtitle: "Tess", image_key: null };
const TILES = [
  { id: "otd", on: true, name: "On This Day", count: 3, line: "Released 11 December 1973" },
  { id: "turning", on: true, name: "Turning", label: "Turning 40", mark: 40, count: 2 },
  { id: "drift", on: true, name: "Time Drift", at: "1965-01-01" },
  { id: "ago", on: true, name: "A Year Ago", count: 0 },
  { id: "spin", on: true, name: "Spin a Year" },
];
const PICK = { offset: 4242, title: "Innervisions", subtitle: "Stevie Wonder", image_key: null };

const STUB = `
window.__plays = []; window.__asked = [];
try { localStorage.setItem("rra-zone", "z1"); } catch (e) { /* storage optional */ }
window.__installFetch(function (url, opts) {
  if (url.indexOf("/api/time-machine/pick") > -1) {
    window.__asked.push(url.split("tile=")[1]);
    if (url.indexOf("tile=otd") > -1) return window.__json({ tile: "otd", line: "Released 11 December 1973", album: ${JSON.stringify(PICK)} });
    return window.__json({ tile: "ago", album: null, said: "Nothing was played on 11 Dec in the years before" });
  }
  if (url.indexOf("/api/time-machine") > -1) return window.__json({ day: "2026-12-11", tiles: ${JSON.stringify(TILES)} });
  if (url.indexOf("/api/home/album-of-the-day") > -1) return window.__json({ album: ${JSON.stringify(AOTD)}, day: "2026-12-11" });
  if (url.indexOf("/api/play") > -1 && url.indexOf("/api/play-") === -1) {
    window.__plays.push(JSON.parse((opts && opts.body) || "{}"));
    return window.__json({ ok: true });
  }
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  return undefined;
});
`;

const DRIVER = `
  await window.__sleep(900);
  var said = [];
  var toast = window.__showToast;
  window.__showToast = function (t, k) { said.push(t); return toast ? toast(t, k) : undefined; };
  var strip = document.getElementById("home-today");
  var box = strip.querySelector(".tm-tiles");
  var tiles = box ? Array.prototype.slice.call(box.children) : [];
  T("names", tiles.map(function (b) { return (b.querySelector(".tm-name") || {}).textContent || ""; }));
  T("counts", tiles.map(function (b) { var c = b.querySelector(".tm-count"); return c ? c.textContent : null; }));
  // One source for every position: the boxes as the page lays them out now.
  var r = function (el) { var b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
  var aotd = strip.querySelector(".home-aotd");
  var cover = aotd ? aotd.querySelector(".album-art-wrap") : null;
  T("layout", {
    box: box ? r(box) : null, cover: cover ? r(cover) : null, strip: r(strip), vw: document.documentElement.clientWidth,
    tiles: tiles.map(r), aotdLast: !!aotd && strip.lastElementChild === aotd,
  });

  var ov = document.getElementById("random-pick-overlay");
  var tile = function (id) { return box.querySelector('[data-tile="' + id + '"]'); };
  tile("otd").click();
  await window.__sleep(400);
  T("otd", { shown: !ov.classList.contains("hidden"),
             title: document.getElementById("random-pick-title").textContent,
             line: document.getElementById("random-pick-line").textContent,
             lineShown: getComputedStyle(document.getElementById("random-pick-line")).display !== "none" });
  ov.querySelector('[data-kind="play_next"]').click();
  await window.__sleep(300);
  T("sent", { closed: ov.classList.contains("hidden"), body: window.__plays[0] || null });

  tile("ago").click();
  await window.__sleep(400);
  T("ago", { shown: !ov.classList.contains("hidden"), said: said.slice() });

  // Random Album afterwards: its sheet has no line from the tile before.
  document.getElementById("home-unheard-tile").click();
  await window.__sleep(2700);
  T("random", { shown: !ov.classList.contains("hidden"),
                lineShown: getComputedStyle(document.getElementById("random-pick-line")).display !== "none" });
  T("asked", window.__asked);
`;

const RANDOM_STUB = STUB.replace("window.__installFetch(function (url, opts) {",
  `window.__installFetch(function (url, opts) {
  if (url.indexOf("/api/pick-unheard") > -1) return window.__json({ album: { offset: 7, title: "Mezzanine", subtitle: "Massive Attack", image_key: null } });`);

test("Audio Time Machine: six tiles beside Album of the day; a tap offers the album and says why", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ name: "time-machine", stub: RANDOM_STUB, driver: DRIVER, windowSize: "390x844", budgetMs: 30000 });
  harness.assertNoPageError(assert, r);

  await t.test("THE one (the owner): Random Album, then the five in their order, each counted where it has some", () => {
    assert.deepEqual(r.names, ["Random Album", "On This Day", "Turning 40", "Time Drift", "A Year Ago", "Spin a Year"]);
    assert.deepEqual(r.counts, [null, "3", "2", null, null, null], "A Year Ago's 0 is not shown, nor a count on the others");
  });

  await t.test("on a phone: the tiles in two rows of three at the left, Album of the day at the right as tall as them", () => {
    const L = r.layout;
    assert.ok(L.box && L.cover, "no tiles' box or no Album of the day");
    assert.equal(L.aotdLast, true);
    assert.ok(L.box.r <= L.cover.l, "the tiles run under Album of the day: " + JSON.stringify([L.box, L.cover]));
    assert.ok(L.cover.r <= L.vw && L.strip.r <= L.vw + 1, "the strip runs off the screen");
    assert.ok(Math.abs(L.box.t - L.cover.t) <= 1 && Math.abs(L.box.b - L.cover.b) <= 1,
      "the two rows are not the cover's height: " + JSON.stringify([L.box, L.cover]));
    const rows = [...new Set(L.tiles.map(x => Math.round(x.t)))];
    assert.equal(rows.length, 2, "rows: " + rows);
    assert.deepEqual(L.tiles.map(x => Math.round(x.t)), [rows[0], rows[0], rows[0], rows[1], rows[1], rows[1]]);
    for (const x of L.tiles) assert.ok(x.r - x.l >= 50, "a tile too narrow to read: " + (x.r - x.l));
  });

  await t.test("a tile's album in Random Album's sheet, with its line; Play next sends it", () => {
    assert.deepEqual(r.otd, { shown: true, title: "Innervisions", line: "Released 11 December 1973", lineShown: true });
    assert.equal(r.sent.closed, true);
    assert.deepEqual([r.sent.body.offset, r.sent.body.title, r.sent.body.kind, r.sent.body.zone_or_output_id],
      [4242, "Innervisions", "play_next", "z1"]);
  });

  await t.test("nothing to choose: the server's words, and no sheet", () => {
    assert.equal(r.ago.shown, false);
    assert.ok(r.ago.said.includes("Nothing was played on 11 Dec in the years before"), JSON.stringify(r.ago.said));
    assert.deepEqual(r.asked, ["otd", "ago"]);
  });

  await t.test("Random Album's own sheet shows no line", () => {
    assert.deepEqual(r.random, { shown: true, lineShown: false });
  });
});
