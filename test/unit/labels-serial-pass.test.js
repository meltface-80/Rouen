"use strict";
// lib/labels/serial-pass.js (2.0.9-t27): the label scan's Qobuz, TheAudioDB and MusicBrainz loop, moved out of
// index-scan.js with its behaviour and its log lines unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const { runSerialPass } = require("../../lib/labels/serial-pass");

const al = (n) => ({ title: "Album " + n, subtitle: "Artist" });

function rig(answers, over = {}) {
  const out = { saved: [], years: [], progress: [], log: [], warn: [], note: [] };
  const o = {
    title: "pass 2 (TheAudioDB)", next: "MB", keyOf: (a) => a.title,
    ask: async (a) => { const x = answers(a); if (x instanceof Error) throw x; return x; },
    save: async (key, label, mbid) => { out.saved.push([key, label, mbid]); },
    setYear: (key, year) => out.years.push([key, year]),
    progress: (i, n) => out.progress.push([i, n]),
    log: (l) => out.log.push(l), warn: (l) => out.warn.push(l), note: (l) => out.note.push(l), ...over };
  return { o, out };
}

test("nothing to ask: nothing done, nothing logged", async () => {
  const { o, out } = rig(() => null);
  assert.deepEqual(await runSerialPass([], o), { forwarded: [], aborted: false, errors: 0, unasked: [] });
  assert.deepEqual(out.log, []);
});

test("a label saved with its mbid and year; anything else forwarded; progress after each", async () => {
  const list = [al(0), al(1), al(2)];
  const { o, out } = rig((a) => (a === list[0] ? { label: "Blue Note", mbid: "m1", year: 1959 } : a === list[1] ? { label: "" , year: 1970 } : null));
  const r = await runSerialPass(list, o);
  assert.deepEqual(r.forwarded, [list[1], list[2]]);
  assert.deepEqual(r.unasked, [], "every album answered");
  assert.deepEqual(out.saved, [["Album 0", "Blue Note", "m1"]]);
  assert.deepEqual(out.years, [["Album 0", 1959]], "a year kept only with a label, unless yearAlways");
  assert.deepEqual(out.progress, [[1, 3], [2, 3], [3, 3]]);
  assert.deepEqual(out.log, ["[labels] pass 2 (TheAudioDB): 3 albums", "[labels] pass 2 (TheAudioDB): complete, 2 forwarded to MB"]);
});

test("Qobuz's settings: an answer that is not a label forwarded, the year kept either way, errors logged by tag", async () => {
  const list = [al(0), al(1), al(2)];
  const { o, out } = rig((a) => (a === list[0] ? { label: "Various Artists", year: 2001 } : a === list[1] ? new Error("503") : { label: "ECM", year: 1975 }),
    { title: "pass Q (Qobuz)", startTitle: "pass Q (Qobuz, streaming-only)", next: "TheAudioDB",
      notALabel: (l) => l === "Various Artists", yearAlways: true, errorTag: "qobuz" });
  const r = await runSerialPass(list, o);
  assert.deepEqual(r, { forwarded: [list[0], list[1]], aborted: false, errors: 1, unasked: [list[1]] },
    "unasked (2.0.9-t28): the album it gave no answer for, not the one it answered with no label");
  assert.deepEqual(out.saved, [["Album 2", "ECM", null]]);
  assert.deepEqual(out.years, [["Album 0", 2001], ["Album 2", 1975]]);
  assert.deepEqual(out.note, ["[labels:qobuz] error for \"Album 1\": 503"]);
  assert.equal(out.log[0], "[labels] pass Q (Qobuz, streaming-only): 3 albums");
  assert.equal(out.log[1], "[labels] pass Q (Qobuz): complete, 2 forwarded to TheAudioDB, 1 errors total");
});

test("ten errors in a row stop the pass: every album still to ask forwarded, progress to the end", async () => {
  const list = Array.from({ length: 15 }, (_, i) => al(i));
  const { o, out } = rig(() => new Error("down"));
  const r = await runSerialPass(list, o);
  assert.equal(r.aborted, true);
  assert.equal(r.errors, 10);
  assert.deepEqual(r.forwarded, list, "the ten that failed and the five never asked");
  assert.deepEqual(r.unasked, list, "none of them answered: none a miss (2.0.9-t28)");
  assert.deepEqual(out.progress.at(-1), [15, 15]);
  assert.deepEqual(out.warn, ["[labels] pass 2 (TheAudioDB): 10 consecutive errors — aborting, will retry next scan window"]);
  assert.equal(out.log.at(-1), "[labels] pass 2 (TheAudioDB): complete, 15 forwarded to MB (aborted — consecutive errors), 10 errors total");
  assert.deepEqual(out.note, [], "no errorTag: the errors themselves are not logged");
});

test("an answer between errors starts the count again", async () => {
  const list = Array.from({ length: 20 }, (_, i) => al(i));
  const { o } = rig((a) => (a === list[9] ? null : new Error("x")));
  const r = await runSerialPass(list, o);
  assert.equal(r.aborted, true);
  assert.equal(r.errors, 19, "nine, an answer, then ten");
});

test("a line every hundred albums", async () => {
  const list = Array.from({ length: 205 }, (_, i) => al(i));
  const { o, out } = rig(() => null);
  await runSerialPass(list, o);
  assert.deepEqual(out.note, ["[labels] pass 2 (TheAudioDB): 100/205 done so far", "[labels] pass 2 (TheAudioDB): 200/205 done so far"]);
});
