"use strict";
// ---------------------------------------------------------------------------
// 2.1.1-t15: the seek bar's elapsed fill follows the waveform coming and going, paused as playing (public/np-wave.js).
// Found while 2.1.1-t14 was tested, and the owner asked for it on its own branch (2026-12-16). The fill is painted only
// by app.js's paintSeek: the plain bar's gradient written into --seek-fill, removed while a waveform shows (it carries
// the progress itself, and the gradient would draw a line through it). But .has-wave is also turned on and off outside
// paintSeek, by the waveform's own fetch (a track's waveform arriving, a track with none, the switch turned off), and
// nothing painted the fill then: playing, the 250ms tick put it right; paused, nothing did until the next render, so a
// track with no waveform showed its plain bar with nothing played, and a waveform that arrived had the plain bar's line
// through it. Each change of the class is watched here as it happens (a MutationObserver), and the fill read then.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const NP = { line1: "Sunday", line2: "David Bowie", line3: "Heathen", artists: [{ name: "David Bowie", linkable: true }],
  image_key: "k", length: 285, seek_position: 40 };
const ZONE = { zone_id: "16aa", display_name: "WPP", state: "paused", is_previous_allowed: true, is_next_allowed: true, is_seek_allowed: true,
  settings: { shuffle: false, loop: "disabled", auto_radio: false }, outputs: [{ output_id: "o1", display_name: "WPP", is_muted: false, volume: null }],
  now_playing: NP };
const PEAKS = Buffer.from(Array.from({ length: 200 }, (_, i) => (i % 2 ? 240 : 120))).toString("base64");

// Each track's answer: "Sunday" and "Afraid" have a waveform, "Slip Away" (a stream the server can't identify) none.
const STUB = `
window.__zone = ${JSON.stringify(ZONE)};
window.__waves = { "Sunday": ${JSON.stringify(PEAKS)}, "Afraid": ${JSON.stringify(PEAKS)} };
try { localStorage.setItem("rra-zone", "16aa"); } catch (e) {}
window.__installFetch(function (url) {
  if (url.indexOf("/api/settings/waveform") > -1) return window.__json({ enabled: true, decoder: true });
  if (url.indexOf("/api/waveform") > -1) {
    var track = new URLSearchParams(url.split("?")[1]).get("track");
    var p = window.__waves[track];
    return window.__json(p ? { peaks: p, n: 200, cached: true } : { peaks: null, reason: "no-local-file" });
  }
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
  await window.__sleep(400);
  var bar = document.getElementById("mini-transport");
  for (var w = 0; w < 40 && bar.classList.contains("hidden"); w++) await window.__sleep(100);
  function $(s) { return document.querySelector(s); }
  var progress = $(".np-progress"), seek = $("#np-seek"), seen = [];
  // Each change of .has-wave, and the fill as it stands then: a MutationObserver's callback runs once the code that
  // changed the class has finished, before any timer or poll.
  new MutationObserver(function () {
    var on = progress.classList.contains("has-wave");
    // From the first waveform on (another class, .wave-room, comes first), then each change of .has-wave.
    if (seen.length ? seen[seen.length - 1].hasWave === on : !on) return;
    seen.push({ hasWave: on, fill: seek.style.getPropertyValue("--seek-fill"), title: $("#np-track").textContent });
  }).observe(progress, { attributes: true, attributeFilter: ["class"] });
  async function track(t) {
    window.__zone = Object.assign({}, window.__zone, { now_playing: Object.assign({}, ${JSON.stringify(NP)}, { line1: t, length: 365 }) });
    for (var n = 0; n < 60 && $("#np-track").textContent !== t; n++) await window.__sleep(100);
    await window.__sleep(600);
  }
  document.querySelector(".mt-info").click();
  for (var i = 0; i < 40 && !progress.classList.contains("has-wave"); i++) await window.__sleep(100);
  await window.__sleep(600);
  await track("Slip Away");
  await track("Afraid");
  // The switch turned off (Settings → Audio Devices).
  window.__waveformOn = false;
  window.__repaintWaveform();
  await window.__sleep(400);
  T("seen", seen);
  T("end", { hasWave: progress.classList.contains("has-wave"), fill: seek.style.getPropertyValue("--seek-fill") });
`;

test("a paused zone: the seek bar's fill follows the waveform coming and going, at once", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: DRIVER, name: "np-seek-fill-paused", windowSize: "412x915", budgetMs: 45000 });
  harness.assertNoPageError(assert, r);
  // The steps are what they say they are: on for "Sunday", off for "Slip Away", on for "Afraid", off when switched off.
  assert.deepEqual(r.seen.map((s) => s.hasWave), [true, false, true, false], "the waveform's comings and goings: " + JSON.stringify(r.seen));
  for (const s of r.seen) {
    if (s.hasWave) assert.equal(s.fill, "", "a waveform came (" + s.title + ") with the plain bar's line still through it: " + s.fill);
    else assert.match(s.fill, /^linear-gradient\(/, "the plain bar back (" + s.title + ") with nothing painted as played");
  }
  assert.equal(r.end.hasWave, false);
  assert.match(r.end.fill, /^linear-gradient\(/, "switched off: the plain bar with nothing painted as played");
});
