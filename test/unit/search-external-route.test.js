"use strict";
// lib/routes/search-external.js (2.0.9-t14): global search's Pitchfork section, moved out of index.js unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountSearchExternal, withDeadline } = require("../../lib/routes/search-external");

function rig(search, deadlineMs, streaming) {
  const routes = {};
  const asked = [];
  mountSearchExternal({ get: (p, h) => { routes[p] = h; } }, { deadlineMs, streaming,
    pitchfork: () => ({ searchPitchforkReviews: (q, lim) => { asked.push([q, lim]); return search(q); } }) });
  const get = async (q) => {
    const res = { body: null, json(b) { this.body = b; return this; } };
    await routes["/api/search/external"]({ query: { q } }, res);
    return res.body;
  };
  return { get, asked };
}

test("search/external: Pitchfork's reviews for the query, six at most asked; none for an empty one, Pitchfork not asked", async () => {
  const r = rig(async () => [{ title: "Dropsonde" }]);
  assert.deepEqual(await r.get("  biosphere "), { query: "biosphere", pitchfork: [{ title: "Dropsonde" }], streaming: [] });
  assert.deepEqual(r.asked, [["biosphere", 6]]);
  assert.deepEqual(await r.get(""), { query: "", pitchfork: [], streaming: [] });
  assert.equal(r.asked.length, 1);
});

test("search/external: blocked or past its deadline, the section is empty, never an error", async () => {
  assert.deepEqual(await rig(async () => { throw new Error("403"); }).get("x"), { query: "x", pitchfork: [], streaming: [] });
  assert.deepEqual(await rig(() => new Promise(() => {}), 20).get("slow"), { query: "slow", pitchfork: [], streaming: [] });
  await assert.rejects(withDeadline(new Promise(() => {}), 10), /source deadline/);
  assert.equal(await withDeadline(Promise.resolve(7), 1000), 7);
});

test("search/external (2.0.9): your streaming services' albums beside Pitchfork's, each under the deadline, one failing never empties the other", async () => {
  const seen = [];
  const ok = rig(async () => [{ title: "Dropsonde" }], 1000, async (q) => { seen.push(q); return [{ album: "Kid A" }]; });
  assert.deepEqual(await ok.get(" radiohead "), { query: "radiohead", pitchfork: [{ title: "Dropsonde" }], streaming: [{ album: "Kid A" }] });
  assert.deepEqual(seen, ["radiohead"]);
  assert.deepEqual(await rig(async () => [{ title: "P" }], 1000, () => { throw new Error("no core"); }).get("x"),
    { query: "x", pitchfork: [{ title: "P" }], streaming: [] });
  assert.deepEqual(await rig(async () => [{ title: "P" }], 20, () => new Promise(() => {})).get("x"), { query: "x", pitchfork: [{ title: "P" }], streaming: [] });
  assert.deepEqual(await rig(async () => { throw new Error("403"); }, 1000, async () => [{ album: "A" }]).get("x"), { query: "x", pitchfork: [], streaming: [{ album: "A" }] });
});
