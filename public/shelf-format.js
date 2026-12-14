// @ts-check
/*
 * shelf-format.js — the Shelf's Formats tab, three pills (2.0.10-t3, dev/design/shelf-focus.md §4.3): Format, Quality
 * and Channels, each album under every value Roon's own Focus has it under (lib/roon-direct/format-sets.js), as the
 * owner asked: "Format - flac, DSD, AAC, MP3 etc. Quality - 16/44.1 etc. Channel count - mono, 2ch, 4ch, 5ch, 5.1ch".
 *   - Format: Roon's file formats by name; DSF and DFF as one DSD; Qobuz, TIDAL and KKBox each their own.
 *   - Quality: PCM "bits/rate" for each of the album's bit depths with each of its rates (Roon's Focus with a bit depth
 *     and a rate both chosen); DSD by its rate, DSD64 and up. An album with no bit depth is under none.
 *   - Channels: Roon's layouts, "1.0" Mono, "2.0" 2ch, "5.1" 5.1ch.
 * A tile's key is its pill and value: "f:FLAC", "q:24/96", "c:5.1". Pure: an album's sets in, its keys out.
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 *
 *   ShelfFormat.PILLS              [["f", "Format"], ["q", "Quality"], ["c", "Channels"]]
 *   ShelfFormat.keysOf(fs)         { f: [...], q: [...], c: [...] } the tiles an album is under, each once
 *   ShelfFormat.nameOf(key)        a tile's name: "FLAC", "24/96", "DSD64", "5.1ch"
 *   ShelfFormat.ordered(pill, keys, countOf)   a pill's tiles in their order
 *
 * fs is lib/shelf-routes.js's: { f: Roon's FileFormat numbers, r: rates (Hz), b: bit depths, c: layouts ("5.1") }.
 */
(() => {
  "use strict";

  const PILLS = [["f", "Format"], ["q", "Quality"], ["c", "Channels"]];
  /** The catalogue's FileFormat, as Roon names each; DSF and DFF (13, 14) are one DSD tile. */
  const FILES = { 1: "FLAC", 2: "AAC", 3: "ALAC", 4: "MP3", 5: "WAV", 6: "OGG", 7: "AIFF", 8: "WMA",
    12: "TIDAL", 13: "DSD", 14: "DSD", 15: "Qobuz", 17: "KKBox" };
  /** DSD64 is 64 times 44.1 kHz (2.8224 MHz); a rate of that or more is DSD, named by its multiple. */
  const DSD_BASE = 44100, DSD_BASE_48 = 48000, DSD_MIN = 64 * DSD_BASE;

  /** 44100 → "44.1", 96000 → "96". @param {number} hz */
  const short = (hz) => { const k = hz / 1000; return Number.isInteger(k) ? String(k) : String(Math.round(k * 10) / 10); };
  /** A DSD rate's multiple, of 44.1 kHz or of 48 kHz (as album-format-facets.js rateName). @param {number} hz */
  const dsdOf = (hz) => Math.round(hz / (hz % DSD_BASE && !(hz % DSD_BASE_48) ? DSD_BASE_48 : DSD_BASE));
  /** @param {any} xs @returns {any[]} */
  const list = (xs) => (Array.isArray(xs) ? xs : []);
  /** A positive whole number. @param {any} n */
  const whole = (n) => typeof n === "number" && Number.isInteger(n) && n > 0;

  /**
   * The tiles an album is under, in each pill, each once.
   * @param {{ f?: number[], r?: number[], b?: number[], c?: string[] } | null | undefined} fs
   * @returns {{ f: string[], q: string[], c: string[] }}
   */
  function keysOf(fs) {
    /** @type {{ f: Set<string>, q: Set<string>, c: Set<string> }} */
    const out = { f: new Set(), q: new Set(), c: new Set() };
    if (fs) {
      for (const n of list(fs.f).filter(whole)) { const name = /** @type {Record<number, string>} */ (FILES)[n]; if (name) out.f.add("f:" + name); }
      const rates = list(fs.r).filter(whole), bits = list(fs.b).filter((b) => whole(b) && b > 1);
      for (const r of rates) {
        if (r >= DSD_MIN) out.q.add("q:DSD" + dsdOf(r));
        else for (const b of bits) out.q.add("q:" + b + "/" + short(r));
      }
      for (const l of list(fs.c)) if (typeof l === "string" && l) out.c.add("c:" + l);
    }
    return { f: [...out.f], q: [...out.q], c: [...out.c] };
  }

  /** A tile's name. @param {string} key */
  function nameOf(key) {
    const v = String(key).slice(2);
    if (key.startsWith("c:")) {
      const m = /^(\d+)\.(\d+)$/.exec(v);
      if (!m) return v;
      return m[2] === "0" ? (m[1] === "1" ? "Mono" : m[1] + "ch") : v + "ch";
    }
    return v;
  }

  /** Where a Quality tile stands: PCM by bits then rate, then DSD by its multiple. @param {string} key */
  function qualityRank(key) {
    const v = key.slice(2), d = /^DSD(\d+)$/.exec(v);
    if (d) return [1, Number(d[1]), 0];
    const [b, r] = v.split("/");
    return [0, Number(b) || 0, parseFloat(r) || 0];
  }

  /**
   * A pill's tiles in their order: Format by how many albums (most first), then name; Quality PCM by bits then rate,
   * then DSD; Channels by the layout's number (a name not of that form last).
   * @param {string} pill @param {string[]} keys @param {(key: string) => number} countOf
   */
  function ordered(pill, keys, countOf) {
    const out = keys.slice();
    const byName = (/** @type {string} */ a, /** @type {string} */ b) => a.localeCompare(b, undefined, { sensitivity: "base" });
    if (pill === "f") return out.sort((a, b) => countOf(b) - countOf(a) || byName(a, b));
    if (pill === "q") return out.sort((a, b) => { const x = qualityRank(a), y = qualityRank(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
    const num = (/** @type {string} */ k) => { const n = parseFloat(k.slice(2)); return Number.isFinite(n) ? n : Infinity; };
    return out.sort((a, b) => num(a) - num(b) || byName(a, b));
  }

  /** @type {any} */ (window).ShelfFormat = { PILLS, keysOf, nameOf, ordered };
})();
