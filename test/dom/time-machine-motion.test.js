"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t19: a tap's motion on the Time Machine's tiles (public/time-machine.js move, time-machine.css). The owner,
// 2026-12-12: "The random album icon is animated. Can we add animations to the others. On This Day — when tapped make
// the calender flip around like a rolodex. Turning — make the candles flicker and go out. Time drift — make the line
// squirm like a worm. A year ago — animate it to spin backwards, the arrow rotates around the clock and the clock hands
// turn backwards like a real clock, minute hand faster than the hour hand. Spin a year — the dots on the dice randomly
// change sequence like a dice being rolled." 2.0.9-t23: at half that speed, and the sheet a tile opens no longer darkens
// or blurs Home behind it ("Remove the blurred screen affects so the animations can be seen").
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = {
  zone_id: "z1", display_name: "Lounge", state: "playing",
  settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Lounge", is_muted: false, volume: null }],
  now_playing: null,
};
const TILES = [
  { id: "otd", on: true, name: "On This Day", count: 3 },
  { id: "turning", on: true, name: "Turning", label: "Turning 10", mark: 10, count: 2 },
  { id: "drift", on: true, name: "Time Drift" },
  { id: "ago", on: true, name: "A Year Ago", count: 1 },
  { id: "spin", on: true, name: "Spin a Year" },
];

const STUB = `
try { localStorage.setItem("rra-zone", "z1"); } catch (e) { /* storage optional */ }
window.__installFetch(function (url) {
  // Nothing to choose, so a tap's sheet never covers the strip: the motion is what is looked at.
  if (url.indexOf("/api/time-machine/pick") > -1) return window.__json({ album: null, said: "Nothing to choose from" });
  if (url.indexOf("/api/time-machine") > -1) return window.__json({ day: "2026-12-12", tiles: ${JSON.stringify(TILES)} });
  if (url.indexOf("/api/home/album-of-the-day") > -1) return window.__json({ album: null, day: "2026-12-12" });
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  return undefined;
});
`;

const DRIVER = `
  await window.__sleep(900);
  var box = document.querySelector("#home-today .tm-tiles");
  var tile = function (id) { return box.querySelector('[data-tile="' + id + '"]'); };
  /** The CSS animations running on what a selector finds in a tile, by name. */
  function moving(id, sel) {
    return Array.prototype.map.call(tile(id).querySelectorAll(sel), function (e) {
      return e.getAnimations().filter(function (a) { return a.playState === "running"; }).map(function (a) { return a.animationName; }).join(",");
    });
  }
  /** A drawing's outline, as the page lays it out: a box round its strokes. */
  function outline(svg) { var b = svg.getBBox(); return [b.x, b.y, b.width, b.height].map(function (n) { return Math.round(n * 100) / 100; }); }
  function drawn(d) {
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.style.position = "absolute"; s.style.width = "24px";
    s.innerHTML = d; document.body.appendChild(s);
    var o = outline(s); s.remove(); return o;
  }
  // At rest, each drawing as it was before (2.0.9-t1's paths), its moving parts drawn apart.
  T("rest", {
    drift: [outline(tile("drift").querySelector("svg")), drawn('<path d="M2.5 16c3.2 0 3.2-8 6.4-8s3.2 8 6.4 8c1.9 0 2.8-2.9 3.6-5.3"/><path d="M16.5 10.2l2.4.5.6-2.4"/>')],
    ago: [outline(tile("ago").querySelector("svg")), drawn('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4.2l2.8 1.8"/>')],
    hands: [(function () { var b = tile("ago").querySelector(".tm-min").getBBox(), c = tile("ago").querySelector(".tm-hour").getBBox();
      var x = Math.min(b.x, c.x), y = Math.min(b.y, c.y); return [x, y, Math.max(b.x + b.width, c.x + c.width) - x, Math.max(b.y + b.height, c.y + c.height) - y].map(function (n) { return Math.round(n * 100) / 100; }); })(),
      drawn('<path d="M12 8v4.2l2.8 1.8"/>')],
    spin: [outline(tile("spin").querySelector("svg")), drawn('<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.5" cy="8.5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="15.5" cy="15.5" r="1.2"/>')],
    dots: tile("spin").querySelectorAll(".tm-dots circle").length,
  });

  var rolled = [];
  new MutationObserver(function () { rolled.push(dotsNow()); }).observe(tile("spin").querySelector(".tm-dots"), { childList: true });
  tile("otd").click(); tile("turning").click(); tile("drift").click(); tile("ago").click(); tile("spin").click();
  var faces = [];
  function dotsNow() { return Array.prototype.map.call(tile("spin").querySelectorAll(".tm-dots circle"), function (c) { return c.getAttribute("cx") + "," + c.getAttribute("cy"); }).join(" "); }
  await window.__sleep(120);
  var wave = tile("drift").querySelector(".tm-wave animate");
  var began = null; try { began = wave.getStartTime(); } catch (e) { began = "not begun"; }
  T("tapped", {
    moving: ["otd", "turning", "drift", "ago", "spin"].map(function (id) { return tile(id).classList.contains("is-moving"); }),
    otd: moving("otd", "svg"), flames: moving("turning", ".tm-flame"),
    ago: [moving("ago", ".tm-arrow")[0], moving("ago", ".tm-min")[0], moving("ago", ".tm-hour")[0]],
    spin: moving("spin", "svg"), waveBegan: began,
  });
  // How long each takes (2.0.9-t23: half 2.0.9-t19's speed).
  function lasts(id, sel) { var a = tile(id).querySelector(sel).getAnimations()[0]; return a ? a.effect.getTiming().duration : null; }
  T("lasts", { otd: lasts("otd", "svg"), turning: lasts("turning", ".tm-flame"), ago: lasts("ago", ".tm-min"), spin: lasts("spin", "svg"),
    wave: wave.getAttribute("dur") });
  // A real clock's hands, backwards: how far each turns in all (its animation's last frame).
  T("hands", [".tm-min", ".tm-hour", ".tm-arrow"].map(function (sel) {
    var a = tile("ago").querySelector(sel).getAnimations()[0];
    if (!a) return null;   // not moving (less motion asked for)
    var k = a.effect.getKeyframes(); return k[k.length - 1].transform; }));
  await window.__sleep(300);
  var cal = tile("otd").querySelector("svg");
  // Started afresh, a CSS animation is a new one; the class off and on in one frame would carry the old one on.
  var before = cal.getAnimations()[0] || null;
  tile("otd").click();
  var again = cal.getAnimations()[0] || null;
  T("again", { both: !!before && !!again, fresh: before !== again });
  for (var i = 0; i < 15; i++) { faces.push(dotsNow()); await window.__sleep(100); }
  // About two seconds in: 2.0.9-t19's motion (1.4 s at most) would be over; at half its speed it is not.
  T("midway", ["otd", "turning", "drift", "ago", "spin"].map(function (id) { return tile(id).classList.contains("is-moving"); }));
  await window.__sleep(1700);
  T("after", {
    moving: ["otd", "turning", "drift", "ago", "spin"].map(function (id) { return tile(id).classList.contains("is-moving"); }),
    dots: dotsNow(), faces: faces, rolled: rolled,
  });
  // The motion's rules hold only where more motion is welcome: a tile marked moving by hand moves nothing otherwise.
  // Its own end timer stopped, the class off and the style settled before it goes on again, so the hand's animation is
  // a fresh one whatever the tap's motion left (a timer late on a busy runner left the class on, the motion over).
  var ago = tile("ago"), hand = ago.querySelector(".tm-min");
  clearTimeout(ago.__moved); ago.classList.remove("is-moving"); void getComputedStyle(hand).animationName;
  ago.classList.add("is-moving");
  T("forced", hand.getAnimations().length);
  ago.classList.remove("is-moving");
`;

const REST = "8.5,8.5 12,12 15.5,15.5";

test("Time Machine tiles: a tap moves each one's drawing, as the owner described", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: DRIVER, name: "time-machine-motion", windowSize: "412x915", budgetMs: 30000 });
  harness.assertNoPageError(assert, r);

  assert.deepEqual(r.rest.drift[0], r.rest.drift[1], "Time Drift's wave drawn as before at rest");
  assert.deepEqual(r.rest.ago[0], r.rest.ago[1], "A Year Ago's clock drawn as before, its two hands apart");
  assert.deepEqual(r.rest.spin[0], r.rest.spin[1], "Spin a Year's die drawn as before");
  assert.equal(r.rest.dots, 3);
  assert.deepEqual(r.rest.hands[0], r.rest.hands[1], "the clock's two hands drawn as its one path was");

  assert.deepEqual(r.tapped.moving, [true, true, true, true, true], "each tile tapped is moving");
  assert.deepEqual(r.tapped.otd, ["tm-rolodex"], "On This Day: the calendar flips like a rolodex card");
  assert.deepEqual(r.tapped.flames, ["tm-candle", "tm-candle"], "Turning: both candles flicker and go out");
  assert.deepEqual(r.tapped.ago, ["tm-back", "tm-back-min", "tm-back-hour"], "A Year Ago: the arrow and both hands go back");
  assert.deepEqual(r.tapped.spin, ["tm-shake"], "Spin a Year: the die shakes as it rolls");
  assert.equal(typeof r.tapped.waveBegan, "number", "Time Drift: the wave's squirm has begun (" + r.tapped.waveBegan + ")");

  // Backwards, and the minute hand twelve times as fast as the hour hand, as on a clock.
  const deg = (s) => Number(/rotate\((-?[\d.]+)deg\)/.exec(s)[1]);
  const [min, hour, arrow] = r.hands.map(deg);
  assert.ok(arrow < 0, "the arrow goes back round the clock: " + r.hands[2]);
  assert.ok(min < 0 && hour < 0, "both hands turn backwards: " + r.hands);
  assert.equal(min / hour, 12, "the minute hand twelve times the hour hand's turn: " + r.hands);
  assert.ok(hour % 360 === 0 && min % 360 === 0, "whole turns, so each hand ends where it rests and doesn't jump back: " + r.hands);

  // The die rolls: its face changes, never the same twice running, and comes to rest as it was drawn.
  const changes = r.after.faces.filter((f, i, a) => i > 0 && f !== a[i - 1]).length;
  assert.ok(new Set(r.after.faces).size >= 3, "the die shows several faces as it rolls: " + r.after.faces.join(" | "));
  assert.ok(changes >= 5, "and keeps changing while it rolls (" + changes + " changes)");
  assert.equal(r.after.dots, REST, "and comes to rest on its own face");
  assert.ok(r.after.rolled.length >= 8, "a roll of many faces: " + r.after.rolled.length);
  // At half 2.0.9-t19's speed, a face about every 0.18 s for 2.8 s: some fourteen in all, not the old pace's thirty.
  assert.ok(r.after.rolled.length <= 17, "the die rolls at half the old pace: " + r.after.rolled.length + " faces");
  assert.ok(r.after.rolled.slice(0, -1).every((f, i, a) => i === 0 || f !== a[i - 1]), "never the same face twice running: " + r.after.rolled.join(" | "));
  assert.deepEqual(r.again, { both: true, fresh: true }, "a tap while moving starts the motion again from the start");
  // Half 2.0.9-t19's speed (the owner, 2026-12-12: "Slow the animations down to half current speed"): 1.1, 1.3, 1.4 and
  // 1.2 seconds then, the wave's squirm 0.35 s a time.
  assert.deepEqual(r.lasts, { otd: 2200, turning: 2600, ago: 2800, spin: 2400, wave: "0.7s" }, "each motion at half its old speed");
  assert.deepEqual(r.midway, [true, true, true, true, true], "still moving two seconds after the tap");
  assert.ok(r.forced > 0, "the motion's rules apply where more motion is welcome");
  assert.deepEqual(r.after.moving, [false, false, false, false, false], "the motion ends: once per tap");
});

test("Time Machine tiles: where the phone asks for less motion, a tap moves nothing", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: DRIVER, name: "time-machine-motion-reduced", windowSize: "412x915", budgetMs: 30000,
    chromeArgs: ["--force-prefers-reduced-motion"] });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.tapped.moving, [false, false, false, false, false]);
  assert.equal(r.tapped.waveBegan, "not begun");
  assert.ok(r.after.faces.every((f) => f === REST), "the die stays as it is");
  assert.deepEqual(r.hands, [null, null, null], "the clock's hands stay");
  assert.equal(r.forced, 0, "and the motion's rules themselves hold back, whatever marks a tile moving");
});

// 2.0.9-t23: the sheet a tile opens stands over Home as it is, so the tile's motion goes on in plain sight. Other
// dialogs (the confirmation) keep their darkened, blurred backdrop.
const PICK_STUB = STUB.replace('return window.__json({ album: null, said: "Nothing to choose from" });',
  'return window.__json({ album: { title: "Victims of the Future", artist: "Gary Moore", item_key: "k1" }, line: "Time Drift · January 1983" });');
const PICK_DRIVER = `
  await window.__sleep(900);
  var box = document.querySelector("#home-today .tm-tiles");
  // At the top of the screen, as on the owner's phone: room below Home first, so the page can scroll that far whatever
  // its height on this runner (CI's fonts left the tiles under the sheet's box without it).
  var room = document.createElement("div"); room.style.height = "2000px"; document.getElementById("home-today").appendChild(room);
  box.scrollIntoView({ block: "start" });
  await window.__sleep(100);
  box.querySelector('[data-tile="turning"]').click();
  var ov = document.getElementById("random-pick-overlay");
  for (var i = 0; i < 30 && ov.classList.contains("hidden"); i++) await window.__sleep(50);
  var look = function (el) { var c = getComputedStyle(el); return { bg: c.backgroundColor, blur: c.backdropFilter || c.webkitBackdropFilter || "none" }; };
  var tile = box.querySelector('[data-tile="turning"]');
  // A point of the tile above the sheet's box, both read from this one layout.
  var r = tile.getBoundingClientRect(), sheet = ov.querySelector(".random-pick-box").getBoundingClientRect();
  var x = r.left + r.width / 2, y = (r.top + Math.min(r.bottom, sheet.top)) / 2;
  T("pick", { open: !ov.classList.contains("hidden"), backdrop: look(ov.querySelector(".confirm-backdrop")),
    moving: tile.classList.contains("is-moving"), clear: r.top < sheet.top,
    // What is drawn over the moving tile is the backdrop, and the backdrop draws nothing.
    over: (document.elementFromPoint(x, y) || {}).className });
  T("confirm", look(document.querySelector("#confirm-overlay .confirm-backdrop")));
`;

test("Time Machine tiles: the sheet a tap opens neither darkens nor blurs Home, so the tile is seen moving", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: PICK_STUB, driver: PICK_DRIVER, name: "time-machine-motion-sheet", windowSize: "412x915", budgetMs: 30000 });
  harness.assertNoPageError(assert, r);
  assert.equal(r.pick.open, true, "the sheet opened");
  assert.equal(r.pick.moving, true, "the tile is still moving with the sheet open");
  assert.equal(r.pick.clear, true, "part of the tile is above the sheet's box");
  assert.equal(r.pick.over, "confirm-backdrop", "only the backdrop is over the tile ");
  assert.deepEqual(r.pick.backdrop, { bg: "rgba(0, 0, 0, 0)", blur: "none" }, "nothing darkened or blurred behind the sheet");
  assert.notEqual(r.confirm.blur, "none", "a confirmation's backdrop is still blurred");
  assert.notEqual(r.confirm.bg, "rgba(0, 0, 0, 0)", "and still darkened");
});
