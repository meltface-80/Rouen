"use strict";
// ---------------------------------------------------------------------------
// The Shelf's Formats tiles (public/shelf-format.js, v1.9.70-t7, dev/design/shelf-focus.md §3): Mandarin's names and
// order (ShelfFormats.cs), the owner: "This is how I want Rouen format focus on the shelf to be like". The page itself
// is test/dom/shelf-v1970-t5.test.js; this is every rule's edge, which the page's eight records cannot all reach.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../public/shelf-format.js"), "utf8"), { window });
// (its arrays are another realm's: spread into this one before they are compared)
const { keyOf, ordered } = window.ShelfFormat;

// fx: [file, rate, bits, channels, mqa, lossy, streaming, mixed]
const fx = (file, rate, bits, channels, lossy = null) => [file, rate, bits, channels, null, lossy, 0, 0];

test("PCM by bits and rate, Mandarin's short rates", () => {
  assert.equal(keyOf(fx(1, 44100, 16, 2)), "16/44.1");
  assert.equal(keyOf(fx(1, 88200, 24, 2)), "24/88.2");
  assert.equal(keyOf(fx(5, 352800, 32, 2)), "32/352.8");
  assert.equal(keyOf(fx(3, 96000, 24, 2)), "24/96");
});

test("PCM with only one of the two known", () => {
  assert.equal(keyOf(fx(1, 96000, null, 2)), "96 kHz");
  assert.equal(keyOf(fx(1, null, 24, 2)), "24-bit");
});

test("over two channels is Multichannel; two or not known is not", () => {
  assert.equal(keyOf(fx(1, 96000, 24, 6)), "24/96 Multichannel");
  assert.equal(keyOf(fx(1, 96000, 24, null)), "24/96");
});

test("THE one (the owner, 2026-12-12): DSD is one family whatever its rate, by its channel layout as Roon's Focus names it", () => {
  // Roon's Focus of a DSD library: Channel layout 2.0, 5.0, 5.1 across DSD64, DSD128 and DSD256
  for (const rate of [2822400, 5644800, 11289600, 3072000, null]) {
    assert.equal(keyOf(fx(13, rate, 1, 2)), "DSD 2.0", String(rate));
    assert.equal(keyOf(fx(14, rate, 1, 5)), "DSD 5.0", String(rate));
    assert.equal(keyOf(fx(13, rate, 1, 6)), "DSD 5.1", String(rate));
  }
});

test("DSD by its file or its rate; channels not known, plain DSD; a count Roon wasn't seen to name, as a count", () => {
  // a DSD rate in a file Roon names otherwise (DoP in a FLAC) is DSD, as Mandarin has it
  assert.equal(keyOf(fx(1, 11289600, 1, 6)), "DSD 5.1");
  // a DSF whose rate is given as PCM's is DSD by its file
  assert.equal(keyOf(fx(13, 176400, 1, 2)), "DSD 2.0");
  assert.equal(keyOf(fx(13, 2822400, 1, null)), "DSD");
  assert.equal(keyOf(fx(13, 2822400, 1, 4)), "DSD 4 channels");
  assert.equal(keyOf(fx(13, 2822400, 1, 1)), "DSD 1 channel");
  // PCM just below DSD64's rate is not DSD
  assert.equal(keyOf(fx(1, 2822399, 24, 2)), "24/2822.4");
});

test("lossy by its kind, whatever its rate and bits; the average bit rate of a lossless file does not make it lossy", () => {
  assert.equal(keyOf(fx(4, 44100, 16, 2, 320000)), "MP3");
  assert.equal(keyOf(fx(2, 44100, 16, 2, 256000)), "AAC");
  assert.equal(keyOf(fx(1, 44100, 16, 2, 959)), "16/44.1");
});

test("nothing known but the format or the service: that; nothing known at all: no tile", () => {
  assert.equal(keyOf(fx(1, null, null, 2)), "FLAC");
  assert.equal(keyOf(fx(12, null, null, null)), "TIDAL");
  assert.equal(keyOf(fx(99, null, null, 2)), null);
  assert.equal(keyOf(fx(null, null, null, null)), null);
  assert.equal(keyOf(null), null);
});

test("the order: PCM by bits then rate, stereo first; DSD by channels, not known last; then the rest by name; each once", () => {
  assert.deepEqual([...ordered([
    fx(4, 44100, 16, 2), fx(14, 5644800, 1, 6), fx(1, 192000, 24, 2), fx(1, 96000, 24, 6), fx(1, 96000, 24, 2),
    fx(13, 2822400, 1, null), fx(13, 2822400, 1, 5), fx(13, 11289600, 1, 2), fx(13, 2822400, 1, 2),
    fx(1, 44100, 16, 2), fx(3, 44100, 16, 2), fx(2, 44100, 16, 2), fx(1, 96000, null, 2), null,
  ])], ["16/44.1", "24/96", "24/96 Multichannel", "24/192", "96 kHz", "DSD 2.0", "DSD 5.0", "DSD 5.1", "DSD", "AAC", "MP3"]);
});
