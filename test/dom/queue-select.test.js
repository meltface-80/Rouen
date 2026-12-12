"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t16 (public/queue-select.js, dev/design/queue-select.md §1): in the Queue tab, Select marks tracks still to
// come; the bar offers Play next, Move to end and Remove, each sent by the rows' queue_item_ids to
// POST /api/roon-queue/edit. Offered only where GET /api/roon-queue/edit says so; a queue too long to read shows Select
// dimmed and says why. The one playing is never offered, and a tap that picks a row does not play from it.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = {
  zone_id: "z1", display_name: "Living Room", state: "playing",
  is_previous_allowed: true, is_next_allowed: true, is_seek_allowed: true,
  settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }],
  now_playing: {
    line1: "Current Track", line2: "Current Artist", line3: "Current Album",
    artists: [{ name: "Current Artist", linkable: false }], length: 300, seek_position: 10,
  },
};

/** @param {{ offered?: any, edit?: any }} o */
const stub = (o = {}) => `
window.__edits = [];
window.__offerAsks = 0;
window.__plays = 0;
window.__queueReads = 0;
try { localStorage.setItem("rra-zone", "z1"); } catch (e) {}
window.__installFetch(function (url, opts) {
  if (url.indexOf("/api/roon-queue/edit") > -1) {
    if (opts && opts.method === "POST") {
      window.__edits.push(JSON.parse(opts.body));
      var e = ${JSON.stringify(o.edit || { ok: true, done: 2, gone: [] })};
      var sent = window.__json(e, e.ok ? 200 : 409);
      if (!window.__slowEdit) return sent;
      return new Promise(function (done) { setTimeout(function () { done(sent); }, window.__slowEdit); });
    }
    window.__offerAsks++;
    // __offers: answers given in turn before the usual one.
    if (window.__offers && window.__offers.length) return window.__json(window.__offers.shift());
    return window.__json(${JSON.stringify(o.offered || { offered: true })});
  }
  if (url.indexOf("/api/play-from-here") > -1) { window.__plays++; return window.__json({ ok: true }); }
  if (url.indexOf("/api/queue") > -1) {
    window.__queueReads++;
    var items = [
      { queue_item_id: 216, title: "Current Track", subtitle: "Current Artist", length: 300 },
      { queue_item_id: 217, title: "Sapien",        subtitle: "B",              length: 280 },
      { queue_item_id: 218, title: "Day by Day",    subtitle: "C",              length: 200 },
      { queue_item_id: 287, title: "Nine Acre Court", subtitle: "D",            length: 190 }
    ];
    // __extra: the queue as Roon has moved it on (one track more); __slow: an answer that takes that long.
    if (window.__extra) items.push({ queue_item_id: 288, title: "Feeling Holy", subtitle: "E", length: 150 });
    var answer = window.__json({ items: items, history: [] });
    if (!window.__slow) return answer;
    return new Promise(function (done) { setTimeout(function () { done(answer); }, window.__slow); });
  }
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  if (url.indexOf("/api/random-albums") > -1)
    return window.__json({ albums: [], total: 0, filtered: false });
  return undefined;
});
`;

const HELPERS = `
  function head() { return document.querySelector("#queue-list li.q-live-head"); }
  function sel()  { return head() && head().querySelector(".q-history-select"); }
  function act(name) { return head().querySelector('.q-hist-act[data-act="' + name + '"]'); }
  function live() {
    return Array.prototype.filter.call(document.querySelectorAll("#queue-list > li"), function (li) {
      return li.querySelector(".q-title") && !li.classList.contains("q-hist-row");
    });
  }
  function row(title) {
    return live().filter(function (li) { return li.querySelector(".q-title").textContent === title; })[0];
  }
  function order() {
    return Array.prototype.map.call(document.querySelectorAll("#queue-list > li"), function (li) {
      if (li.classList.contains("q-live-head")) return "[select]";
      if (li.classList.contains("q-divider")) return "[now playing]";
      var t = li.querySelector(".q-title");
      return t ? t.textContent : "?";
    });
  }
  function toastText() { var t = document.getElementById("toast"); return t ? t.textContent : null; }
  async function openQueue() {
    var mt = document.getElementById("mini-transport");
    for (var w = 0; w < 40 && mt.classList.contains("hidden"); w++) await window.__sleep(100);
    document.querySelector(".mt-info").click();
    await window.__sleep(500);
    document.querySelector('.modal-tab[data-tab="queue"]').click();
    await window.__sleep(600);
  }
  async function confirmYes() {
    for (var i = 0; i < 20; i++) {
      var ov = document.getElementById("confirm-overlay");
      if (ov && !ov.classList.contains("hidden")) break;
      await window.__sleep(50);
    }
    T("confirm_text", document.getElementById("confirm-msg") ? document.getElementById("confirm-msg").textContent : null);
    document.getElementById("confirm-yes").click();
    await window.__sleep(500);
  }
`;

test("Select marks tracks to come, and Play next sends their ids", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({
    name: "queue-select", windowSize: "390x844", stub: stub(),
    driver: `
      ${HELPERS}
      function has(title) { return !!row(title); }
      function confirmOpen() { var ov = document.getElementById("confirm-overlay"); return !!(ov && !ov.classList.contains("hidden")); }
      await window.__sleep(400);
      await openQueue();
      T("order", order());
      T("sel_text", sel() ? sel().textContent : null);
      T("actions_hidden", head().querySelector(".q-hist-actions").classList.contains("hidden"));
      T("asks", window.__offerAsks);

      sel().click();
      await window.__sleep(100);
      T("sel_text_on", sel().textContent);
      T("now_has_tick", !!document.querySelector("#queue-list li.is-now .q-live-tick"));
      T("next_disabled_empty", act("next").disabled);
      row("Nine Acre Court").click();
      row("Sapien").click();
      await window.__sleep(200);
      T("confirm_while_picking", confirmOpen());
      T("count", head().querySelector(".q-hist-count").textContent);
      T("picked", live().filter(function (li) { return li.classList.contains("q-live-picked"); })
        .map(function (li) { return li.querySelector(".q-title").textContent; }));
      T("plays_while_picking", window.__plays);
      // A tap on the one playing picks nothing.
      document.querySelector("#queue-list li.is-now").click();
      await window.__sleep(100);
      T("count_after_now", head().querySelector(".q-hist-count").textContent);
      var reads = window.__queueReads;
      var headBefore = head();
      act("next").click();
      await window.__sleep(900);
      T("kept_in_place", [head() === headBefore, document.getElementById("queue-summary").textContent.indexOf("Loading") === -1,
        live().some(function (li) { return li.hasAttribute("aria-selected"); })]);
      T("edits", JSON.parse(JSON.stringify(window.__edits)));
      T("toast", toastText());
      T("sel_text_after", sel() ? sel().textContent : null);
      T("reread", window.__queueReads - reads);
      T("asks_after", window.__offerAsks);

      // A silent re-read (the queue moved in Roon): rebuilt, and what is offered is not asked again.
      window.__extra = true;
      window.__queueMoved();
      await window.__sleep(600);
      T("silent", [has("Feeling Holy"), window.__offerAsks, !!head()]);

      // The queue moving while a selection is open: the re-read waits, and the picks stay.
      sel().click();
      row("Sapien").click();
      window.__extra = false;
      var before = window.__queueReads;
      window.__queueMoved();
      await window.__sleep(1500);
      T("waits", [window.__queueReads - before, head().querySelector(".q-hist-count").textContent, has("Feeling Holy")]);
      sel().click();
      await window.__sleep(600);
      T("after_done", has("Feeling Holy"));

      // A re-read already in the air when Select is tapped: its answer waits too.
      window.__slow = 1200;
      window.__extra = true;
      window.__queueMoved();
      await window.__sleep(150);
      sel().click();
      row("Day by Day").click();
      await window.__sleep(1600);
      T("in_air", [has("Feeling Holy"), head().querySelector(".q-hist-count").textContent]);

      // One change at a time: a second tap while the first is in the air sends nothing.
      window.__slow = 0;
      window.__slowEdit = 600;
      var sentBefore = window.__edits.length;
      act("end").click();
      await window.__sleep(50);
      act("end").click();
      await window.__sleep(1200);
      T("once", window.__edits.length - sentBefore);

      // The module's own word on selecting: only while the Queue tab is on screen, so a selection left open under a
      // closed tab never holds every live update back.
      var shown = true;
      var q = window.RouenQueueSelect.create({ zoneId: function () { return "z1"; }, isOpen: function () { return shown; }, reload: function () {} });
      var ul = document.createElement("ul");
      var li = document.createElement("li");
      ul.appendChild(li);
      document.body.appendChild(ul);
      q.mount(ul, [{ li: li, item: { queue_item_id: 217, title: "Sapien" } }]);
      await window.__sleep(200);
      ul.querySelector(".q-history-select").click();
      var selOpen = q.selecting();
      shown = false;
      T("is_open", [selOpen, q.selecting()]);
    `,
  });
  harness.assertNoPageError(assert, r);

  await t.test("the bar sits between the one playing and the tracks to come, offered once asked", () => {
    assert.deepEqual(r.order, ["[now playing]", "Current Track", "[select]", "Sapien", "Day by Day", "Nine Acre Court"]);
    assert.equal(r.sel_text, "Select");
    assert.equal(r.actions_hidden, true);
    assert.equal(r.asks, 1);
  });
  await t.test("selecting: Done; picks by tap, never the one playing; a pick neither plays nor asks to", () => {
    assert.equal(r.sel_text_on, "Done");
    assert.equal(r.now_has_tick, false);
    assert.equal(r.next_disabled_empty, true);
    assert.equal(r.count, "2 selected");
    assert.deepEqual(r.picked, ["Sapien", "Nine Acre Court"]);
    assert.equal(r.confirm_while_picking, false, "a tap that picks a row must not ask to play from it");
    assert.equal(r.plays_while_picking, 0);
    assert.equal(r.count_after_now, "2 selected");
  });
  await t.test("Play next sends the zone, the action and the ids; says it; ends the selection; reads the queue again", () => {
    assert.equal(r.edits.length, 1);
    assert.equal(r.edits[0].zone_or_output_id, "z1");
    assert.equal(r.edits[0].action, "next");
    assert.deepEqual(r.edits[0].ids.slice().sort(), [217, 287]);
    assert.equal(r.toast, "2 tracks will play next");
    assert.equal(r.sel_text_after, "Select");
    assert.equal(r.reread, 1);
    assert.equal(r.asks_after, 1, "a yes is kept for the zone");
    assert.deepEqual(r.kept_in_place, [true, true, false],
      "read again quietly where it is (the review: a fresh read emptied the list and went back to the top); no row says selected outside a selection");
  });
  await t.test("a silent re-read rebuilds the rows and the bar without asking again", () => {
    assert.deepEqual(r.silent, [true, 1, true]);
  });
  await t.test("a silent re-read waits while a selection is open, as the history's does, and runs once it ends", () => {
    assert.deepEqual(r.waits, [0, "1 selected", true]);
    assert.equal(r.after_done, false);
  });
  await t.test("a re-read already in the air when Select is tapped doesn't rebuild under the picks", () => {
    assert.deepEqual(r.in_air, [false, "1 selected"]);
  });
  await t.test("one change at a time; selecting counts only while the tab is on screen", () => {
    assert.equal(r.once, 1);
    assert.deepEqual(r.is_open, [true, false]);
  });
});

test("Remove asks first; Move to end sends end; a refusal is said with what had gone", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({
    name: "queue-select-remove", windowSize: "390x844",
    stub: stub({ edit: { ok: false, error: "Those tracks have left the queue, or are playing now: nothing was changed.", gone: [218] } }),
    driver: `
      ${HELPERS}
      await window.__sleep(400);
      await openQueue();
      sel().click();
      row("Day by Day").click();
      await window.__sleep(100);
      act("remove").click();
      for (var c = 0; c < 20 && document.getElementById("confirm-overlay").classList.contains("hidden"); c++) await window.__sleep(50);
      document.getElementById("confirm-no").click();
      await window.__sleep(300);
      T("after_cancel", [window.__edits.length, head().querySelector(".q-hist-count").textContent]);
      act("remove").click();
      await confirmYes();
      await window.__sleep(400);
      T("edits", JSON.parse(JSON.stringify(window.__edits)));
      T("toast", toastText());
      await window.__sleep(800);
      sel().click();
      row("Sapien").click();
      act("end").click();
      await window.__sleep(600);
      T("edits2", window.__edits);
      // Clear empties the picks and keeps selecting.
      sel().click();
      row("Sapien").click();
      act("clear").click();
      await window.__sleep(100);
      T("after_clear", [head().querySelector(".q-hist-count").textContent, sel().textContent]);
    `,
  });
  harness.assertNoPageError(assert, r);

  await t.test("Remove names the track and asks before anything is sent", () => {
    assert.deepEqual(r.after_cancel, [0, "1 selected"], "Cancel sends nothing and keeps the pick");
    assert.equal(r.confirm_text, 'Remove "Day by Day" from the queue?');
    assert.deepEqual(r.edits, [{ zone_or_output_id: "z1", action: "remove", ids: [218] }]);
  });
  await t.test("a refusal is said, with how many had left", () => {
    assert.equal(r.toast, "Those tracks have left the queue, or are playing now: nothing was changed.; 1 track had left the queue");
  });
  await t.test("Move to end sends end; Clear empties the picks", () => {
    assert.deepEqual(r.edits2[1], { zone_or_output_id: "z1", action: "end", ids: [217] });
    assert.deepEqual(r.after_clear, ["Tap tracks to choose them", "Done"]);
  });
});

test("not offered: no bar, and a tap plays from the row as before; too long: Select dimmed, saying why", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const off = harness.renderPage({
    name: "queue-select-off", windowSize: "390x844", stub: stub({ offered: { offered: false, why: "Native mode is off." } }),
    driver: `
      ${HELPERS}
      await window.__sleep(400);
      await openQueue();
      T("head", !!head());
      T("ticks", document.querySelectorAll("#queue-list .q-live-tick").length);
      row("Sapien").click();
      await window.__sleep(300);
      T("confirm", document.getElementById("confirm-msg") ? document.getElementById("confirm-msg").textContent : null);
    `,
  });
  harness.assertNoPageError(assert, off);
  await t.test("nothing new on screen, and Play from here still asked for", () => {
    assert.equal(off.head, false);
    assert.equal(off.ticks, 0);
    assert.equal(off.confirm, 'Play from "Sapien"?');
  });

  const later = harness.renderPage({
    name: "queue-select-later", windowSize: "390x844", stub: stub(),
    driver: `
      ${HELPERS}
      window.__offers = [{ offered: false, why: "Native mode isn't connected to your server right now." }];
      await window.__sleep(400);
      await openQueue();
      T("first", !!head());
      window.__extra = true;
      window.__queueMoved();
      await window.__sleep(600);
      T("then", [!!head(), window.__offerAsks]);
    `,
  });
  harness.assertNoPageError(assert, later);
  await t.test("a no is asked again at the next read: native mode connecting brings Select (the review)", () => {
    assert.equal(later.first, false);
    assert.deepEqual(later.then, [true, 2]);
  });

  const long = harness.renderPage({
    name: "queue-select-long", windowSize: "390x844",
    stub: stub({ offered: { offered: false, tooLong: true, why: "This queue holds 1500 tracks with what it already played, more than the 1000 Rouen reads to change it." } }),
    driver: `
      ${HELPERS}
      await window.__sleep(400);
      await openQueue();
      T("dim", sel() ? sel().classList.contains("is-unoffered") : null);
      sel().click();
      await window.__sleep(100);
      T("toast", toastText());
      T("on", sel().textContent);
    `,
  });
  harness.assertNoPageError(assert, long);
  await t.test("Select dimmed; a tap says why and selects nothing", () => {
    assert.equal(long.dim, true);
    assert.match(String(long.toast), /1500 tracks .* more than the 1000/);
    assert.equal(long.on, "Select");
  });
});
