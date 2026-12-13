"use strict";
// The label scan's fakes (lib/labels/): every dependency the walk and the scan take, recording what they were asked,
// over index.js's own normalize / albumKey / albumKeys, extracted. Moved out of test/unit/labels-scan.test.js in
// 2.0.9-t27, unchanged, for labels-scan-steps.test.js to share.

const { loadIndexFunctions } = require("./extract");
const { createLabelResolver } = require("../../lib/labels/resolve");
const { createLabelMisses } = require("../../lib/labels/misses");

const K = loadIndexFunctions(["normalize", "canonText", "canonArtist", "albumKey", "albumKeys", "albumTitleVariants"], {});

/** Runs fn with console.log/error captured; resolves to { out, err, value }. */
async function quietly(fn) {
  const out = [], err = [];
  const log = console.log, error = console.error;
  console.log = (...a) => { out.push(a.join(" ")); };
  console.error = (...a) => { err.push(a.join(" ")); };
  try { return { value: await fn(), out, err }; } finally { console.log = log; console.error = error; }
}

/** Every dependency the walk and the scan take, as fakes that record what they were asked. */
function deps(over = {}) {
  const calls = [];
  const note = (name, ret) => (...a) => { calls.push([name, ...a]); return typeof ret === "function" ? ret(...a) : ret; };
  const labelsIndex = { map: new Map(), count: 0, builtAt: 0, progress: 0, building: false };
  const d = {
    DEBUG: false, MUSIC_DIR: "/nowhere", calls, labelsIndex,
    musicDirMounted: () => true,
    importMetadata: async () => ({ parseFile: async () => { throw new Error("no tree"); } }),
    labelFolderDepth: () => 0,
    albumKeys: K.albumKeys, albumKey: K.albumKey, normalize: K.normalize,
    isLikelyNotALabel: (name) => /^not a label$/i.test(name || ""),
    fileTagDate: (common) => (common.year ? String(common.year) : null),
    noteHarvestedDate: (map, key, date) => { map.set(key, date); },
    addHarvestedYear: (map, title, version, artists, year) => { map.set(title + "|" + artists[0], year); },
    setAlbumFileFacts: note("setAlbumFileFacts", true),
    setAlbumSeen: note("setAlbumSeen", true),
    bumpLibraryMeta: note("bumpLibraryMeta"),
    albumFileCache: new Map(),
    releaseFacts: { replaceSource: note("replaceSource", 0), size: () => 0 },
    publishFileYears: note("publishFileYears"),
    albumIndex: { albums: [], count: 0, building: null },
    setLocalAlbumKeys: note("setLocalAlbumKeys"),
    harvestAlbumYears: note("harvestAlbumYears"),
    kickReleaseDayFill: note("kickReleaseDayFill"),
    labelsEnabled: () => true,
    discogsToken: () => "",
    labelDiskCache: new Map(),
    labelsOverride: new Map(),
    labelFileKeys: new Set(),
    labelRoon: new Map(),
    // index.js's labelRule.held: lib/labels/resolve.js's own, over these fakes' layers
    labelHeld: (key) => createLabelResolver({ override: d.labelsOverride, disk: d.labelDiskCache, fileKeys: d.labelFileKeys,
      roon: d.labelRoon, qobuz: new Map(), isLikelyNotALabel: () => false }).held(key),
    roonWait: { check: () => ({ wait: false }), ran: note("roonWaitRan"), again: (fn) => { calls.push(["roonWaitAgain"]); d.again = fn; return true; } },
    labelMbidCache: new Map(),
    releaseLookup: { has: () => false, keep: note("releaseKeep"), mark: note("releaseMark") },
    discogs: { release: async (title) => { calls.push(["discogs", title]); return null; } },
    ITUNES_BLOCKED: Symbol("itunes_blocked"),
    libraryIsImporting: async () => false,
    appendLabelsLog: note("log"),
    seedLabelsFromCache: note("seedLabelsFromCache"),
    labelGroupKey: (name) => K.normalize(name),
    setLabelName: note("setLabelName"),
    rebuildLabelsMap: note("rebuildLabelsMap"),
    albumsNeedingRelease: () => [],
    saveLastScanTime: note("saveLastScanTime"),
    labelsIndexAddAlbum: (label, al) => {
      calls.push(["labelsIndexAddAlbum", label, al.title]);
      labelsIndex.map.set(K.normalize(label), { display: label });
    },
    fetchLabelMbidFromMusicBrainz: async () => null,
    setLabelMbid: note("setLabelMbid"),
    bandcampWait: async () => {},
    fetchLabelFromBandcamp: async (url) => { calls.push(["bandcamp", url]); return null; },
    setAlbumYear: note("setAlbumYear"),
    fetchLabelFromiTunes: async (title) => { calls.push(["itunes", title]); return null; },
    itunesBatchWait: async () => {},
    fetchQobuz: async (title) => { calls.push(["qobuz", title]); return null; },
    fetchLabelFromTheAudioDB: async (title) => { calls.push(["tadb", title]); return null; },
    fetchLabelFromMusicBrainz: async (title) => { calls.push(["mb", title]); return null; },
    kickFanArtFetches: async () => { calls.push(["kickFanArtFetches"]); },
    kickDiscogsLogoFetches: async () => { calls.push(["kickDiscogsLogoFetches"]); },
    labelMisses: createLabelMisses(),   // 2.0.9-t28: the real store, in memory

  };
  return Object.assign(d, over);
}

const album = (title, subtitle) => ({ title, subtitle });
const lookups = (calls) => calls.filter(c => ["itunes", "bandcamp", "qobuz", "tadb", "mb", "discogs"].includes(c[0]))
  .map(c => c[0] + ":" + c[1]);

module.exports = { K, quietly, deps, album, lookups };
