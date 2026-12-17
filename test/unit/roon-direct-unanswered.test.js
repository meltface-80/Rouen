"use strict";
// A write route whose calls threw (lib/roon-direct/unanswered.js, dev/design/roon-native.md §3): it can't tell what
// your server did, so it says so and asks for a look in Roon, never "That didn't reach your server".
const test = require("node:test");
const assert = require("node:assert/strict");
const { writeThrew, readThrew } = require("../../lib/roon-direct/unanswered");

test("THE one: a write that timed out is said as maybe done, with where to look, and the reason as it came", () => {
  assert.equal(writeThrew(new Error("the Core did not answer call 9 within 10000 ms")),
    "That didn't finish (the Core did not answer call 9 within 10000 ms), so Rouen can't tell whether your server did it. Look in Roon before trying again.");
});

test("anything thrown, a string or nothing included, is said as it came", () => {
  assert.match(writeThrew("no session"), /^That didn't finish \(no session\), so Rouen can't tell/);
  assert.match(writeThrew(null), /^That didn't finish \(null\)/);
  assert.match(writeThrew(new Error("")), /^That didn't finish \(Error\)/);
});

// 2.1.2-t11 (the review): a read that threw is "not yet", asked again; "in time" only when it timed out, as it is not
// true of a connection that closed while it waited, or of a read never sent because too many calls were waiting.
test("a read that threw: in time only when unanswered in time, and asked again either way", () => {
  assert.equal(readThrew(new Error("the Core did not answer call 9 within 20000 ms")),
    "Your server didn't answer in time (the Core did not answer call 9 within 20000 ms); asking again.");
  assert.equal(readThrew(new Error("connection closed: socket ended")), "The read didn't finish (connection closed: socket ended); asking again.");
  assert.equal(readThrew(new Error("already 64 calls waiting on the Core")), "The read didn't finish (already 64 calls waiting on the Core); asking again.");
  assert.equal(readThrew(null), "The read didn't finish (null); asking again.");
});
