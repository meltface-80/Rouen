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
 * Since 2.0.10-t3 (shelf-focus.md §4.4) each is a list, as Roon's own Focus counts them (lib/roon-direct/format-sets.js):
 * an album under every value its tracks hold, where that facet was read whole and believed; else its AlbumFormat's one.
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

/** A channel count as Roon names its layout ("2.0", "5.1"), for an album whose facet Roon's Focus didn't give. @param {number} n */
const layoutOf = (n) => LAYOUTS[n] || (n === 1 ? "1.0" : n + ".0");
/** A layout Roon names ("5.1") as its channel count (6); null for one not of that form. @param {string} s */
function countOf(s) {
  const m = /^(\d+)\.(\d+)$/.exec(String(s));
  return m ? Number(m[1]) + Number(m[2]) : null;
}

/**
 * @typedef {{ f: number[], r: number[], b: number[], c: string[] }} Sets
 * @typedef {{ of: (albumId: string | null | undefined) => (Record<string, Array<number | string>> | null), facets: string[] }} Focus
 *   of: an album's values in each facet Roon's Focus was read for (format-sets.js), by AlbumId; facets: those believed
 */

/**
 * An album's file formats (Roon's FileFormat numbers), sample rates (Hz), bit depths and channel layouts: each facet
 * Roon's Focus was believed for as it says (shelf-focus.md §4.1), else the album's AlbumFormat's one value (a DSD
 * album's bit depth 1, as Roon's Focus has it). Null for an album the server gave nothing of.
 * @param {any} al  a library record @param {Focus | null | undefined} focus
 * @returns {Sets | null}
 */
function setsFor(al, focus) {
  const r = al && al.roon;
  if (!r) return null;
  const f = r.format || {};
  const file = num(f.file), rate = num(f.rate), ch = num(f.channels);
  const dsd = file === 13 || file === 14 || (!!rate && rate >= DSD_MIN);
  /** @type {Sets} */
  const one = { f: file ? [file] : [], r: rate ? [rate] : [], b: dsd ? [DSD_BITS] : num(f.bits) ? [f.bits] : [], c: ch ? [layoutOf(ch)] : [] };
  const got = focus ? focus.of(r.albumId) : null;
  if (!got) return one.f.length || one.r.length || one.b.length || one.c.length ? one : null;
  /** @type {any} */
  const out = {};
  for (const k of ["f", "r", "b", "c"]) out[k] = focus && focus.facets.includes(k) ? (got[k] || []).slice() : /** @type {any} */ (one)[k];
  return out;
}

/**
 * One facet's values from the server: Roon's Focus's where it was believed for the facet and saw the album (even none),
 * else the AlbumFormat's one; null where neither gave any, so the file scan's stands (shelf-focus.md §4.4).
 * @param {any} al @param {Focus | null} focus @param {"f" | "r" | "b" | "c"} k @returns {Array<number | string> | null}
 */
function serverValues(al, focus, k) {
  const s = setsFor(al, focus);
  if (!s) return null;
  const seen = !!focus && focus.facets.includes(k) && !!focus.of(al.roon.albumId);
  return s[k].length || seen ? s[k] : null;
}

/**
 * The four facets, as libFacetDefs lists them.
 * @param {(al: any) => any} fileFactsOf  index.js's albumFileFactsOf
 * @param {() => (Focus | null)} [focus]  Roon's Focus as format-sets.js last read it (shelf-focus.md §4.4)
 */
function formatFacetDefs(fileFactsOf, focus) {
  const of = (/** @type {any} */ al) => formatFactsOf(al, fileFactsOf);
  /** @param {string|null} v */
  const one = (v) => (v ? [v] : []);
  /** Each value once, as strings. @param {Array<string | number | null>} xs */
  const uniq = (xs) => [...new Set(xs.filter((x) => x !== null && x !== undefined && x !== "").map(String))];
  /** @param {any} al @param {"f" | "r" | "b" | "c"} k */
  const server = (al, k) => serverValues(al, focus ? focus() : null, k);
  return [
    { id: "format", label: "Format",
      labels: (/** @type {string} */ v) => FORMAT_NAMES[v] || v,
      values: (/** @type {any} */ al) => { const s = server(al, "f"); if (s) return uniq(s.map((n) => ROON_FILES[/** @type {number} */ (n)] || null)); const f = of(al); return one(f && f.container); } },
    { id: "rate", label: "Sample rate", sort: "numeric-asc",
      labels: (/** @type {string} */ v) => rateName(parseInt(v, 10)) || v,
      values: (/** @type {any} */ al) => { const s = server(al, "r"); if (s) return uniq(s); const f = of(al); return one(f && f.rate ? String(f.rate) : null); } },
    { id: "bits", label: "Bit depth", sort: "numeric-asc",
      labels: (/** @type {string} */ v) => bitsName(parseInt(v, 10)) || v,
      values: (/** @type {any} */ al) => { const s = server(al, "b"); if (s) return uniq(s); const f = of(al); return one(f && f.bits ? String(f.bits) : null); } },
    // Channels by count, as its values always were ("5.1" is 6); a layout Roon names otherwise, as it names it.
    { id: "chan", label: "Channels", sort: "numeric-asc",
      labels: (/** @type {string} */ v) => layoutName(parseInt(v, 10)) || v,
      values: (/** @type {any} */ al) => { const s = server(al, "c"); if (s) return uniq(s.map((l) => countOf(String(l)) || l)); const f = of(al); return one(f && f.chan ? String(f.chan) : null); } }
  ];
}

module.exports = { formatFacetDefs, formatFactsOf, setsFor, countOf, layoutOf, rateName, bitsName, layoutName, ROON_FILES };
