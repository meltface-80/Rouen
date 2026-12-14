// @ts-check
"use strict";
// Roon's merge key (lib/roon-direct/merge-key.js, native-remote.md §19.5) against Roon's own code's answers.
const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeKey } = require("../../lib/roon-direct/merge-key");
const { keys } = require("../lib/roon-merge-key.json");

// Units this engine's Unicode names punctuation or a symbol and Roon's runtime (when the keys were read) left unassigned.
const NEWER_UNICODE = new Set([6990, 6991, 7039, 8385, 9255, 9256, 9257, 11158, 12284, 12285, 12286, 12287]);

test("every unit below U+3000 keys as Roon's own code keys it", () => {
  const wrong = [];
  for (let c = 0; c < 0x3000; c++) {
    if ((c >= 0xd800 && c <= 0xdfff) || NEWER_UNICODE.has(c)) continue;
    const ch = String.fromCharCode(c);
    const want = Object.prototype.hasOwnProperty.call(keys, String(c)) ? keys[String(c)] : ch.toLowerCase();
    const got = mergeKey("a" + ch + "a");
    if (got !== "a" + want + "a") wrong.push(`${c.toString(16)}: ${JSON.stringify(got)} for ${JSON.stringify("a" + want + "a")}`);
  }
  assert.deepEqual(wrong, []);
});

test("names Roon counts as one artist key alike", () => {
  assert.equal(mergeKey("  Björk "), mergeKey("bjork"));
  assert.equal(mergeKey("Guns N' Roses"), mergeKey("Guns N Roses"));
  assert.equal(mergeKey("Beyoncé"), "beyonce");
  assert.equal(mergeKey("Straße"), "strasse");
  assert.notEqual(mergeKey("Ólafur Arnalds"), mergeKey("Olafur Arnold"));
});
