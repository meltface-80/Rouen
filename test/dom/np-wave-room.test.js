"use strict";
// ---------------------------------------------------------------------------
// 2.1.1-t14: with Waveform on, Now playing's cover is one size whether the track's waveform has come or not
// (public/np-wave.js, public/np-title.css). The owner, 2026-12-16, after 2.1.1-t11 locked the cover to the rows under
// the title: yes to "lock the cover with Waveform on too". The cause: the cover is the flexible piece of the screen
// (it takes the height the rows under it leave), and the seek bar grew from its plain 14px to the waveform's 64px only
// once a waveform arrived (.has-wave): the cover was 50px taller while the waveform was asked for, shrank when it came,
// and grew again for a track with none (a stream the server can't identify). Now the room is the switch's: on, the
// seek bar has the waveform's height whatever the track; off, the plain bar, as before.
// Every size and place here is read the same way (getBoundingClientRect) in the same page.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const NP = { line1: "Sunday", line2: "David Bowie", line3: "Heathen", artists: [{ name: "David Bowie", linkable: true }],
  image_key: "k", length: 285, seek_position: 40 };
const ZONE = { zone_id: "16aa", display_name: "WPP", state: "paused", is_previous_allowed: true, is_next_allowed: true, is_seek_allowed: true,
  settings: { shuffle: false, loop: "disabled", auto_radio: false }, outputs: [{ output_id: "o1", display_name: "WPP", is_muted: false, volume: null }],
  now_playing: NP };
// 200 levels, full scale: a waveform that is there to be seen.
const PEAKS = Buffer.from(Array.from({ length: 200 }, (_, i) => (i % 2 ? 240 : 120))).toString("base64");

// The waveform is held until the driver lets it answer: the screen opens while it is asked for, as it does on a phone.
const STUB = `
window.__zone = ${JSON.stringify(ZONE)};
window.__wave = { peaks: ${JSON.stringify(PEAKS)}, n: 200, cached: true };
window.__waveHold = new Promise(function (r) { window.__waveRelease = r; });
try { localStorage.setItem("rra-zone", "16aa"); } catch (e) {}
window.__installFetch(function (url) {
  if (url.indexOf("/api/settings/waveform") > -1) return window.__json({ enabled: true, decoder: true });
  if (url.indexOf("/api/waveform") > -1) return window.__waveHold.then(function () { return window.__json(window.__wave); });
  if (url.indexOf("/api/roon/signal-path") > -1) return window.__json({ native: true, found: false });
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: window.__zone });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [window.__zone] });
  if (url.indexOf("/api/queue") > -1)      return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [], total: 0, filtered: false });
  return undefined;
});
`;

const DRIVER = `
  var st = document.createElement("style"); st.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
  document.head.appendChild(st);
  await window.__sleep(400);
  var bar = document.getElementById("mini-transport");
  for (var w = 0; w < 40 && bar.classList.contains("hidden"); w++) await window.__sleep(100);
  function $(s) { return document.querySelector(s); }
  function box(e) { if (!e) return null; var r = e.getBoundingClientRect(); return { top: Math.round(r.top * 10) / 10, height: Math.round(r.height * 10) / 10, width: Math.round(r.width * 10) / 10 }; }
  function look() {
    var seek = $("#np-seek"), wave = $("#np-wave");
    return { img: box($(".modal.np-mode .modal-art img")), progress: box($(".np-progress")), seek: box(seek),
      wave: wave && !wave.classList.contains("hidden") ? box(wave) : null,
      hasWave: $(".np-progress").classList.contains("has-wave"), fill: seek.style.getPropertyValue("--seek-fill"),
      title: $("#np-track").textContent };
  }
  document.querySelector(".mt-info").click();
  for (var i = 0; i < 40 && !($("#np-track") && $("#np-track").textContent === "Sunday"); i++) await window.__sleep(100);
  await window.__sleep(400);
  T("asking", look());
  window.__waveRelease();
  for (var j = 0; j < 60 && !$(".np-progress").classList.contains("has-wave"); j++) await window.__sleep(100);
  await window.__sleep(300);
  T("wave", look());
  // A stream the server can't identify: no waveform for it, the plain bar.
  window.__wave = { peaks: null, reason: "no-local-file" };
  window.__zone = Object.assign({}, window.__zone, { now_playing: Object.assign({}, ${JSON.stringify(NP)}, { line1: "Slip Away", length: 365 }) });
  for (var n = 0; n < 60 && !($("#np-track").textContent === "Slip Away" && !$(".np-progress").classList.contains("has-wave")); n++) await window.__sleep(100);
  await window.__sleep(400);
  T("none", look());
  // The switch turned off (Settings → Audio Devices): the plain bar, its own size, as before.
  window.__waveformOn = false;
  window.__repaintWaveform();
  await window.__sleep(400);
  T("off", look());
`;

const STEPS = ["asking", "wave", "none"];

/** @param {any} r @param {string} at */
function holds(r, at) {
  harness.assertNoPageError(assert, r);
  for (const k of STEPS.concat("off")) assert.ok(r[k] && r[k].img && r[k].img.height > 100, at + " " + k + ": the cover shows (" + JSON.stringify(r[k] && r[k].img) + ")");
  // The steps are what they say they are.
  assert.deepEqual([r.asking.hasWave, r.wave.hasWave, r.none.hasWave, r.off.hasWave], [false, true, false, false], at + ": asked for, come, none, off");
  assert.equal(r.none.title, "Slip Away", at + ": the next track");
  // THE one: the cover while the waveform is asked for as it is once it has come, and for a track with none.
  for (const k of STEPS) {
    assert.deepEqual(r[k].img, r.asking.img, at + " " + k + ": the cover the size and place it was while the waveform was asked for");
    assert.deepEqual(r[k].progress, r.asking.progress, at + " " + k + ": the seek bar's room likewise");
    assert.deepEqual(r[k].seek, r.asking.seek, at + " " + k + ": the bar itself, so its thumb rides where the waveform's midline is");
  }
  assert.deepEqual(r.wave.seek, r.wave.wave, at + ": the waveform drawn over the bar, as before");
  // The plain bar keeps its own look in the room: the elapsed fill painted in.
  assert.match(r.asking.fill, /gradient/, at + ": the plain bar lost its elapsed fill while the waveform was asked for");
  // Off: the plain bar its own height, as before the waveform existed.
  assert.equal(r.off.seek.height, 14, at + ": with the switch off the bar is the plain one");
}

test("Now playing with Waveform on: the cover one size whether the track's waveform has come, is coming or never will", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  holds(harness.renderPage({ stub: STUB, driver: DRIVER, name: "np-wave-room", windowSize: "412x915", budgetMs: 45000 }), "phone");
  // A landscape tablet or desktop: the cover and the controls side by side (style.css's grid), the same rule.
  holds(harness.renderPage({ stub: STUB, driver: DRIVER, name: "np-wave-room-wide", windowSize: "1280x800", budgetMs: 45000 }), "landscape");
  // A phone on its side: the cover a column of its own, sized by the screen, and still not moved by the bar.
  holds(harness.renderPage({ stub: STUB, driver: DRIVER, name: "np-wave-room-side", windowSize: "844x390", budgetMs: 45000 }), "on its side");
});
