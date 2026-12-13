// @ts-check
"use strict";
/*
 * lookups.js — the label scan's iTunes, TheAudioDB and MusicBrainz lookups, moved out of index.js in 2.0.9-t28
 * (dev/quality.md) with one change, the reason for the move (dev/design/labels.md §7):
 *
 *   a request that fails (a timeout, no network, an HTTP error, an answer that is not JSON) is THROWN, where it used
 *   to come back as null. Null meant both "the service answered and knows no label" and "the service never answered",
 *   and only the first may be remembered as a miss for 30 days; the scan counts a thrown error as unasked (and ten in
 *   a row stop TheAudioDB's or MusicBrainz's pass, ./serial-pass.js). iTunes' refusal (429/403) is still the
 *   ITUNES_BLOCKED answer, which stops the iTunes pass. The scan is their only caller.
 *
 * Everything else is as it was: what is asked, the waits between requests, which match is taken, and when a year is
 * kept (only from a match checked on title and artist, see fetchLabelFromiTunes).
 */

/**
 * @typedef {object} LookupDeps
 * @property {(url: string, headers: Record<string, string>, timeoutMs?: number) => Promise<any>} http  throws on failure
 * @property {string} userAgent
 * @property {(s: string) => string} normalize
 * @property {(name: string) => boolean} isLikelyNotALabel
 * @property {(title: string, artist: string, date: any, src: string) => void} rememberScanYear
 * @property {() => Promise<void>} mbWait   MusicBrainz' shared queue (1.1 s between requests)
 * @property {(s: string) => string} mbQuote
 * @property {boolean} [debug]
 * @property {() => number} [now]
 * @property {(ms: number) => Promise<void>} [sleep]
 */

const ITUNES_BLOCKED = Symbol("itunes_blocked");

/** @param {LookupDeps} d */
function createLabelLookups(d) {
  const now = d.now || Date.now;
  const sleep = d.sleep || ((/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); }));
  const headers = { "User-Agent": d.userAgent };
  /** @param {string} tag @param {any} e */
  const fail = (tag, e) => {
    if (d.debug) console.error("[labels:" + tag + "]", e && e.message);
    throw e;
  };

  let itunesLastBatch = 0;
  async function itunesBatchWait() {
    const elapsed = now() - itunesLastBatch;
    if (elapsed < 500) await sleep(500 - elapsed);
    itunesLastBatch = now();
  }

  /**
   * @param {string} title @param {string} artist
   * @returns {Promise<string | null | typeof ITUNES_BLOCKED>}
   */
  async function fetchLabelFromiTunes(title, artist) {
    if (!title) return null;
    const term = [title, artist].filter(Boolean).join(" ");
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=album&media=music&limit=5`;
    let json;
    try {
      json = await d.http(url, headers, 10000);
    } catch (e) {
      if (e && /** @type {any} */ (e).message && /429|403/.test(/** @type {any} */ (e).message)) {
        if (d.debug) console.error("[labels:itunes] rate limited — aborting iTunes pass");
        return ITUNES_BLOCKED;
      }
      return fail("itunes", e);
    }
    const results = json && json.results;
    if (!Array.isArray(results) || !results.length) return null;
    const normTitle = d.normalize(title);
    let match = results.find(r => d.normalize(r.collectionName || "") === normTitle);
    // No exact title match — try artist match as a weaker fallback before results[0].
    if (!match && artist) {
      const normArtist = d.normalize(artist);
      match = results.find(r => d.normalize(r.artistName || "") === normArtist);
    }
    // A year is recorded only from a match verified on BOTH title and artist. The fallbacks below are fine for a
    // label — a wrong label is cosmetic and gets overwritten on the next scan — but a year is written to album_years
    // and read by the Decade filter, so a loose match files an album under the wrong decade permanently. The
    // title-only branch matches any artist's "Greatest Hits"; the artist-only branch matches any album by that
    // artist; and results[0] is whatever iTunes ranked first for a free-text query, so an album with no artist
    // credit (common on classical and box sets) would take a stranger's release date.
    const strict = artist
      ? results.find(r => d.normalize(r.collectionName || "") === normTitle &&
                          d.normalize(r.artistName || "") === d.normalize(artist))
      : null;
    if (strict) d.rememberScanYear(title, artist, strict.releaseDate, "catalog");
    if (!match) match = results[0];
    const label = match && match.recordLabel;
    if (!label || d.isLikelyNotALabel(label)) return null;
    return label;
  }

  /**
   * A release's label, its MBID and year, or null when MusicBrainz knows none.
   * @param {string} title @param {string} artist
   * @returns {Promise<{ label: string, mbid: string | null, year: string | null } | null>}
   */
  async function fetchLabelFromMusicBrainz(title, artist) {
    if (!title) return null;
    await d.mbWait();
    let q = `release:"${d.mbQuote(title)}"`;
    if (artist) q += ` AND artist:"${d.mbQuote(artist)}"`;
    const url = `https://musicbrainz.org/ws/2/release/?query=${encodeURIComponent(q)}&fmt=json&limit=5`;
    let json;
    try {
      json = await d.http(url, headers, 20000);
    } catch (e) {
      return fail("mb", e);
    }
    for (const r of (json && json.releases) || []) {
      const li = (r["label-info"] || [])[0];
      const labelObj = li && li.label;
      if (labelObj && labelObj.name) {
        // Year comes free from the same release object — no extra request.
        const year = (r.date && /^\d{4}/.test(r.date)) ? r.date.slice(0, 4) : null;
        return { label: labelObj.name, mbid: labelObj.id || null, year };
      }
    }
    return null;
  }

  // TheAudioDB's free public API allows one request a second.
  let tadbLastReq = 0;
  async function tadbWait() {
    const elapsed = now() - tadbLastReq;
    if (elapsed < 1100) await sleep(1100 - elapsed);
    tadbLastReq = now();
  }

  /**
   * The strLabel of the album, or null when TheAudioDB knows none. With no artist it cannot be asked (its search
   * needs one), which is null too: asking again in 30 days would not change it.
   * @param {string} title @param {string} artist
   * @returns {Promise<string | null>}
   */
  async function fetchLabelFromTheAudioDB(title, artist) {
    if (!title || !artist) return null;
    await tadbWait();
    const url = `https://www.theaudiodb.com/api/v1/json/2/searchalbum.php?s=${encodeURIComponent(artist)}&a=${encodeURIComponent(title)}`;
    let json;
    try {
      json = await d.http(url, headers, 6000);
    } catch (e) {
      return fail("theaudiodb", e);
    }
    const albums = json && json.album;
    if (!Array.isArray(albums) || !albums.length) return null;
    const normTitle = d.normalize(title);
    const exact = albums.find(a => d.normalize(a.strAlbum || "") === normTitle);
    // Year only from the EXACT title match — see the iTunes note. The query constrains the artist, so albums[0] is at
    // least by the right artist, but it is a different album: "Live at Leeds" not found under that exact spelling
    // would take the year of "My Generation" and land in the 1960s.
    if (exact) d.rememberScanYear(title, artist, exact.intYearReleased, "catalog");
    const match = exact || albums[0];
    const label = match && match.strLabel;
    if (!label || d.isLikelyNotALabel(label)) return null;
    return label;
  }

  return { itunesBatchWait, fetchLabelFromiTunes, fetchLabelFromMusicBrainz, fetchLabelFromTheAudioDB };
}

module.exports = { createLabelLookups, ITUNES_BLOCKED };
