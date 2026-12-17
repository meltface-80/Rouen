"use strict";
// ---------------------------------------------------------------------------
// When Random Album Radio may top a zone up (lib/radio-gate.js, 2.1.2-t15).
//
// The owner, 2026-12-17, a box set's disc played from Rouen with the radio on: "it's put two tracks at the top of the
// queue followed by a random album and then the remaining tracks of that disc". The log showed why: the disc's tracks
// go to Roon one at a time, the first one's Play Now left the queue at one track (remaining=1), and the radio read that
// as a queue running out and appended an album 230ms later, between the second track and the third. Roon adds a disc in
// one go, so its own radio never saw the gap. A play route's request now holds the top-up for its zone while it is
// answered and a moment after, and the zone is looked at again once the run has settled.
//
// Also the hold after an append and the re-look that follows it, moved out of index.js unchanged.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createRadioGate, APPEND_HOLD_MS, SETTLE_MS } = require("../../lib/radio-gate");

/** A gate on a clock of its own: timers fire only when the clock is moved on. */
function rig() {
  let clock = 1000000;
  /** @type {Array<{ fn: () => void, at: number, done: boolean }>} */
  const timers = [];
  const handled = [];
  const gate = createRadioGate({
    handle: (zid) => handled.push(zid),
    zoneOf: (id) => (id === "out1" ? "z1" : id),
    now: () => clock,
    setTimer: /** @type {any} */ ((fn, ms) => { const t = { fn, at: clock + ms, done: false, unref() {} }; timers.push(t); return t; }),
    clearTimer: /** @type {any} */ ((t) => { if (t) t.done = true; }),
  });
  function advance(ms) {
    clock += ms;
    for (let fired = true; fired;) {
      fired = false;
      for (const t of timers) if (!t.done && t.at <= clock) { t.done = true; fired = true; t.fn(); }
    }
  }
  /** A request through the middleware; its answer given with .answer(), or the client gone with .gone(). */
  function send(pathName, body, method) {
    const res = new EventEmitter();
    let passed = false;
    gate.playing({ method: method || "POST", path: pathName, body }, res, () => { passed = true; });
    assert.equal(passed, true, "the request goes on to its route");
    return { answer: () => res.emit("finish"), gone: () => res.emit("close") };
  }
  return { gate, advance, send, handled };
}

test("a run of Rouen's own plays holds the radio's top-up for its zone", async (t) => {
  await t.test("THE one: a disc's tracks sent one at a time are not split by a random album", () => {
    const { gate, advance, send, handled } = rig();
    // The first track's Play Now, sent to one of the zone's outputs: the queue reads one track while it is answered.
    const first = send("/api/play-track", { zone_or_output_id: "out1", kind: "play_now", track: 3 });
    assert.equal(gate.blocked("z1"), true, "the zone's remaining=1 push arrives mid-request: no album added");
    first.answer();
    advance(200);
    assert.equal(gate.blocked("z1"), true, "between the first answer and the second track: still held");
    const second = send("/api/play-track", { zone_or_output_id: "out1", kind: "queue", track: 4 });
    advance(30);
    second.answer();
    const third = send("/api/play-track", { zone_or_output_id: "out1", kind: "queue", track: 5 });
    third.answer();
    advance(SETTLE_MS - 100);
    assert.equal(gate.blocked("z1"), true, "settling after the last answer");
    assert.deepEqual(handled, [], "not looked at again while settling");
    advance(200);
    assert.equal(gate.blocked("z1"), false, "settled: the radio may add when the queue really runs out");
    assert.deepEqual(handled, ["z1"], "the zone looked at again once, since a top-up waited on the run");
  });

  await t.test("a run no top-up waited on is not looked at again", () => {
    const { advance, send, handled } = rig();
    send("/api/play-track", { zone_or_output_id: "z1", kind: "play_now", track: 0 }).answer();
    advance(SETTLE_MS + 100);
    assert.deepEqual(handled, []);
  });

  await t.test("only that zone is held, and only by plays", () => {
    const { gate, send } = rig();
    send("/api/play-track", { zone_or_output_id: "z2", kind: "play_now", track: 0 });
    assert.equal(gate.blocked("z1"), false, "another zone's play");
    send("/api/radio", { zone: "z1", enabled: true });
    assert.equal(gate.blocked("z1"), false, "Radio's own switch: turning it on starts the radio there and then");
    send("/api/play-track", { zone_or_output_id: "z1" }, "GET");
    send("/api/zone-state", { zone_or_output_id: "z1" });
    assert.equal(gate.blocked("z1"), false, "not a play");
    send("/api/play", { zone_or_output_id: "z1", kind: "play_now", offset: 2 });
    assert.equal(gate.blocked("z1"), true, "an album's play holds it too");
  });

  await t.test("a play whose client went away ends as one answered; an answer and a close end it once", () => {
    const { gate, advance, send } = rig();
    const a = send("/api/playlist/play-track", { zone_or_output_id: "z1", kind: "play_now" });
    const b = send("/api/playlist/play-track", { zone_or_output_id: "z1", kind: "queue" });
    a.answer(); a.gone();   // Express emits both for one request
    advance(SETTLE_MS + 100);
    assert.equal(gate.blocked("z1"), true, "b is still being answered: a's two events did not end it");
    b.gone();
    advance(SETTLE_MS + 100);
    assert.equal(gate.blocked("z1"), false);
  });

  await t.test("a play begun while the last one settles is held until it is answered, however long that takes", () => {
    const { gate, advance, send } = rig();
    send("/api/play-track", { zone_or_output_id: "z1", kind: "play_now" }).answer();
    advance(SETTLE_MS - 500);
    const slow = send("/api/play-track", { zone_or_output_id: "z1", kind: "queue" });   // the official way: seconds a track
    advance(SETTLE_MS * 3);
    assert.equal(gate.blocked("z1"), true, "the first's settling ended long ago; the second is still being sent");
    slow.answer();
    advance(SETTLE_MS + 100);
    assert.equal(gate.blocked("z1"), false);
  });

  await t.test("a zone forgotten while its run settles is not looked at again", () => {
    const { gate, advance, send, handled } = rig();
    send("/api/play-track", { zone_or_output_id: "z1", kind: "play_now" }).answer();
    assert.equal(gate.blocked("z1"), true, "a top-up waited on it");
    gate.forget("z1");
    advance(SETTLE_MS + 100);
    assert.deepEqual(handled, [], "gone (the Core unpaired, the zone regrouped): nothing to look at");
  });

  await t.test("a zone forgotten drops its run", () => {
    const { gate, advance, send, handled } = rig();
    send("/api/play-track", { zone_or_output_id: "z1", kind: "play_now" });
    assert.equal(gate.blocked("z1"), true);
    gate.forget("z1");
    assert.equal(gate.blocked("z1"), false);
    advance(SETTLE_MS + 100);
    assert.deepEqual(handled, []);
  });
});

test("the hold after an append, and the re-look after it (moved from index.js)", async (t) => {
  await t.test("a top-up in flight blocks; one landed blocks until its hold lapses", () => {
    const { gate, advance } = rig();
    assert.equal(gate.blocked("z1"), false, "nothing known of the zone");
    const st = gate.state("z1");
    assert.deepEqual(st, { inFlight: false, appendedAt: 0, strandedAt: 0, resumed: false, resumeTries: 0, playAuthorized: false });
    assert.equal(gate.state("z1"), st, "one state a zone");
    st.inFlight = true;
    assert.equal(gate.blocked("z1"), true);
    st.inFlight = false;
    st.appendedAt = 1000000;
    assert.equal(gate.blocked("z1"), true);
    advance(APPEND_HOLD_MS);
    assert.equal(gate.blocked("z1"), false);
  });

  await t.test("a re-look comes after the hold, one at a time, re-armed while a top-up runs", () => {
    const { gate, advance, handled } = rig();
    gate.recheck("z1");
    gate.recheck("z1");
    advance(APPEND_HOLD_MS + 1999);
    assert.deepEqual(handled, []);
    gate.state("z1").inFlight = true;
    advance(1);
    assert.deepEqual(handled, [], "a top-up running: re-armed, not acted on");
    gate.state("z1").inFlight = false;
    advance(APPEND_HOLD_MS + 2000);
    assert.deepEqual(handled, ["z1"]);
  });

  await t.test("forgetting a zone cancels its re-look; forgetAll every zone's that has a state, as index.js did", () => {
    const { gate, advance, handled } = rig();
    gate.recheck("z1");
    gate.state("z2");
    gate.recheck("z2");
    gate.forget("z1");
    gate.state("z3").inFlight = true;
    gate.forgetAll();
    advance(APPEND_HOLD_MS + 2000);
    assert.deepEqual(handled, []);
    assert.equal(gate.blocked("z3"), false);
  });
});

test("index.js holds the radio through the gate, before any route", async (t) => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
  await t.test("the gate's middleware is mounted before the play routes", () => {
    const use = src.indexOf("app.use(radioPlays);");
    assert.ok(use > 0, "mounted");
    assert.ok(use < src.indexOf("mountPlay(app"), "before /api/play-track's route");
    assert.match(src, /function radioPlays\(req, res, next\) \{ radioGate\.playing\(req, res, next\); \}/);
  });
  await t.test("the radio's decision to add asks the gate", () => {
    const at = src.indexOf("const decision = radioDecision(z, true);");
    assert.ok(at > 0);
    assert.match(src.slice(at, at + 300), /if \(decision === "queue"\) \{\s*if \(radioGate\.blocked\(zid\)\) radioGate\.recheck\(zid\);/);
    assert.match(src, /handle: \(zid\) => \{ const z = zones\[zid\]; if \(z && radioZones\.has\(zid\)\) handleRadioZone\(z\); \}/);
  });
});
