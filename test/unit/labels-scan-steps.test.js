"use strict";
// 2.0.9-t27 (dev/design/labels.md §5, L2): the page's status (lib/labels/scan-status.js) follows the label scan step by
// step: which step, its albums asked and to ask, which service ten errors stopped, and why the scan waits. The scan
// runs on the fakes of test/lib/labels-scan-deps.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createLabelScan } = require("../../lib/labels");
const { quietly, deps, album } = require("../lib/labels-scan-deps");

// 2.0.9-t27 (labels.md §5, L2): the page's status follows the scan step by step (lib/labels/scan-status.js).
test("the status says each step as the scan asks it, and nothing once it ends", async () => {
  const albums = ["A", "B", "C"].map(t => album(t, "S"));
  const seen = [];
  let s;
  const look = (name) => async () => { const n = s.scanStatus.snapshot(); seen.push([name, n.step, n.stepDone, n.stepTotal]); return null; };
  const d = deps({ musicDirMounted: () => false, discogsToken: () => "t", albumIndex: { albums, count: 3, building: null },
    fetchLabelFromiTunes: look("itunes"), fetchQobuz: look("qobuz"), fetchLabelFromTheAudioDB: look("tadb"),
    fetchLabelFromMusicBrainz: look("mb"), discogs: { release: look("discogs") } });
  s = createLabelScan(d);
  await quietly(() => s.runLabelsIndexScan());
  // iTunes asks three at once: each has seen none done; the serial steps, one after another
  assert.deepEqual(seen, [["itunes", "itunes", 0, 3], ["itunes", "itunes", 0, 3], ["itunes", "itunes", 0, 3],
    ...["qobuz", "tadb", "mb", "discogs"].flatMap((n) => [0, 1, 2].map((i) => [n, { tadb: "theaudiodb", mb: "musicbrainz" }[n] || n, i, 3]))]);
  assert.deepEqual(s.scanStatus.snapshot(), { step: null, stepDone: 0, stepTotal: 0, next: null, left: null, waiting: null });
});

test("the status names a service ten errors stopped, once the scan has ended; the next scan starts afresh", async () => {
  const albums = Array.from({ length: 12 }, (_, i) => album("T" + i, "S"));
  const d = deps({ albumIndex: { albums, count: 12, building: null },
    fetchLabelFromMusicBrainz: async () => { throw new Error("503"); } });
  const s = createLabelScan(d);
  await quietly(() => s.runLabelsIndexScan());
  assert.deepEqual(s.scanStatus.snapshot().waiting.services, ["MusicBrainz"]);
  d.fetchLabelFromMusicBrainz = async () => null;
  const again = createLabelScan(d);
  again.scanStatus.stop("x");
  await quietly(() => again.runLabelsIndexScan());
  assert.equal(again.scanStatus.snapshot().waiting, null);
});

test("the status says why the scan waits: Roon's walk, with how far it has come; Roon importing", async () => {
  const d = deps({ albumIndex: { albums: [album("T", "S")], count: 1, building: null } });
  d.roonWait = { check: () => ({ wait: true, read: 40, of: 13000 }), ran: () => {}, again: () => true };
  const s = createLabelScan(d);
  await quietly(() => s.runLabelsIndexScan());
  const w = s.scanStatus.snapshot().waiting;
  assert.deepEqual([w.why, w.read, w.of], ["roon-walk", 40, 13000]);
  const imp = createLabelScan({ ...d, libraryIsImporting: async () => true });
  await quietly(() => imp.runLabelsIndexScan());
  assert.equal(imp.scanStatus.snapshot().waiting.why, "importing");
});

test("every album already labelled: the scan ends at once, and says so", async () => {
  const d = deps({ albumIndex: { albums: [album("T", "S")], count: 1, building: null } });
  d.labelDiskCache.set("t||s", "Label");
  const s = createLabelScan(d);
  s.scanStatus.stop("iTunes");
  await quietly(() => s.runLabelsIndexScan());
  assert.equal(s.scanStatus.snapshot().waiting, null, "a stop from before is over: this scan began afresh");
  assert.equal(s.scanStatus.snapshot().step, null);
});

test("the status counts iTunes' albums as each batch of three comes back", async () => {
  const albums = ["A", "B", "C", "D"].map(t => album(t, "S"));
  const batches = [];
  let s;
  const d = deps({ albumIndex: { albums, count: 4, building: null },
    itunesBatchWait: async () => { const n = s.scanStatus.snapshot(); batches.push([n.step, n.stepDone, n.stepTotal]); } });
  s = createLabelScan(d);
  await quietly(() => s.runLabelsIndexScan());
  assert.deepEqual(batches, [["itunes", 0, 4], ["itunes", 3, 4]]);
});

test("the status names each service that stopped: iTunes rate-limited, Discogs after ten errors", async () => {
  const albums = Array.from({ length: 12 }, (_, i) => album("T" + i, "S"));
  const d = deps({ discogsToken: () => "t", albumIndex: { albums, count: 12, building: null },
    discogs: { release: async () => { throw new Error("500"); } } });
  d.fetchLabelFromiTunes = async () => d.ITUNES_BLOCKED;
  const s = createLabelScan(d);
  await quietly(() => s.runLabelsIndexScan());
  assert.deepEqual(s.scanStatus.snapshot().waiting.services, ["iTunes", "Discogs"]);
});

test("the status reads the files as it goes, and names Bandcamp when it stops", async () => {
  const albums = Array.from({ length: 6 }, (_, i) => album("T" + i, "S"));
  const fileMap = new Map([["t0||s", "Tag Label"]]);
  const bcMap = new Map(albums.map((a) => [a.title.toLowerCase() + "||s", "https://x.bandcamp.com/" + a.title]));
  const seen = [];
  let s;
  const d = deps({ albumIndex: { albums, count: 6, building: null },
    fetchLabelFromBandcamp: async () => { throw new Error("timeout"); },
    saveLastScanTime: () => {} });
  d.setLabelName = () => { const n = s.scanStatus.snapshot(); seen.push([n.step, n.stepDone, n.stepTotal]); };
  const { createLabelsIndexScan } = require("../../lib/labels/index-scan");
  const { createScanStatus } = require("../../lib/labels/scan-status");
  s = { scanStatus: createScanStatus() };
  const scan = createLabelsIndexScan({ ...d, scanStatus: s.scanStatus, lastFileLabelMap: () => fileMap, lastFileBandcampMap: () => bcMap });
  await quietly(() => scan.runLabelsIndexScan());
  assert.deepEqual(seen[0], ["files", 1, 6], "the first album's tag label, saved as the files' step reads it");
  assert.deepEqual(s.scanStatus.snapshot().waiting.services, ["Bandcamp"]);
});
