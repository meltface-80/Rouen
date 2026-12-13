"use strict";
// ---------------------------------------------------------------------------
// Settings → Audio Time Machine's presets (dev/design/time-machine.md §7, 2.0.9-t3), Mandarin's
// time-machine-presets.test.js ported: six boxes across the top of the page. An empty one asks a name on a tap and keeps
// the page's settings in it; one holding settings loads them on a tap and is lit while they are the settings; a long
// press (or a right click) asks again, Cancel and Escape keeping it as it was; a refusal is said.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const SETTINGS = {
  tiles: [{ id: "otd", on: true }, { id: "turning", on: true }, { id: "drift", on: true }, { id: "ago", on: true }, { id: "spin", on: true }],
  from: null, to: null, leaveOut: ["Christmas", "Comedy"], widen: true, driftFrom: 1965, driftStep: "3m", marks: [10, 25, 40, 50],
};
const PAGE = { genres: [{ name: "Rock", count: 900 }], days: { known: 1, total: 2 }, drift: { at: "1968-03-01", line: "March 1968" } };

// The server as presets.js and routes.js answer: the presets kept, the one in use the first whose settings are the
// settings now (the genres' order aside).
const STUB = `
try { localStorage.setItem("rra-zone", "z1"); } catch (e) { /* storage optional */ }
window.__st = ${JSON.stringify(SETTINGS)};
window.__kept = [null, null, null, null, null, null];
window.__posts = []; window.__toasts = [];
function same(a, b) {
  function norm(s) { var c = JSON.parse(JSON.stringify(s)); c.leaveOut = c.leaveOut.slice().sort(); return JSON.stringify(c); }
  return norm(a) === norm(b);
}
function answer() {
  var p = JSON.parse(JSON.stringify(${JSON.stringify(PAGE)}));
  p.settings = window.__st;
  p.presets = window.__kept.map(function (k) { return k ? { name: k.name } : null; });
  p.preset = null;
  for (var i = 0; i < 6; i++) if (window.__kept[i] && same(window.__kept[i].settings, window.__st)) { p.preset = i + 1; break; }
  return window.__json(p);
}
window.__installFetch(function (u, opts) {
  if (u.indexOf("/api/settings/time-machine/preset") > -1) {
    var b = JSON.parse(opts.body);
    window.__posts.push(["preset", b]);
    if (b.save) {
      if (b.name.length > 24) return window.__json({ error: "a preset's name is 24 letters at most" }, 400);
      window.__kept[b.slot - 1] = { name: b.name || null, settings: JSON.parse(JSON.stringify(window.__st)) };
    } else {
      if (!window.__kept[b.slot - 1]) return window.__json({ error: "Preset " + b.slot + " holds no settings" }, 404);
      window.__st = JSON.parse(JSON.stringify(window.__kept[b.slot - 1].settings));
    }
    return answer();
  }
  if (u.indexOf("/api/settings/time-machine") > -1) {
    if (opts && opts.method === "POST") {
      var body = JSON.parse(opts.body);
      window.__posts.push(["settings", body]);
      for (var k in body) window.__st[k] = body[k];
    }
    return answer();
  }
  if (u.indexOf("/api/time-machine") > -1) { window.__posts.push(["tiles"]); return window.__json({ day: "2026-12-11", tiles: [] }); }
  if (u.indexOf("/api/zones") > -1)      return window.__json({ zones: [{ zone_id: "z1", display_name: "Zone", state: "stopped", outputs: [] }] });
  if (u.indexOf("/api/zone-state") > -1) return window.__json({ zone: null });
  if (u.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (u.indexOf("/api/") > -1)           return window.__json({});
  return undefined;
});
`;

const DRIVER = `
  await window.__sleep(600);
  var toast = window.__showToast;
  window.__showToast = function (t, k) { window.__toasts.push(t); return toast ? toast(t, k) : undefined; };
  var still = document.createElement("style");
  still.textContent = ".settings-sheet { animation: none !important; }";
  document.head.appendChild(still);
  document.getElementById("settings-toggle").click();
  await window.__sleep(300);
  document.querySelector('.settings-nav-item[data-pane="setup"]').click();
  await window.__sleep(300);
  document.querySelector('.settings-nav-item[data-pane="timemachine"]').click();
  await window.__sleep(500);
  var ov = document.getElementById("tm-preset-overlay"), input = document.getElementById("tm-preset-name");
  function boxes() { return [].slice.call(document.querySelectorAll("#tm-presets .tm-preset")); }
  function lit() { return boxes().map(function (b, i) { return b.classList.contains("is-on") ? i + 1 : 0; }).filter(Boolean); }
  function open() { return !ov.classList.contains("hidden"); }
  function last() { var s = window.__posts.filter(function (p) { return p[0] !== "tiles"; }); return s[s.length - 1]; }
  function sent() { return window.__posts.filter(function (p) { return p[0] !== "tiles"; }).length; }
  function tiles() { return window.__posts.filter(function (p) { return p[0] === "tiles"; }).length; }
  function hold(b) {
    var r = b.getBoundingClientRect(), at = { bubbles: true, button: 0, clientX: r.left + 5, clientY: r.top + 5, pointerId: 1 };
    b.dispatchEvent(new PointerEvent("pointerdown", at));
    return window.__sleep(650).then(function () { b.dispatchEvent(new PointerEvent("pointerup", at)); b.click(); });
  }
  T("first", { words: boxes().map(function (b) { return b.textContent.trim(); }), labels: boxes().map(function (b) { return b.getAttribute("aria-label"); }),
    lit: lit(), shut: !open(), top: document.getElementById("tm-presets").compareDocumentPosition(document.getElementById("tm-tile-list")) === Node.DOCUMENT_POSITION_FOLLOWING });

  // An empty box: a tap asks its name; Save keeps the settings in it.
  boxes()[1].click();
  await window.__sleep(100);
  T("asked", [open(), document.getElementById("tm-preset-title").textContent, input.value, input.placeholder, document.activeElement === input]);
  input.value = "Nineties";
  document.getElementById("tm-preset-save").click();
  await window.__sleep(400);
  T("saved", { shut: !open(), sent: last(), words: boxes()[1].textContent, label: boxes()[1].getAttribute("aria-label"), lit: lit(), said: window.__toasts.slice(-1)[0] });

  // Another year: none lit. A tap on it loads it again: lit, the year as it was, Home's tiles read again.
  var from = document.getElementById("tm-from");
  from.value = "1990"; from.dispatchEvent(new Event("change"));
  await window.__sleep(400);
  T("changed", lit());
  var before = tiles();
  boxes()[1].click();
  await window.__sleep(400);
  T("loaded", { sent: last(), lit: lit(), from: from.value, said: window.__toasts.slice(-1)[0], shut: !open(), home: tiles() > before });

  // A long press asks again, its name offered, and loads nothing; Cancel keeps it as it was.
  var n = sent();
  await hold(boxes()[1]);
  await window.__sleep(100);
  T("held", [open(), document.getElementById("tm-preset-title").textContent, input.value, sent() - n]);
  document.getElementById("tm-preset-cancel").click();
  await window.__sleep(200);
  T("cancelled", [!open(), sent() - n, boxes()[1].textContent]);

  // A right click asks too; Escape shuts it, and Settings stays open.
  boxes()[3].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await window.__sleep(100);
  var asked4 = [open(), document.getElementById("tm-preset-title").textContent];
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await window.__sleep(200);
  T("right_click", [asked4, !open(), sent() - n, !document.querySelector('.settings-pane[data-pane="timemachine"]').classList.contains("hidden")]);

  // Enter saves; a blank name is none, and the box shows its number.
  boxes()[2].click();
  await window.__sleep(100);
  input.value = "   ";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await window.__sleep(400);
  T("blank", { sent: last(), words: boxes()[2].textContent.trim(), label: boxes()[2].getAttribute("aria-label"), said: window.__toasts.slice(-1)[0], lit: lit() });

  // A refusal is said, and the page drawn as the server has it.
  boxes()[5].click();
  await window.__sleep(100);
  input.value = "x".repeat(25);
  document.getElementById("tm-preset-save").click();
  await window.__sleep(500);
  T("refused", { said: window.__toasts.slice(-1)[0], words: boxes()[5].textContent.trim(), empty: boxes()[5].classList.contains("is-empty") });
`;

test("Settings → Audio Time Machine's presets: kept, loaded and lit, asked again on a hold", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ name: "time-machine-presets", stub: STUB, driver: DRIVER, windowSize: "390x844", budgetMs: 30000 });
  harness.assertNoPageError(assert, r);

  await t.test("six empty boxes at the top of the page, none lit", () => {
    assert.deepEqual(r.first.words, ["1", "2", "3", "4", "5", "6"]);
    assert.deepEqual(r.first.labels, [1, 2, 3, 4, 5, 6].map((i) => "Save to preset " + i));
    assert.deepEqual(r.first.lit, []);
    assert.equal(r.first.shut, true);
    assert.equal(r.first.top, true, "the presets sit above the tiles' list");
  });

  await t.test("THE one: an empty box asks a name, keeps the settings under it, and is lit; a tap loads it again", () => {
    assert.deepEqual(r.asked, [true, "Save to preset 2", "", "2", true]);
    assert.deepEqual(r.saved.sent, ["preset", { slot: 2, save: true, name: "Nineties" }]);
    assert.equal(r.saved.shut, true);
    assert.equal(r.saved.words, "Nineties2");
    assert.equal(r.saved.label, "Load preset Nineties");
    assert.deepEqual(r.saved.lit, [2]);
    assert.equal(r.saved.said, "Saved to preset Nineties");
    assert.deepEqual(r.changed, [], "lit while the settings were no longer the preset's");
    assert.deepEqual(r.loaded.sent, ["preset", { slot: 2 }]);
    assert.deepEqual(r.loaded.lit, [2]);
    assert.equal(r.loaded.from, "", "the page not drawn with the loaded settings");
    assert.equal(r.loaded.said, "Nineties loaded");
    assert.equal(r.loaded.shut, true, "a tap on a kept preset asked its name");
    assert.equal(r.loaded.home, true, "Home's tiles not read again");
  });

  await t.test("a hold asks again with the name offered and loads nothing; Cancel and Escape keep it", () => {
    assert.deepEqual(r.held, [true, "Save to preset 2?", "Nineties", 0]);
    assert.deepEqual(r.cancelled, [true, 0, "Nineties2"]);
    assert.deepEqual(r.right_click, [[true, "Save to preset 4"], true, 0, true]);
  });

  await t.test("Enter saves, a blank name being none; a refusal is said", () => {
    assert.deepEqual(r.blank.sent, ["preset", { slot: 3, save: true, name: "" }]);
    assert.equal(r.blank.words, "3");
    assert.equal(r.blank.label, "Load preset 3");
    assert.equal(r.blank.said, "Saved to preset 3");
    assert.deepEqual(r.blank.lit, [2], "the first that matches is lit");
    assert.deepEqual(r.refused, { said: "a preset's name is 24 letters at most", words: "6", empty: true });
  });
});
