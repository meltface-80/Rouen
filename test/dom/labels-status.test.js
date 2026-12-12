"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t27 (dev/design/labels.md §5, L2): the label scan said plainly, a card at the head of the Labels list
// (public/labels-status.js) in place of the thin bar. What it says in each state (scanning a step, waiting for Roon's
// labels, Roon importing, a service stopped, up to date), that it leads the grid as the list redraws under it, follows
// the scan by polling, keeps out of a borrowing view, and goes with the list.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness, STUB, HELPERS } = require("./playlist-head-kit");

const H = 3600 * 1000;
const STUB_STATUS = `
window.__statusAsked = 0;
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
      if (url.indexOf("/api/settings/labels") > -1) return window.__json({ enabled: true });
      return routes(url, opts);
    });
  };
})();
`;

const DRIVER = HELPERS + `
  var card = function () { var c = document.querySelector(".lbl-status"); var g = document.getElementById("album-grid");
    return c ? { first: g.firstElementChild === c, state: c.dataset.state, now: (c.querySelector(".now") || {}).textContent,
      left: (c.querySelector(".left") || {}).textContent || "", why: (c.querySelector(".why") || {}).textContent || "",
      bar: c.querySelector(".bar i") ? c.querySelector(".bar i").style.width : null,
      legend: [].map.call(c.querySelectorAll(".legend span"), function (s) { return s.textContent; }),
      parts: c.querySelectorAll(".src i").length, dot: !!c.querySelector(".now .wait") } : null; };
  var labels = async function () { document.getElementById("menu-toggle").click(); await window.__sleep(200);
    document.getElementById("menu-item-labels").click(); await window.__sleep(900); };

  T("bar", !!document.getElementById("scan-progress-bar"));
  await labels();
  T("scanning", card());
  T("tiles", document.querySelectorAll("#album-grid .label-tile").length);

  // The scan moves on to waiting for Roon's labels: the next poll (4 s while it runs) says so.
  var asked = window.__statusAsked;
  window.__status = Object.assign({}, window.__status, { scanning: false, step: null, stepDone: 0, stepTotal: 0, next: null, left: null,
    waiting: { why: "roon-walk", read: 6200, of: 13300, since: 1 } });
  await window.__sleep(4500);
  T("waiting", Object.assign(card(), { polled: window.__statusAsked - asked }));

  // An artist's page borrows the grid: the card does not lead it; Back brings the list and the card back.
  window.__showArtistAlbums("Burial");
  await window.__sleep(900);
  var g = document.getElementById("album-grid");
  T("borrowed", { inGrid: !!g.querySelector(".lbl-status"), first: g.firstElementChild && g.firstElementChild.className });
  document.getElementById("topbar-back").click();
  await window.__sleep(900);
  T("back", card());

  // Left for the Playlists: the card, and its polls, go; gone as Labels is left, before any view redraws the grid.
  window.__exitLabels();
  var goneAtOnce = !document.querySelector(".lbl-status");
  await menu("playlists");
  asked = window.__statusAsked;
  await window.__sleep(4500);
  T("left", { card: !!document.querySelector(".lbl-status"), polled: window.__statusAsked - asked, goneAtOnce: goneAtOnce });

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

test("the label scan said plainly at the head of the Labels list (2.0.9-t27)", { skip: !harness.available && "no chromium" }, async (t) => {
  const R = harness.renderPage({ stub: STUB_STATUS + STUB, driver: DRIVER, name: "labels-status", windowSize: "390x844", budgetMs: 60000 });
  harness.assertNoPageError(assert, R);
  await t.test("the thin bar is gone", () => assert.equal(R.bar, false));
  await t.test("scanning: the step, its albums and the time left, then the next; the sources under it; the card leads the list", () => {
    assert.equal(R.scanning.first, true, "the card is not the first thing in the list once the labels are drawn");
    assert.equal(R.tiles, 2);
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
  await t.test("an artist's page over the list: the card does not lead its grid; Back: it leads the list again", () => {
    assert.equal(R.borrowed.inGrid, false, JSON.stringify(R.borrowed));
    assert.equal(R.back.first, true);
    assert.equal(R.back.state, "waiting");
  });
  await t.test("Labels left: the card and its polls go", () => {
    assert.deepEqual(R.left, { card: false, polled: 0, goneAtOnce: true });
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
