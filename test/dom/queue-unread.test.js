"use strict";
// ---------------------------------------------------------------------------
// 2.1.1-t12: the Queue tab said "Queue is empty." while a queue played. The owner, 2026-12-15, on 2.1.1-t8 and again on
// t9: a screenshot of the Queue tab, "Queue is empty.", with WPP playing Django Castle, and the app's log of the same
// minutes holding Rouen's 503s for /api/queue. Why Rouen couldn't read that queue is the server's half (its reason is
// in the log t10 saves); this is the screen's: an answer that wasn't 200 was read as a queue of nothing, because the
// 503's body has no items. It now says the queue couldn't be read, without the 503's words (they name the server's
// maker; a page other than Native mode's says "your server"), and a later read that answers puts the rows back.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = {
  zone_id: "16aa", display_name: "WPP", state: "playing",
  is_previous_allowed: true, is_next_allowed: true, is_seek_allowed: true,
  settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "WPP", is_muted: false, volume: null }],
  now_playing: { line1: "Django Castle", line2: "Django Reinhardt", line3: "Djangology",
    artists: [{ name: "Django Reinhardt", linkable: false }], length: 160, seek_position: 10 },
};

// The server's answers, in turn: 503 as Rouen gives it while it cannot read the queue, then the queue.
const STUB = `
window.__queueAnswer = { status: 503, body: { error: "Not paired with Roon Core" } };
window.__queueAsks = 0;
try { localStorage.setItem("rra-zone", "16aa"); } catch (e) {}
window.__installFetch(function (url) {
  if (url.indexOf("/api/queue") > -1) { window.__queueAsks++; return window.__json(window.__queueAnswer.body, window.__queueAnswer.status); }
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [${JSON.stringify(ZONE)}] });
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
  document.querySelector(".mt-info").click();
  await window.__sleep(500);
  function look() {
    var empty = document.getElementById("queue-empty");
    return { asks: window.__queueAsks, summary: document.getElementById("queue-summary").textContent,
      emptyShown: !!empty && !empty.classList.contains("hidden") && empty.getClientRects().length > 0,
      rows: Array.prototype.map.call(document.querySelectorAll("#queue-list li .q-title"), function (e) { return e.textContent; }),
      now: Array.prototype.map.call(document.querySelectorAll("#queue-list li.is-now .q-title"), function (e) { return e.textContent; }),
      divider: !!document.querySelector("#queue-list .q-divider") };
  }
  document.querySelector('.modal-tab[data-tab="queue"]').click();
  for (var i = 0; i < 30 && document.getElementById("queue-summary").textContent === "Loading queue…"; i++) await window.__sleep(100);
  await window.__sleep(200);
  T("unread", look());
  // The server answers again: the zone's queue moved (the poll's signal) and the tab reads it once more.
  window.__queueAnswer = { status: 200, body: { items: [
    { queue_item_id: 1, title: "Django Castle", subtitle: "Django Reinhardt", length: 160 },
    { queue_item_id: 2, title: "Minor Swing", subtitle: "Django Reinhardt", length: 195 } ], history: [] } };
  window.__queueMoved();
  for (var j = 0; j < 40 && !document.querySelector("#queue-list li .q-title"); j++) await window.__sleep(100);
  await window.__sleep(200);
  T("read", look());
  // It fails again on a live re-read: the rows and the summary stay as they are.
  window.__queueAnswer = { status: 503, body: { error: "Not paired with Roon Core" } };
  var before = window.__queueAsks;
  window.__queueMoved();
  for (var k = 0; k < 40 && window.__queueAsks === before; k++) await window.__sleep(100);
  await window.__sleep(300);
  T("relost", look());
  // And reads again: one track left.
  window.__queueAnswer = { status: 200, body: { items: [{ queue_item_id: 2, title: "Minor Swing", subtitle: "Django Reinhardt", length: 195 }], history: [] } };
  window.__queueMoved();
  for (var m = 0; m < 40 && document.querySelectorAll("#queue-list li .q-title").length !== 1; m++) await window.__sleep(100);
  await window.__sleep(200);
  T("one", look());
`;

test("the Queue tab says the queue couldn't be read, not that it is empty, when the server can't read it (2.1.1-t12)", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ stub: STUB, driver: DRIVER, name: "queue-unread", windowSize: "390x844", budgetMs: 30000 });
  harness.assertNoPageError(assert, r);

  // THE one: the owner's screenshot. A 503 is not a queue of nothing.
  assert.equal(r.unread.asks, 1, "the tab asked once: " + JSON.stringify(r.unread));
  assert.equal(r.unread.emptyShown, false, "not \"Queue is empty.\" while the server couldn't read it: " + JSON.stringify(r.unread));
  assert.match(r.unread.summary, /^Couldn't load queue: your server couldn't read it just now \(HTTP 503\)$/, "it says so");
  assert.doesNotMatch(r.unread.summary, /Roon/, "in the words of a page that says \"your server\"");
  assert.deepEqual(r.unread.rows, [], "and shows no rows");

  // A read that answers puts the queue back, the summary with it.
  assert.ok(r.read.asks >= 2, "read again: " + JSON.stringify(r.read));
  assert.deepEqual(r.read.rows, ["Django Castle", "Minor Swing"], "the queue's rows");
  assert.deepEqual(r.read.now, ["Django Castle"], "the playing one marked");
  assert.ok(r.read.divider, "under the Now playing divider");
  assert.equal(r.read.summary, "2 tracks · 5:55 remaining");
  assert.equal(r.read.emptyShown, false);

  // A live re-read that fails leaves what is on screen; the next that answers replaces it.
  assert.ok(r.relost.asks > r.read.asks, "asked again: " + JSON.stringify(r.relost));
  assert.deepEqual([r.relost.rows, r.relost.summary, r.relost.emptyShown], [r.read.rows, r.read.summary, false], "the rows and the summary kept");
  assert.deepEqual([r.one.rows, r.one.now, r.one.summary], [["Minor Swing"], ["Minor Swing"], "1 track · 3:15 remaining"]);
});
