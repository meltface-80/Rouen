"use strict";
// ---------------------------------------------------------------------------
// #678 (2.1.1-t19): the Shelf's switch showed off while the Shelf was on, in the Rouen app.
//
// A page brought back through its history (the Rouen app's WebView restores its page when Android has recreated the
// app; a browser's Back does the same) has its controls' saved states put back by Chromium, right after the page's
// load event: after Rouen has painted each switch from its own truth, with no change event and nothing painting it
// again. The Shelf's switch is painted as the page opens, so it showed whatever was saved when the page was left —
// off — while the Shelf itself, drawn by Rouen, was on. Toggling it on then off was the only way to set it.
//
// The page here runs in a frame, sent away and brought back through the frame's history, as the harness has one
// document only. The fetch stub keeps the server's Shelf on the top window, as a server outlives a page.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const STUB = `
var __top = window.top;
if (__top.__srv === undefined) __top.__srv = { shelf: false, posts: [] };
window.__installFetch(function (u, o) {
  if (u.indexOf("/api/settings/display") > -1) {
    if (o && o.method === "POST") { var b = JSON.parse(o.body); __top.__srv.posts.push(b); if (typeof b.shelf === "boolean") __top.__srv.shelf = b.shelf; }
    return window.__json({ enabled: true, seconds: 10, shelf: __top.__srv.shelf });
  }
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  return undefined;
});`;

const DRIVER = `
  if (window !== window.top) return;           // the app in the frame, driven from here
  var f = document.createElement("iframe");
  f.style.cssText = "position:fixed;left:0;top:0;width:390px;height:844px;border:0;z-index:99999";
  var loaded = function () { return new Promise(function (r) { f.addEventListener("load", function () { r(); }, { once: true }); }); };
  var l = loaded(); f.src = location.href.split("?")[0] + "?frame=1"; document.body.appendChild(f); await l;
  await window.__sleep(1200);
  var d = function () { return f.contentDocument; };
  var gone = function (id) { var el = d().getElementById(id); return !el || f.contentWindow.getComputedStyle(el).display === "none"; };
  var look = function () { var cb = d().getElementById("shelf-toggle");
    return { marked: d().documentElement.classList.contains("no-shelf"), menu: gone("menu-item-shelf"), toggle: cb ? cb.checked : null }; };
  T("left", look());
  l = loaded(); f.contentWindow.location.href = "about:blank"; await l; await window.__sleep(200);
  window.__srv.shelf = true;                    // switched on while the page was away (another device, another page)
  l = loaded(); f.contentWindow.history.back(); await l;
  await window.__sleep(1500);
  T("how", f.contentWindow.performance.getEntriesByType("navigation")[0].type);
  T("back", look());
  // Every control there was at load, opted out of the browser's restore; one with its own autocomplete keeps it.
  T("controls", [].map.call(d().querySelectorAll('input[type="checkbox"], input[type="radio"], input[type="range"], select'),
    function (x) { return x.getAttribute("autocomplete"); }).filter(function (a) { return a !== "off"; }));
  // And the switch still works: off, then on, each saved.
  d().getElementById("settings-toggle").click(); await window.__sleep(600);
  d().getElementById("shelf-toggle").click(); await window.__sleep(500);
  T("off", look());
  d().getElementById("shelf-toggle").click(); await window.__sleep(500);
  T("on", look());
  T("posts", window.__srv.posts);
`;

test("#678: a page brought back through its history shows the switches as Rouen has them", { skip: !harness.available }, async (t) => {
  const r = harness.renderPage({ name: "form-restore", windowSize: "390x844", budgetMs: 40000, stub: STUB, driver: DRIVER });
  harness.assertNoPageError(assert, r);
  await t.test("the page was left with the Shelf off, and came back through its history", () => {
    assert.deepEqual(r.left, { marked: true, menu: true, toggle: false });
    assert.equal(r.how, "back_forward");
  });
  await t.test("THE one (#678): the Shelf is on, and its switch says so", () => {
    assert.equal(r.back.marked, false, "the page did not take the server's Shelf");
    assert.equal(r.back.menu, false, "the side menu has no Shelf");
    assert.equal(r.back.toggle, true, "the switch shows off while the Shelf is on: the browser's restore won");
  });
  await t.test("no control there at load takes the browser's restored state", () => {
    assert.deepEqual(r.controls, []);
  });
  await t.test("the switch still saves: off, then on", () => {
    assert.deepEqual([r.off.marked, r.off.toggle, r.on.marked, r.on.toggle], [true, false, false, true]);
    assert.deepEqual(r.posts, [{ shelf: false }, { shelf: true }]);
  });
});
