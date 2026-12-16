"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t27 (dev/design/labels.md §5, L2): the label scan said plainly, a card in place of the thin bar; 2.1.1-t17
// (#679) moved it from the head of the Labels list to Settings → Record labels, under Label data and Force rescan
// (public/labels-status.js). What it says in each state (scanning a step, waiting for Roon's labels, Roon importing, a
// service stopped, up to date); that it is there only while that page is open and Record labels is on, follows the
// scan by polling, asks again at once when Force rescan begins, and goes, with its polls, when the page is left,
// Settings closed or the switch turned off; and that the Labels screen is the labels alone.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness, STUB, HELPERS } = require("./playlist-head-kit");

const H = 3600 * 1000;
const STUB_STATUS = `
window.__statusAsked = 0;
window.__labelsOn = true;
window.__refuse = false;
window.__slow = 0;
window.__startsScan = null;
window.__status = { scanning: true, progress: 0.5, count: 2, builtAt: null, step: "musicbrainz", stepDone: 312, stepTotal: 1140,
  next: "discogs", left: 1200, waiting: null, nextAt: null,
  sources: { albums: 13300, yours: 0, files: 2100, roon: 9950, outside: 640, none: 610 } };
(function () {
  var install = window.__installFetch;
  window.__installFetch = function (routes) {
    install(function (url, opts) {
      if (url.indexOf("/api/labels-scan-status") > -1) { window.__statusAsked++; return window.__json(window.__status); }
      if (url.indexOf("/api/filters/labels") > -1)
        return window.__json({ labels: [{ name: "Hyperdub", albumCount: 3 }, { name: "Warp", albumCount: 5 }], scanning: true, progress: 0.4 });
      if (url.indexOf("/api/settings/labels") > -1) {
        if (opts && opts.method === "POST") {
          if (window.__refuse) return window.__json({ error: "Couldn't save" }, 500);
          window.__labelsOn = !!JSON.parse(opts.body).enabled;
          if (window.__labelsOn && window.__startsScan) window.__status = window.__startsScan;   // the server begins the scan
          return window.__json({ ok: true });
        }
        var answer = window.__json({ enabled: window.__labelsOn, count: 2, scanning: true });
        return window.__slow ? new Promise(function (ok) { setTimeout(function () { ok(answer); }, window.__slow); }) : answer;
      }
      if (url.indexOf("/api/labels/rescan-force") > -1) return window.__json({ ok: true });
      if (url.indexOf("/api/settings/label-folder-depth") > -1) {
        if (opts && opts.method === "POST") {
          if (window.__startsScan) window.__status = window.__startsScan;   // a new depth re-runs the scan
          return window.__json({ ok: true, rescanning: true });
        }
        return window.__json({ depth: 0 });
      }
      return routes(url, opts);
    });
  };
})();
`;

const DRIVER = HELPERS + `
  var block = function () { return document.getElementById("force-rescan-btn").closest(".settings-block"); };
  var card = function () { var c = document.querySelector(".lbl-status");
    return c ? { inBlock: c.parentElement === block(), last: block().lastElementChild === c, state: c.dataset.state,
      now: (c.querySelector(".now") || {}).textContent, left: (c.querySelector(".left") || {}).textContent || "",
      why: (c.querySelector(".why") || {}).textContent || "", bar: c.querySelector(".bar i") ? c.querySelector(".bar i").style.width : null,
      legend: [].map.call(c.querySelectorAll(".legend span"), function (s) { return s.textContent; }),
      parts: c.querySelectorAll(".src i").length, dot: !!c.querySelector(".now .wait") } : null; };
  var nav = async function (name) { document.querySelector('.settings-nav-item[data-pane="' + name + '"]').click(); await window.__sleep(500); };
  var back = async function () { document.querySelector('.settings-pane[data-pane="labels"] [data-settings-back]').click(); await window.__sleep(100); };
  var quiet = async function () { var at = window.__statusAsked; await window.__sleep(4500); return window.__statusAsked - at; };
  var toggle = async function () { var t = document.getElementById("labels-enabled"); t.click(); await window.__sleep(700); return t.checked; };

  T("bar", !!document.getElementById("scan-progress-bar"));

  // The Labels screen: its labels, and no card.
  document.getElementById("menu-toggle").click(); await window.__sleep(200);
  document.getElementById("menu-item-labels").click(); await window.__sleep(900);
  T("screen", { card: !!document.querySelector(".lbl-status"), tiles: document.querySelectorAll("#album-grid .label-tile").length });
  window.__exitLabels();

  // Settings at its list: no card, and nothing asked.
  document.getElementById("settings-toggle").click();
  T("list", { card: !!document.querySelector(".lbl-status"), polled: await quiet() });

  // Setup → Record labels: the card, under Label data, Force rescan and its note.
  await nav("setup"); await nav("labels");
  T("scanning", card());

  // The scan moves on to waiting for Roon's labels: the next poll (4 s while it runs) says so.
  window.__status = Object.assign({}, window.__status, { scanning: false, step: null, stepDone: 0, stepTotal: 0, next: null, left: null,
    waiting: { why: "roon-walk", read: 6200, of: 13300, since: 1 } });
  var asked = window.__statusAsked;
  await window.__sleep(4500);
  T("waiting", Object.assign(card(), { polled: window.__statusAsked - asked }));

  // Force rescan begun: asked again at once, not at the next poll.
  window.__status = Object.assign({}, window.__status, { scanning: true, waiting: null });
  asked = window.__statusAsked;
  document.getElementById("force-rescan-btn").click();
  await window.__sleep(800);
  T("rescan", Object.assign(card(), { polled: window.__statusAsked - asked }));

  // Back to Setup: the card goes at once, and its polls with it.
  await back();
  var goneAtOnce = !document.querySelector(".lbl-status");
  T("left", { card: !!document.querySelector(".lbl-status"), polled: await quiet(), goneAtOnce: goneAtOnce });

  // In again, then Settings closed: the same.
  await nav("labels");
  var again = !!card();
  document.querySelector("[data-settings-close]").click();
  await window.__sleep(100);
  T("closed", { again: again, card: !!document.querySelector(".lbl-status"), polled: await quiet() });

  // Record labels switched off on its page: the card goes; on again, it is back.
  document.getElementById("settings-toggle").click(); await window.__sleep(300);
  await nav("setup"); await nav("labels");
  var before = !!card();
  var off = await toggle();
  T("off", { before: before, checked: off, card: !!document.querySelector(".lbl-status"), polled: await quiet() });
  // On again: the card is back, and says the scan the switch began, not what the server said before it was on.
  var idle = Object.assign({}, window.__status, { scanning: false, step: null, stepDone: 0, stepTotal: 0, next: null, left: null,
    waiting: null, builtAt: Date.now() - 3600 * 1000, nextAt: Date.now() + 3600 * 1000 });
  window.__status = idle;
  window.__startsScan = Object.assign({}, idle, { scanning: true, step: "itunes", stepDone: 1, stepTotal: 40 });
  var on = await toggle();
  T("on", { checked: on, card: !!card(), state: card() && card().state });

  // The scan idle again, then a new folder depth saved, which re-runs it: the card says so at once, not in 30 s.
  window.__status = idle;
  await window.__sleep(4500);
  var idleSays = card().state;
  document.getElementById("label-folder-depth-input").value = "2";
  document.getElementById("label-folder-depth-save").click();
  await window.__sleep(700);
  T("depth", { before: idleSays, after: card().state });
  window.__startsScan = null;

  // Switched off, and the server refuses: the switch goes back on, and so does the card.
  window.__refuse = true;
  var refused = await toggle();
  T("refused", { checked: refused, card: !!card() });
  window.__refuse = false;

  // Settings opened afresh with Record labels off on the server: the page shows no card.
  document.querySelector("[data-settings-close]").click(); await window.__sleep(100);
  window.__labelsOn = false;
  document.getElementById("settings-toggle").click(); await window.__sleep(600);
  await nav("setup"); await nav("labels");
  T("offAtOpen", { checked: document.getElementById("labels-enabled").checked, card: !!document.querySelector(".lbl-status") });

  // Turned on elsewhere, and Settings' read answers only once the page is open: the card comes as the switch is set.
  document.querySelector("[data-settings-close]").click(); await window.__sleep(100);
  window.__labelsOn = true; window.__slow = 2000;
  document.getElementById("settings-toggle").click();
  await nav("setup"); await nav("labels");
  var early = { checked: document.getElementById("labels-enabled").checked, card: !!document.querySelector(".lbl-status") };
  await window.__sleep(1800);
  T("lateOn", { early: early, checked: document.getElementById("labels-enabled").checked, card: !!card() });
  window.__slow = 0;

  // What it says in each state, from the module's own wording (fixed now).
  var now = 1765500000000, say = window.__labelsStatus.say;
  var base = { scanning: false, step: null, stepDone: 0, stepTotal: 0, next: null, left: null, waiting: null, builtAt: now - 2 * ${H}, nextAt: now + 10 * ${H} };
  T("says", {
    done: say(base, now),
    justNow: say(Object.assign({}, base, { builtAt: now - 1000, nextAt: null }), now).left,
    itunes: say(Object.assign({}, base, { scanning: true, step: "itunes", stepDone: 30, stepTotal: 4000, next: "qobuz", left: 30 }), now),
    files: say(Object.assign({}, base, { scanning: true, step: "files", stepDone: 10, stepTotal: 900, next: "bandcamp" }), now),
    discogs: say(Object.assign({}, base, { scanning: true, step: "discogs", stepDone: 1, stepTotal: 50, left: 4 * 3600 + 600 }), now),
    starting: say(Object.assign({}, base, { scanning: true }), now).now,
    notYet: say(Object.assign({}, base, { waiting: { why: "roon-walk", read: 0, of: 0 } }), now),
    importing: say(Object.assign({}, base, { waiting: { why: "importing" } }), now),
    stopped: say(Object.assign({}, base, { waiting: { why: "stopped", services: ["iTunes", "MusicBrainz", "Discogs"] } }), now),
    never: say(Object.assign({}, base, { builtAt: null, nextAt: null, waiting: { why: "stopped", services: ["iTunes"] } }), now).left,
    none: say(Object.assign({}, base, { builtAt: null, nextAt: null }), now),
    overdue: say(Object.assign({}, base, { nextAt: now - 1000 }), now).left,
  });
`;

test("the label scan said plainly, in Settings → Record labels (2.0.9-t27, moved by 2.1.1-t17)", { skip: !harness.available && "no chromium" }, async (t) => {
  const R = harness.renderPage({ stub: STUB_STATUS + STUB, driver: DRIVER, name: "labels-status", windowSize: "390x844", budgetMs: 90000 });
  harness.assertNoPageError(assert, R);
  await t.test("the thin bar is gone", () => assert.equal(R.bar, false));
  await t.test("the Labels screen is its labels alone: no card (#679)", () => {
    assert.deepEqual(R.screen, { card: false, tiles: 2 });
  });
  await t.test("Settings at its list: no card, nothing asked", () => {
    assert.deepEqual(R.list, { card: false, polled: 0 });
  });
  await t.test("Record labels: the card is the last thing in the Label data block, under Force rescan", () => {
    assert.ok(R.scanning, "no card on the Record labels page");
    assert.equal(R.scanning.inBlock, true);
    assert.equal(R.scanning.last, true);
  });
  await t.test("scanning: the step, its albums and the time left, then the next; the sources under it", () => {
    assert.equal(R.scanning.state, "scanning");
    assert.equal(R.scanning.now, "Asking MusicBrainz");
    assert.equal(R.scanning.left, "312 of 1,140 albums · about 20 min left");
    assert.equal(R.scanning.why, "Then Discogs. Albums Roon has labelled are not asked about.");
    assert.equal(R.scanning.bar, "27%");
    assert.deepEqual(R.scanning.legend, ["Roon 9,950", "Your files 2,100", "Outside services 640", "None yet 610"], "Yours shown with none");
    assert.equal(R.scanning.parts, 4);
    assert.equal(R.scanning.dot, false);
  });
  await t.test("waiting for Roon's labels: how far Roon has read, said at the next poll", () => {
    assert.ok(R.waiting.polled >= 1, JSON.stringify(R.waiting));
    assert.deepEqual([R.waiting.state, R.waiting.now, R.waiting.left, R.waiting.bar], ["waiting", "Waiting for Roon's labels", "6,200 of 13,300 albums read", "47%"]);
    assert.equal(R.waiting.dot, true, "a wait is marked as one");
    assert.match(R.waiting.why, /^Your files are done\. Outside services are asked only about albums Roon has no label for/);
  });
  await t.test("Force rescan begun: the card asks at once and says the scan", () => {
    assert.ok(R.rescan.polled >= 1, JSON.stringify(R.rescan));
    assert.equal(R.rescan.state, "scanning");
  });
  await t.test("the page left: the card goes at once, and its polls", () => {
    assert.deepEqual(R.left, { card: false, polled: 0, goneAtOnce: true });
  });
  await t.test("Settings closed: the card and its polls go", () => {
    assert.deepEqual(R.closed, { again: true, card: false, polled: 0 });
  });
  await t.test("Record labels off: no card, nothing asked; on again: the card", () => {
    assert.deepEqual(R.off, { before: true, checked: false, card: false, polled: 0 });
    assert.deepEqual(R.on, { checked: true, card: true, state: "scanning" }, "the card says the scan the switch began");
  });
  await t.test("a new folder depth saved: the card says the scan it re-runs at once", () => {
    assert.deepEqual(R.depth, { before: "done", after: "scanning" });
  });
  await t.test("the server refuses the switch: it goes back on, and the card with it", () => {
    assert.deepEqual(R.refused, { checked: true, card: true });
  });
  await t.test("Record labels off on the server as Settings opens: no card", () => {
    assert.deepEqual(R.offAtOpen, { checked: false, card: false });
  });
  await t.test("Settings' read answering after the page is open: the card comes with the switch", () => {
    assert.deepEqual(R.lateOn, { early: { checked: false, card: false }, checked: true, card: true });
  });
  await t.test("each state in plain words", () => {
    const s = R.says;
    assert.deepEqual([s.done.state, s.done.now, s.done.left, s.done.bar], ["done", "Labels up to date", "checked 2 h ago · next in 10 h", null]);
    assert.equal(s.justNow, "checked just now");
    assert.deepEqual([s.itunes.now, s.itunes.left, s.itunes.why], ["Asking iTunes", "30 of 4,000 albums · less than a minute left",
      "Then Qobuz. Albums Roon has labelled are not asked about."]);
    assert.deepEqual([s.files.now, s.files.left, s.files.why], ["Reading your files", "10 of 900 albums", "Your files' labels come first. Then asking Bandcamp."],
      "no time while the files are read");
    assert.deepEqual([s.discogs.left, s.discogs.why], ["1 of 50 albums · about 4 h left", "Albums Roon has labelled are not asked about."]);
    assert.equal(s.starting, "Starting the label scan");
    assert.deepEqual([s.notYet.left, s.notYet.bar], ["Roon has not started reading yet", null]);
    assert.deepEqual([s.importing.state, s.importing.now, s.importing.wait], ["importing", "Waiting for Roon's import", true]);
    assert.deepEqual([s.stopped.state, s.stopped.now, s.stopped.left], ["stopped", "Stopped asking iTunes, MusicBrainz and Discogs", "checked 2 h ago · next in 10 h"]);
    assert.equal(s.stopped.why, "iTunes, MusicBrainz and Discogs stopped answering, so the albums still to ask wait for the next scan.");
    assert.deepEqual([s.none.state, s.none.now, s.none.left], ["none", "Labels not checked yet", ""], "never scanned is not up to date");
    assert.equal(s.never, "", "never checked, no rescan known: nothing said");
    assert.equal(s.overdue, "checked 2 h ago", "a rescan time gone by is not said");
  });
});

test("the Labels screen with no labels yet, while the scan runs, points to Settings → Record labels (2.1.1-t17)", { skip: !harness.available && "no chromium" }, async () => {
  const EMPTY = `
(function () {
  var install = window.__installFetch;
  window.__installFetch = function (routes) {
    install(function (url, opts) {
      if (url.indexOf("/api/filters/labels") > -1) return window.__json({ labels: [], scanning: true, progress: 0.1 });
      if (url.indexOf("/api/settings/labels") > -1) return window.__json({ enabled: true, count: 0, scanning: true });
      return routes(url, opts);
    });
  };
})();
`;
  const R = harness.renderPage({ stub: EMPTY + STUB, name: "labels-empty", windowSize: "390x844", driver: HELPERS + `
  document.getElementById("menu-toggle").click(); await window.__sleep(200);
  document.getElementById("menu-item-labels").click(); await window.__sleep(900);
  var b = document.getElementById("status-banner");
  T("empty", { banner: b && !b.classList.contains("hidden") ? b.textContent : null, card: !!document.querySelector(".lbl-status") });
` });
  harness.assertNoPageError(assert, R);
  assert.deepEqual(R.empty, { banner: "Looking up your record labels. Settings → Record labels says how far the scan has come.", card: false });
});
