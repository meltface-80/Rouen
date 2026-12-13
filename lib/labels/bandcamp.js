// @ts-check
"use strict";
/*
 * bandcamp.js — the label scan's Bandcamp label and year, read from an album page's JSON-LD; moved out of index.js in
 * 2.0.9 (dev/quality.md, the label scan pipeline), unchanged: the page is fetched, every JSON-LD block is read and the
 * MusicAlbum one taken, its publisher is the label unless it is the album's own artist (self-released), and the first
 * four-digit year of its datePublished is the year. A page that can't be fetched throws, as before.
 */

/**
 * @param {{ httpText: (url: string, headers: Record<string, string>, timeoutMs?: number) => Promise<string>,
 *           userAgent: string, normalize: (s: string) => string }} d
 */
function createBandcampLabel(d) {
  /**
   * @param {string} url  a Bandcamp album page @param {string} albumArtist
   * @returns {Promise<{ label: string | null, year: string | null } | null>}  null when the page names no MusicAlbum
   */
  return async function fetchLabelFromBandcamp(url, albumArtist) {
    const html = await d.httpText(url, { "User-Agent": d.userAgent, "Accept-Language": "en-US,en;q=0.9" }, 10000);
    const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m, albumData = null;
    while ((m = re.exec(html)) !== null) {
      try {
        const obj = JSON.parse(m[1]);
        if (obj["@type"] === "MusicAlbum") { albumData = obj; break; }
      } catch (e) { /* JSON.parse failure on one block is safe — the while loop continues to the next block */ }
    }
    if (!albumData) return null;
    const publisher = albumData.publisher && albumData.publisher.name ? albumData.publisher.name.trim() : null;
    // Discard self-released: publisher matches the album artist
    const label = publisher && d.normalize(publisher) !== d.normalize(albumArtist || "") ? publisher : null;
    const yearMatch = String(albumData.datePublished || "").match(/\b(19|20)\d{2}\b/);
    const year = yearMatch ? yearMatch[0] : null;
    return { label, year };
  };
}

module.exports = { createBandcampLabel };
