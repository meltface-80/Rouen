"use strict";
// ---------------------------------------------------------------------------
// A library that changes while it is read (2.0.10-t30, dev/design/roon-native.md §10.2, §10.4; read-timing.js). The
// owner, 2026-12-15, importing 2,524 albums from an SSD: "It should not matter that I am import[ing] music from an SSD
// now, Roon remote app is full working." The check after the t27 → t28 update read the list as the import moved it,
// a page came short, and native mode was suspended until 04:00: alone (no extension), every Rouen said to enable the
// extension. A read the library moved under is the library's doing, not the path failing. Each test was broken on
// purpose once and failed.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createStage1 } = require("../../lib/roon-direct/stage1");
const { createChangeWatch } = require("../../lib/roon-direct/read-timing");

const keyOf = (title, artist) => (title ? `${title.toLowerCase()}||${artist.toLowerCase()}` : null);
const BLUE = { oid: "7", title: "Blue", artist: "Joni", contentSource: 1, imageKey: null };
const HEJIRA = { oid: "8", title: "Hejira", artist: "Joni", contentSource: 1, imageKey: null };
const WHOLE = { ok: true, albums: [BLUE], count: 1, pages: 1, ms: 5 };
const CHANGED = { ok: true, albums: [BLUE], count: 2, pages: 1, ms: 5, changed: { from: 2, to: 2, read: 1, repeats: 1 } };   // one renamed as it was read
const CHANGING = { ok: false, why: "Your library changed while it was read (1 albums when it began, 2 now): 0 albums arrived before a page came short. It is read again shortly.", ms: 5, changing: { from: 1, to: 2 } };
const WHOLE_AFTER = { ok: true, albums: [BLUE, HEJIRA], count: 2, pages: 1, ms: 5 };

function fakeLink() {
  const l = { calls: [], s: null };
  l.link = {
    start: () => l.calls.push("start"), stop: () => { l.calls.push("stop"); l.s = null; },
    refresh: () => l.calls.push("refresh"), cycle: (why) => { l.calls.push("cycle: " + why); },
    session: () => l.s, status: () => ({ up: !!l.s }),
  };
  return l;
}

/** results: what each read returns in turn (the last repeats). */
function rig(results, o = {}) {
  const w = { saved: o.saved, reads: 0, l: fakeLink(), logs: [], clock: Date.UTC(2026, 11, 15, 1, 29),
    core: { host: "10.0.0.2", coreId: "core-1", coreVersion: "2.0" } };
  w.s = createStage1({
    settings: { load: () => w.saved, save: (v) => { w.saved = JSON.parse(JSON.stringify(v)); } },
    cache: { read: () => null, write() {}, remove() {} },
    core: () => w.core, rouenVersion: "2.0.10-t30", records: () => [], keyOf, link: w.l.link, minGapMs: 0,
    now: () => w.clock, view: () => null, log: (line) => w.logs.push(line),
    changeWatch: { rereadMs: 20, retryMs: 10 },
    read: async () => { const r = results[Math.min(w.reads++, results.length - 1)]; if (w.slow) await new Promise((ok) => { setTimeout(ok, 50); }); return r; },
  });
  return w;
}
async function session(w, gen) { w.l.s = { gen }; w.s.linkUp(); await w.s.settled(); }
const settle = async (w, ms) => { await new Promise((r) => { setTimeout(r, ms); }); await w.s.settled(); };
const UPDATED = { on: true, rouenVersion: "2.0.10-t29", coreVersion: "2.0", coreId: "core-1" };

test("THE one: the check after an update, read as an import moved the list — not suspended; read again, then in use", async () => {
  const w = rig([CHANGING, WHOLE_AFTER], { saved: UPDATED });
  w.s.paired();
  await session(w, 1);
  assert.equal(w.s.status().suspended, null, "THE one: suspended until 04:00 for the library's import");
  assert.match(w.s.status().checking, /^Rouen updated from 2\.0\.10-t29 to 2\.0\.10-t30/, "the check is still to be made");
  assert.equal(w.s.albums(), null, "nothing half read is used");
  assert.ok(w.logs.some((l) => /the library changed while it was read \(1 albums, then 2\)/.test(l)), w.logs.join("\n"));
  await settle(w, 40);
  assert.equal(w.reads, 2, "read again once the library had time to settle");
  assert.equal(w.s.status().checking, null);
  assert.deepEqual(w.s.albums().map((a) => a.title), ["Blue", "Hejira"]);
});

test("a list in use: a read that came short as the library changed keeps it, falls back to nothing, counts no failure", async () => {
  const w = rig([WHOLE, CHANGING, CHANGING, CHANGING, WHOLE]);
  w.s.paired();
  await session(w, 1);
  await session(w, 2);
  await session(w, 3);
  await session(w, 4);
  assert.equal(w.s.status().suspended, null, "three short reads on three sessions as the library moved: not the path failing");
  assert.equal(w.s.status().fellBack, null);
  assert.deepEqual(w.s.albums().map((a) => a.title), ["Blue"], "the list read whole before stays in use");
});

test("read whole as the library changed: in use at once, and read again until a read finds it still", async () => {
  const w = rig([CHANGED, CHANGED, WHOLE_AFTER]);
  w.s.paired();
  await session(w, 1);
  assert.deepEqual(w.s.albums().map((a) => a.title), ["Blue"], "THE one: a read that came whole is used, change or not");
  assert.equal(w.saved.lastRead.albums, 1, "the albums read, not the count the read began with");
  assert.ok(w.logs.some((l) => /^read as the library changed: 1 albums \(2 when it began, 2 after, 1 sent twice\)/.test(l)), w.logs.join("\n"));
  await settle(w, 40);
  await settle(w, 40);
  assert.equal(w.reads, 3);
  assert.deepEqual(w.s.albums().map((a) => a.title), ["Blue", "Hejira"]);
  assert.equal(w.saved.lastRead.albums, 2);
  await settle(w, 60);
  assert.equal(w.reads, 3, "a library that held still is not read again");
});

test("turned off while a read waits for the library to settle: nothing is read", async () => {
  const w = rig([CHANGED]);
  w.s.paired();
  await session(w, 1);
  w.s.linkBroken("the Core refused the connection");
  await settle(w, 60);
  assert.equal(w.reads, 1);
});

test("turned off and on again while a read waits for the library to settle: the wait goes with it", async () => {
  const w = rig([CHANGED, WHOLE]);
  w.s.paired();
  await session(w, 1);
  w.s.linkBroken("the Core refused the connection");
  w.l.s = { gen: 2 };
  const n = w.reads;
  w.slow = true;
  w.s.turnOn();
  await settle(w, 80);
  assert.equal(w.reads - n, 1, "THE one: the wait of the read before turning off read again");
});

test("the change watch alone: a failure that isn't a change is left to stage 1; a whole read ends the wait", () => {
  const asked = [];
  const c = createChangeWatch({ log() {}, request: () => asked.push(1), rereadMs: 1e6, retryMs: 1e6 });
  assert.equal(c.after({ ok: false, why: "refused" }), false, "the path failing is still the path failing");
  assert.equal(c.waiting(), false);
  assert.equal(c.after(CHANGING), true);
  assert.equal(c.waiting(), true);
  assert.equal(c.after(WHOLE), false);
  assert.equal(c.waiting(), false, "a whole read of a library holding still ends it");
  assert.equal(c.after(CHANGED), false, "a whole read is used whatever moved");
  assert.equal(c.waiting(), true);
  c.stop();
  assert.equal(c.waiting(), false);
  assert.deepEqual(asked, []);
});
