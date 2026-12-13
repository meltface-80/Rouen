"use strict";
// ---------------------------------------------------------------------------
// v1.9.72-t79: away from home, the phone's own zone only (the owner, 2026-11-02: "I'm still seeing other Roon zones
// after I've left the same WiFi/subnet as Roon server. It must be a straight drop-off … On mobile data or another WiFi
// I must only see the phone as a zone"). phone-local.js: the app says where the phone is (settings().network);
//   - away: /api/zones and /api/outputs keep the phone's own Roon zone ("Rouen Pixel", from localState().roon_zone);
//   - home: every zone, as before;
//   - home → away while the page is open: the zones are read again at once (window.__rouenPhoneChanged), in place
//     since 2.0.9-t20 (app.js loadZones, tried again should a read fail), never the whole page afresh (pageLoads counts the page's loads).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const stub = (network) => `
window.__net = ${JSON.stringify(network)};
try { sessionStorage.setItem("t-loads", String(Number(sessionStorage.getItem("t-loads") || 0) + 1)); } catch (e) {}
window.RouenPhone = {
  settings: function () { return JSON.stringify({ network: window.__net, places: [] }); },
  albums: function () { return "[]"; },
  album: function () { return '{"state":"none"}'; },
  albumState: function () { return '{"state":"none"}'; },
  localState: function () { return JSON.stringify({ state: "stopped", roon_zone: "Rouen Pixel" }); },
  localQueue: function () { return "[]"; }
};
window.__zonesFail = 0;
window.__installFetch(function (u) {
  // A failed read: first no answer at all, then an error answered (its body JSON, as the server's errors are).
  if (u.indexOf("/api/zones") > -1 && window.__zonesFail > 0) {
    window.__zonesFail--;
    return window.__zonesFail ? Promise.reject(new TypeError("Failed to fetch"))
      : Promise.resolve(new Response('{"error":"busy"}', { status: 503, headers: { "Content-Type": "application/json" } }));
  }
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [
    { zone_id: "z-lounge", display_name: "Lounge", state: "playing", outputs: [{ display_name: "Lounge" }] },
    { zone_id: "z-phone", display_name: "Rouen Pixel", state: "stopped", outputs: [{ display_name: "Rouen Pixel" }] }] });
  if (u.indexOf("/api/outputs") > -1) return window.__json({ outputs: [
    { output_id: "o1", display_name: "Lounge", zone_name: "Lounge" }, { output_id: "o2", display_name: "Rouen Pixel", zone_name: "Rouen Pixel" }] });
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  return undefined;
});`;

const DRIVER = `
  await window.__sleep(1200);
  var names = function (j, k) { return (j[k] || []).map(function (z) { return z.display_name; }); };
  T("zones", names(await (await fetch("/api/zones")).json(), "zones"));
  T("outputs", names(await (await fetch("/api/outputs")).json(), "outputs"));
  T("select", Array.prototype.map.call(document.getElementById("zone-select").options, function (o) { return o.textContent; }));
  // Crossing over while the page is open: the zones read again in place; the page itself is not read afresh. The
  // first two reads fail (the phone's way to Rouen changing): tried again. The mini bar's zone list, left open, closes.
  var options = function () { return Array.prototype.map.call(document.getElementById("zone-select").options, function (o) { return o.textContent; }); };
  var before = options().join("|");
  var pop = document.getElementById("mt-zone-popover");
  pop.classList.remove("hidden");
  window.__zonesFail = 2;
  window.__net = window.__net === "away" ? "home" : "away";
  if (window.__rouenPhoneChanged) window.__rouenPhoneChanged();
  for (var i = 0; i < 100 && options().join("|") === before; i++) await window.__sleep(100);
  T("crossed", { pageLoads: Number(sessionStorage.getItem("t-loads")), select: options(), failed: 2 - window.__zonesFail, listOpen: !pop.classList.contains("hidden") });
`;

test("v1.9.72-t79: away from home only the phone's own zone; at home every zone", { skip: !harness.available }, async (t) => {
  const away = harness.renderPage({ name: "phone-away-zones", windowSize: "390x844", stub: stub("away"), driver: DRIVER });
  harness.assertNoPageError(assert, away);
  const home = harness.renderPage({ name: "phone-home-zones", windowSize: "390x844", stub: stub("home"), driver: DRIVER });
  harness.assertNoPageError(assert, home);
  await t.test("THE one: away, the zone list and the outputs are the phone's own zone and nothing else", () => {
    assert.deepEqual(away.zones, ["Rouen Pixel"]);
    assert.deepEqual(away.outputs, ["Rouen Pixel"]);
    assert.deepEqual(away.select, ["Rouen Pixel"], "the page's own zone picker");
  });
  await t.test("at home, every zone as before", () => {
    assert.deepEqual(home.zones, ["Lounge", "Rouen Pixel"]);
    assert.deepEqual(home.outputs, ["Lounge", "Rouen Pixel"]);
  });
  await t.test("crossing between home and away reads the zones again at once, in place, a failed read tried again", () => {
    assert.deepEqual(away.crossed, { pageLoads: 1, select: ["Lounge", "Rouen Pixel"], failed: 2, listOpen: false },
      "away → home: every zone back after two failed reads, the page as it was, the open zone list closed");
    assert.deepEqual(home.crossed, { pageLoads: 1, select: ["Rouen Pixel"], failed: 2, listOpen: false },
      "home → away: the phone's zone alone after two failed reads, the page as it was, the open zone list closed");
  });
});
