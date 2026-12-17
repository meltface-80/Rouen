"use strict";
// lib/labels/misses.js (2.0.9-t28, dev/design/labels.md §7): an album no outside service knew, remembered for 30 days
// in labels.db (node:sqlite here, as Rouen Lite opens it; a file, so a reopen is a real one).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { createLabelMisses, TTL_MS } = require("../../lib/labels/misses");

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
function dbFile() { const d = fs.mkdtempSync(path.join(os.tmpdir(), "rouen-misses-")); dirs.push(d); return path.join(d, "labels.db"); }

test("thirty days, to the millisecond", () => {
  assert.equal(TTL_MS, 30 * 24 * 60 * 60 * 1000);
  const t = { now: 1000 };
  const m = createLabelMisses({ now: () => t.now });
  assert.equal(m.fresh("a||x"), false, "never marked");
  assert.equal(m.mark(["a||x", "b||y"]), 2);
  assert.equal(m.fresh("a||x"), true);
  t.now = 1000 + TTL_MS - 1;
  assert.equal(m.fresh("a||x"), true);
  t.now = 1000 + TTL_MS;
  assert.equal(m.fresh("a||x"), false, "30 days on: asked again");
  m.mark(["a||x"]);
  assert.equal(m.fresh("a||x"), true, "marked again: thirty days from now");
});

test("kept in labels.db: read back after a reopen; old rows dropped as it opens", () => {
  const file = dbFile();
  const t = { now: 5000 };
  let db = new DatabaseSync(file);
  const m = createLabelMisses({ now: () => t.now });
  assert.equal(m.attach(db), 0);
  m.mark(["a||x"]);
  t.now = 5000 + TTL_MS - 10;
  m.mark(["b||y"]);
  db.close();
  t.now = 5000 + TTL_MS;   // a's 30 days are up, b's are not
  db = new DatabaseSync(file);
  const again = createLabelMisses({ now: () => t.now });
  assert.equal(again.attach(db), 1);
  assert.deepEqual([again.fresh("a||x"), again.fresh("b||y")], [false, true]);
  assert.deepEqual(db.prepare("SELECT key FROM label_misses").all().map((r) => r.key), ["b||y"], "the old row is gone from the file");
  db.close();
});

test("cleared (a Force rescan): in memory and in the file", () => {
  const file = dbFile();
  const db = new DatabaseSync(file);
  const m = createLabelMisses();
  m.attach(db);
  m.mark(["a||x", "b||y"]);
  m.clear();
  assert.equal(m.size(), 0);
  assert.equal(m.fresh("a||x"), false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM label_misses").all()[0].n, 0);
  db.close();
});

test("before the database is open: kept in memory alone, nothing thrown", () => {
  const m = createLabelMisses();
  m.mark(["a||x"]);
  assert.equal(m.fresh("a||x"), true);
  m.clear();
  assert.equal(m.size(), 0);
});

test("a mark the database refuses: rolled back whole, said, kept in memory, never thrown into the scan (the review)", () => {
  const db = new DatabaseSync(dbFile());
  const warned = [];
  const m = createLabelMisses({ warn: (l) => warned.push(l) });
  m.attach(db);
  m.mark(["old||x"]);
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON label_misses WHEN NEW.key = 'b||y' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  assert.equal(m.mark(["a||x", "b||y"]), 2);
  assert.deepEqual(db.prepare("SELECT key FROM label_misses").all().map((r) => r.key), ["old||x"], "a half-written mark: a||x kept without b||y");
  assert.equal(warned.length, 1);
  assert.match(warned[0], /could not be kept in labels\.db \(disk full\)/);
  assert.equal(m.fresh("b||y"), true, "held until a restart");
  db.exec("DROP TRIGGER refuse");
  m.mark(["c||z"]);
  assert.ok(db.prepare("SELECT key FROM label_misses").all().some((r) => r.key === "c||z"), "the next mark is written: no transaction left open");
  db.close();
});

test("index.js: the store attached with labels.db, handed to the scan, and cleared by a Force rescan (and only by it)", () => {
  const src = require("../lib/extract").indexSource();
  assert.match(src, /labelMisses\.attach\(labelsDb\)/, "the misses are never read back from labels.db");
  const scan = src.slice(src.indexOf("const labelScan = createLabelScan({"), src.indexOf("});", src.indexOf("const labelScan = createLabelScan({")));
  assert.match(scan, /\blabelMisses\b/, "the scan is not given the store");
  // The two rescans: lib/routes/labels-rescan.js since 2.1.3-t5, given the store by index.js.
  const rescans = require("fs").readFileSync(require("path").join(__dirname, "..", "..", "lib", "routes", "labels-rescan.js"), "utf8");
  assert.match(src, /\nmountLabelsRescan\(app, \{[^}]*\blabelMisses\b/, "the rescans are not given the store");
  const route = (p) => { const at = rescans.indexOf('app.post("' + p + '"'); return rescans.slice(at, rescans.indexOf("\n  });", at)); };
  assert.match(route("/api/labels/rescan-force"), /labelMisses\.clear\(\)/, "a Force rescan leaves the misses out");
  assert.doesNotMatch(route("/api/labels/rescan"), /labelMisses/, "a plain Rescan clears them (it keeps them, labels.md §7)");
  const token = src.slice(src.indexOf("discogs: { get:"), src.indexOf("fanart: { get:"));
  assert.match(token, /if \(key === previous\) return;[^}]*labelMisses\.clear\(\)/, "a new Discogs token leaves the misses Discogs never answered");
  assert.match(src, /createLabelMisses\(\{ warn: appendLabelsLog \}\)/, "a refused mark goes nowhere the owner reads");
});
