// @ts-check
"use strict";
/**
 * album-bios.js — what the album view, the share card and the wall display are given about an album beside what Roon
 * gives: its year and label (Qobuz's, each overruled by Roon's or the labels browser's in album-extras.js), the
 * Wikipedia artist bio it always carried, and the pages the share card's links land on. Moved out of index.js (2.0.9).
 *
 * **No review text.** An album's review is Roon's own, as Roon shows it, or none (the owner, 2026-12-12:
 * native-remote.md §16.8). Qobuz's, Wikipedia's and Pitchfork's words, Pitchfork's score and Best New Music flag, and
 * the "View on …" link under a review all went with that: `description` is always null here. The share card's link
 * chips (where to read about it) are the owner's own setting and are kept.
 */

/**
 * @typedef {{
 *   description: null, description_source: null, description_url: null,
 *   year: any, label: any, url: null, source: null, score: null, isBestNewMusic: false
 * }} AlbumFacts
 */

/**
 * @param {{
 *   fetchPitchfork: (title: string, artist: string) => Promise<any>,
 *   fetchQobuz: (title: string, artist: string) => Promise<any>,
 *   fetchWikipedia: (title: string, artist: string) => Promise<any>,
 *   step: (name: string, fn: () => Promise<any>) => Promise<any>,
 * }} d fetchers, and the share trace's step (lib/share-trace.js)
 */
function createAlbumBios(d) {
  /**
   * @param {string} title @param {string} artist
   * @returns {Promise<{ album: AlbumFacts | null, artist: any, urls: { wikipediaAlbum: string | null,
   *   wikipediaArtist: string | null, pitchfork: string | null } } | null>}
   */
  return async function fetchAlbumBios(title, artist) {
    if (!title) return null;
    // Silent on purpose: each lookup is a link, a year or a label fewer when it fails, never an error for the page,
    // and each logs its own failure where it has one (index.js's fetchers).
    const [pitchfork, qobuz, wiki] = await Promise.all([
      d.step("pitchfork", () => d.fetchPitchfork(title, artist)).catch(() => null),
      d.step("qobuz", () => d.fetchQobuz(title, artist)).catch(() => null),
      d.step("wikipedia", () => d.fetchWikipedia(title, artist)).catch(() => null),
    ]);
    const year = (qobuz && qobuz.year) || null, label = (qobuz && qobuz.label) || null;
    const wikiAlbum = wiki && wiki.album ? wiki.album : null, wikiArtist = wiki && wiki.artist ? wiki.artist : null;
    return {
      album: year || label ? { description: null, description_source: null, description_url: null, year, label,
        url: null, source: null, score: null, isBestNewMusic: false } : null,
      artist: wikiArtist ? { name: wikiArtist.name || artist || null, description: wikiArtist.description,
        url: wikiArtist.url, source: "Wikipedia" } : null,
      urls: {
        wikipediaAlbum: (wikiAlbum && wikiAlbum.url) || null,
        wikipediaArtist: (wikiArtist && wikiArtist.url) || null,
        pitchfork: (pitchfork && pitchfork.url) || null,
      },
    };
  };
}

module.exports = { createAlbumBios };
