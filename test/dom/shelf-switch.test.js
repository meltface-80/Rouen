"use strict";
// ---------------------------------------------------------------------------
// The Shelf's switch (dev/design/shelf-switch.md, 2.0.9-t5): on Settings → Wall Display & Shelf. Off, the side menu's
// Shelf entry, the bottom bar's Shelf button and the wall display's Shelf › go; on again from Settings, they are back.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const STUB = `
window.__shelf = false; window.__posts = [];
window.__installFetch(function (u, o) {
  if (u.indexOf("/api/settings/display") > -1) {
    if (o && o.method === "POST") {
      var b = JSON.parse(o.body); window.__posts.push(b);
      if (window.__refuse) return window.__json({ error: "no" }, 500);
      if (typeof b.shelf === "boolean") window.__shelf = b.shelf;
    }
    return window.__json({ enabled: true, seconds: 10, shelf: window.__shelf });
  }
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  return undefined;
});`;

const DRIVER = `
  await window.__sleep(900);
  var gone = function (id) { var el = document.getElementById(id); return !el || getComputedStyle(el).display === "none"; };
  var look = function () { return { marked: document.documentElement.classList.contains("no-shelf"),
    menu: gone("menu-item-shelf"), bar: gone("tnav-shelf"), wallMenu: gone("menu-item-display"),
    toggle: (document.getElementById("shelf-toggle") || {}).checked }; };
  T("off", look());
  var pane = document.querySelector('.settings-pane[data-pane="display"]');
  T("page", { nav: document.querySelector('.settings-nav-item[data-pane="display"] .settings-nav-title').textContent,
    h2: pane.querySelector("h2").textContent, desc: pane.querySelector(".settings-pane-desc").textContent,
    last: pane.lastElementChild.id, title: pane.querySelector("#shelf-block .settings-block-title").textContent });
  window.__refuse = true;
  document.getElementById("shelf-toggle").click();
  await window.__sleep(500);
  T("refused", look());
  window.__refuse = false;
  document.getElementById("shelf-toggle").click();
  await window.__sleep(500);
  T("on", look());
  T("posts", window.__posts);
`;

test("the Shelf's switch: off takes Shelf from the menu and the bar; on again from Settings", { skip: !harness.available }, async (t) => {
  const r = harness.renderPage({ name: "shelf-switch", windowSize: "390x844", budgetMs: 30000, stub: STUB, driver: DRIVER });
  harness.assertNoPageError(assert, r);
  await t.test("THE one (the owner): off, no Shelf in the side menu or the bottom bar", () => {
    assert.equal(r.off.marked, true);
    assert.equal(r.off.menu, true, "the side menu still offers Shelf");
    assert.equal(r.off.bar, true, "the bottom bar still offers Shelf");
    assert.equal(r.off.toggle, false);
  });
  await t.test("Settings' entry and page are Wall Display & Shelf, the Shelf's block last", () => {
    assert.equal(r.page.nav, "Wall Display & Shelf");
    assert.equal(r.page.h2, "Wall Display & Shelf");
    assert.equal(r.page.desc, "Always-on screen, screensaver & the Shelf");
    assert.equal(r.page.last, "shelf-block");
    assert.equal(r.page.title, "Shelf");
  });
  await t.test("a refused save leaves it off, and the switch says so", () => {
    assert.deepEqual([r.refused.marked, r.refused.toggle], [true, false]);
  });
  await t.test("switched on: back in the side menu and the bottom bar", () => {
    assert.deepEqual([r.on.marked, r.on.menu, r.on.bar, r.on.toggle], [false, false, false, true]);
    assert.deepEqual(r.posts, [{ shelf: true }, { shelf: true }]);
  });
});

const DISPLAY_STUB = (shelf) => `
window.__installFetch(function (u) {
  if (u.indexOf("/api/settings/display") > -1) return window.__json({ enabled: true, seconds: 20, shelf: ${shelf} });
  if (u.indexOf("/api/settings/waveform") > -1) return window.__json({ enabled: false });
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [] });
  if (u.indexOf("/api/display/content") > -1) return window.__json({});
  return undefined;
});`;

test("the wall display: Shelf › only while the Shelf is on", { skip: !harness.available }, async (t) => {
  for (const shelf of [false, true]) {
    const r = harness.renderPage({ name: "shelf-switch-display-" + shelf, windowSize: "1280x800", page: "display", budgetMs: 20000,
      stub: DISPLAY_STUB(shelf), driver: `await window.__sleep(900); T("shown", getComputedStyle(document.getElementById("to-shelf")).display !== "none");` });
    harness.assertNoPageError(assert, r);
    await t.test("Shelf " + (shelf ? "on" : "off"), () => assert.equal(r.shown, shelf));
  }
});

// An open Shelf switched off, here or on another device, goes to the remote at its next look at the settings.
const SHELF_STUB = `
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
window.cancelAnimationFrame = function (id) { clearTimeout(id); };
window.__went = [];
navigation.addEventListener("navigate", function (e) {
  window.__went.push({ url: e.destination.url, type: e.navigationType });
  if (e.cancelable) e.preventDefault();
});
window.__installFetch(function (u) {
  if (u.indexOf("/api/shelf/albums") > -1) return window.__json({ error: "Library still loading" }, 503);
  if (u.indexOf("/api/live") > -1) return window.__json({ rev: { library: "1", settings: "1" } });
  if (u.indexOf("/api/settings/display") > -1) return window.__json({ enabled: true, seconds: 10, shelf: window.__shelfOn === true });
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [] });
  return undefined;
});`;

test("an open Shelf: switched off, it goes to the remote; on, it stays", { skip: !harness.available }, async (t) => {
  for (const on of [false, true]) {
    const r = harness.renderPage({ name: "shelf-switch-open-" + on, page: "shelf", windowSize: "1440x900", budgetMs: 20000,
      stub: "window.__shelfOn = " + on + ";" + SHELF_STUB, driver: `await window.__sleep(1500); T("went", window.__went);` });
    harness.assertNoPageError(assert, r);
    await t.test(on ? "on: it stays" : "THE one: off, it went to the remote, and nowhere else", () => {
      if (on) assert.deepEqual(r.went, []);
      else {
        assert.equal(r.went.length, 1, "went: " + JSON.stringify(r.went));
        assert.match(r.went[0].url, /^file:\/\/\/$/);
      }
    });
  }
});
