"use strict";
// ---------------------------------------------------------------------------
// The /music walk owed as Rouen starts (lib/labels/owed-walk.js, 2.1.4-t2): the record read back, and the walk it
// calls for. The bug: that walk was one try a minute after start, given up for good if Rouen was not paired with Roon
// at that moment. A Windows log (2026-12-17) has Roon unpaired from 53 s to 63 s after a start, the minute falling
// inside it, and no walk in the half hour after: Extra and the disc pictures stayed empty.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { readRecord, createOwedWalk } = require("../../lib/labels/owed-walk");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rouen-owed-"));
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); });

/** The record written as given (a string as is), read back; with the lines it logged. */
function read(content, over = {}) {
  const file = path.join(dir, "local-albums-" + Math.random().toString(36).slice(2) + ".json");
  if (content !== undefined) fs.writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  const lines = [];
  const r = readRecord(file, { version: 2, musicDir: "\\\\NAS\\Music\\", log: (l) => { lines.push(l); }, ...over });
  return { ...r, lines };
}

test("the record read back: what it holds, and the walk it calls for", () => {
  const none = read(undefined);
  assert.equal(none.owed, "local keys absent");
  assert.equal(none.keys.size + none.dirs.size, 0);
  assert.deepEqual(none.lines, [], "a first start is not news");

  assert.equal(read("{ not json").owed, "local keys absent");

  const old = read({ v: 1, keys: ["a||b"] });
  assert.equal(old.owed, "local keys missing");
  assert.equal(old.keys.size, 0, "an older format's keys match nothing and are not kept");
  assert.deepEqual(old.lines, ["[local] stored keys are an older format — rescanning /music to rebuild badges"]);
  assert.equal(read({ keys: ["a||b"] }).owed, "local keys missing", "a record with no version");
  assert.equal(read({ v: 2 }).owed, "local keys missing", "a record with no keys");

  const noDirs = read({ v: 2, keys: ["a||b", "c||d"] });
  assert.equal(noDirs.owed, "local dirs missing");
  assert.equal(noDirs.keys.size, 2, "the badges are kept while the folders are found");
  assert.deepEqual(noDirs.lines, ["[local] 2 album keys but no directories — rescanning \\\\NAS\\Music\\ " +
    "so waveforms can resolve local files"]);

  const whole = read({ v: 2, keys: ["a||b"], dirs: [["a||b", "\\\\NAS\\Music\\A\\B"]] });
  assert.equal(whole.owed, "", "a whole record calls for no walk");
  assert.deepEqual([...whole.keys], ["a||b"]);
  assert.equal(whole.dirs.get("a||b"), "\\\\NAS\\Music\\A\\B");
  assert.deepEqual(whole.lines, [], "nothing said without debug");
  assert.deepEqual(read({ v: 2, keys: ["a||b"], dirs: [["a||b", "/m"]] }, { debug: true }).lines,
    ["[local] loaded 1 local album keys, 1 directories"]);

  const empty = read({ v: 2, keys: [], dirs: [] });
  assert.equal(empty.owed, "", "a walk that found nothing is not owed again at every start");

  const badDirs = read({ v: 2, keys: ["a||b"], dirs: [1, 2] });
  assert.equal(badDirs.owed, "local keys absent", "folders that can't be read call for the walk");
  assert.deepEqual([...badDirs.keys], ["a||b"], "the keys read before them are kept, as before");
});

/** createOwedWalk on a hand-turned clock: each `minute()` runs what is due. */
function owedWalk(waits) {
  const due = [], ran = [], lines = [];
  let run = async (reason) => { ran.push(reason); };
  const w = createOwedWalk({
    waitsFor: () => { const w = waits.length ? waits.shift() : ""; return typeof w === "function" ? w() : w; },
    run: (reason) => run(reason),
    log: (l) => { lines.push(l); },
    later: (fn, ms) => { assert.equal(ms, 60000, "not a minute"); due.push(fn); },
  });
  // Each tick asks waitsFor, which may answer later (the folder's check is the disk's): the minute ends once it has.
  const minute = async () => { const now = due.splice(0); for (const fn of now) fn(); await new Promise((r) => { setImmediate(r); }); };
  return { w, due, ran, lines, minute, failWith: (e) => { run = async () => { throw e; }; } };
}

test("the owed walk runs a minute after start when Rouen can", async () => {
  const o = owedWalk([]);
  o.w.owe("local keys absent");
  assert.deepEqual(o.ran, [], "it ran at once, before Roon was even asked");
  assert.equal(o.w.owed(), "local keys absent");
  await o.minute();
  assert.deepEqual(o.ran, ["local keys absent"]);
  assert.equal(o.w.owed(), "");
  assert.equal(o.due.length, 0, "a minute more was armed after it ran");
  assert.deepEqual(o.lines, []);
});

test("Roon unpaired at the minute: the walk is tried again each minute until it runs (the Windows log)", async () => {
  const o = owedWalk(["Roon", "Roon", "the label scan"]);
  o.w.owe("local keys absent");
  await o.minute();
  assert.deepEqual(o.ran, [], "it ran unpaired");
  assert.equal(o.w.owed(), "local keys absent", "the walk was given up while Rouen was unpaired");
  assert.equal(o.due.length, 1, "nothing will try it again");
  await o.minute();
  await o.minute();
  assert.deepEqual(o.ran, [], "it ran during a label scan");
  await o.minute();
  assert.deepEqual(o.ran, ["local keys absent"], "it never ran once Roon was back");
  assert.equal(o.due.length, 0);
  assert.deepEqual(o.lines, ["[files] tag scan (local keys absent) waits for Roon; tried again each minute"],
    "the wait is said once, not every minute");
});

test("owed once: a second reason arms no second walk; a walk that can't start is said", async () => {
  const o = owedWalk([]);
  o.w.owe("local dirs missing");
  o.w.owe("local keys absent");
  o.w.owe("");
  assert.equal(o.due.length, 1, "two walks armed");
  o.failWith(new Error("gone"));
  await o.minute();
  await new Promise((r) => { setImmediate(r); });
  assert.deepEqual(o.lines, ["[files] tag scan (local dirs missing) could not start: gone"]);
  o.w.owe("");
  assert.equal(o.due.length, 0, "no reason, no walk");
});

test("a music folder not there at the minute (a share not up yet): the walk waits for it, asked without blocking", async () => {
  let up = false;
  const o = owedWalk([async () => (up ? "" : "\\\\NAS\\Music\\"), async () => (up ? "" : "\\\\NAS\\Music\\")]);
  o.w.owe("local keys absent");
  await o.minute();
  assert.deepEqual(o.ran, [], "it ran with the folder not there");
  assert.equal(o.due.length, 1, "the walk was given up while the folder wasn't there");
  up = true;
  await o.minute();
  assert.deepEqual(o.ran, ["local keys absent"]);
  assert.deepEqual(o.lines, ["[files] tag scan (local keys absent) waits for \\\\NAS\\Music\\; tried again each minute"]);
});

test("a check that fails is said, as the walk is then not tried again", async () => {
  const o = owedWalk([async () => { throw new Error("no answer"); }]);
  o.w.owe("local keys absent");
  await o.minute();
  assert.deepEqual(o.ran, []);
  assert.deepEqual(o.lines, ["[files] tag scan (local keys absent) not tried again: no answer"]);
});
