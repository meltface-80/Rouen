"use strict";
// The Library Focus's Format, Sample rate, Bit depth and Channels (2.0.9, dev/design/shelf-focus.md §3.1): Roon's own
// facts, as the Shelf's Formats read them, named as Roon's Focus names them. The fault: they read Rouen's file scan
// alone, so the owner's Library Focus counted 8,110 of 16,896 albums (FLAC, WAVE, MPEG, AIFF; Channels collapsed)
// while the Shelf showed DSD and multichannel from Roon's facts.

const test = require("node:test");
const assert = require("node:assert/strict");
const { formatFacetDefs, formatFactsOf, rateName, bitsName, layoutName } = require("../../lib/album-format-facets");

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
