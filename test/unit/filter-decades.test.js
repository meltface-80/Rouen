"use strict";
// ---------------------------------------------------------------------------
// GET /api/filters/decades, the Random albums Filter sheet's decades (lib/routes/filter-decades.js, moved out of
// index.js unchanged in 2.1.3-t3). Counted over the library through the year each album resolves to, newest first; a
// 503 while there is no library to count, never an empty list that reads as "no dated albums".
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountFilterDecades } = require("../../lib/routes/filter-decades");

function route(d) {
  /** @type {Record<string, Function>} */
  const routes = {};
  mountFilterDecades({ get: (p, fn) => { routes[p] = fn; } }, d);
  return () => new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ code: this.code, body: j }); } };
    routes["/api/filters/decades"]({ query: {} }, res);
  });
}

const YEARS = { a: 1971, b: 1979, c: 2003, d: null, e: 1968 };
const deps = (over) => Object.assign({ connected: () => true, built: () => true, ensureIndex: async () => {},
  albums: () => Object.keys(YEARS).map((k) => ({ k })), yearOf: (al) => YEARS[al.k] }, over);

test("the decades the library has, counted through each album's year, newest first", async () => {
  const got = await route(deps())();
  assert.equal(got.code, 200);
  assert.deepEqual(got.body.decades, [
    { title: "2000s", subtitle: "1 album" },
    { title: "1970s", subtitle: "2 albums" },
    { title: "1960s", subtitle: "1 album" },
  ]);
});

test("no library to count: 503, not paired or still building, never an empty list", async () => {
  const unpaired = await route(deps({ connected: () => false, built: () => false }))();
  assert.deepEqual([unpaired.code, unpaired.body.error], [503, "Not paired with Roon Core yet"]);
  let asked = 0;
  const building = await route(deps({ built: () => false, ensureIndex: async () => { asked++; } }))();
  assert.deepEqual([building.code, building.body.error, asked], [503, "Library index is still building", 1]);
  const kept = await route(deps({ connected: () => false }))();
  assert.equal(kept.code, 200, "a library read before still counts while the Core is away");
});
