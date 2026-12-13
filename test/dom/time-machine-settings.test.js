"use strict";
// ---------------------------------------------------------------------------
// Settings → Audio Time Machine (dev/design/time-machine.md §6, 2.0.9-t2; on the first page since 2.0.10-t1): the tiles in their order, each on or
// off and dragged by the grip; the years; the genres ticked in a dropdown and saved on Save; widening; Time Drift's
// start, step and Start again; the birthdays; the count (no Look up). Each change is sent as it is made, a refusal said.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const SETTINGS = {
  tiles: [{ id: "otd", on: true }, { id: "turning", on: true }, { id: "drift", on: true }, { id: "ago", on: true }, { id: "spin", on: true }],
  from: null, to: null, leaveOut: ["Christmas", "Comedy"], widen: true, driftFrom: 1965, driftStep: "3m", marks: [10, 25, 40, 50],
};
const PAGE = { genres: [{ name: "Rock", count: 900 }, { name: "Jazz", count: 300 }, { name: "Christmas", count: 12 }],
  days: { known: 1234, total: 2345 }, drift: { at: "1968-03-01", line: "March 1968" } };

const STUB = `
try { localStorage.setItem("rra-zone", "z1"); } catch (e) { /* storage optional */ }
window.__st = ${JSON.stringify(SETTINGS)};
window.__page = ${JSON.stringify(PAGE)};
window.__posts = []; window.__toasts = [];
function answer() { var p = JSON.parse(JSON.stringify(window.__page)); p.settings = window.__st; return window.__json(p); }
window.__installFetch(function (u, opts) {
  if (u.indexOf("/api/settings/time-machine") > -1) {
    if (opts && opts.method === "POST") {
      var body = JSON.parse(opts.body);
      window.__posts.push(["settings", body]);
      if (body.marks && body.marks.indexOf(99) > -1) return window.__json({ error: "each birthday must be 1 to 100 years" }, 400);
      if (body.from === 2000) return window.__json({ error: "From the year can't be after To the year" }, 400);
      for (var k in body) window.__st[k] = body[k];
    }
    return answer();
  }
  if (u.indexOf("/api/time-machine/drift/restart") > -1) { window.__posts.push(["restart"]); window.__page.drift = { at: "1965-01-01", line: "January 1965" }; return answer(); }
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
  // On Settings' first page, under Wall Display & Shelf (2.0.10-t1; the owner, 2026-12-13), no longer in Setup.
  var entries = [].map.call(document.querySelectorAll('.settings-view[data-view="home"] .settings-nav-item'), function (b) { return b.dataset.pane; });
  T("entry_after_shelf", entries.indexOf("timemachine") > 0 && entries.indexOf("timemachine") === entries.indexOf("display") + 1);
  T("in_setup", !!document.querySelector('.settings-pane[data-pane="setup"] .settings-nav-item[data-pane="timemachine"]'));
  document.querySelector('.settings-view[data-view="home"] .settings-nav-item[data-pane="timemachine"]').click();
  await window.__sleep(500);
  var pane = document.querySelector('.settings-pane[data-pane="timemachine"]');
  T("shown", !pane.classList.contains("hidden"));
  var list = document.getElementById("tm-tile-list");
  function names() { return [].map.call(list.querySelectorAll(".home-row-name"), function (x) { return x.textContent; }); }
  function last() { var s = window.__posts.filter(function (p) { return p[0] !== "tiles"; }); return s[s.length - 1]; }
  T("tiles", names());
  T("days", document.getElementById("tm-days").textContent);
  T("now", document.getElementById("tm-drift-now").textContent);
  T("genres_words", document.getElementById("tm-genres-words").textContent);
  T("marks_on", [].map.call(document.querySelectorAll("#tm-marks .lib-chip.is-on"), function (c) { return c.textContent; }));
  // The layout (the owner, 2026-12-11): the selects and Start again one width, Genres its own; no row on another.
  function box(id) { var b = document.getElementById(id).getBoundingClientRect(); return { w: Math.round(b.width), top: b.top, bottom: b.bottom }; }
  var ctl = ["tm-from", "tm-to", "tm-drift-from", "tm-drift-step", "tm-drift-restart"].map(box);
  var rows = [].map.call(pane.querySelectorAll(".settings-row"), function (x) { return x.getBoundingClientRect(); }).filter(function (b) { return b.height > 0; });
  var overlap = 0;
  for (var i = 1; i < rows.length; i++) if (rows[i].top < rows[i - 1].bottom + 4) overlap++;
  T("layout", { widths: ctl.map(function (b) { return b.w; }), genres: box("tm-genres-btn").w, overlap: overlap, rows: rows.length });
  T("selects", [document.getElementById("tm-from").value, document.getElementById("tm-to").value,
    document.getElementById("tm-drift-from").value, document.getElementById("tm-drift-step").value]);

  // A tile switched off.
  var cb = list.querySelectorAll('.home-row-item input[type="checkbox"]')[1];
  cb.click();
  await window.__sleep(300);
  T("off", last());
  T("home_tiles_read", window.__posts.some(function (p) { return p[0] === "tiles"; }));

  // A tile dragged: Spin a Year from the bottom to the top.
  var PID = 9;
  function fire(type, x, y, target) {
    (target || document.elementFromPoint(x, y) || document.body).dispatchEvent(new PointerEvent(type, { pointerId: PID, pointerType: "touch",
      isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
  }
  var spin = list.querySelector('[data-tile="spin"]'), grip = spin.querySelector(".home-row-grip");
  var g = grip.getBoundingClientRect(), x = g.left + g.width / 2, y = g.top + g.height / 2, h = spin.getBoundingClientRect().height;
  fire("pointerdown", x, y, grip);
  for (var i = 1; i <= 30; i++) fire("pointermove", x, y - h * 4.6 * i / 30);
  fire("pointerup", x, y - h * 4.6);
  await window.__sleep(400);
  T("dragged", last());
  T("tiles_after_drag", names());

  // The years, widening, Time Drift.
  var from = document.getElementById("tm-from");
  from.value = "1970"; from.dispatchEvent(new Event("change"));
  await window.__sleep(200);
  T("from", last());
  document.getElementById("tm-widen").click();
  await window.__sleep(200);
  T("widen", last());
  var step = document.getElementById("tm-drift-step");
  step.value = "1y"; step.dispatchEvent(new Event("change"));
  await window.__sleep(200);
  T("step", last());
  document.getElementById("tm-drift-restart").click();
  await window.__sleep(200);
  T("restart", [last(), document.getElementById("tm-drift-now").textContent]);

  // The birthdays: one more; the last one can't go.
  [].filter.call(document.querySelectorAll("#tm-marks .lib-chip"), function (c) { return c.textContent === "75"; })[0].click();
  await window.__sleep(200);
  T("mark", last());

  // The genres: opened, Jazz unticked, Christmas ticked back; nothing sent until Save; Cancel sends nothing.
  function sent() { return window.__posts.filter(function (p) { return p[0] !== "tiles"; }).length; }
  var before = sent();
  document.getElementById("tm-genres-btn").click();
  await window.__sleep(100);
  function row(n) { return [].filter.call(document.querySelectorAll("#tm-genres-list .tm-genre"), function (r) { return r.textContent === n; })[0]; }
  T("genre_rows", [].map.call(document.querySelectorAll("#tm-genres-list .tm-genre"), function (r) { return [r.textContent, r.querySelector("input").checked]; }));
  row("Jazz").querySelector("input").click();
  row("Christmas").querySelector("input").click();
  T("sent_while_open", sent() - before);
  document.getElementById("tm-genres-save").click();
  await window.__sleep(300);
  T("genres", [last(), document.getElementById("tm-genres-words").textContent, document.getElementById("tm-genres-drop").classList.contains("hidden")]);
  before = sent();
  document.getElementById("tm-genres-btn").click();
  row("Rock").querySelector("input").click();
  document.getElementById("tm-genres-cancel").click();
  await window.__sleep(200);
  T("cancelled", [sent() - before, document.getElementById("tm-genres-words").textContent]);

  // A refusal is said, and the server's settings drawn back.
  from.value = "2000"; from.dispatchEvent(new Event("change"));
  await window.__sleep(400);
  T("refused", [window.__toasts.slice(-1)[0], from.value]);

  // The count, and no Look up (the owner, 2026-12-11: Roon's dates come first).
  T("count", [document.getElementById("tm-days").textContent, !!document.getElementById("tm-look-up"),
    /Look up/.test(document.querySelector('.settings-pane[data-pane="timemachine"]').textContent)]);

  // Back goes to the first page it was opened from, not to Setup.
  pane.querySelector("[data-settings-back]").click();
  await window.__sleep(200);
  T("back", [!document.querySelector('.settings-view[data-view="home"]').classList.contains("hidden"),
    !document.querySelector('.settings-pane[data-pane="setup"]').classList.contains("hidden"), pane.querySelector("[data-settings-back]").getAttribute("aria-label")]);
`;

test("Settings → Audio Time Machine: each setting shown and sent as it changes, the genres on Save", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ name: "time-machine-settings", stub: STUB, driver: DRIVER, windowSize: "390x844", budgetMs: 30000 });
  harness.assertNoPageError(assert, r);

  await t.test("THE one: the page, on Settings' first page under Wall Display & Shelf, as the server keeps it", () => {
    assert.equal(r.entry_after_shelf, true);
    assert.equal(r.in_setup, false, "still listed in Setup too");
    assert.deepEqual(r.back, [true, false, "Back to settings"], "Back went somewhere other than the first page");
    assert.equal(r.shown, true);
    assert.deepEqual(r.tiles, ["On This Day", "Turning", "Time Drift", "A Year Ago", "Spin a Year"]);
    assert.equal(r.days, "1,234 of 2,345 albums know their release day");
    assert.equal(r.now, "Now at March 1968");
    assert.equal(r.genres_words, "All but 2", "Christmas and Comedy, Comedy listed though the library hasn't it");
    assert.deepEqual(r.marks_on, ["10", "25", "40", "50"]);
    assert.deepEqual(r.selects, ["", "", "1965", "3m"]);
  });

  await t.test("a tile switched off and dragged: all five sent in their order, and Home's tiles read again", () => {
    assert.deepEqual(r.off, ["settings", { tiles: [{ id: "otd", on: true }, { id: "turning", on: false }, { id: "drift", on: true }, { id: "ago", on: true }, { id: "spin", on: true }] }]);
    assert.equal(r.home_tiles_read, true);
    assert.deepEqual(r.dragged[1].tiles.map((x) => x.id), ["spin", "otd", "turning", "drift", "ago"]);
    assert.equal(r.dragged[1].tiles.find((x) => x.id === "turning").on, false, "the drag forgot the switch");
    assert.deepEqual(r.tiles_after_drag, ["Spin a Year", "On This Day", "Turning", "Time Drift", "A Year Ago"]);
  });

  await t.test("the years, widening, Time Drift's step and Start again, a birthday", () => {
    assert.deepEqual(r.from, ["settings", { from: 1970 }]);
    assert.deepEqual(r.widen, ["settings", { widen: false }]);
    assert.deepEqual(r.step, ["settings", { driftStep: "1y" }]);
    assert.deepEqual(r.restart, [["restart"], "Now at January 1965"]);
    assert.deepEqual(r.mark, ["settings", { marks: [10, 25, 40, 50, 75] }]);
  });

  await t.test("the genres: the library's most albums first, sent only on Save; Cancel sends nothing", () => {
    assert.deepEqual(r.genre_rows, [["Rock", true], ["Jazz", true], ["Christmas", false], ["Comedy", false]]);
    assert.equal(r.sent_while_open, 0);
    assert.deepEqual(r.genres, [["settings", { leaveOut: ["Comedy", "Jazz"] }], "All but 2", true]);
    assert.deepEqual(r.cancelled, [0, "All but 2"]);
  });

  await t.test("a refusal is said and the page drawn back; the count, and no Look up", () => {
    assert.deepEqual(r.refused, ["From the year can't be after To the year", "1970"]);
    assert.deepEqual(r.count, ["1,234 of 2,345 albums know their release day", false, false]);
  });
  await t.test("the layout: the selects and Start again one width, Genres its own, every row apart", () => {
    assert.equal(new Set(r.layout.widths).size, 1, "the controls differ in width: " + r.layout.widths.join(", "));
    assert.ok(r.layout.widths[0] >= 100, "the controls are too narrow for 3 months: " + r.layout.widths[0]);
    assert.ok(r.layout.genres >= r.layout.widths[0], "Genres narrower than the selects");
    assert.ok(r.layout.rows >= 8, "rows missing: " + r.layout.rows);
    assert.equal(r.layout.overlap, 0, "rows touching or overlapping");
  });
});

// Roon sent no genres with any album (the owner's new install, 2026-12-11): said, never an empty dropdown under "All genres".
test("Settings → Audio Time Machine: no genres from Roon is said, and there is nothing to save", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const stub = STUB.replace("window.__st = ", "window.__noGenres = true; window.__st = ")
    .replace("p.settings = window.__st;", "p.settings = window.__st; if (window.__noGenres) { p.genres = []; p.settings.leaveOut = []; }");
  const driver = `
  await window.__sleep(600);
  var still = document.createElement("style"); still.textContent = ".settings-sheet { animation: none !important; }"; document.head.appendChild(still);
  document.getElementById("settings-toggle").click(); await window.__sleep(300);
  document.querySelector('.settings-nav-item[data-pane="timemachine"]').click(); await window.__sleep(500);
  var words = document.getElementById("tm-genres-words").textContent;
  document.getElementById("tm-genres-btn").click(); await window.__sleep(200);
  function shown(id) { return document.getElementById(id).getClientRects().length > 0; }
  T("none", [words, shown("tm-genres-none"), document.getElementById("tm-genres-none").textContent, shown("tm-genres-save"), shown("tm-genres-cancel"),
    document.querySelectorAll("#tm-genres-list .tm-genre").length]);`;
  const r = harness.renderPage({ name: "time-machine-settings-no-genres", stub, driver, windowSize: "390x844", budgetMs: 20000 });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.none, ["No genres from Roon", true, "Roon sent no genres with your albums, so there are none to choose from yet.", false, true, 0]);
});

// Roon's genre tree (the owner, 2026-12-13: "only list parent genres, sub genres don't show unless tapping an expand
// arrow"; §6, 2.0.9): the genres at the top, each level most albums first (a parent the library lacks by those under
// it); an arrow shows a genre's subgenres, set in; a tick ticks those under it, a subgenre ticked ticks those above it,
// mixed shows a dash; Save sends them all.
test("Settings → Audio Time Machine: the genres in Roon's tree, subgenres under an arrow, a tick down the tree", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const TREE = Object.assign({}, PAGE, { genres: [{ name: "Rock", count: 900, parent: "Pop/Rock" }, { name: "Jazz", count: 300, parent: null },
    { name: "Bebop", count: 40, parent: "Jazz" }, { name: "Christmas", count: 12, parent: null }, { name: "Hard Bop", count: 10, parent: "Bebop" },
    { name: "Pop/Rock", count: 0, parent: null }] });
  const stub = STUB.replace(JSON.stringify(PAGE), JSON.stringify(TREE));
  const driver = `
  await window.__sleep(600);
  var still = document.createElement("style"); still.textContent = ".settings-sheet { animation: none !important; }"; document.head.appendChild(still);
  document.getElementById("settings-toggle").click(); await window.__sleep(300);
  document.querySelector('.settings-nav-item[data-pane="timemachine"]').click(); await window.__sleep(500);
  document.getElementById("tm-genres-btn").click(); await window.__sleep(200);
  function rows() { return [].map.call(document.querySelectorAll("#tm-genres-list .tm-genre"), function (r) { return r.textContent; }); }
  function line(n) { return [].filter.call(document.querySelectorAll("#tm-genres-list .tm-genre-line"), function (l) { return l.querySelector(".tm-genre").textContent === n; })[0]; }
  function box(n) { return line(n).querySelector("input"); }
  function state(n) { var b = box(n); return b.indeterminate ? "dash" : b.checked ? "on" : "off"; }
  function arrow(n) { return line(n).querySelector(".tm-genre-open"); }
  T("top", [rows(), ["Pop/Rock", "Jazz", "Christmas", "Comedy"].map(state), ["Pop/Rock", "Jazz", "Christmas", "Comedy"].map(function (n) { return !!arrow(n); }),
    arrow("Jazz").getAttribute("aria-expanded"), arrow("Jazz").getAttribute("aria-label")]);
  arrow("Jazz").click(); await window.__sleep(100);
  T("jazz_open", [rows(), arrow("Jazz").getAttribute("aria-expanded"), !!arrow("Bebop")]);
  arrow("Bebop").click(); await window.__sleep(100);
  var left = function (n) { return Math.round(box(n).getBoundingClientRect().left); };
  T("set_in", [rows(), left("Bebop") - left("Jazz"), left("Hard Bop") - left("Bebop")]);
  box("Hard Bop").focus(); box("Hard Bop").click(); await window.__sleep(100);
  T("one_out", ["Jazz", "Bebop", "Hard Bop"].map(state));
  var f = document.activeElement;
  T("focus_kept", [f && f.tagName, f && f.closest(".tm-genre-line") && f.closest(".tm-genre-line").querySelector(".tm-genre").textContent]);
  box("Jazz").click(); await window.__sleep(100);
  T("dash_ticked", ["Jazz", "Bebop", "Hard Bop"].map(state));
  box("Jazz").click(); await window.__sleep(100);
  T("all_out", [["Jazz", "Bebop", "Hard Bop"].map(state), rows().length]);
  box("Hard Bop").click(); await window.__sleep(100);
  T("up_ticked", ["Jazz", "Bebop", "Hard Bop"].map(state));
  box("Jazz").click(); await window.__sleep(100);
  document.getElementById("tm-genres-save").click(); await window.__sleep(300);
  var s = window.__posts.filter(function (p) { return p[0] === "settings"; });
  T("saved", [s[s.length - 1], document.getElementById("tm-genres-words").textContent]);`;
  const r = harness.renderPage({ name: "time-machine-settings-tree", stub, driver, windowSize: "390x844", budgetMs: 20000 });
  harness.assertNoPageError(assert, r);
  await t.test("the genres at the top only, a parent the library lacks first by those under it, arrows where there are subgenres", () => {
    assert.deepEqual(r.top, [["Pop/Rock", "Jazz", "Christmas", "Comedy"], ["on", "on", "off", "off"], [true, true, false, false],
      "false", "Show 1 subgenre of Jazz"]);
  });
  await t.test("the arrow shows the subgenres under their genre, each level set in", () => {
    assert.deepEqual(r.jazz_open, [["Pop/Rock", "Jazz", "Bebop", "Christmas", "Comedy"], "true", true]);
    assert.deepEqual(r.set_in.slice(0, 1), [["Pop/Rock", "Jazz", "Bebop", "Hard Bop", "Christmas", "Comedy"]]);
    assert.ok(r.set_in[1] >= 20 && r.set_in[2] >= 20, "each level not set in: " + JSON.stringify(r.set_in));
  });
  await t.test("a tick goes down the tree, a subgenre ticked goes up it, mixed shows a dash", () => {
    assert.deepEqual(r.one_out, ["dash", "dash", "off"]);
    assert.deepEqual(r.focus_kept, ["INPUT", "Hard Bop"], "a tick sent a keyboard's focus away from its box");
    assert.deepEqual(r.dash_ticked, ["on", "on", "on"]);
    assert.deepEqual(r.all_out, [["off", "off", "off"], 6]);
    assert.deepEqual(r.up_ticked, ["on", "on", "on"]);
  });
  await t.test("Save sends every genre left out", () => {
    assert.deepEqual(r.saved, [["settings", { leaveOut: ["Christmas", "Comedy", "Jazz", "Bebop", "Hard Bop"] }], "All but 5"]);
  });
});
