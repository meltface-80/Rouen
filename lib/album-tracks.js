// @ts-check
"use strict";
/*
 * album-tracks.js — a library album's tracks as rows, for what lists an album's tracks without showing its page: a smart
 * playlist's track list, the albums added to a Rouen playlist (dev/design/native-remote.md §19.25, 2.0.10-t26). The
 * server's own album first (lib/album-page.js nativeAlbum), else the official read exactly as before (index.js's
 * officialAlbumTracks: the official browse into the album, its track rows, Roon's "N. " numbering), which needs the
 * extension.
 *
 * `track_index` is the row's place in the album's tracks, as a track play takes it (invokeTrackAction). `track_no` is
 * Roon's own number: the official read's "N. " prefix; from the server's album, the row's place on its disc counted
 * from 1, the order of the album's Tracks (Roon's album list numbers a disc's tracks in that order).
 */

/** @typedef {{ track_index: number, title: string, subtitle: string, track_no: number | null }} TrackRow */

/**
 * @param {{ tracks?: Array<{ title?: string, subtitle?: string, disc?: number }> } | null | undefined} got  an album's
 *   tracks as /api/album gives them
 * @returns {TrackRow[]}
 */
function trackRows(got) {
  /** @type {Map<number, number>} */
  const onDisc = new Map();
  return ((got && got.tracks) || []).map((t, i) => {
    const disc = t.disc || 1;
    const n = (onDisc.get(disc) || 0) + 1;
    onDisc.set(disc, n);
    return { track_index: i, title: t.title || "", subtitle: t.subtitle || "", track_no: n };
  });
}

/**
 * @param {{ native: (offset: number, expect: any) => Promise<{ offset: number, tracks: any[] } | null>,
 *           official: (offset: number, expect: any, zone: string | null) => Promise<{ offset: number, rows: TrackRow[] }> }} d
 *   native: lib/album-page.js nativeAlbum, or null when the official way must read it; official: index.js's
 *   officialAlbumTracks
 */
function createAlbumTracks(d) {
  return {
    /**
     * The album at `offset` (the one `expect` names) as rows, and the offset it was found at.
     * @param {number} offset @param {{ title: string, subtitle: string }} expect @param {string | null} zone
     * @returns {Promise<{ offset: number, rows: TrackRow[], native: boolean }>}
     */
    async read(offset, expect, zone) {
      const n = await d.native(offset, expect);
      if (n) return { offset: n.offset, rows: trackRows(n), native: true };
      const o = await d.official(offset, expect, zone);
      return { offset: o.offset, rows: o.rows, native: false };
    },
  };
}

module.exports = { trackRows, createAlbumTracks };
