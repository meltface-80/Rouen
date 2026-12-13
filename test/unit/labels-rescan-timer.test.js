"use strict";
// lib/labels/rescan-timer.js (2.0.9-t27): the 12-hour auto-rescan, moved out of index.js unchanged, and when it next runs.

const test = require("node:test");
const assert = require("node:assert/strict");
const { startLabelsRescan } = require("../../lib/labels/rescan-timer");

const H = 60 * 60 * 1000;

function rig(over = {}) {
  const calls = [];
  const t = { now: 1000, tick: null, ms: 0, paired: true, enabled: true, building: false };
  const timer = startLabelsRescan({
    everyMs: 12 * H, now: () => t.now, every: (fn, ms) => { t.tick = fn; t.ms = ms; },
    paired: () => t.paired, labelsEnabled: () => t.enabled, labels: () => ({ building: t.building }),
    fileScan: async (reason) => { calls.push(["walk", reason]); },
    scan: async () => { calls.push(["scan"]); if (t.fail) throw new Error("boom"); },
    log: (line) => calls.push(["log", line]), ...over });
  const fire = async () => { t.tick(); await new Promise((r) => { setImmediate(r); }); await new Promise((r) => { setImmediate(r); }); };
  return { t, calls, timer, fire };
}

test("every twelve hours: the walk, then the label scan, logged", async () => {
  const { t, calls, fire } = rig();
  assert.equal(t.ms, 12 * H);
  await fire();
  assert.deepEqual(calls, [["walk", "12-hour auto-rescan"], ["log", "[labels] 12-hour auto-rescan triggered"], ["scan"]]);
});

test("Labels off: the walk still runs (it is not label work), and nothing further, nothing logged", async () => {
  const { t, calls, fire } = rig();
  t.enabled = false;
  await fire();
  assert.deepEqual(calls, [["walk", "12-hour auto-rescan"]]);
  t.enabled = true;
  await fire();
  assert.deepEqual(calls.slice(1).map((c) => c[0]), ["walk", "log", "scan"], "the switch is read at each tick, as it is then");
});

test("a scan already running: the walk only; not paired: nothing at all", async () => {
  const a = rig();
  a.t.building = true;
  await a.fire();
  assert.deepEqual(a.calls, [["walk", "12-hour auto-rescan"]]);
  const b = rig();
  b.t.paired = false;
  await b.fire();
  assert.deepEqual(b.calls, []);
});

test("a scan that fails is logged, never thrown out of the timer", async () => {
  const { t, calls, fire } = rig();
  t.fail = true;
  const err = console.error;
  console.error = () => {};
  try { await fire(); } finally { console.error = err; }
  assert.deepEqual(calls.at(-1), ["log", "[labels] auto-rescan error: boom"]);
});

test("nextAt: the next tick, counted from when the timer was started", () => {
  const { t, timer } = rig();
  assert.equal(timer.nextAt(), 1000 + 12 * H);
  t.now = 1000 + 12 * H - 1;
  assert.equal(timer.nextAt(), 1000 + 12 * H);
  t.now = 1000 + 12 * H;
  assert.equal(timer.nextAt(), 1000 + 24 * H, "a tick just gone: the one after");
  t.now = 1000 + 30 * H;
  assert.equal(timer.nextAt(), 1000 + 36 * H);
});
