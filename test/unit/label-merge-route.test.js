"use strict";
/*
 * POST /api/labels/merge and DELETE /api/labels/merge/:sourceKey (lib/routes/label-merge.js, out of index.js in
 * 2.0.10-t28, behaviour unchanged): label tiles merged into the first one's name, and one taken back out. Off in
 * Settings: 409. Fewer than two, or a target without its key or name: 400.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountLabelMerge } = require("../../lib/routes/label-merge");
const { indexSource } = require("../lib/extract");

function mounted(o = {}) {
  const routes = {}, runs = [], logs = [];
  let edits = 0, rebuilds = 0;
  const merges = new Map(o.merges || []);
  const stmt = (name) => ({ run: (...args) => runs.push([name, ...args]) });
  mountLabelMerge({ post: (p, h) => { routes["POST " + p] = h; }, delete: (p, h) => { routes["DELETE " + p] = h; } }, {
    enabled: () => o.enabled !== false, db: () => (o.noDb ? null : {}), insert: () => stmt("insert"), remove: () => stmt("remove"),
    merges, edited: () => { edits++; }, rebuild: () => { rebuilds++; }, log: (l) => logs.push(l) });
  const call = (key, req) => {
    let out = null;
    routes[key](req, { code: 200, status(c) { this.code = c; return this; }, json(b) { out = { status: this.code, body: b }; } });
    return out;
  };
  return { call, merges, runs, logs, counts: () => ({ edits, rebuilds }) };
}

test("a merge: each source to the target, written, kept, the map rebuilt once", () => {
  const m = mounted();
  const r = m.call("POST /api/labels/merge", { body: { items: [{ key: "blue", display: "Blue Note" }, { key: "bn", display: "BN" }, { key: "blue" }, { key: "bnr" }] } });
  assert.deepEqual(r, { status: 200, body: { ok: true } });
  assert.deepEqual(m.runs, [["insert", "bn", "BN", "blue", "Blue Note"], ["insert", "bnr", "bnr", "blue", "Blue Note"]]);
  assert.deepEqual([...m.merges], [["bn", { targetKey: "blue", targetDisplay: "Blue Note", sourceDisplay: "BN" }],
    ["bnr", { targetKey: "blue", targetDisplay: "Blue Note", sourceDisplay: "bnr" }]]);
  assert.deepEqual(m.counts(), { edits: 2, rebuilds: 1 });
  assert.deepEqual(m.logs, ["[labels] merged 3 label(s) into 'Blue Note'"]);
});

test("a merge without the labels database: kept in memory only", () => {
  const m = mounted({ noDb: true });
  m.call("POST /api/labels/merge", { body: { items: [{ key: "a", display: "A" }, { key: "b", display: "B" }] } });
  assert.deepEqual(m.runs, []);
  assert.equal(m.merges.size, 1);
});

test("refused: Labels off (409), fewer than two or a bad target (400)", () => {
  assert.equal(mounted({ enabled: false }).call("POST /api/labels/merge", { body: { items: [] } }).status, 409);
  assert.equal(mounted({ enabled: false }).call("DELETE /api/labels/merge/:sourceKey", { params: { sourceKey: "x" } }).status, 409);
  assert.deepEqual(mounted().call("POST /api/labels/merge", { body: { items: [{ key: "a", display: "A" }] } }), { status: 400, body: { error: "Need at least 2 labels" } });
  assert.deepEqual(mounted().call("POST /api/labels/merge", {}), { status: 400, body: { error: "Need at least 2 labels" } });
  assert.deepEqual(mounted().call("POST /api/labels/merge", { body: { items: [{ key: "a" }, { key: "b" }] } }), { status: 400, body: { error: "Invalid target" } });
});

test("one source out of its group: deleted, forgotten, the map rebuilt", () => {
  const m = mounted({ merges: [["bn", { targetKey: "blue", targetDisplay: "Blue Note", sourceDisplay: "BN" }]] });
  assert.deepEqual(m.call("DELETE /api/labels/merge/:sourceKey", { params: { sourceKey: "bn" } }), { status: 200, body: { ok: true } });
  assert.deepEqual(m.runs, [["remove", "bn"]]);
  assert.equal(m.merges.size, 0);
  assert.deepEqual(m.counts(), { edits: 1, rebuilds: 1 });
  assert.deepEqual(m.logs, ["[labels] unmerged key 'bn'"]);
});

test("index.js mounts it with its labels state, and keeps no copy of its own", () => {
  const src = indexSource();
  assert.match(src, /mountLabelMerge\(app, \{ enabled: \(\) => labelsEnabled, db: \(\) => labelsDb, insert: \(\) => stmtInsertMerge, remove: \(\) => stmtDeleteMerge,\s+merges: labelMerges, edited: \(\) => \{ labelEditsVersion\+\+; \}, rebuild: rebuildLabelsMap, log: appendLabelsLog \}\)/);
  assert.doesNotMatch(src, /app\.(post|delete)\("\/api\/labels\/merge/);
});
