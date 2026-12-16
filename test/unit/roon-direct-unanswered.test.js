"use strict";
// A write route whose calls threw (lib/roon-direct/unanswered.js, dev/design/roon-native.md §3): it can't tell what
// your server did, so it says so and asks for a look in Roon, never "That didn't reach your server".
const test = require("node:test");
const assert = require("node:assert/strict");
const { writeThrew } = require("../../lib/roon-direct/unanswered");

test("THE one: a write that timed out is said as maybe done, with where to look, and the reason as it came", () => {
  assert.equal(writeThrew(new Error("the Core did not answer call 9 within 10000 ms")),
    "That didn't finish (the Core did not answer call 9 within 10000 ms), so Rouen can't tell whether your server did it. Look in Roon before trying again.");
});

test("anything thrown, a string or nothing included, is said as it came", () => {
  assert.match(writeThrew("no session"), /^That didn't finish \(no session\), so Rouen can't tell/);
  assert.match(writeThrew(null), /^That didn't finish \(null\)/);
  assert.match(writeThrew(new Error("")), /^That didn't finish \(Error\)/);
});
