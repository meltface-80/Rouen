"use strict";
// ---------------------------------------------------------------------------
// #134 (2.1.2; the owner's log of 2026-12-16 22:18 and 22:22, no extension): an album page said "Not paired with a
// Roon Core yet" with no tracks while native mode couldn't read it yet (a library read holding the turn, the connection
// being checked). /api/album now says "not yet" as a 503 with `pending` (lib/album-page.js, lib/routes/album.js), and
// the page stays on Loading… and asks again every 4 seconds, four times in all, while the album is open
// (public/album-ask.js); then it says the server's words. Broken on purpose once (no asking again) and failed.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const CHECKING = "The connection to your server is being checked.";
const STUB = `
window.__asks = {};
window.__installFetch(function (url) {
  if (url.indexOf("/api/album?") > -1) {
    var t = new URLSearchParams(url.split("?")[1]).get("title"), n = window.__asks[t] = (window.__asks[t] || 0) + 1;
    if ((t === "Arrives" && n < 3) || t === "Never" || t === "Closed") return window.__json({ error: ${JSON.stringify(CHECKING)}, pending: true }, 503);
    if (t === "Broken") return window.__json({ error: "Your server refused the album." }, 500);
    if (t === "Busy") return window.__json({ error: "A proxy's 503." }, 503);
    if (t === "Odd") return window.__json({ error: "Not a 503.", pending: true }, 500);
    return window.__json({ album: { title: t, subtitle: "Artist" }, tracks: [{ title: "One", subtitle: "Artist" }, { title: "Two", subtitle: "Artist" }],
      actions: [{ kind: "play_now", title: "Play Now" }], offset: 0 });
  }
  if (url.indexOf("/api/album-extras") > -1 || url.indexOf("/api/album/") > -1) return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [], total: 0, filtered: false });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [{ zone_id: "z1", display_name: "Zone", state: "stopped", outputs: [] }] });
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: null });
  if (url.indexOf("/api/queue") > -1) return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1) return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1) return window.__json({});
  return undefined;
});
`;

const DRIVER = `
  function err() { var e = document.querySelector("#modal-actions .modal-error"); return e ? e.textContent : null; }
  function rows() { return document.querySelectorAll("#modal-tracks li.t-row").length; }
  function open(t) { window.__openAlbum({ offset: 0, title: t, subtitle: "Artist", image_key: "k" }, { source: "search" }); }
  await window.__sleep(400);
  open("Arrives"); await window.__sleep(1200);
  T("waiting", { error: err(), rows: rows(), loading: !!document.querySelector("#modal-actions .modal-loading") });
  await window.__sleep(8000);
  T("arrived", { error: err(), rows: rows(), asked: window.__asks.Arrives });
  open("Never"); await window.__sleep(13500);
  T("never", { error: err(), rows: rows(), asked: window.__asks.Never });
  open("Closed"); await window.__sleep(1000);
  document.getElementById("modal-close-btn").click(); await window.__sleep(9000);
  T("closed", { asked: window.__asks.Closed });
  open("Broken"); await window.__sleep(900);
  T("broken", { error: err(), asked: window.__asks.Broken });
  open("Busy"); await window.__sleep(4900);
  var busy = [window.__asks.Busy, err()];
  open("Odd"); await window.__sleep(4900);
  T("others", busy.concat([window.__asks.Odd, err()]));
`;

test("#134: an album page your server can't give yet says so and asks again, never 'Not paired'", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: DRIVER, name: "album-not-yet", windowSize: "390x844", budgetMs: 90000 });
  harness.assertNoPageError(assert, r);

  await t.test("THE one: Loading… while not yet, then its tracks once it comes", () => {
    assert.deepEqual(r.waiting, { error: null, rows: 0, loading: true }, "not yet: still loading, no error");
    assert.deepEqual(r.arrived, { error: null, rows: 2, asked: 3 }, "asked again twice, then its page");
  });
  await t.test("never ready: asked four times in all, then the server's own words", () => {
    assert.deepEqual(r.never, { error: CHECKING, rows: 0, asked: 4 });
  });
  await t.test("closed while waiting: nothing more asked", () => {
    assert.equal(r.closed.asked, 1);
  });
  await t.test("any other error: said at once, never asked again", () => {
    assert.deepEqual(r.broken, { error: "Your server refused the album.", asked: 1 });
    assert.deepEqual(r.others, [1, "A proxy's 503.", 1, "Not a 503."], "a 503 that isn't Rouen's not yet, and a pending that isn't a 503");
  });
});
