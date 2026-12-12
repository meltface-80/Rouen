"use strict";
// 2.0.9-t28 (dev/design/labels.md §7; the owner, 2026-12-12: yes): an album every outside service the scan reached
// answered with no label is left out for 30 days. Only a real answer counts: an error, a stop, a rate limit, a time limit
// or a Discogs token with Discogs not yet answered leaves it to be asked at the next scan, as before. The scan runs on
// the fakes of test/lib/labels-scan-deps.js, with the real store in memory.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createLabelScan } = require("../../lib/labels");
const { createLabelMisses, TTL_MS } = require("../../lib/labels/misses");
const { quietly, deps, album, lookups } = require("../lib/labels-scan-deps");

const lib = (n, p = "T") => Array.from({ length: n }, (_, i) => album(p + i, "S"));
const keys = (m, albums) => albums.filter((a) => m.fresh(a.title.toLowerCase() + "||s")).map((a) => a.title);

test("every service answered with nothing: a miss, left out of the next scan, asked again 30 days on", async () => {
  const t = { now: 1000 };
  const albums = lib(2);
  const d = deps({ musicDirMounted: () => false, albumIndex: { albums, count: 2, building: null },
    labelMisses: createLabelMisses({ now: () => t.now }),
    fetchLabelFromMusicBrainz: async (title) => { d.calls.push(["mb", title]); return title === "T1" ? { label: "Warp", mbid: null } : null; } });
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.deepEqual(keys(d.labelMisses, albums), ["T0"], "T1 found a label: not a miss");
  assert.ok(d.calls.some((c) => c[0] === "log" && c[1] === "[labels] 1 albums no outside service knew, left for 30 days"));
  d.calls.length = 0;
  d.labelDiskCache.set("t1||s", "Warp");   // what the save keeps, for the next scan's filter
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.deepEqual(lookups(d.calls), [], "the miss was asked again within its 30 days");
  assert.ok(d.calls.some((c) => c[0] === "log" && /^\[labels\] scan: all albums already cached \(.*\); 1 albums no outside service knew are left until 30 days on/.test(c[1])),
    "the scan says the miss is left out, and does not call it a label");
  d.calls.length = 0;
  t.now = 1000 + TTL_MS;
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.deepEqual(lookups(d.calls), ["itunes:T0", "qobuz:T0", "tadb:T0", "mb:T0", "discogs:T0"], "30 days on: asked of every service again");
});

test("an error on an album at any service: not a miss", async () => {
  for (const [name, at] of [["itunes", "fetchLabelFromiTunes"], ["qobuz", "fetchQobuz"], ["tadb", "fetchLabelFromTheAudioDB"], ["mb", "fetchLabelFromMusicBrainz"]]) {
    const albums = lib(2);
    const d = deps({ musicDirMounted: () => false, albumIndex: { albums, count: 2, building: null } });
    d[at] = async (title) => { if (title === "T0") throw new Error("503"); return null; };
    await quietly(() => createLabelScan(d).runLabelsIndexScan());
    assert.deepEqual(keys(d.labelMisses, albums), ["T1"], name + ": the album it failed on was remembered as a miss");
  }
});

test("a service that stopped (ten errors, iTunes rate-limited) or ran out of time: what it never answered is not a miss", async () => {
  const albums = lib(12);
  const d = deps({ albumIndex: { albums, count: 12, building: null }, fetchLabelFromTheAudioDB: async () => { throw new Error("down"); } });
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.equal(d.labelMisses.size(), 0, "TheAudioDB answered none of them");
  const it = deps({ albumIndex: { albums: lib(5), count: 5, building: null } });
  it.fetchLabelFromiTunes = async () => it.ITUNES_BLOCKED;
  await quietly(() => createLabelScan(it).runLabelsIndexScan());
  assert.equal(it.labelMisses.size(), 0, "iTunes was rate-limited: it answered none of them");
});

test("Bandcamp: an album with a link is a miss only if Bandcamp answered for it", async () => {
  const albums = lib(6);
  const bc = new Map(albums.map((a) => [a.title.toLowerCase() + "||s", "https://x.bandcamp.com/" + a.title]));
  const { createLabelsIndexScan } = require("../../lib/labels/index-scan");
  const { createScanStatus } = require("../../lib/labels/scan-status");
  const run = async (fetchLabelFromBandcamp) => {
    const d = deps({ albumIndex: { albums, count: 6, building: null }, fetchLabelFromBandcamp });
    const scan = createLabelsIndexScan({ ...d, scanStatus: createScanStatus(), lastFileLabelMap: () => new Map(), lastFileBandcampMap: () => bc });
    await quietly(() => scan.runLabelsIndexScan());
    return d.labelMisses.size();
  };
  assert.equal(await run(async () => null), 6, "answered with nothing, and nothing elsewhere: all six");
  assert.equal(await run(async (url) => { if (url.endsWith("T0")) throw new Error("timeout"); return null; }), 5);
  assert.equal(await run(async () => { throw new Error("429"); }), 0, "rate-limited at the first: none answered");
});

test("with a Discogs token: a miss only once Discogs has answered (now, or at an earlier scan)", async () => {
  const albums = lib(3);
  const answered = new Set(["t2||s"]);   // Discogs answered T2 at an earlier scan
  const d = deps({ discogsToken: () => "t", albumIndex: { albums, count: 3, building: null },
    releaseLookup: { has: (k) => answered.has(k), keep: () => {}, mark: (k) => answered.add(k) },
    discogs: { release: async (title) => { if (title === "T1") throw new Error("500"); return null; } } });
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.deepEqual(keys(d.labelMisses, albums), ["T0", "T2"], "T1: Discogs failed on it, so it is asked again");
});

test("an album with a label found meanwhile is not counted among the left-out ones", async () => {
  const albums = lib(1);
  const d = deps({ albumIndex: { albums, count: 1, building: null } });
  d.labelMisses.mark(["t0||s"]);
  d.labelRoon.set("t0||s", "Roon Label");
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.ok(!d.calls.some((c) => c[0] === "log" && /left until 30 days on/.test(c[1])), "Roon's label: nothing left out");
});

test("Discogs finding a label: not a miss", async () => {
  const albums = lib(2);
  const asked = new Set();   // Discogs' own memory: the albums it has answered
  const d = deps({ discogsToken: () => "t", albumIndex: { albums, count: 2, building: null },
    releaseLookup: { has: (k) => asked.has(k), keep: () => {}, mark: (k) => asked.add(k) },
    discogs: { release: async (title) => (title === "T0" ? { label: "Warp" } : null) } });
  d.setLabelName = (key, label) => { d.labelDiskCache.set(key, label); };   // the save, kept where the label rule reads
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.deepEqual(keys(d.labelMisses, albums), ["T1"]);
});

test("Bandcamp's five minutes up: the albums it never reached are not misses", async () => {
  const albums = lib(4);
  const bc = new Map(albums.map((a) => [a.title.toLowerCase() + "||s", "https://x.bandcamp.com/" + a.title]));
  const { createLabelsIndexScan } = require("../../lib/labels/index-scan");
  const { createScanStatus } = require("../../lib/labels/scan-status");
  const real = Date.now;
  let shift = 0;
  const d = deps({ albumIndex: { albums, count: 4, building: null },
    fetchLabelFromBandcamp: async () => { shift = 6 * 60 * 1000; return null; } });   // the first answer takes six minutes
  const scan = createLabelsIndexScan({ ...d, scanStatus: createScanStatus(), lastFileLabelMap: () => new Map(), lastFileBandcampMap: () => bc });
  Date.now = () => real() + shift;
  try { await quietly(() => scan.runLabelsIndexScan()); } finally { Date.now = real; }
  assert.deepEqual(keys(d.labelMisses, albums), ["T0"], "only the album Bandcamp answered");
});

test("a missed album whose files gained a label: the files' label is kept, no service asked (the review)", async () => {
  const albums = lib(2);
  const { createLabelsIndexScan } = require("../../lib/labels/index-scan");
  const { createScanStatus } = require("../../lib/labels/scan-status");
  const d = deps({ albumIndex: { albums, count: 2, building: null } });
  d.labelMisses.mark(["t0||s", "t1||s"]);
  const saved = [];
  d.setLabelName = (key, label, src) => { saved.push([key, label, src]); };
  const files = new Map([["t0||s", "Warp"]]);
  const scan = createLabelsIndexScan({ ...d, scanStatus: createScanStatus(), lastFileLabelMap: () => files, lastFileBandcampMap: () => new Map() });
  await quietly(() => scan.runLabelsIndexScan());
  assert.deepEqual(saved, [["t0||s", "Warp", "file"]], "T0's LABEL tag was not read");
  assert.deepEqual(lookups(d.calls), [], "T1 is still a miss; T0 had its label from the files");
});

test("the scan's lines: the misses apart from the cached albums, said once the outside services run", async () => {
  const albums = lib(3);
  const d = deps({ albumIndex: { albums, count: 3, building: null } });
  d.labelMisses.mark(["t0||s"]);
  d.labelDiskCache.set("t1||s", "Warp");
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  const logs = d.calls.filter((c) => c[0] === "log").map((c) => c[1]);
  assert.ok(logs.includes("[labels] scan started: 1 albums to look up (1 already cached, 1 remembered misses)"), logs.join("\n"));
  assert.ok(logs.includes("[labels] 1 albums no outside service knew are left until 30 days on (a Force rescan asks them now)"), "the misses left out are not said");
  const waits = deps({ albumIndex: { albums, count: 3, building: null }, roonWait: { check: () => ({ wait: true, read: 1, of: 9 }), again: () => false, ran: () => {} } });
  waits.labelMisses.mark(["t0||s"]);
  await quietly(() => createLabelScan(waits).runLabelsIndexScan());
  assert.ok(!waits.calls.some((c) => c[0] === "log" && /left until 30 days on/.test(c[1])), "said every ten minutes while Roon's labels are awaited");
});
