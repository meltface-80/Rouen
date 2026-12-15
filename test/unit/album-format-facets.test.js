"use strict";
// The Library Focus's Format, Sample rate, Bit depth and Channels (2.0.9, dev/design/shelf-focus.md §3.1): Roon's own
// facts, as the Shelf's Formats read them, named as Roon's Focus names them. The fault: they read Rouen's file scan
// alone, so the owner's Library Focus counted 8,110 of 16,896 albums (FLAC, WAVE, MPEG, AIFF; Channels collapsed)
// while the Shelf showed DSD and multichannel from Roon's facts.

const test = require("node:test");
const assert = require("node:assert/strict");
const { formatFacetDefs, formatFactsOf, setsFor, countOf, layoutOf, rateName, bitsName, layoutName } = require("../../lib/album-format-facets");

/** A library record as lib/roon-direct/library.js leaves it: the server's album hung on it, not enumerable. */
function rec(title, format) {
  const r = { title };
  if (format !== undefined) Object.defineProperty(r, "roon", { value: { format }, enumerable: false });
  return r;
}
const fmt = (file, rate, bits, channels) => ({ file, rate, bits, channels, mqa: null, lossy: null, streaming: false, mixed: false, text: null });

const FILES = {
  "Scanned": { container: "FLAC", bits: 16, rate: 44100, chan: 2, lossless: true },
  "Both":    { container: "FLAC", bits: 16, rate: 44100, chan: 2, lossless: true },
};
const fileFactsOf = (al) => FILES[al.title] || null;
const defs = formatFacetDefs(fileFactsOf);
const facet = (id) => defs.find((d) => d.id === id);
const valuesOf = (al) => Object.fromEntries(defs.map((d) => [d.id, d.values(al)]));

test("THE one: an album Rouen has no file for is counted from Roon's facts", () => {
  // A multichannel DSD album the file scan never saw: before 2.0.9 it was in no Format, rate, bits or Channels.
  const al = rec("SACD", fmt(13, 2822400, 1, 6));
  assert.deepEqual(valuesOf(al), { format: ["DSF"], rate: ["2822400"], bits: ["1"], chan: ["6"] });
});

test("Roon's facts win over the file scan's for an album with both", () => {
  const al = rec("Both", fmt(1, 96000, 24, 2));
  assert.deepEqual(valuesOf(al), { format: ["FLAC"], rate: ["96000"], bits: ["24"], chan: ["2"] });
});

test("the file scan's facts stand where the server gave none", () => {
  assert.deepEqual(valuesOf(rec("Scanned")), { format: ["FLAC"], rate: ["44100"], bits: ["16"], chan: ["2"] });
  // A streaming album the server suggests carries an AlbumFormat with nothing in it (shelf-focus.md §2).
  assert.deepEqual(valuesOf(rec("Scanned", fmt(null, null, null, null))), { format: ["FLAC"], rate: ["44100"], bits: ["16"], chan: ["2"] });
  assert.deepEqual(valuesOf(rec("Nothing")), { format: [], rate: [], bits: [], chan: [] });
  assert.equal(formatFactsOf(rec("Nothing", null), fileFactsOf), null);
});

test("Roon's file formats are the scan's names, so saved selections and Roon's smart playlists keep working", () => {
  assert.deepEqual([1, 4, 5, 7, 13, 14, 15, 12].map((f) => facet("format").values(rec("x", fmt(f, null, null, null)))[0]),
    ["FLAC", "MPEG", "WAVE", "AIFF", "DSF", "DSDIFF", "Qobuz", "TIDAL"]);
  assert.deepEqual(facet("format").values(rec("x", fmt(99, 44100, 16, 2))), [], "a format Rouen has no name for: none");
});

test("formats are named as Roon names them", () => {
  const name = facet("format").labels;
  assert.deepEqual(["MPEG", "WAVE", "DSDIFF", "DSF", "FLAC", "Qobuz"].map(name), ["MP3", "WAV", "DFF", "DSF", "FLAC", "Qobuz"]);
});

test("every DSD album is under a DSD bit depth, as in Roon's Focus", () => {
  assert.deepEqual(facet("bits").values(rec("x", fmt(14, 5644800, null, 2))), ["1"], "a DFF with no bits given");
  assert.deepEqual(facet("bits").values(rec("x", fmt(13, 2822400, 8, 2))), ["1"], "a DSF whose bits say otherwise");
  assert.deepEqual(facet("bits").values(rec("x", fmt(null, 2822400, null, 2))), ["1"], "a DSD rate alone");
  assert.deepEqual(facet("bits").values(rec("x", fmt(1, 192000, 24, 2))), ["24"], "PCM keeps its own");
  assert.equal(facet("bits").labels("1"), "DSD");
  assert.equal(facet("bits").labels("24"), "24-bit");
});

test("rates: kHz, and DSD's by its multiple of 44.1 or 48 kHz", () => {
  assert.equal(rateName(44100), "44.1 kHz");
  assert.equal(rateName(96000), "96 kHz");
  assert.equal(rateName(2822400), "DSD64");
  assert.equal(rateName(5644800), "DSD128");
  assert.equal(rateName(11289600), "DSD256");
  assert.equal(rateName(3072000), "DSD64", "the 48 kHz family");
  assert.equal(rateName(0), null);
  assert.equal(facet("rate").labels("2822400"), "DSD64");
});

test("channels are Roon's layouts", () => {
  assert.deepEqual([1, 2, 5, 6, 4].map(layoutName), ["1 channel", "2.0", "5.0", "5.1", "4 channels"]);
  assert.equal(layoutName(0), null);
  assert.equal(facet("chan").labels("6"), "5.1");
  assert.equal(bitsName(16), "16-bit");
});

// 2.0.10-t3 (shelf-focus.md §4.2, §4.4): Roon's own Focus, read by lib/roon-direct/format-sets.js, gives each album
// every value its tracks hold, for the facets it was believed for; the rest keep the AlbumFormat's one value.
/** A library record with its AlbumId. */
function recId(title, albumId, format) {
  const r = { title };
  Object.defineProperty(r, "roon", { value: { albumId, format }, enumerable: false });
  return r;
}
/** format-sets.js's of() and the facets it believed. */
const focusOf = (byId, facets) => ({ of: (id) => (id in byId ? byId[id] : null), facets });

test("setsFor: the AlbumFormat's one value without Roon's Focus; a DSD album's bit depth 1; nothing known, null", () => {
  assert.deepEqual(setsFor(recId("A", "1", fmt(1, 96000, 24, 2)), null), { f: [1], r: [96000], b: [24], c: ["2.0"] });
  assert.deepEqual(setsFor(recId("SACD", "2", fmt(13, 2822400, 8, 6)), null), { f: [13], r: [2822400], b: [1], c: ["5.1"] });
  assert.deepEqual(setsFor(recId("Hi", "3", fmt(1, 5644800, 24, 5)), null).b, [1], "a DSD rate in another file");
  assert.equal(setsFor(recId("Stream", "4", fmt(null, null, null, null)), null), null);
  assert.equal(setsFor({ title: "official" }, null), null, "an official-API record");
  assert.deepEqual([1, 2, 4, 5, 6, 8].map(layoutOf), ["1.0", "2.0", "4.0", "5.0", "5.1", "8.0"]);
  assert.deepEqual(["2.0", "5.1", "7.1", "Stereo"].map(countOf), [2, 6, 8, null]);
});

test("THE one for §4.4: the believed facets as Roon's Focus has them, the rest the one value; an album it didn't see, the one value", () => {
  const sacd = recId("SACD", "7", fmt(13, 2822400, 1, 2));
  const focus = focusOf({ 7: { f: [13], r: [2822400, 5644800], c: ["2.0", "5.0", "5.1"] } }, ["f", "r", "c"]);
  assert.deepEqual(setsFor(sacd, focus), { f: [13], r: [2822400, 5644800], b: [1], c: ["2.0", "5.0", "5.1"] });
  // Believed but the album under no value of it: none, not the AlbumFormat's (Roon's Focus has it under none).
  assert.deepEqual(setsFor(recId("S", "8", fmt(15, 44100, 16, 2)), focusOf({ 8: { f: [15] } }, ["f", "r"])), { f: [15], r: [], b: [16], c: ["2.0"] });
  assert.deepEqual(setsFor(recId("New", "9", fmt(1, 44100, 16, 2)), focus), { f: [1], r: [44100], b: [16], c: ["2.0"] });
  // The Library Focus counts the album under each: Channels by count, as its values always were.
  const defs2 = formatFacetDefs(fileFactsOf, () => focus);
  assert.deepEqual(Object.fromEntries(defs2.map((d) => [d.id, d.values(sacd)])),
    { format: ["DSF"], rate: ["2822400", "5644800"], bits: ["1"], chan: ["2", "5", "6"] });
  // An album the server gave nothing of: the file scan's, as before.
  assert.deepEqual(Object.fromEntries(defs2.map((d) => [d.id, d.values(rec("Scanned"))])), { format: ["FLAC"], rate: ["44100"], bits: ["16"], chan: ["2"] });
});

test("the review: an album Roon's Focus saw, with no AlbumFormat, keeps the file scan's where a facet wasn't believed", () => {
  const al = recId("Scanned", "21", null);
  const none = focusOf({ 21: {} }, []);
  assert.deepEqual(Object.fromEntries(formatFacetDefs(fileFactsOf, () => none).map((d) => [d.id, d.values(al)])),
    { format: ["FLAC"], rate: ["44100"], bits: ["16"], chan: ["2"] });
  // Believed for Format and the album under none there: none, as Roon's Focus has it; the rest the file scan's.
  const some = focusOf({ 21: {} }, ["f"]);
  assert.deepEqual(Object.fromEntries(formatFacetDefs(fileFactsOf, () => some).map((d) => [d.id, d.values(al)])),
    { format: [], rate: ["44100"], bits: ["16"], chan: ["2"] });
});

test("a layout Roon names other than N.M stays its own Channels value, as on the Shelf", () => {
  const al = recId("Odd", "22", fmt(1, 44100, 16, 2));
  const d = formatFacetDefs(fileFactsOf, () => focusOf({ 22: { c: ["Stereo", "5.1"] } }, ["c"])).find((x) => x.id === "chan");
  assert.deepEqual(d.values(al), ["Stereo", "6"]);
  assert.equal(d.labels("Stereo"), "Stereo");
});
