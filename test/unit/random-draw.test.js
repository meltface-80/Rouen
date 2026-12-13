"use strict";
// The one random draw of the whole library (public/random-draw.js, the owner 2026-12-13): Home's Random albums row and
// the wall its title opens share it; it changes on Refresh or at local midnight, never on a visit.

const test = require("node:test");
const assert = require("node:assert/strict");
const draw = require("../../public/random-draw.js");

const at = (y, m, d, h, min) => new Date(y, m - 1, d, h, min, 0, 0).getTime();

test("a draw holds all day, and the first look after midnight draws anew", () => {
  assert.equal(draw.rollIfDue(at(2026, 12, 13, 9, 15)), true, "never drawn: drawn");
  const seed = draw.seed();
  assert.equal(draw.rollIfDue(at(2026, 12, 13, 9, 21)), false, "six minutes later, the same day");
  assert.equal(draw.rollIfDue(at(2026, 12, 13, 23, 59)), false);
  assert.equal(draw.seed(), seed);
  assert.equal(draw.rollIfDue(at(2026, 12, 14, 0, 0)), true, "midnight");
  assert.notEqual(draw.seed(), seed);
  assert.equal(draw.at(), at(2026, 12, 14, 0, 0));
});

test("Refresh draws anew at once; a clock set back is a new day too", () => {
  draw.rollIfDue(at(2026, 12, 13, 10, 0));
  const seed = draw.seed();
  draw.roll(at(2026, 12, 13, 10, 1));
  assert.notEqual(draw.seed(), seed);
  assert.equal(draw.rollIfDue(at(2026, 12, 13, 9, 0)), true, "drawn 'later' than now: not today's");
});

test("the time to the next local midnight", () => {
  assert.equal(draw.untilMidnight(at(2026, 12, 13, 23, 59)), 60 * 1000);
  assert.equal(draw.untilMidnight(at(2026, 12, 13, 0, 0)), 24 * 60 * 60 * 1000);
});
