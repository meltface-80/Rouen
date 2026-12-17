"use strict";
// 2.0.9-t25 (dev/design/labels.md §4): Roon's labels first. lib/labels/resolve.js ranks an album's label: the user's
// edit, the files, Roon, the outside services, Qobuz's album page. lib/labels/roon-layer.js keeps Roon's own, a part
// of a walk merged and a whole pass replacing them, in labels.db (node:sqlite in memory here, as Rouen Lite opens it).
// lib/labels/roon-wait.js says when the scan's outside passes wait for Roon's walk.

const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");   // the driver Rouen Lite runs on; needs no native build
const { createLabelResolver } = require("../../lib/labels/resolve");
const { createRoonLabelLayer } = require("../../lib/labels/roon-layer");
const { createRoonWait, CAP_MS, AGAIN_MS } = require("../../lib/labels/roon-wait");

function layers() {
  const L = { override: new Map(), disk: new Map(), fileKeys: new Set(), roon: new Map(), qobuz: new Map() };
  const rule = createLabelResolver({ ...L, isLikelyNotALabel: (n) => /management/i.test(n) });
  return { L, rule };
}

test("the ranking: your edit, your files, Roon, the outside services, Qobuz's page, each over the next", () => {
  const { L, rule } = layers();
  const k = "blue||a";
  assert.equal(rule.find(k), null);
  L.qobuz.set(k, { label: "XYZ Management" });
  assert.equal(rule.find(k), null, "Qobuz's page names something that is not a label");
  L.qobuz.set(k, { label: "Qobuz Label" });
  assert.deepEqual(rule.find(k), { label: "Qobuz Label", src: "qobuz" });
  L.disk.set(k, "Net Label");
  assert.deepEqual(rule.find(k), { label: "Net Label", src: "net" });
  L.roon.set(k, "Roon Label");
  assert.deepEqual(rule.find(k), { label: "Roon Label", src: "roon" }, "Roon's label replaces an outside service's");
  L.fileKeys.add(k);
  assert.deepEqual(rule.find(k), { label: "Net Label", src: "file" }, "the files' own label stays over Roon's");
  L.override.set(k, "My Label");
  assert.deepEqual(rule.find(k), { label: "My Label", src: "edit" }, "the user's edit is over everything");
  assert.equal(rule.labelOf(k), "My Label");
});

test("held: an album the scan need not ask about has a label in any layer but Qobuz's page", () => {
  const { L, rule } = layers();
  L.qobuz.set("q", { label: "Q" });
  L.roon.set("r", "R"); L.disk.set("d", "D"); L.override.set("o", "O");
  assert.deepEqual(["q", "r", "d", "o", "none"].map(rule.held), [false, true, true, true, false]);
});

test("Roon's layer: a part merges, a whole pass replaces, and labels.db holds what the map holds", () => {
  const db = new DatabaseSync(":memory:");
  const layer = createRoonLabelLayer();
  assert.equal(layer.attach(db), 0);
  assert.equal(layer.merge(new Map([["a", "A1"], ["b", "B1"]])), 2);
  assert.equal(layer.merge(new Map([["a", "A1"]])), 0, "the same label again changes nothing");
  assert.equal(layer.merge(new Map([["c", "C1"]])), 1);
  assert.deepEqual([...layer.map.keys()].sort(), ["a", "b", "c"], "a part drops nothing");
  assert.equal(layer.replace(new Map([["a", "A2"], ["c", "C1"]])), 2, "a changed, b dropped");
  assert.deepEqual([...layer.map].sort(), [["a", "A2"], ["c", "C1"]]);
  const again = createRoonLabelLayer();
  assert.equal(again.attach(db), 2, "the next start reads what the last walks kept");
  assert.deepEqual([...again.map].sort(), [["a", "A2"], ["c", "C1"]]);
});

function waiter(o = {}) {
  let t = 0;
  const timers = [];
  const st = { active: true, status: { running: false, last: null, pass: null }, ...o };
  const w = createRoonWait({ active: () => st.active, status: () => st.status, now: () => t,
    timer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; } });
  return { w, st, timers, at: (ms) => { t = ms; } };
}

test("the wait: while Roon's walk is under way or not yet started, never with native mode off, never once it ended", () => {
  const x = waiter();
  assert.deepEqual(x.w.check(), { wait: true, read: 0, of: 0 }, "the walk not yet started on this run");
  x.st.status = { running: true, last: null, pass: { at: 400, albums: 13000 } };
  assert.deepEqual(x.w.check(), { wait: true, read: 400, of: 13000 });
  x.st.status = { running: false, last: { whole: false }, pass: { at: 4000, albums: 13000 } };
  assert.equal(x.w.check().wait, true, "a pass cut short that goes on on the next connection");
  x.st.status = { running: false, last: { whole: true }, pass: null };
  assert.deepEqual(x.w.check(), { wait: false }, "the walk whole");
  x.st.status = { running: false, last: { whole: false }, pass: null };
  assert.deepEqual(x.w.check(), { wait: false }, "the walk cut short with nothing to go on with");
  const off = waiter({ active: false });
  assert.deepEqual(off.w.check(), { wait: false }, "native mode off: today's scan is the fallback");
  const none = waiter({ status: null });
  assert.deepEqual(none.w.check(), { wait: false });
});

test("the wait lasts six hours at most, counted afresh once the outside passes ran; looked at again every ten minutes", () => {
  const x = waiter({ status: { running: true, last: null, pass: null } });
  x.at(1000);
  assert.equal(x.w.check().wait, true);
  x.at(1000 + CAP_MS - 1);
  assert.equal(x.w.check().wait, true);
  x.at(1000 + CAP_MS);
  assert.deepEqual(x.w.check(), { wait: false, why: "waited six hours for Roon's labels" });
  x.w.ran();
  assert.equal(x.w.check().wait, true, "the next wait counts its own six hours");
  let ran = 0;
  assert.equal(x.w.again(() => { ran++; }), true);
  assert.equal(x.w.again(() => { ran++; }), false, "one look again at a time");
  assert.equal(x.timers.length, 1);
  assert.equal(x.timers[0].ms, AGAIN_MS);
  x.timers[0].fn();
  assert.equal(ran, 1);
  assert.equal(x.w.again(() => { ran++; }), true, "once it has fired, another may be set");
});

// index.js's wiring, read as text (it cannot be started here: no Roon Core).
const fs = require("node:fs");
const path = require("node:path");
const { indexSource } = require("../lib/extract");
const SRC = indexSource();

test("index.js: label_names records where a label came from, Roon's layer is attached, and every reader asks the one rule", () => {
  assert.match(SRC, /ALTER TABLE label_names ADD COLUMN src TEXT NOT NULL DEFAULT 'net'/);
  assert.match(SRC, /INSERT OR REPLACE INTO label_names \(key, label, src\) VALUES \(\?, \?, \?\)/);
  assert.match(SRC, /if \(r\.src === "file"\) labelFileKeys\.add\(r\.key\);/);
  assert.match(SRC, /roonLabels\.attach\(labelsDb\);/);
  assert.match(SRC, /function setLabelName\(key, label, src = "net"\) \{\n  labelDiskCache\.set\(key, label\);\n  if \(src === "file"\) labelFileKeys\.add\(key\); else labelFileKeys\.delete\(key\);\n  if \(labelsDb\) stmtInsertName\.run\(key, label, src\);/);
  assert.match(SRC, /createLabelResolver\(\{ override: labelsOverride, disk: labelDiskCache, fileKeys: labelFileKeys,\n  roon: roonLabels\.map, qobuz: qobuzCache, isLikelyNotALabel \}\)/);
  assert.match(SRC, /function resolveAlbumLabelName\(al\) \{ return labelRule\.labelOf\(labelKeyOfAlbum\(al\)\); \}/);
  assert.equal((SRC.match(/labelsOverride\.get\(/g) || []).length, 0, "a copy of the rule outside lib/labels/resolve.js");
  assert.match(SRC, /labelHeld: labelRule\.held,\n  roonWait: createRoonWait\(\{ active: \(\) => roonDirect\.active\(\), status: \(\) => roonDirect\.editFacts\.status\(\) \}\)/);
  assert.match(SRC, /keysOf: albumKeys, labelKey: \(title, artist\) => normalize\(title\) \+ "\|\|" \+ normalize\(artist\),\n    roonLabels, isLabel:/);
});

test("index.js: the album page, the clients' label stamp, the lazy trigger and a Force rescan follow the rule", () => {
  assert.match(SRC, /albumReleaseOf, labelOf: labelRule\.labelOf, TYPE_NAMES,/);
  assert.match(SRC, /labelsIndex\.map\.size \+ "\." \+ labelEditsVersion,/);
  // The lazy trigger moved to lib/routes/labels-list.js in 2.0.9-t26 (the route, unchanged): the same check there, and
  // index.js handing it the same index and switch.
  assert.match(fs.readFileSync(path.join(__dirname, "../../lib/routes/labels-list.js"), "utf8"), /if \(d\.enabled\(\) && !li\.building && !li\.waitingForRoon &&/);
  assert.match(SRC, /mountLabelsList\(app, \{ connected: \(\) => connection\.connected\(\), enabled: \(\) => labelsEnabled, labels: \(\) => labelsIndex,/);
  // Force rescan moved to lib/routes/labels-rescan.js in 2.1.3-t5 (the route, unchanged).
  assert.match(fs.readFileSync(path.join(__dirname, "../../lib/routes/labels-rescan.js"), "utf8"), /labelDiskCache\.clear\(\);\n    labelFileKeys\.clear\(\);/);
  assert.match(SRC, /\nmountLabelsRescan\(app, \{[^}]*labelDiskCache, labelFileKeys,/);
  assert.match(SRC, /stmtInsertName\.run\(e\.key, e\.label, "net"\);/);
  assert.equal((SRC.match(/stmtInsertName\.run\(/g) || []).length, 2, "a write to label_names without its source");
});
