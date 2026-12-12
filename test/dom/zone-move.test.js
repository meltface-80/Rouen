"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t9: moving the music to the zone just chosen says where it went, or why not (dev/design/queue-transfer.md §1;
// the owner, 2026-12-11, item 2: "Auto queue transfer, as in Mandarin"). Mandarin answers a move with "Moved to B", the
// server's reason, or "Couldn't reach the server…"; Rouen said nothing either way.
//
// The zone picker chooses Kitchen while Lounge plays; Yes is answered in the confirm dialog; the server answers the
// move as each case says. Also: No moves nothing, and a zone with nothing playing is not asked about.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const LOUNGE = { zone_id: "z1", display_name: "Lounge", state: "playing", outputs: [{ output_id: "o1", display_name: "Lounge" }],
  is_play_allowed: true, is_pause_allowed: true, is_next_allowed: true, is_previous_allowed: true,
  now_playing: { line1: "So What", line2: "Miles Davis", line3: "Kind of Blue",
    artists: [{ name: "Miles Davis", linkable: false }], length: 545, seek_position: 30 } };
const KITCHEN = { zone_id: "z2", display_name: "Kitchen", state: "stopped", outputs: [{ output_id: "o2", display_name: "Kitchen" }] };

// move: "ok" | "refused" (500 with a reason) | "bare" (500, no reason) | "unreached" (the fetch fails)
const STUB = (move, playing) => `
try { localStorage.setItem("rra-zone", "z1"); } catch (e) {}
window.__moves = [];
window.__installFetch(function (url, opts) {
  if (url.indexOf("/api/transfer-zone") > -1) {
    window.__moves.push(JSON.parse((opts && opts.body) || "{}"));
    if ("${move}" === "ok") return window.__json({ ok: true });
    if ("${move}" === "refused") return window.__json({ error: "Zone is not playing" }, 500);
    if ("${move}" === "bare") return window.__json({}, 500);
    return Promise.reject(new TypeError("Failed to fetch"));
  }
  if (url.indexOf("/api/album/now-playing") > -1)
    return window.__json(${playing ? '{ album: { title: "Kind of Blue" } }' : "{ album: null }"});
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(LOUNGE)} });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [${JSON.stringify(LOUNGE)}, ${JSON.stringify(KITCHEN)}] });
  if (url.indexOf("/api/queue") > -1)      return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [], total: 0, filtered: false });
  return undefined;
});
`;

const DRIVER = (answer) => `
  await window.__sleep(400);
  var bar = document.getElementById("mini-transport");
  for (var w = 0; w < 40 && bar.classList.contains("hidden"); w++) await window.__sleep(100);
  document.getElementById("mt-zone").click();
  await window.__sleep(400);
  var row = document.querySelector('#mt-zone-list .np-device-item[data-zone="z2"]') ||
    Array.prototype.filter.call(document.querySelectorAll("#mt-zone-list .np-device-item"), function (b) {
      return b.textContent.indexOf("Kitchen") > -1; })[0];
  T("row", !!row);
  row.click();
  await window.__sleep(400);
  var ov = document.getElementById("confirm-overlay");
  T("asked", ov.classList.contains("hidden") ? null : document.getElementById("confirm-msg").textContent);
  if (!ov.classList.contains("hidden")) document.getElementById("${answer}").click();
  await window.__sleep(400);
  var toast = document.getElementById("toast");
  T("toast", toast.classList.contains("hidden") ? null : toast.textContent);
  T("error", toast.classList.contains("error"));
  T("moves", window.__moves);
  T("zone", localStorage.getItem("rra-zone"));
`;

function run(name, move, playing, answer) {
  return harness.renderPage({ name: "zone-move-" + name, windowSize: "390x844", stub: STUB(move, playing),
    driver: DRIVER(answer), budgetMs: 30000 });
}

const ASKED = "Move what's playing in Lounge to Kitchen?";

test("Yes, and Roon moves it: \"Moved to Kitchen\"", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = run("ok", "ok", true, "confirm-yes");
  harness.assertNoPageError(assert, r);
  assert.equal(r.row, true);
  assert.equal(r.asked, ASKED);
  assert.deepEqual(r.moves, [{ from_zone: "z1", to_zone: "z2" }]);
  assert.equal(r.toast, "Moved to Kitchen");
  assert.equal(r.error, false);
  assert.equal(r.zone, "z2");
});

test("Yes, and the server refuses: its reason, as an error", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = run("refused", "refused", true, "confirm-yes");
  harness.assertNoPageError(assert, r);
  assert.equal(r.toast, "Zone is not playing");
  assert.equal(r.error, true);
});

test("Yes, and the server refuses with no reason: \"Couldn't move the music\"", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = run("bare", "bare", true, "confirm-yes");
  harness.assertNoPageError(assert, r);
  assert.equal(r.toast, "Couldn't move the music");
  assert.equal(r.error, true);
});

test("Yes, and no answer: \"Couldn't reach the server to move the music\"", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = run("unreached", "unreached", true, "confirm-yes");
  harness.assertNoPageError(assert, r);
  assert.equal(r.toast, "Couldn't reach the server to move the music");
  assert.equal(r.error, true);
});

test("No: nothing moves and nothing is said; the zone is still the one chosen", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = run("no", "ok", true, "confirm-no");
  harness.assertNoPageError(assert, r);
  assert.equal(r.asked, ASKED);
  assert.deepEqual(r.moves, []);
  assert.equal(r.toast, null);
  assert.equal(r.zone, "z2");
});

test("nothing playing where it was: not asked, nothing moves", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = run("idle", "ok", false, "confirm-yes");
  harness.assertNoPageError(assert, r);
  assert.equal(r.asked, null);
  assert.deepEqual(r.moves, []);
  assert.equal(r.zone, "z2");
});
