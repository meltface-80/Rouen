"use strict";
// Home's Label of the week (lib/routes/label-of-the-week.js, moved out of index.js unchanged in 2.0.9-t5): one label
// for the whole ISO week, from those with six albums or more, the same pick however the index happens to be ordered.

const test = require("node:test");
const assert = require("node:assert/strict");
const { isoWeekKey, mountLabelOfTheWeek } = require("../../lib/routes/label-of-the-week");

const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const albums = (n, tag) => Array.from({ length: n }, (_, i) => ({ offset: i, title: tag + " " + i, subtitle: "Artist", image_key: null }));

function rig(entries, over) {
  const state = { on: true, now: new Date(2026, 11, 10, 12) };
  let route = null;
  mountLabelOfTheWeek({ get: (p, fn) => { if (p === "/api/home/label-of-the-week") route = fn; } }, Object.assign({
    enabled: () => state.on, index: () => ({ map: new Map(entries) }), hash, withSource: (o) => Object.assign({ src: "x" }, o), now: () => state.now,
  }, over || {}));
  const call = () => { let out; route({}, { json: (j) => { out = j; }, status() { return this; } }); return out; };
  return { call, state };
}

test("the ISO week: Thursday decides the year, week 1 holds 4 January", () => {
  assert.equal(isoWeekKey(new Date(2026, 0, 1)), "2026-W1");
  assert.equal(isoWeekKey(new Date(2027, 0, 1)), "2026-W53", "Friday 1 January 2027 is in 2026's last week");
  assert.equal(isoWeekKey(new Date(2026, 11, 7)), isoWeekKey(new Date(2026, 11, 13)), "Monday to Sunday one week");
  assert.notEqual(isoWeekKey(new Date(2026, 11, 13)), isoWeekKey(new Date(2026, 11, 14)));
});

test("THE one: a label with six albums or more, the same one whatever order the index lists them in", () => {
  const big = [["a", { display: "Blue Note", albums: albums(8, "BN") }], ["b", { display: "ECM", albums: albums(6, "ECM") }],
    ["c", { display: "Tiny", albums: albums(5, "T") }]];
  const one = rig(big).call(), two = rig(big.slice().reverse()).call();
  assert.ok(["Blue Note", "ECM"].includes(one.label), "a label under six albums chosen: " + one.label);
  assert.equal(two.label, one.label, "the pick moved with the index's order");
  assert.equal(one.albums[0].src, "x", "the albums not given their source");
  assert.deepEqual(Object.keys(one.albums[0]).sort(), ["image_key", "offset", "src", "subtitle", "title"]);
});

test("Labels off, or none big enough: no label, and the index not read while off", () => {
  let read = 0;
  const off = rig([], { index: () => { read++; return { map: new Map() }; } });
  off.state.on = false;
  assert.deepEqual(off.call(), { label: null, albums: [] });
  assert.equal(read, 0, "the label index was read with Labels off");
  assert.deepEqual(rig([["c", { display: "Tiny", albums: albums(5, "T") }]]).call(), { label: null, albums: [] });
});

test("at most 24 albums", () => {
  assert.equal(rig([["a", { display: "Big", albums: albums(40, "B") }]]).call().albums.length, 24);
});
