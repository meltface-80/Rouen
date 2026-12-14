"use strict";
// ---------------------------------------------------------------------------
// The Shelf's Formats tab, three pills (public/shelf-format.js, 2.0.10-t3, dev/design/shelf-focus.md §4.3): Format,
// Quality and Channels, each album under every value Roon's own Focus has it under. The owner, 2026-12-13: "Format -
// flac, DSD, AAC, MP3 etc. Quality - 16/44.1 etc. Channel count - mono, 2ch, 4ch, 5ch, 5.1ch etc." The page itself is
// test/dom/shelf-v1970-t5.test.js; this is every rule's edge.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../public/shelf-format.js"), "utf8"), { window });
const SF = window.ShelfFormat;
// (its arrays are another realm's: through JSON into this one before they are compared)
const plain = (x) => JSON.parse(JSON.stringify(x));
const keysOf = (fs) => plain(SF.keysOf(fs));

test("THE one (the DSD user's library): an SACD under DSD, DSD64, and both its layouts; PCM by bits and rate", () => {
  assert.deepEqual(keysOf({ f: [13], r: [2822400], b: [1], c: ["2.0", "5.1"] }), { f: ["f:DSD"], q: ["q:DSD64"], c: ["c:2.0", "c:5.1"] });
  assert.deepEqual(keysOf({ f: [1], r: [44100], b: [16], c: ["2.0"] }), { f: ["f:FLAC"], q: ["q:16/44.1"], c: ["c:2.0"] });
  assert.deepEqual(keysOf({ f: [5], r: [352800], b: [32], c: [] }).q, ["q:32/352.8"]);
});

test("Quality is Roon's Focus with a bit depth and a rate both chosen: every pair of the album's", () => {
  assert.deepEqual(keysOf({ f: [1], r: [44100, 96000], b: [16, 24], c: [] }).q.sort(), ["q:16/44.1", "q:16/96", "q:24/44.1", "q:24/96"]);
});

test("no bit depth (a lossy file), or one bit: under no PCM Quality tile; a DSD rate is under its own", () => {
  assert.deepEqual(keysOf({ f: [4], r: [44100], b: [], c: ["2.0"] }).q, []);
  assert.deepEqual(keysOf({ f: [14], r: [5644800], b: [1], c: [] }).q, ["q:DSD128"], "DSD by its rate, whatever its bits");
  assert.deepEqual(keysOf({ f: [13], r: [3072000], b: [1], c: [] }).q, ["q:DSD64"], "of 48 kHz too");
  assert.deepEqual(keysOf({ f: [13], r: [11289600, 2822400], b: [1], c: [] }).q.sort(), ["q:DSD256", "q:DSD64"]);
});

test("Format: Roon's names; DSF and DFF one DSD; the services their own; a number with no name, none", () => {
  assert.deepEqual(keysOf({ f: [13, 14, 1, 2, 3, 4, 5, 6, 7, 8, 12, 15, 17, 99] }).f,
    ["f:DSD", "f:FLAC", "f:AAC", "f:ALAC", "f:MP3", "f:WAV", "f:OGG", "f:AIFF", "f:WMA", "f:TIDAL", "f:Qobuz", "f:KKBox"]);
});

test("Channels named as the owner asked: Mono, 2ch, 4ch, 5ch, 5.1ch; another as Roon sends it", () => {
  assert.deepEqual(["c:1.0", "c:2.0", "c:4.0", "c:5.0", "c:5.1", "c:7.1", "c:Unknown"].map(SF.nameOf), ["Mono", "2ch", "4ch", "5ch", "5.1ch", "7.1ch", "Unknown"]);
  assert.deepEqual(["f:FLAC", "q:24/96", "q:DSD64"].map(SF.nameOf), ["FLAC", "24/96", "DSD64"]);
});

test("nothing known: no tiles; values that aren't Roon's forms are left out", () => {
  assert.deepEqual(keysOf(null), { f: [], q: [], c: [] });
  assert.deepEqual(keysOf({ f: ["1"], r: [0, -1, 44.5], b: [16], c: ["", null] }), { f: [], q: [], c: [] });
});

test("the order: Format by how many, then name; Quality PCM by bits then rate, then DSD; Channels by number", () => {
  const n = { "f:FLAC": 10, "f:DSD": 30, "f:MP3": 10 };
  assert.deepEqual(plain(SF.ordered("f", ["f:FLAC", "f:MP3", "f:DSD"], (k) => n[k])), ["f:DSD", "f:FLAC", "f:MP3"]);
  assert.deepEqual(plain(SF.ordered("q", ["q:DSD128", "q:24/96", "q:16/44.1", "q:DSD64", "q:24/44.1", "q:32/384"], () => 0)),
    ["q:16/44.1", "q:24/44.1", "q:24/96", "q:32/384", "q:DSD64", "q:DSD128"]);
  assert.deepEqual(plain(SF.ordered("c", ["c:5.1", "c:Unknown", "c:2.0", "c:1.0", "c:5.0"], () => 0)), ["c:1.0", "c:2.0", "c:5.0", "c:5.1", "c:Unknown"]);
  assert.deepEqual(plain(SF.PILLS), [["f", "Format"], ["q", "Quality"], ["c", "Channels"]]);
});
