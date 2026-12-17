// @ts-check
"use strict";
// 2.1.2-t9 (catalogue.md §4): the catalogue walk's last whole pass, kept in a file beside the saved sources
// (file-cache.js sibling), and given to the walk by stage 1 (services.js), so a restart doesn't walk again.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { fileCache, createStage1 } = require("../../lib/roon-direct/stage1");
const { savedFor, READER } = require("../../lib/roon-direct/edit-facts");

test("a sibling file: beside the saved sources, written whole, read back, none yet is null", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rouen-walk-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const walk = fileCache(path.join(dir, "roon-sources.json")).sibling("roon-walk.json");
  assert.equal(walk.read(), null);
  walk.write({ wholeAt: 1234 });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "roon-walk.json"), "utf8")), { wholeAt: 1234 });
  assert.deepEqual(walk.read(), { wholeAt: 1234 });
  assert.equal(fs.existsSync(path.join(dir, "roon-sources.json")), false, "the saved sources' own file touched");
});

test("stage 1 gives the walk the file beside its saved sources; nothing is read before the walk's first start", () => {
  const asked = [];
  let reads = 0;
  const cache = { read: () => null, write() {}, remove() {},
    sibling: (/** @type {string} */ name) => { asked.push(name); return { read: () => { reads++; return null; }, write() {} }; } };
  createStage1(/** @type {any} */ ({ settings: { load: () => null, save() {} }, cache, core: () => null, rouenVersion: "t",
    records: () => [], keyOf: () => null, link: null, roonRelease: () => ({ kept: 0 }) }));
  assert.deepEqual(asked, ["roon-walk.json"]);
  assert.equal(reads, 0, "read before the Core is known");
});

test("kept for the Core it was walked on and the code that read it: another Core's, another code's, or one kept with no Core known, is not this one's", () => {
  /** @type {any} */
  let v = null;
  const file = { read: () => v, write: (/** @type {any} */ x) => { v = x; } };
  let core = "core-A";
  const s = savedFor(file, () => core);
  assert.match(READER, /^[0-9a-f]{16}$/, "the walk's code not read");
  s.write({ wholeAt: 5 });
  assert.deepEqual(v, { wholeAt: 5, coreId: "core-A", reader: READER });
  assert.deepEqual(s.read(), { wholeAt: 5, coreId: "core-A", reader: READER });
  v = Object.assign({}, v, { reader: "0123456789abcdef" });
  assert.equal(s.read(), null, "a pass read by other code (an update that changed the walk) held this code's walk back");
  v = Object.assign({}, v, { reader: undefined });
  assert.equal(s.read(), null);
  v = { wholeAt: 5, coreId: "core-A", reader: READER };
  core = "core-B";
  assert.equal(s.read(), null, "another server's whole pass held this one's walk back");
  core = "";
  s.write({ wholeAt: 6 });
  assert.equal(s.read(), null, "kept with no Core known, then read as this one's");
  v = "x";
  assert.equal(s.read(), null);
});
