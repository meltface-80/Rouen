"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t31 (the owner, 2026-12-15: "Rouen doesn't need a database, Roon is the database"): the app's start
// (public/app-start.js, dev/design/native-remote.md §19.27). It never gives up asking for the server: every 2 s for a
// minute, then every 10 s, saying so; a server that answers later opens the app without a reload. Once open, a Home row
// whose list is still being read says so, not "Waiting for Roon Core".
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const READING = JSON.stringify({ error: "Reading your library from your Roon server…" });

const STUB = `
window.__paired = false;
window.__installFetch(function (url) {
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: window.__paired, via: window.__paired ? "server" : null, reading: window.__paired });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [] });
  if (url.indexOf("/api/random-albums") > -1 || url.indexOf("/api/library/albums") > -1 || url.indexOf("/api/filters/genres") > -1 ||
      url.indexOf("/api/home/genre-groups") > -1) return window.__json(${READING}, 503);
  return undefined;
});`;

const DRIVER = `
  var banner = document.getElementById("status-banner");
  var seen = function () { return banner.classList.contains("hidden") ? null : [banner.textContent, banner.classList.contains("error")]; };
  var row = function (id) { var e = document.querySelector("#" + id + " .home-carousel-empty"); return e ? e.textContent : null; };
  await window.__sleep(5000);
  T("first", seen());
  await window.__sleep(60000);
  T("minute", seen());
  var at = window.__callsMatching("/api/status");
  T("asksInAMinute", at);
  T("zonesBefore", window.__callsMatching("/api/zones"));
  await window.__sleep(30000);
  T("asksIn30sAfter", window.__callsMatching("/api/status") - at);
  window.__paired = true;
  await window.__sleep(12000);
  T("opened", seen());
  T("zonesAfter", window.__callsMatching("/api/zones") > 0);
  T("home", !document.getElementById("home-view").classList.contains("hidden"));
  T("rows", [row("home-random"), row("home-library"), row("home-genres")]);
  document.getElementById("menu-toggle").click();
  await window.__sleep(500);
  T("rescan", document.getElementById("rescan-sub").textContent);
`;

// A genre wall left open, restored at the start while the library is read: the draw the server couldn't answer is
// drawn again once the library is read (its revision moves), the banner gone.
const WALL_STUB = `
try { localStorage.setItem("rra-filter", JSON.stringify({ type: "genre", value: "Jazz" })); } catch (e) { /* storage optional */ }
window.__libRev = "1"; window.__plays = "0"; window.__read = false;
window.__installFetch(function (url) {
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true, via: "server", reading: !window.__read });
  if (url.indexOf("/api/live") > -1) return window.__json({ rev: { library: window.__libRev, snapshot: window.__libRev, plays: window.__plays } });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [] });
  if (url.indexOf("/api/random-albums") > -1) {
    if (!window.__read) return window.__json(${READING}, 503);
    return window.__json({ albums: [{ offset: 1, title: "Kind of Blue", subtitle: "Miles Davis", image_key: null }], total: 1, filtered: true });
  }
  return undefined;
});`;

const WALL = `
  var banner = document.getElementById("status-banner");
  var seen = function () { return banner.classList.contains("hidden") ? null : banner.textContent; };
  var tiles = function () { return document.querySelectorAll("#album-grid .album:not(.skeleton)").length; };
  await window.__sleep(4000);
  T("waiting", [seen(), tiles(), window.__callsMatching("/api/random-albums")]);
  await window.__sleep(6000);
  var before = window.__callsMatching("/api/random-albums");
  window.__plays = "1";
  await window.__sleep(6000);
  T("notAgain", [before, window.__callsMatching("/api/random-albums")]);
  window.__read = true; window.__libRev = "2";
  await window.__sleep(8000);
  T("drawn", [seen(), tiles()]);
`;

// The wall left for another screen before the library is read: nothing is drawn over that screen.
const LEFT = `
  await window.__sleep(4000);
  window.__showPlaylists();
  await window.__sleep(2000);
  var before = window.__callsMatching("/api/random-albums");
  window.__read = true; window.__libRev = "2";
  await window.__sleep(8000);
  T("left", [before, window.__callsMatching("/api/random-albums")]);
`;

// No server behind the 503: a row says the server's own words, not that the library is being read.
const OTHER_STUB = `
window.__installFetch(function (url) {
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true, via: "extension", reading: false });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [] });
  if (url.indexOf("/api/random-albums") > -1 || url.indexOf("/api/library/albums") > -1 || url.indexOf("/api/filters/genres") > -1 ||
      url.indexOf("/api/home/genre-groups") > -1) return window.__json({ error: "Not paired with Roon Core yet" }, 503);
  return undefined;
});`;

const OTHER = `
  await window.__sleep(4000);
  var row = function (id) { var e = document.querySelector("#" + id + " .home-carousel-empty"); return e ? e.textContent : null; };
  T("rows", [row("home-random"), row("home-library"), row("home-genres")]);
`;

test("the app's start never gives up, and opens when the server answers (§19.27)", async (t) => {
  const r = harness.renderPage({ name: "app-start", windowSize: "390x844", stub: STUB, driver: DRIVER, budgetMs: 140000 });
  harness.assertNoPageError(assert, r);
  await t.test("the first minute: looking, every 2 s", () => {
    assert.deepEqual(r.first, ["Looking for your Roon server…", false]);
    assert.ok(r.asksInAMinute >= 30 && r.asksInAMinute <= 34, "about thirty asks in the first minute: " + r.asksInAMinute);
    assert.equal(r.zonesBefore, 0, "nothing of the server asked before it answers");
  });
  await t.test("THE one: after a minute it says so and keeps asking, every 10 s", () => {
    assert.deepEqual(r.minute, ["Rouen hasn’t reached your Roon server yet. It keeps trying — or enable Rouen in Roon → Settings → Extensions.", true]);
    assert.ok(r.asksIn30sAfter >= 2 && r.asksIn30sAfter <= 4, "every 10 s, not given up and not every 2 s: " + r.asksIn30sAfter);
  });
  await t.test("the server answering opens the app without a reload: the banner gone, the zones read, Home shown", () => {
    assert.equal(r.opened, null);
    assert.equal(r.zonesAfter, true);
    assert.equal(r.home, true);
  });
  await t.test("Home's rows say the library is being read, not 'Waiting for Roon Core'", () => {
    assert.deepEqual(r.rows, ["Reading your library…", "Reading your library…", "Reading your library…"]);
  });
  await t.test("the menu's Rescan line says so too, not an old count as if it were current", () => {
    assert.equal(r.rescan, "Reading your library from your Roon server…");
  });
});

test("a wall restored while the library is read is drawn once it is read (§19.27)", async (t) => {
  const r = harness.renderPage({ name: "app-start-wall", windowSize: "390x844", stub: WALL_STUB, driver: WALL, budgetMs: 40000 });
  harness.assertNoPageError(assert, r);
  await t.test("while it is read: the server's words over an empty wall", () => {
    assert.equal(r.waiting[0], "Reading your library from your Roon server…");
    assert.equal(r.waiting[1], 0);
    assert.ok(r.waiting[2] >= 1);
  });
  await t.test("not asked again until the library moves: something else moving (a play) is not it", () => {
    assert.ok(r.notAgain[0] - r.waiting[2] <= 1, "at most once more, when /api/live first answers: " + r.notAgain);
    assert.equal(r.notAgain[1], r.notAgain[0]);
  });
  await t.test("THE one: read, it is drawn, the banner gone", () => {
    assert.deepEqual(r.drawn, [null, 1]);
  });
});

test("a wall left for another screen is not drawn over it once the library is read", () => {
  const r = harness.renderPage({ name: "app-start-left", windowSize: "390x844", stub: WALL_STUB, driver: LEFT, budgetMs: 30000 });
  harness.assertNoPageError(assert, r);
  assert.ok(r.left[0] >= 1);
  assert.equal(r.left[1], r.left[0]);
});

test("a 503 that isn't the library being read: Home's rows say the server's own words", () => {
  const r = harness.renderPage({ name: "app-start-other", windowSize: "390x844", stub: OTHER_STUB, driver: OTHER, budgetMs: 20000 });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.rows, ["Not paired with Roon Core yet", "Not paired with Roon Core yet", "Not paired with Roon Core yet"]);
});
