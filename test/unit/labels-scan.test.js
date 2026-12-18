"use strict";
// ---------------------------------------------------------------------------
// The label scan pipeline (lib/labels/), moved out of index.js unchanged in v1.9.72-t60.
//
// buildFileLabelMap walks a real directory tree in a temp folder; music-metadata is a fake that answers per file, so
// what is checked is the walk itself: which folders it reads, what it keys each album under, what it publishes, and
// that a walk that broke off publishes no dates. The label scan runs on fakes for every lookup and store, which is
// what lets the cascade's order be seen: the files' labels first, then iTunes, Bandcamp or Qobuz, TheAudioDB,
// MusicBrainz and Discogs, each asked only for what the one before could not answer. The keys are index.js's own
// normalize / albumKey / albumKeys, extracted, so the walk and the scan meet in the key space they meet in for real.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { buildFileLabelMap, createFileScan } = require("../../lib/labels/file-walk");
const { createLabelScan } = require("../../lib/labels");

// The fakes for every dependency, the keys and the quiet runner: test/lib/labels-scan-deps.js (shared with
// labels-scan-steps.test.js since 2.0.9-t27).
const { K, quietly, deps, album, lookups } = require("../lib/labels-scan-deps");

const roots = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

/** A /music tree in a temp folder: { "rel/dir/file.flac": meta | Error }; files are empty, the fake reads meta. */
function musicTree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rouen-labels-"));
  roots.push(root);
  const metas = new Map();
  for (const [rel, meta] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, "");
    metas.set(abs, meta);
  }
  return { root, metas };
}

const meta = (common, format = {}) => ({ common, format, native: {} });

/** deps() reading the given tree through a fake music-metadata. */
function treeDeps(tree, over = {}) {
  return deps({
    MUSIC_DIR: tree.root,
    importMetadata: async () => ({
      parseFile: async (file) => {
        const m = tree.metas.get(file);
        if (!m || m instanceof Error) throw m || new Error("not audio");
        return m;
      },
    }),
    ...over,
  });
}


// ---------------------------------------------------------------------------
// buildFileLabelMap — the /music walk
// ---------------------------------------------------------------------------

test("the walk reads one file per album folder, and keys labels, Bandcamp links and local folders", async () => {
  const tree = musicTree({
    "Artist A/Album One/01.flac": meta({ album: "Album One", albumartist: "Artist A", artist: "Artist A",
      label: ["Label One"], comment: ["Bought at https://artista.bandcamp.com/album/album-one"], year: 1999 },
      { container: "flac", sampleRate: 44100, bitsPerSample: 16, numberOfChannels: 2, lossless: true }),
    "Artist A/Album One/02.flac": new Error("the second file must never be read"),
    "Artist B/Album Two/01.mp3": meta({ album: "Album Two", albumartist: "Artist B", organization: "Org Label" }),
    "Artist B/Album Two/cover.jpg": null,
    "Broken/01.flac": new Error("unreadable"),
    "Empty/notes.txt": null,
  });
  const d = treeDeps(tree);
  const { value: r, out } = await quietly(() => buildFileLabelMap(d));
  assert.equal(r.labelMap.get("album one||artist a"), "Label One");
  assert.equal(r.labelMap.get("album two||artist b"), "Org Label", "organization stands in for a missing label tag");
  assert.equal(r.bandcampMap.get("album one||artist a"), "https://artista.bandcamp.com/album/album-one");
  const k1 = K.albumKey("Album One", "Artist A");
  assert.ok(r.localKeys.has(k1), "an album on disk is not counted local");
  assert.equal(r.localDirs.get(k1), path.join(tree.root, "Artist A", "Album One"));
  const facts = d.calls.find(c => c[0] === "setAlbumFileFacts" && c[1] === k1);
  assert.deepEqual(facts[2], { container: "FLAC", bits: 16, rate: 44100, chan: 2, lossless: true });
  assert.ok(d.calls.some(c => c[0] === "setAlbumSeen" && c[1] === k1 && c[3] === "file"), "no first-seen date from the file");
  const published = d.calls.filter(c => c[0] === "publishFileYears");
  assert.equal(published.length, 1, "a finished walk publishes its dates once");
  assert.equal(published[0][2].get("album one||artist a"), "1999");
  assert.ok(out.some(l => /^\[local:walk\] \d+ dirs visited, 3 with audio, 2 tags read, 2 albums keyed, 1 tag reads failed/.test(l)),
    "the walk's own summary line changed:\n" + out.join("\n"));
});

test("Label folder depth takes the label from the folder at that depth, over the tag", async () => {
  const tree = musicTree({
    "Warp/Artist C/Album Three/01.flac": meta({ album: "Album Three", albumartist: "Artist C", label: ["Warp Pressing"] }),
  });
  const r = (await quietly(() => buildFileLabelMap(treeDeps(tree, { labelFolderDepth: () => 1 })))).value;
  assert.equal(r.labelMap.get("album three||artist c"), "Warp");
  const r0 = (await quietly(() => buildFileLabelMap(treeDeps(tree)))).value;
  assert.equal(r0.labelMap.get("album three||artist c"), "Warp Pressing");
});

test("no /music, or no music-metadata: nothing walked, nothing published", async () => {
  const tree = musicTree({ "A/B/01.flac": meta({ album: "B", albumartist: "A", label: ["L"] }) });
  let imported = 0;
  const unmounted = treeDeps(tree, { musicDirMounted: () => false, importMetadata: async () => { imported++; return {}; } });
  const r = (await quietly(() => buildFileLabelMap(unmounted))).value;
  assert.equal(r.labelMap.size + r.localKeys.size, 0);
  assert.equal(imported, 0, "music-metadata is loaded with nothing to walk");
  const missing = treeDeps(tree, { importMetadata: async () => { throw new Error("Cannot find module"); } });
  const r2 = (await quietly(() => buildFileLabelMap(missing))).value;
  assert.equal(r2.labelMap.size, 0);
  assert.ok(!missing.calls.some(c => c[0] === "publishFileYears"), "dates published from a walk that never ran");
});

test("a walk that broke off publishes no dates (v1.8.63)", async () => {
  const files = {};
  for (let i = 0; i < 50; i++) files["Artist/Album " + i + "/01.flac"] = meta({ album: "Album " + i, albumartist: "Artist", year: 2000 });
  const d = treeDeps(musicTree(files));
  const { value: r, err } = await quietly(() => buildFileLabelMap(d, () => { throw new Error("progress failed"); }));
  assert.ok(err.some(l => l.includes("the /music walk broke off")), "a broken-off walk is not said");
  assert.ok(!d.calls.some(c => c[0] === "publishFileYears"), "a broken-off walk's dates were published");
  assert.ok(r.localKeys.size > 0, "what the walk did read is still returned");
});

// ---------------------------------------------------------------------------
// runFileMetadataScan — the job around the walk
// ---------------------------------------------------------------------------

test("the walk job: not without /music or a library; then the walk, its keys, the years, the day lookups, in order", async () => {
  const tree = musicTree({ "A/B/01.flac": meta({ album: "B", albumartist: "A", label: ["Label B"] }) });
  const empty = treeDeps(tree);
  await quietly(() => createFileScan(empty).runFileMetadataScan("test"));
  assert.equal(empty.calls.length, 0, "the walk ran on an empty library");

  const d = treeDeps(tree, { albumIndex: { albums: [album("B", "A")], count: 1, building: null } });
  const scan = createFileScan(d);
  const { out } = await quietly(() => scan.runFileMetadataScan("test"));
  const order = d.calls.map(c => c[0]).filter(n => ["setLocalAlbumKeys", "harvestAlbumYears", "kickReleaseDayFill"].includes(n));
  assert.deepEqual(order, ["setLocalAlbumKeys", "harvestAlbumYears", "kickReleaseDayFill"]);
  assert.deepEqual(d.calls.find(c => c[0] === "harvestAlbumYears"), ["harvestAlbumYears", "file tags"]);
  assert.deepEqual(d.calls.find(c => c[0] === "kickReleaseDayFill"), ["kickReleaseDayFill", "after the /music walk", true]);
  assert.equal(scan.lastFileLabelMap().get("b||a"), "Label B");
  assert.ok(scan.lastFileBandcampMap() instanceof Map);
  assert.equal(scan.fileScanRunning(), false);
  assert.ok(out.some(l => /^\[files\] tag scan complete \(test\) in \d+ s$/.test(l)), out.join("\n"));
});

test("the walk job says it started, how far it has got, and how long it took (2.1.4-t2)", async () => {
  // A walk of a large library on a network share takes many minutes and said nothing until it ended, so a Windows log
  // (2026-12-17) could not tell a walk still running from one never started.
  const files = {};
  for (let i = 1; i <= 2000; i++) files["A" + i + "/B/01.flac"] = meta({ album: "B" + i, albumartist: "A" + i });
  const tree = musicTree(files);
  const d = treeDeps(tree, { albumIndex: { albums: [], count: 1, building: null } });
  const { out } = await quietly(() => createFileScan(d).runFileMetadataScan("local keys absent"));
  assert.equal(out[0], "[files] tag scan started (local keys absent) in " + tree.root, "the start is not said first");
  assert.deepEqual(out.filter(l => l.includes("album folders read so far")),
    ["[files] tag scan: 2000 album folders read so far"], "how far the walk has got is not said, every 2,000 folders");
  assert.ok(out.some(l => /^\[files\] tag scan complete \(local keys absent\) in \d+ s$/.test(l)), out.join("\n"));

  const none = await quietly(() => createFileScan(treeDeps(tree)).runFileMetadataScan("test"));
  assert.deepEqual(none.out, [], "a walk that can't start (no album list) says it started");
});

test("a walk asked for while one runs says which one it waits on (2.1.4-t2)", async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const d = deps({ albumIndex: { albums: [], count: 1, building: null },
    importMetadata: async () => { await gate; return { parseFile: async () => ({}) }; } });
  const scan = createFileScan(d);
  const { out } = await quietly(async () => {
    const first = scan.runFileMetadataScan("local keys absent");
    await scan.runFileMetadataScan("manual rescan");
    release();
    await first;
  });
  assert.ok(out.includes("[files] tag scan (manual rescan) not started: the one started 0 s ago (local keys absent) " +
    "is still running"), out.join("\n"));
  assert.equal(out.filter(l => l.startsWith("[files] tag scan started")).length, 1);
});

test("2.1.4-t3: a running walk's folders are found before it ends, and it says how far it has got", async () => {
  // A first walk of a network share took 1 h 46 min, and until it ended no album's folder was known: Extra empty for
  // every album, the ones already walked too. Every read after the first waits here, so the walk stands after one.
  const tree = musicTree({ "A/One/01.flac": meta({ album: "One", albumartist: "A" }), "B/Two/01.flac": meta({ album: "Two", albumartist: "B" }) });
  let release, calls = 0, first = "";
  const gate = new Promise(r => { release = r; });
  const d = treeDeps(tree, { albumIndex: { albums: [], count: 1, building: null }, importMetadata: async () => ({
    parseFile: async (file) => { if (++calls > 1) await gate; else first = file; return tree.metas.get(file); } }) });
  const scan = createFileScan(d);
  assert.equal(scan.walkSoFar(), null, "how far a walk has got, with none running");
  const { value: v } = await quietly(async () => {
    const run = scan.runFileMetadataScan("local keys absent");
    for (let i = 0; i < 200 && !(scan.walkSoFar() && scan.walkSoFar().folders); i++) await new Promise((r) => { setTimeout(r, 5); });
    const [walked, waiting] = first.includes("One") ? [["One", "A"], ["Two", "B"]] : [["Two", "B"], ["One", "A"]];
    const mid = { soFar: scan.walkSoFar(), found: scan.dirSoFar(K.albumKeys(...walked)), notYet: scan.dirSoFar(K.albumKeys(...waiting)),
      dir: path.dirname(first) };
    release();
    await run;
    return Object.assign(mid, { after: [scan.walkSoFar(), scan.dirSoFar(K.albumKeys(...walked))] });
  });
  assert.deepEqual(v.soFar, { folders: 1, of: 2 }, "how far it has got: one album folder read, of two");
  assert.equal(v.found, v.dir, "an album the walk has read is not found before the walk ends");
  assert.equal(v.notYet, null, "an album the walk hasn't reached is found");
  assert.deepEqual(v.after, [null, null], "a walk that ended still answers: the record does now");
  const rec = d.calls.find(c => c[0] === "setLocalAlbumKeys");
  assert.deepEqual([...rec[2].values()].sort(), [path.join(tree.root, "A", "One"), path.join(tree.root, "B", "Two")],
    "the record has both albums' folders");
});

test("2.1.4-t3: album folders' tags read several at once, and recorded in the walk's order whichever comes back first", async () => {
  // Twelve folders of one album key: the walk files a key under the LAST folder it uses, so which folder the record
  // keeps shows the order they were used in. Each read is slower than the one after it, so they come back backwards.
  const files = {};
  for (let i = 1; i <= 12; i++) files["A" + i + "/Same/01.flac"] = meta({ album: "Same", albumartist: "X" });
  const tree = musicTree(files);
  const asked = [];
  let now = 0, most = 0;
  const d = treeDeps(tree, { importMetadata: async () => ({ parseFile: async (file) => {
    asked.push(file);
    now++;
    most = Math.max(most, now);
    await new Promise((r) => { setTimeout(r, 60 - 4 * asked.length); });
    now--;
    return tree.metas.get(file);
  } }) });
  const { value: r } = await quietly(() => buildFileLabelMap(d));
  assert.ok(most > 1, "one album folder's tags read at a time: " + most);
  assert.ok(most <= 8, "more than eight at once: " + most);
  assert.equal(r.localDirs.get(K.albumKey("Same", "X")), path.dirname(asked[asked.length - 1]),
    "the record keeps a folder the walk used before the last: it went by which read came back first");
});

test("the walk job runs once at a time, and a failure is logged and frees it", async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  let imports = 0;
  const d = deps({ albumIndex: { albums: [], count: 1, building: null },
    importMetadata: async () => { imports++; await gate; return { parseFile: async () => ({}) }; } });
  const scan = createFileScan(d);
  const { err } = await quietly(async () => {
    const first = scan.runFileMetadataScan("one");
    assert.equal(scan.fileScanRunning(), true);
    const second = scan.runFileMetadataScan("two");
    assert.equal(imports, 1, "a second walk started while the first ran");
    release();
    await Promise.all([first, second]);
  });
  assert.equal(scan.fileScanRunning(), false);
  assert.equal(err.length, 0);

  const tree = musicTree({ "A/B/01.flac": meta({ album: "B", albumartist: "A" }) });
  const failing = treeDeps(tree, { albumIndex: { albums: [], count: 1, building: null },
    setLocalAlbumKeys: () => { throw new Error("disk full"); } });
  const s2 = createFileScan(failing);
  const r = await quietly(() => s2.runFileMetadataScan());
  assert.ok(r.err.includes("[files] tag scan failed: disk full"));
  assert.equal(s2.fileScanRunning(), false, "a failed walk blocks every walk after it");
});

// ---------------------------------------------------------------------------
// runLabelsIndexScan — the label scan
// ---------------------------------------------------------------------------

test("Labels off: the scan does nothing at all", async () => {
  const d = deps({ labelsEnabled: () => false, albumIndex: { albums: [album("X", "Y")], count: 1, building: null } });
  await quietly(() => createLabelScan(d).runLabelsIndexScan(true));
  assert.deepEqual(d.calls, []);
  assert.equal(d.labelsIndex.building, false);
});

test("while Roon imports, an automatic scan waits and a forced one does not", async () => {
  const d = deps({ libraryIsImporting: async () => true, albumIndex: { albums: [], count: 1, building: null } });
  const s = createLabelScan(d);
  await quietly(() => s.runLabelsIndexScan());
  assert.deepEqual(d.calls, [["log", "[labels] scan deferred — Roon library is importing"]]);
  await quietly(() => s.runLabelsIndexScan(true));
  assert.ok(d.calls.some(c => c[0] === "seedLabelsFromCache"), "a forced scan waited for the import");
});

test("every album cached: the scan says so, stamps its time and asks nobody", async () => {
  const d = deps({ albumIndex: { albums: [album("X", "Y")], count: 1, building: null } });
  d.labelDiskCache.set("x||y", "Cached");
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.deepEqual(lookups(d.calls), []);
  assert.ok(d.calls.some(c => c[0] === "saveLastScanTime"));
  assert.ok(d.labelsIndex.builtAt > 0);
  assert.equal(d.labelsIndex.building, false);
  assert.match(d.calls.filter(c => c[0] === "log").pop()[1], /^\[labels\] scan: all albums already cached/);
});

test("the cascade (a /music library): files, then Bandcamp, iTunes, TheAudioDB, MusicBrainz, Discogs — each asked only for the last one's misses", async () => {
  const tree = musicTree({
    "A/Files/01.flac": meta({ album: "Files", albumartist: "A", label: ["Tag Label"] }),
    "A/Camp/01.flac": meta({ album: "Camp", albumartist: "A", comment: ["https://a.bandcamp.com/album/camp"] }),
  });
  const albums = ["Files", "Camp", "Tunes", "Audio", "Brainz", "Nowhere"].map(t => album(t, "A"));
  const d = treeDeps(tree, {
    albumIndex: { albums, count: albums.length, building: null },
    fetchLabelFromBandcamp: async (url) => { d.calls.push(["bandcamp", url]); return { label: "Camp Label", year: "2001" }; },
    fetchLabelFromiTunes: async (t) => { d.calls.push(["itunes", t]); return t === "Tunes" ? "iTunes Label" : null; },
    fetchLabelFromTheAudioDB: async (t) => { d.calls.push(["tadb", t]); return t === "Audio" ? "TADB Label" : null; },
    fetchLabelFromMusicBrainz: async (t) => { d.calls.push(["mb", t]);
      return t === "Brainz" ? { label: "MB Label", mbid: "mbid-1", year: "1990" } : null; },
  });
  const s = createLabelScan(d);
  await quietly(() => s.runFileMetadataScan("test"));
  d.calls.length = 0;
  const { out } = await quietly(() => s.runLabelsIndexScan());
  assert.deepEqual(lookups(d.calls), [
    "bandcamp:https://a.bandcamp.com/album/camp",
    "itunes:Tunes", "itunes:Audio", "itunes:Brainz", "itunes:Nowhere",
    "tadb:Audio", "tadb:Brainz", "tadb:Nowhere",
    "mb:Brainz", "mb:Nowhere",
    "discogs:Nowhere",
  ]);
  const named = d.calls.filter(c => c[0] === "setLabelName").map(c => c[1] + "=" + c[2]);
  assert.deepEqual(named, ["files||a=Tag Label", "camp||a=Camp Label", "tunes||a=iTunes Label",
    "audio||a=TADB Label", "brainz||a=MB Label"]);
  assert.ok(d.calls.some(c => c[0] === "setLabelMbid" && c[2] === "mbid-1"), "MusicBrainz's label id is not kept");
  assert.ok(d.calls.some(c => c[0] === "setAlbumYear" && c[1] === "brainz||a" && c[2] === "1990"));
  assert.ok(out.includes("[labels] scan complete: 5 labels found"));
  assert.equal(d.labelsIndex.count, 5);
  assert.equal(d.labelsIndex.building, false);
  await new Promise(r => { setImmediate(r); });
  assert.deepEqual(d.calls.filter(c => c[0].startsWith("kick")).map(c => c[0]),
    ["kickFanArtFetches", "kickDiscogsLogoFetches"], "the logo fetches do not follow a finished scan");
});

test("a streaming-only library asks Qobuz between iTunes and TheAudioDB, and no Bandcamp", async () => {
  const albums = ["Q1", "Q2"].map(t => album(t, "S"));
  const d = deps({
    musicDirMounted: () => false,
    albumIndex: { albums, count: 2, building: null },
    fetchQobuz: async (t) => { d.calls.push(["qobuz", t]); return t === "Q1" ? { label: "Qobuz Label", year: "2010" } : null; },
  });
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.deepEqual(lookups(d.calls), ["itunes:Q1", "itunes:Q2", "qobuz:Q1", "qobuz:Q2", "tadb:Q2", "mb:Q2", "discogs:Q2"]);
});

test("iTunes refusing (429/403) ends the iTunes pass at once; the rest go on to TheAudioDB", async () => {
  const albums = ["I1", "I2", "I3", "I4"].map(t => album(t, "S"));
  const d = deps({ musicDirMounted: () => false, albumIndex: { albums, count: 4, building: null } });
  d.fetchLabelFromiTunes = async (t) => { d.calls.push(["itunes", t]); return d.ITUNES_BLOCKED; };
  const { out } = await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.deepEqual(lookups(d.calls).filter(l => l.startsWith("itunes")), ["itunes:I1", "itunes:I2", "itunes:I3"],
    "iTunes was asked again after refusing (one batch of three is already in flight)");
  assert.deepEqual(lookups(d.calls).filter(l => l.startsWith("qobuz")), ["qobuz:I1", "qobuz:I2", "qobuz:I3", "qobuz:I4"]);
  assert.ok(out.some(l => l.startsWith("[labels] pass 1 (iTunes): rate-limited (429/403)")));
});

test("an unexpected error aborts the scan but never leaves it marked as running", async () => {
  const d = deps({ albumIndex: { albums: [album("E", "S")], count: 1, building: null },
    seedLabelsFromCache: () => { throw new Error("database is locked"); } });
  const { err } = await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.ok(err.includes("[labels] scan aborted by unexpected error: database is locked"));
  assert.equal(d.labelsIndex.building, false, "a crashed scan blocks every scan after it");
  assert.ok(d.labelsIndex.builtAt > 0);
});

// ---------------------------------------------------------------------------
// 2.0.9-t25 (dev/design/labels.md §4): Roon's labels first. An album Roon labelled is not asked about; with native
// mode's walk under way the outside services wait while the files are still read; a Rescan never waits; and a file
// label from before t25 is marked as the files' own.
// ---------------------------------------------------------------------------

test("an album Roon has labelled is asked of nobody; the rest go through the cascade", async () => {
  const albums = ["Roon", "Other"].map(t => album(t, "S"));
  const d = deps({ musicDirMounted: () => false, albumIndex: { albums, count: 2, building: null } });
  d.labelRoon.set("roon||s", "Roon Label");
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.deepEqual(lookups(d.calls), ["itunes:Other", "qobuz:Other", "tadb:Other", "mb:Other", "discogs:Other"]);
});

test("Roon's walk under way: the files are read, the outside services wait and are looked at again; a Rescan does not wait", async () => {
  const tree = musicTree({ "A/Files/01.flac": meta({ album: "Files", albumartist: "A", label: ["Tag Label"] }) });
  const albums = ["Files", "Tunes"].map(t => album(t, "A"));
  const d = treeDeps(tree, { albumIndex: { albums, count: 2, building: null } });
  d.roonWait = { check: () => ({ wait: true, read: 40, of: 13000 }), ran: () => { d.calls.push(["roonWaitRan"]); },
    again: (fn) => { d.calls.push(["roonWaitAgain"]); d.again = fn; return true; } };
  const s = createLabelScan(d);
  await quietly(() => s.runFileMetadataScan("test"));
  d.calls.length = 0;
  await quietly(() => s.runLabelsIndexScan());
  assert.deepEqual(lookups(d.calls), [], "an outside service was asked while Roon's walk was under way");
  assert.deepEqual(d.calls.filter(c => c[0] === "setLabelName").map(c => c.slice(1)), [["files||a", "Tag Label", "file"]],
    "the files' label is kept, as the files' own");
  assert.ok(d.calls.some(c => c[0] === "roonWaitAgain"), "the scan is not looked at again");
  assert.ok(d.calls.some(c => c[0] === "log" && /wait for Roon's labels \(40 of 13000 albums read\)/.test(c[1])));
  assert.equal(d.labelsIndex.building, false, "left marked as running");
  assert.ok(!d.calls.some(c => c[0] === "roonWaitRan"));
  d.calls.length = 0;
  await quietly(() => s.runLabelsIndexScan(true));
  assert.deepEqual(lookups(d.calls), ["itunes:Tunes", "tadb:Tunes", "mb:Tunes", "discogs:Tunes"], "a Rescan waited");
  assert.ok(d.calls.some(c => c[0] === "roonWaitRan"));
});

test("a file label kept before t25 is marked as the files' own, with no correction counted", async () => {
  const tree = musicTree({ "A/Files/01.flac": meta({ album: "Files", albumartist: "A", label: ["Tag Label"] }) });
  const d = treeDeps(tree, { albumIndex: { albums: [album("Files", "A")], count: 1, building: null } });
  d.labelDiskCache.set("files||a", "Tag Label");
  const s = createLabelScan(d);
  await quietly(() => s.runFileMetadataScan("test"));
  d.calls.length = 0;
  await quietly(() => s.runLabelsIndexScan());
  assert.deepEqual(d.calls.filter(c => c[0] === "setLabelName").map(c => c.slice(1)), [["files||a", "Tag Label", "file"]]);
  assert.ok(!d.calls.some(c => c[0] === "log" && /corrected/.test(c[1])));
});

test("an album Roon labelled with no row of Rouen's (a Force rescan, a new album): its file label is kept as the files' own", async () => {
  const tree = musicTree({ "A/Files/01.flac": meta({ album: "Files", albumartist: "A", label: ["Tag Label"] }) });
  const d = treeDeps(tree, { albumIndex: { albums: [album("Files", "A")], count: 1, building: null } });
  d.labelRoon.set("files||a", "Roon Label");
  const s = createLabelScan(d);
  await quietly(() => s.runFileMetadataScan("test"));
  d.calls.length = 0;
  await quietly(() => s.runLabelsIndexScan());
  assert.deepEqual(d.calls.filter(c => c[0] === "setLabelName").map(c => c.slice(1)), [["files||a", "Tag Label", "file"]],
    "Roon's label stood over the files'");
  assert.ok(d.calls.some(c => c[0] === "rebuildLabelsMap"), "the labels index still files it under Roon's label");
  assert.deepEqual(lookups(d.calls), []);
});

test("a file label marked as the files' own rebuilds the labels index; the wait is looked at again, also past an import", async () => {
  const tree = musicTree({ "A/Files/01.flac": meta({ album: "Files", albumartist: "A", label: ["Tag Label"] }) });
  const albums = ["Files", "Tunes"].map(t => album(t, "A"));
  let importing = false, waiting = true;
  const d = treeDeps(tree, { albumIndex: { albums, count: 2, building: null }, libraryIsImporting: async () => importing });
  d.labelDiskCache.set("files||a", "Tag Label");
  d.roonWait = { check: () => (waiting ? { wait: true, read: 0, of: 0 } : { wait: false }), ran: () => {},
    again: (fn) => { d.calls.push(["roonWaitAgain"]); d.again = fn; return true; } };
  const s = createLabelScan(d);
  await quietly(() => s.runFileMetadataScan("test"));
  d.calls.length = 0;
  await quietly(() => s.runLabelsIndexScan());
  assert.ok(d.calls.some(c => c[0] === "rebuildLabelsMap"), "re-marked, but the labels index not rebuilt");
  assert.equal(d.labelsIndex.waitingForRoon, true);
  importing = true;
  d.calls.length = 0;
  await quietly(() => d.again());
  assert.ok(d.calls.some(c => c[0] === "roonWaitAgain"), "an import ended the wait's looking again");
  importing = false; waiting = false;
  d.calls.length = 0;
  await quietly(() => d.again());
  assert.deepEqual(lookups(d.calls), ["itunes:Tunes", "tadb:Tunes", "mb:Tunes", "discogs:Tunes"], "the wait over, the scan goes on");
  assert.equal(d.labelsIndex.waitingForRoon, false);
});
