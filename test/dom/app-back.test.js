"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t21 (the owner, 2026-12-12: "allow the Android app to use the Android back button to go back in the ui.
// Mandarin can"): public/app-back.js, window.RouenBack.back(), the page's answer to a press of the app's back button
// (dev/design/android-app.md §4.25). One press closes exactly one thing, the top one; "none" on Home with nothing open
// (the app goes to the back) and on the login screen.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = {
  zone_id: "z1", display_name: "Lounge", state: "stopped",
  settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Lounge", is_muted: false, volume: null }],
  now_playing: null,
};
const DETAIL = { title: "Kid A", subtitle: "Radiohead", image_key: null, actions: [{ kind: "play_now", title: "Play Now" }],
  tracks: [{ title: "Idioteque", subtitle: "Radiohead" }] };

const STUB = `
try { localStorage.setItem("rra-zone", "z1"); } catch (e) { /* storage optional */ }
window.__installFetch(function (url) {
  if (url.indexOf("/api/album?") > -1) return window.__json(${JSON.stringify(DETAIL)});
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/filters/labels") > -1) return window.__json({ labels: [{ name: "Barclay", display: "Barclay", albumCount: 3 }] });
  if (url.indexOf("/api/label-albums") > -1) return window.__json({ albums: [{ offset: 1, title: "Kid A", subtitle: "Radiohead", image_key: null }], logo_url: null });
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true });
  return undefined;
});`;

const DRIVER = `
  await window.__sleep(800);
  var $ = function (s) { return document.querySelector(s); };
  var on = function (s) { var e = $(s); return !!e && !e.classList.contains("hidden"); };
  // What is open, top to bottom, of the layers this test opens.
  var open = function () {
    var r = [];
    if (on("#confirm-overlay")) r.push("confirm");
    if (on("#menu-overlay")) r.push("menu");
    if ($(".lib-sheet-backdrop")) r.push("sheet");
    if (on("#settings-overlay")) r.push(on('#settings-overlay .settings-view[data-view="home"]') ? "settings" : "settings page");
    if (on("#pitchfork-overlay")) r.push("pitchfork");
    if (on("#mt-zone-popover")) r.push("zones");
    if (on("#share-overlay")) r.push("share");
    if (on("#album-modal")) r.push("album");
    if ($("#search-row.open")) r.push("search");
    if (on("#topbar-back")) r.push("screen");
    return r;
  };
  var press = async function () { var a = window.RouenBack.back(); await window.__sleep(400); return [a].concat(open()); };

  T("home", await press());

  // The side menu.
  $("#menu-toggle").click(); await window.__sleep(300);
  T("menu", [open(), await press()]);

  // The album view, with a sheet and then a confirmation over it: each press the top one only.
  window.__openAlbum({ offset: 2, title: "Kid A", subtitle: "Radiohead", image_key: null });
  await window.__sleep(700);
  window.RouenHost.openLibSheet("Sort", function (body) { body.textContent = "x"; });
  var answered = "pending";
  window.RouenMenus.confirmDialog("Sure?").then(function (v) { answered = v; });
  await window.__sleep(300);
  var stack = [open()];
  stack.push(await press());
  stack.push(answered);
  stack.push(await press());
  stack.push(await press());
  stack.push(await press());
  T("album", stack);

  // Settings, a level at a time.
  window.__openSettingsPane("system"); await window.__sleep(300);
  T("settings", [open(), await press(), await press()]);

  // A popover: the mini bar's zones.
  $("#mt-zone").click(); await window.__sleep(400);
  T("zones", [open(), await press()]);

  // The search, then a screen that isn't Home.
  $("#search-open").click(); await window.__sleep(300);
  T("search", [open(), await press()]);
  window.__showWall(); await window.__sleep(600);
  T("screen", [open(), await press(), await press()]);

  // A label's albums opened from the labels' list with its search open: the search, out of sight under the label's
  // albums, is not what the first press closes (the review): the press leaves the label's albums.
  $("#labels-toggle").click(); await window.__sleep(600);
  $("#labels-search-open").click(); await window.__sleep(200);
  var searching = !!$(".topbar.labels-searching");
  window.__showLabelAlbums("Barclay"); await window.__sleep(600);
  var onLabel = on("#labels-bar");
  var answer = window.RouenBack.back(); await window.__sleep(500);
  T("label", { searching: searching, onLabel: onLabel, answer: answer, stillOnLabel: on("#labels-bar") });
  while (window.RouenBack.back() === "closed") await window.__sleep(300);

  // Pitchfork, through its own history.
  $("#pitchfork-toggle").click(); await window.__sleep(400);
  T("pitchfork", [open(), await press()]);

  // The login screen: nothing under it.
  // Each layer that is in the page's markup, opened alone (as its own code opens it: its hidden class off): one press
  // closes it, answering "closed". [what, answer, still open after].
  var alone = [];
  // (Why these picks, Tune and the profile picker are built when first opened: the static test has their names.)
  ["#tm-preset-overlay", "#random-pick-overlay", "#label-unmerge-sheet",
   "#logo-url-sheet", "#filter-overlay", "#select-menu", "#mt-vol-popover", "#np-device-popover", "#np-vol-popover",
   "#share-overlay", "#label-merge-bar", "#album-action-bar"].forEach(function (sel) {
    var el = $(sel);
    if (!el) { alone.push([sel, "not in the page"]); return; }
    el.classList.remove("hidden");
    var a = window.RouenBack.back();
    alone.push([sel, a, !el.classList.contains("hidden")]);
    el.classList.add("hidden");
  });
  T("alone", alone);

  // login.js's own gate if the page has one, else one like it.
  var gate = $("#rouen-gate"), made = !gate;
  if (made) { gate = document.createElement("div"); gate.id = "rouen-gate"; document.body.appendChild(gate); }
  gate.classList.remove("hidden");
  $("#menu-toggle").click(); await window.__sleep(300);
  T("gate", window.RouenBack.back());
  if (made) gate.remove(); else gate.classList.add("hidden");
`;

test("2.0.9-t21: the back button closes one thing, the top one", { skip: !harness.available }, async (t) => {
  const r = harness.renderPage({ name: "app-back", windowSize: "412x915", stub: STUB, driver: DRIVER, budgetMs: 30000 });
  harness.assertNoPageError(assert, r);
  await t.test("THE one: a confirmation over a sheet over the album view: No, then the sheet, then the album", () => {
    assert.deepEqual(r.album, [
      ["confirm", "sheet", "album"],
      ["closed", "sheet", "album"], false,
      ["closed", "album"],
      ["closed"],
      ["none"],
    ]);
  });
  await t.test("on Home with nothing open: none, so the app goes to the back", () => {
    assert.deepEqual(r.home, ["none"]);
  });
  await t.test("the side menu closed", () => assert.deepEqual(r.menu, [["menu"], ["closed"]]));
  await t.test("Settings a level at a time: a page to the list, the list closed", () => {
    assert.deepEqual(r.settings, [["settings page"], ["closed", "settings"], ["closed"]]);
  });
  await t.test("a popover closed", () => assert.deepEqual(r.zones, [["zones"], ["closed"]]));
  await t.test("the search closed", () => assert.deepEqual(r.search, [["search"], ["closed"]]));
  await t.test("a screen that isn't Home: back to Home, then none", () => {
    assert.deepEqual(r.screen, [["screen"], ["closed"], ["none"]]);
  });
  await t.test("a label's albums over the labels' search: the first press leaves the label's albums", () => {
    assert.deepEqual(r.label, { searching: true, onLabel: true, answer: "closed", stillOnLabel: false });
  });
  await t.test("Pitchfork closed through its own history", () => assert.deepEqual(r.pitchfork, [["pitchfork"], ["closed"]]));
  await t.test("the login screen: none, whatever is under it", () => assert.equal(r.gate, "none"));
  await t.test("each layer in the page's markup, opened alone: one press closes it", () => {
    assert.deepEqual(r.alone, [
      ["#tm-preset-overlay", "closed", false], ["#random-pick-overlay", "closed", false], ["#label-unmerge-sheet", "closed", false],
      ["#logo-url-sheet", "closed", false], ["#filter-overlay", "closed", false], ["#select-menu", "closed", false],
      ["#mt-vol-popover", "closed", false], ["#np-device-popover", "closed", false], ["#np-vol-popover", "closed", false],
      ["#share-overlay", "closed", false], ["#label-merge-bar", "closed", false], ["#album-action-bar", "closed", false],
    ]);
  });
});
