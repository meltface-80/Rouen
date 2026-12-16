"use strict";
// A grouped zone's absolute volume (lib/volume-group.js, dev/design/volume.md §1): the lead takes the value, each
// other output moves by the same share of its own range.
const test = require("node:test");
const assert = require("node:assert/strict");
const { groupVolume, outputVolume, stepVolume, ceilingOf } = require("../../lib/volume-group");

const num = (id, value, o = {}) => ({ output_id: id, volume: Object.assign({ type: "number", min: 0, max: 100, step: 1, value }, o) });
const db = (id, value, o = {}) => ({ output_id: id, volume: Object.assign({ type: "db", min: -80, max: 0, step: 1, value }, o) });

test("THE one: a dB output grouped with a 0–100 lead moves by its share, never to the lead's number", () => {
  assert.deepEqual(groupVolume([num("a", 20), db("b", -40)], 30), [{ output_id: "a", value: 30 }, { output_id: "b", value: -32 }]);
  // Down as well as up.
  assert.deepEqual(groupVolume([num("a", 20), db("b", -40)], 10), [{ output_id: "a", value: 10 }, { output_id: "b", value: -48 }]);
});

test("outputs on one scale keep their distance from the lead", () => {
  assert.deepEqual(groupVolume([num("a", 20), num("b", 50), num("c", 5)], 30),
    [{ output_id: "a", value: 30 }, { output_id: "b", value: 60 }, { output_id: "c", value: 15 }]);
});

test("a target lands on the output's step, counted from its bottom, with no float dust", () => {
  // A share of 0.07 is 5.6 dB on a −80..0 scale: −40 → −34.4, and with a 0.5 step from −80, −34.5.
  assert.deepEqual(groupVolume([num("a", 20), db("b", -40, { step: 0.5 })], 27)[1], { output_id: "b", value: -34.5 });
  // A step of 3 from −80: −34.4 is 15.2 steps → 15 → −35.
  assert.deepEqual(groupVolume([num("a", 20), db("b", -40, { step: 3 })], 27)[1], { output_id: "b", value: -35 });
  // No step: the share as it is.
  assert.deepEqual(groupVolume([num("a", 20), db("b", -40, { step: 0 })], 27)[1], { output_id: "b", value: -34.4 });
  // 0.1 steps that floats can't hold exactly.
  assert.deepEqual(groupVolume([num("a", 0, { max: 1, step: 0.1 }), num("b", 0.2, { max: 1, step: 0.1 })], 0.1)[1], { output_id: "b", value: 0.3 });
});

test("a target stays inside the output's range, and an output that would not move is left alone", () => {
  assert.deepEqual(groupVolume([num("a", 20), num("b", 95)], 30), [{ output_id: "a", value: 30 }, { output_id: "b", value: 100 }]);
  assert.deepEqual(groupVolume([num("a", 20), num("b", 100)], 30), [{ output_id: "a", value: 30 }]);
  assert.deepEqual(groupVolume([num("a", 20), num("b", 3)], 10), [{ output_id: "a", value: 10 }, { output_id: "b", value: 0 }]);
  // The lead asked for its own value: nothing moves but the lead, which is still told.
  assert.deepEqual(groupVolume([num("a", 20), num("b", 50)], 20), [{ output_id: "a", value: 20 }]);
});

test("the lead is the first output with a volume, as the apps read it; outputs with none, or that only step, are left alone", () => {
  assert.deepEqual(groupVolume([{ output_id: "fixed" }, num("a", 20), { output_id: "inc", volume: { type: "incremental" } }, num("b", 50)], 30),
    [{ output_id: "a", value: 30 }, { output_id: "b", value: 60 }]);
});

test("a lead with no scale to read the value on, or a value that isn't a number: the lead alone takes it", () => {
  assert.deepEqual(groupVolume([{ output_id: "inc", volume: { type: "incremental" } }, num("b", 50)], 30), [{ output_id: "inc", value: 30 }]);
  assert.deepEqual(groupVolume([num("a", 20, { max: 0 }), num("b", 50)], 30), [{ output_id: "a", value: 30 }]);
  assert.deepEqual(groupVolume([num("a", 20, { value: undefined }), num("b", 50)], 30), [{ output_id: "a", value: 30 }]);
  const nan = groupVolume([num("a", 20), num("b", 50)], NaN);
  assert.equal(nan.length, 1); assert.equal(nan[0].output_id, "a"); assert.ok(Number.isNaN(nan[0].value));
});

test("no output with a volume, or no outputs: nothing to send", () => {
  assert.deepEqual(groupVolume([{ output_id: "a" }, { output_id: "b", volume: null }], 30), []);
  assert.deepEqual(groupVolume([], 30), []);
  assert.deepEqual(groupVolume(/** @type {any} */ (undefined), 30), []);
});

// Gap 2 (2.1.1-t4, volume.md §2): no output is sent past its top or Roon's volume limit for it.
test("THE one for §2: the lead and every other output kept under their volume limits", () => {
  // Lead limited to 50: 80 asked is 50. The dB output limited to −20: −40 moved by 30% of 80 dB is −16, so −20.
  assert.deepEqual(groupVolume([num("a", 20, { soft_limit: 50 }), db("b", -40, { soft_limit: -20 })], 80),
    [{ output_id: "a", value: 50 }, { output_id: "b", value: -20 }]);
  // Below the bottom: the bottom.
  assert.deepEqual(groupVolume([num("a", 20), db("b", -40)], -5), [{ output_id: "a", value: 0 }, { output_id: "b", value: -56 }]);
});

test("a volume limit is the apps' ceiling: one outside the range is not one", () => {
  assert.equal(ceilingOf({ min: 0, max: 100, soft_limit: 60 }), 60);
  assert.equal(ceilingOf({ min: 0, max: 100, soft_limit: 150 }), 100);
  assert.equal(ceilingOf({ min: 0, max: 100, soft_limit: -5 }), 100);
  assert.equal(ceilingOf({ min: -80, max: 0, soft_limit: -80 }), -80);
  assert.equal(ceilingOf({ min: 0, max: 100 }), 100);
  assert.equal(ceilingOf({ min: 0, max: 100, soft_limit: NaN }), 100);
});

test("an output named alone: kept inside its range and under its limit; one with no scale takes it as it is", () => {
  assert.deepEqual(outputVolume(num("a", 20, { soft_limit: 60 }), 90), [{ output_id: "a", value: 60 }]);
  assert.deepEqual(outputVolume(db("b", -40), -95), [{ output_id: "b", value: -80 }]);
  assert.deepEqual(outputVolume(num("a", 20), 35.5), [{ output_id: "a", value: 35.5 }]);
  assert.deepEqual(outputVolume({ output_id: "i", volume: { type: "incremental" } }, 90), [{ output_id: "i", value: 90 }]);
  assert.deepEqual(outputVolume({ output_id: "x" }, 90), [{ output_id: "x", value: 90 }]);
});

test("a step up that would pass an output's limit sets the limit; one at it is sent nothing; the rest as asked", () => {
  const outs = [num("a", 58, { soft_limit: 60 }), num("b", 60, { soft_limit: 60 }), num("c", 30), { output_id: "i", volume: { type: "incremental" } }];
  assert.deepEqual(stepVolume(outs, 5), [{ output_id: "a", how: "absolute", value: 60 }, { output_id: "c", how: "relative", value: 5 },
    { output_id: "i", how: "relative", value: 5 }]);
  // Exactly to the limit is a step; down is always a step.
  assert.deepEqual(stepVolume([num("a", 58, { soft_limit: 60 })], 2), [{ output_id: "a", how: "relative", value: 2 }]);
  assert.deepEqual(stepVolume(outs, -5).map((x) => [x.output_id, x.how, x.value]), [["a", "relative", -5], ["b", "relative", -5], ["c", "relative", -5], ["i", "relative", -5]]);
  assert.deepEqual(stepVolume(/** @type {any} */ (undefined), 1), []);
});
