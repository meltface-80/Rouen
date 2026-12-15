"use strict";
// public/album-filter.js (moved out of public/app.js in 2.0.10-t10): the filter a wall is asked with, and the list a
// tile's offset is a place in — none (the whole library) when the draw's answer says so (native-remote.md §19.9).

const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../../public/album-filter.js");

const genre = { type: "genre", value: "Heavy Metal", parent: "Pop/Rock" };

test("the query string: each part encoded, the parent only when there is one; none for no filter", () => {
  assert.equal(F.filterQSOf(genre), "&filter_type=genre&filter_value=Heavy%20Metal&filter_parent=Pop%2FRock");
  assert.equal(F.filterQSOf({ type: "tag", value: "Live" }), "&filter_type=tag&filter_value=Live");
  assert.equal(F.filterQSOf(null), "");
});

test("a wall's offsets: Roon's list for the filter, the whole library for a decade or a draw that says whole", () => {
  assert.equal(F.wallListOf(genre, { albums: [] }), genre, "drawn by Roon: its offsets are places in the genre's list");
  assert.equal(F.wallListOf(genre, { whole: true }), null, "drawn from the album index: the whole library's");
  assert.equal(F.wallListOf(genre, { whole: "yes" }), genre, "only true says so");
  assert.equal(F.wallListOf({ type: "decade", value: "1990s" }, {}), null);
  assert.equal(F.wallListOf(null, { whole: false }), null);
  assert.equal(F.offsetListOf({ type: "label", value: "Blue Note" }).value, "Blue Note");
});

test("a weighted pick: each as likely as its count, at least one", () => {
  const xs = [{ title: "a", count: 1 }, { title: "b", count: 3 }, { title: "c" }];
  assert.equal(F.pickWeightedSub(xs, () => 0).title, "a");
  assert.equal(F.pickWeightedSub(xs, () => 0.3).title, "b");
  assert.equal(F.pickWeightedSub(xs, () => 0.9).title, "c", "no count: weighed as one");
  assert.equal(F.pickWeightedSub(xs, () => 1).title, "c");
});
