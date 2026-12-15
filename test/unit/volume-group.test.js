"use strict";
// A grouped zone's absolute volume (lib/volume-group.js, dev/design/volume.md §1): the lead takes the value, each
// other output moves by the same share of its own range.
const test = require("node:test");
const assert = require("node:assert/strict");
const { groupVolume } = require("../../lib/volume-group");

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
