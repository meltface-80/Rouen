"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t44: no reload on a drop (dev/design/phone-page.md §3.2, S2). The app puts its own offline.js first in the
// phone's copy of Rouen's page too, and it answers the page from the phone only while the app says Rouen can't be
// reached (RouenPhone.pageOffline(), asked at each request). Rouen lost, or back, the app tells the page
// (window.__rouenPhoneChanged) instead of loading it, and the screen stays where it was:
//   - online, every route is Rouen's, as if offline.js were not there;
//   - Rouen lost: the album on show stays, the page says Rouen can't be reached, Home's rows are Downloaded alone,
//     the one zone is the phone's, and what is asked is answered from the phone (the live poll told Rouen is out of
//     reach); nothing the phone answers is kept as Rouen's;
//   - Rouen back: Home's rows and the zones are Rouen's again (the zone chosen before), the live poll asks at once,
//     and the album read from the phone meanwhile is read again from Rouen;
//   - a request finds the change even before the app's word comes.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const harness = require("./harness");

const OFFLINE = fs.readFileSync(path.join(__dirname, "..", "..", "public", "offline.js"), "utf8");

const STUB = `
var DONE = { key: "k1", title: "Heathen", artist: "David Bowie", state: "done", done: 2, total: 2, bytes: 1,
  tracks: [{ n: 1, title: "Sunday", disc: 1, track: 1, length: 285 }, { n: 2, title: "Cactus", disc: 1, track: 2, length: 174 }] };
window.__off = false;
window.__net = "home";
window.RouenPhone = {
  pageOffline: function () { return window.__off; },
  settings: function () { return JSON.stringify({ network: window.__net, places: [] }); },
  albums: function () { return JSON.stringify([DONE]); },
  album: function (t, a) { return JSON.stringify(t === "Heathen" && a === "David Bowie" ? DONE : { state: "none" }); },
  albumState: function () { return '{"state":"none"}'; },
  localState: function () { return '{"state":"stopped"}'; },
  localQueue: function () { return "[]"; }
};
try { localStorage.setItem("rra-zone", "z-living"); } catch (e) { /* no storage: the zone test says so */ }
var ROWS = [{ id: "downloads", on: true }, { id: "history", on: true }];
var HISTORY = [{ offset: 0, title: "Blue", subtitle: "Joni Mitchell", image_key: "b1" }];
var SERVER = { title: "Heathen", subtitle: "David Bowie", image_key: "h1", offset: 0,
  actions: [{ kind: "play_now", title: "Play Now" }],
  tracks: [{ title: "Sunday", subtitle: "David Bowie", length: 285 }, { title: "Cactus", subtitle: "David Bowie", length: 174 },
           { title: "Slip Away", subtitle: "David Bowie", length: 365 }] };
window.__installFetch(function (u) {
  if (u.indexOf("/api/settings/home-rows") === 0) return window.__json({ rows: ROWS });
  if (u.indexOf("/api/home/history") === 0) return window.__json({ albums: HISTORY });
  if (u.indexOf("/api/status") === 0) return window.__json({ paired: true });
  if (u.indexOf("/api/live") === 0) return window.__json({ rev: { library: 1, plays: 1, settings: 1 } });
  if (u.indexOf("/api/zones") === 0) return window.__json({ zones: [{ zone_id: "z-kitchen", display_name: "Kitchen" },
    { zone_id: "z-living", display_name: "Living room" }] });
  if (u.indexOf("/api/album?") === 0) return window.__json(SERVER);
  if (u.indexOf("/api/library/albums") === 0) return window.__json({ albums: HISTORY, total: 1 });
  return undefined;
});
${OFFLINE}
`;

const DRIVER = `
  var server = function (needle) { return window.__callsMatching(needle); };
  var tracks = function () { return Array.prototype.map.call(document.querySelectorAll("#modal-tracks li.t-row .t-title"),
    function (e) { return e.textContent.trim(); }); };
  var shown = function (row) { var b = document.querySelector('#home-sections [data-row="' + row + '"]');
    return !!b && !b.classList.contains("hidden") && getComputedStyle(b).display !== "none"; };
  var zone = function () { var s = document.getElementById("zone-select"); return s && s.selectedIndex > -1 ? s.options[s.selectedIndex].textContent : null; };
  var toast = function () { var t = document.querySelector(".toast"); return t ? t.textContent.trim() : null; };
  var kept = function () { var out = []; for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i);
    if (k.indexOf("rra-tracks:") === 0) out.push(JSON.parse(localStorage.getItem(k)).tracks.length); } return out; };
  await window.__sleep(1500);

  // Online: Rouen's, as if offline.js were not there.
  T("onClass", document.documentElement.classList.contains("rouen-offline"));
  T("onNote", !!document.getElementById("offline-home"));
  T("onRows", [shown("downloads"), shown("history")]);
  T("onZone", zone());
  var lib = server("/api/library/albums");
  await fetch("/api/library/albums?offset=0&count=30");
  T("onLibAsked", server("/api/library/albums") - lib);
  window.__openAlbum({ offset: 0, title: "Heathen", subtitle: "David Bowie", image_key: "h1" });
  await window.__sleep(1200);
  T("onTracks", tracks());
  T("onKept", kept());

  // Rouen lost at home (its server gone): told, not loaded.
  window.__off = true;
  window.__rouenPhoneChanged();
  await window.__sleep(20);
  T("offSoon", document.documentElement.classList.contains("rouen-offline"));
  await window.__sleep(2500);
  T("offZoneHome", zone());
  // Then onto mobile data, Rouen still out of reach: the app says "away".
  window.__net = "away";
  window.__rouenPhoneChanged();
  await window.__sleep(2500);
  T("offClass", document.documentElement.classList.contains("rouen-offline"));
  T("offModal", !document.getElementById("album-modal").classList.contains("hidden"));
  T("offTracks", tracks());
  T("offToast", toast());
  T("offNote", (document.getElementById("offline-home") || {}).textContent || null);
  T("offRows", [shown("downloads"), shown("history")]);
  T("offZone", zone());
  lib = server("/api/library/albums");
  var phone = await (await fetch("/api/library/albums?offset=0&count=30")).json();
  T("offLib", [server("/api/library/albums") - lib, phone.total]);
  T("offLive", (await fetch("/api/live")).status);
  // An album read while Rouen can't be reached: the download's.
  var albumAsked = server("/api/album?");
  window.__openAlbum({ offset: 0, title: "Heathen", subtitle: "David Bowie", image_key: "h1" });
  await window.__sleep(1200);
  T("offAlbum", [server("/api/album?") - albumAsked, tracks()]);
  T("offKept", kept());

  // Rouen back, home again: told, not loaded.
  var live = server("/api/live");
  albumAsked = server("/api/album?");
  window.__off = false;
  window.__net = "home";
  window.__rouenPhoneChanged();
  await window.__sleep(60);
  T("backLiveSoon", server("/api/live") > live);
  await window.__sleep(2500);
  T("backClass", document.documentElement.classList.contains("rouen-offline"));
  T("backNote", !!document.getElementById("offline-home"));
  T("backToast", toast());
  T("backRows", [shown("downloads"), shown("history")]);
  T("backZone", zone());
  T("backLive", server("/api/live") > live);
  T("backAlbum", [server("/api/album?") > albumAsked, tracks()]);

  // A request finds Rouen lost before the app's word comes.
  window.__off = true;
  lib = server("/api/library/albums");
  await fetch("/api/library/albums?offset=0&count=30");
  T("earlyAsked", server("/api/library/albums") - lib);
  await window.__sleep(300);
  T("earlyClass", document.documentElement.classList.contains("rouen-offline"));
`;

test("2.0.10-t44: Rouen lost and back under the page on show, without a load", { skip: !harness.available }, async (t) => {
  const r = harness.renderPage({ name: "offline-switch", windowSize: "390x844", stub: STUB, driver: DRIVER, budgetMs: 40000 });
  harness.assertNoPageError(assert, r);
  await t.test("online, every route is Rouen's", () => {
    assert.equal(r.onClass, false);
    assert.equal(r.onNote, false);
    assert.deepEqual(r.onRows, [true, true]);
    assert.equal(r.onZone, "Living room", "the zone chosen before");
    assert.equal(r.onLibAsked, 1, "the Library asked of Rouen, not answered from the phone");
    assert.deepEqual(r.onTracks, ["Sunday", "Cactus", "Slip Away"], "the album is Rouen's");
    assert.deepEqual(r.onKept, [3], "Rouen's track list kept");
  });
  await t.test("THE one: Rouen lost, the album on show stays; the page says so and answers from the phone", () => {
    assert.equal(r.offSoon, true, "the page follows the app's word, not only its next request");
    assert.equal(r.offZoneHome, "This phone", "the one zone is the phone's, at home too");
    assert.equal(r.offClass, true);
    assert.equal(r.offModal, true, "the album closed");
    assert.deepEqual(r.offTracks, ["Sunday", "Cactus", "Slip Away"], "what Rouen sent stays on show");
    assert.match(String(r.offToast), /Rouen can't be reached/);
    assert.match(String(r.offNote), /Offline: Rouen can't be reached/);
    assert.deepEqual(r.offRows, [true, false], "Home's rows: Downloaded alone");
    assert.equal(r.offZone, "This phone", "on mobile data, Rouen out of reach: the phone's zone kept (2.0.10-t44 fix)");
    assert.deepEqual(r.offLib, [0, 1], "the Library answered from the phone");
    assert.equal(r.offLive, 503, "the live poll told Rouen is out of reach");
  });
  await t.test("an album opened offline is the download's, and is not kept as Rouen's", () => {
    assert.deepEqual(r.offAlbum, [0, ["Sunday", "Cactus"]]);
    assert.deepEqual(r.offKept, [3], "the download's list kept over Rouen's");
  });
  await t.test("THE one: Rouen back, the page is Rouen's again where it stands", () => {
    assert.equal(r.backClass, false);
    assert.equal(r.backNote, false, "the offline note left on Home");
    assert.match(String(r.backToast), /Rouen can be reached again/);
    assert.deepEqual(r.backRows, [true, true], "Home's rows Rouen's again");
    assert.equal(r.backZone, "Living room", "the zone chosen before, back");
    assert.equal(r.backLiveSoon, true, "the live poll asked at once");
    assert.equal(r.backLive, true);
    assert.deepEqual(r.backAlbum, [true, ["Sunday", "Cactus", "Slip Away"]], "the album read from the phone read again from Rouen");
  });
  await t.test("a request finds Rouen lost before the app's word comes, and the page follows", () => {
    assert.equal(r.earlyAsked, 0);
    assert.equal(r.earlyClass, true);
  });
});
