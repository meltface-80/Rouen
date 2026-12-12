// @ts-check
"use strict";
/*
 * album-format-facets.js — the Library Focus's Format, Sample rate, Bit depth and Channels (2.0.9,
 * dev/design/shelf-focus.md §3.1), moved out of index.js's libFacetDefs. They read what the Shelf's Formats read:
 * an album's format as your Roon server holds it (its AlbumFormat, hung on the record by
 * lib/roon-direct/library.js while native mode's library is in force), and only for an album the server gave no
 * facts for, what Rouen's own file scan and the Qobuz or TIDAL account found. Named as Roon's Focus names them:
 * MP3, WAV, DFF; DSD64, DSD128; a DSD bit depth; channel layouts 2.0, 5.0, 5.1.
 *
 * Before this the four read the file scan alone, which covers only albums Rouen has a file or a service answer for
 * (8,110 of the owner's 16,896): the Library's Focus lagged the Shelf's Formats.
 */

/** @typedef {{ container: (string|null), rate: (number|null), bits: (number|null), chan: (number|null) }} FormatFacts */

/**
 * The catalogue's FileFormat as the Format facet's values: the file scan's names where it has one (music-metadata's
 * container, so a selection saved before, and focus-map.js's FORMAT, read the same), else Roon's.
 * @type {Record<number, string>}
 */
const ROON_FILES = { 1: "FLAC", 2: "AAC", 3: "ALAC", 4: "MPEG", 5: "WAVE", 6: "OGG", 7: "AIFF", 8: "WMA",
  12: "TIDAL", 13: "DSF", 14: "DSDIFF", 15: "Qobuz", 17: "KKBox" };
/** The values whose name in Roon's Focus is not the value itself. @type {Record<string, string>} */
const FORMAT_NAMES = { MPEG: "MP3", WAVE: "WAV", DSDIFF: "DFF" };
/** DSD64 is 64 times 44.1 kHz, as the Shelf counts it (shelf-format.js). */
const DSD_BASE = 44100, DSD_BASE_48 = 48000, DSD_MIN = 64 * DSD_BASE;
/** The value a DSD album's bit depth is under, named "DSD": one bit a sample. */
const DSD_BITS = 1;
/** Channel layouts as Roon names them; the Shelf's names (shelf-format.js). @type {Record<number, string>} */
const LAYOUTS = { 2: "2.0", 5: "5.0", 6: "5.1" };

/** @param {any} n @returns {number|null} */
const num = (n) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null);

/**
 * An album's four facts: Roon's where the server gave any, else the file scan's, else null.
 * @param {any} al  a library record
 * @param {(al: any) => any} fileFactsOf  index.js's albumFileFactsOf
 * @returns {FormatFacts|null}
 */
function formatFactsOf(al, fileFactsOf) {
  const r = al && al.roon && al.roon.format;
  /** @type {FormatFacts|null} */
  let f = null;
  if (r && (num(r.file) || num(r.rate) || num(r.bits) || num(r.channels))) {
    f = { container: ROON_FILES[/** @type {number} */ (r.file)] || null, rate: num(r.rate), bits: num(r.bits), chan: num(r.channels) };
  } else {
    const s = fileFactsOf(al);
    if (s) f = { container: s.container || null, rate: num(s.rate), bits: num(s.bits), chan: num(s.chan) };
  }
  if (!f) return null;
  // Roon's Focus puts every DSD album under a DSD bit depth (the DSD user's screenshot: DSD 5,748, its DSF 5,744
  // and DFF 4), whatever bits its file reports.
  if (f.container === "DSF" || f.container === "DSDIFF" || (f.rate && f.rate >= DSD_MIN)) f.bits = DSD_BITS;
  return f;
}

/**
 * A sample rate as Roon's Focus names it: "44.1 kHz", "96 kHz"; DSD's by its multiple, "DSD64", "DSD128" (of 48 kHz
 * for a rate of that family, as the Shelf counts it).
 * @param {number} hz @returns {string|null}
 */
function rateName(hz) {
  if (!num(hz)) return null;
  if (hz >= DSD_MIN) return "DSD" + Math.round(hz / (hz % DSD_BASE && !(hz % DSD_BASE_48) ? DSD_BASE_48 : DSD_BASE));
  const k = hz / 1000;
  return (Number.isInteger(k) ? k : k.toFixed(1)) + " kHz";
}

/** A bit depth as Roon's Focus names it: "16-bit", "24-bit", and "DSD". @param {number} bits @returns {string|null} */
const bitsName = (bits) => (!num(bits) ? null : bits === DSD_BITS ? "DSD" : bits + "-bit");

/** Channels as a layout, "2.0", "5.1"; one Roon's name isn't known for, by its count. @param {number} n @returns {string|null} */
const layoutName = (n) => (!num(n) ? null : LAYOUTS[n] || n + (n === 1 ? " channel" : " channels"));

/**
 * The four facets, as libFacetDefs lists them.
 * @param {(al: any) => any} fileFactsOf  index.js's albumFileFactsOf
 */
function formatFacetDefs(fileFactsOf) {
  const of = (/** @type {any} */ al) => formatFactsOf(al, fileFactsOf);
  /** @param {string|null} v */
  const one = (v) => (v ? [v] : []);
  return [
    { id: "format", label: "Format",
      labels: (/** @type {string} */ v) => FORMAT_NAMES[v] || v,
      values: (/** @type {any} */ al) => { const f = of(al); return one(f && f.container); } },
    { id: "rate", label: "Sample rate", sort: "numeric-asc",
      labels: (/** @type {string} */ v) => rateName(parseInt(v, 10)) || v,
      values: (/** @type {any} */ al) => { const f = of(al); return one(f && f.rate ? String(f.rate) : null); } },
    { id: "bits", label: "Bit depth", sort: "numeric-asc",
      labels: (/** @type {string} */ v) => bitsName(parseInt(v, 10)) || v,
      values: (/** @type {any} */ al) => { const f = of(al); return one(f && f.bits ? String(f.bits) : null); } },
    { id: "chan", label: "Channels", sort: "numeric-asc",
      labels: (/** @type {string} */ v) => layoutName(parseInt(v, 10)) || v,
      values: (/** @type {any} */ al) => { const f = of(al); return one(f && f.chan ? String(f.chan) : null); } }
  ];
}

module.exports = { formatFacetDefs, formatFactsOf, rateName, bitsName, layoutName, ROON_FILES };
