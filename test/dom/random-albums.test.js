"use strict";
// ---------------------------------------------------------------------------
// Random albums (the owner, 2026-12-13): "When I tap on the random album title and open to the grid screen it changes
// order from what I saw on the home screen, when I return to the home screen again it has changed. The carousel must
// open to the same grid screen, it must not change going back to the home screen. It only changes if I manually
// refresh using the existing button, or once every 24 hours at 00:00."
//
// The row and the wall each drew their own (the wall a new seed on every open), and the row drew again on a visit
// five minutes on. Now both read the one daily draw (public/random-draw.js).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");
const { stub, HELPERS } = require("./live-stub");

test("Random albums: its title opens the same draw, Back shows it again; Refresh and midnight draw anew, for both", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({
    name: "random-one-draw", windowSize: "390x844", stub: stub(), budgetMs: 120000,
    driver: `
      ${HELPERS}
      const seedOf = (a) => a.split(":")[1];
      await window.__sleep(900);
      var home = window.__asks.random.slice();
      T("home", home);
      document.getElementById("home-random-title").click();
      await window.__sleep(900);
      var wall = window.__asks.random.slice(home.length);
      T("wall", wall);
      T("wall_shown", !document.getElementById("album-grid").classList.contains("hidden"));
      document.getElementById("topbar-back").click();
      await window.__sleep(900);
      T("back", window.__asks.random.slice(home.length + wall.length));
      T("back_home", homeShown());
      // Refresh on the wall: a new draw, and Home's row is that draw.
      document.getElementById("home-random-title").click();
      await window.__sleep(900);
      var before = window.__asks.random.length;
      document.getElementById("topbar-refresh").click();
      await window.__sleep(900);
      var refreshed = window.__asks.random.slice(before);
      T("refreshed", refreshed);
      document.getElementById("topbar-back").click();
      await window.__sleep(900);
      var afterRefresh = window.__asks.random.slice(before + refreshed.length);
      T("after_refresh", afterRefresh);
      // Midnight: the next day, a visit to Home draws anew.
      var realNow = Date.now.bind(Date), tomorrow = new Date(realNow());
      tomorrow.setHours(24, 0, 5, 0);
      var skew = tomorrow.getTime() - realNow();
      Date.now = function () { return realNow() + skew; };
      document.getElementById("home-library-title").click();
      await window.__sleep(600);
      var n = window.__asks.random.length;
      document.getElementById("topbar-back").click();
      await window.__sleep(1200);
      T("next_day", window.__asks.random.slice(n));
      T("kept", (function () { try { return JSON.parse(localStorage.getItem("rra-random-draw")); } catch (e) { return null; } })());
    `,
  });
  harness.assertNoPageError(assert, r);
  const seed = (a) => a.split(":")[1];
  await t.test("THE one: the wall its title opens is the row's draw (the same seed, so the row is the wall's head)", () => {
    assert.equal(r.home.length, 1);
    assert.equal(r.wall_shown, true);
    assert.equal(r.wall.length, 1, "the wall asked " + JSON.stringify(r.wall));
    assert.equal(seed(r.wall[0]), seed(r.home[0]), "the wall drew its own albums, not the row's");
  });
  await t.test("Back to Home shows the same row: nothing drawn", () => {
    assert.equal(r.back_home, true);
    assert.ok(r.back.every((a) => seed(a) === seed(r.home[0])), "Back drew the row again: " + JSON.stringify(r.back));
  });
  await t.test("Refresh draws anew, and Home's row follows it", () => {
    assert.equal(r.refreshed.length, 1);
    assert.notEqual(seed(r.refreshed[0]), seed(r.home[0]), "Refresh kept the old draw");
    assert.deepEqual(r.after_refresh.map(seed), [seed(r.refreshed[0])], "Home's row isn't the refreshed draw");
  });
  await t.test("midnight draws anew, and the draw is kept on the device for a reopen", () => {
    assert.equal(r.next_day.length, 1, "the next day's visit drew nothing: " + JSON.stringify(r.next_day));
    assert.notEqual(seed(r.next_day[0]), seed(r.refreshed[0]));
    assert.equal(String(r.kept && r.kept.seed), seed(r.next_day[0]));
  });
});
