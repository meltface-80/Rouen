// @ts-check
"use strict";
/*
 * search-streaming.js — the Home search's albums from your streaming services, found through Roon (2.0.9;
 * dev/design/native-remote.md §16.9). The owner, 2026-12-12: "search from the home screen should be searching my Roon
 * library but also any streaming service added. And it isn't."
 *
 * Two of Roon's searches for the words typed, side by side:
 *   - Roon's own (native mode): Library::UnifiedSearch, as Smart Picks ask it (lib/roon-direct/find.js albumsBy). Each
 *     album it gives says where it is from (TIDAL 128, Qobuz 256) and whether it is in the library. The albums taken:
 *     from TIDAL or Qobuz, not in the library, with an id. Asked only while the connection has room to keep what a
 *     search sends (ROOM): what it names stays in the graph until the next connection, and the add to library needs
 *     find.js's own reserve.
 *   - The official API's search (the browse "search" hierarchy, as album-search.js finds an album to open): its Albums,
 *     each with the picture key Roon serves (a catalogue album's key from Roon's own search does not load, §12.17).
 *     The covers for Roon's own albums, matched by title and credit; and, when Roon's own search can't be asked or
 *     doesn't answer, the albums themselves, less those in the library (Rouen's index), from a service not named.
 *
 * Read only: nothing is added, nothing is played. A query is kept for KEEP_MS, so typing past it and back costs nothing.
 */
const { plainCredit } = require("./roon-direct/find");

const STREAMING = Object.freeze({ 128: "tidal", 256: "qobuz" });
const MAX = 8;
const ROOM = 50000;
const KEEP_MS = 5 * 60 * 1000, KEEP = 40;
const SESSION = "home-search-streaming";

/** @typedef {{ album: string, artist: string, service: "tidal" | "qobuz" | null, album_id: string | null, image_key: string | null }} Found */

/**
 * @param {{
 *   native: () => ({ albumsBy: (q: string) => Promise<{ hits: import("./roon-direct/find").Hit[] } | { error: string }>, room?: () => number | null }) | null,
 *   browse: (o: any) => Promise<any>, load: (o: any) => Promise<any>, zones: () => Record<string, any>,
 *   inLibrary: (title: string, artist: string) => any, normalize: (s: string) => string,
 *   creditHasArtist: (credit: string, artist: string) => boolean, log?: (line: string) => void, now?: () => number }} d
 */
function createStreamingSearch(d) {
  const log = d.log || (() => {});
  const now = d.now || Date.now;
  /** @type {Map<string, { at: number, list: Promise<Found[]> }>} */
  const kept = new Map();
  /** One official search at a time: they share one browse session, and a second would move the first's level. */
  let queue = Promise.resolve();

  /**
   * The official search's albums for `q`: title, credit as a person reads it, picture key. [] when it has none.
   * @param {string} q @returns {Promise<Array<{ title: string, artist: string, image_key: string | null }>>}
   */
  function official(q) {
    const run = queue.then(async () => {
      const zone = Object.keys(d.zones() || {})[0] || undefined;
      await d.browse({ hierarchy: "search", input: q, pop_all: true, multi_session_key: SESSION, zone_or_output_id: zone });
      const top = await d.load({ hierarchy: "search", offset: 0, count: 100, multi_session_key: SESSION });
      const sec = (top.items || []).find((/** @type {any} */ s) => /album/i.test(s.title || "") && s.item_key);
      if (!sec) return [];
      await d.browse({ hierarchy: "search", item_key: sec.item_key, multi_session_key: SESSION });
      const albs = await d.load({ hierarchy: "search", offset: 0, count: 50, multi_session_key: SESSION });
      return (albs.items || []).filter((/** @type {any} */ i) => i && i.title)
        .map((/** @type {any} */ i) => ({ title: String(i.title), artist: plainCredit(String(i.subtitle || "")), image_key: i.image_key || null }));
    });
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  /** Roon's own search's albums for `q`, or null when it can't be asked or didn't answer. @param {string} q */
  async function own(q) {
    const n = d.native();
    if (!n) return null;
    const room = n.room ? n.room() : null;
    if (room !== null && room < ROOM) return null;
    const r = await n.albumsBy(q);
    if ("error" in r) { log(`[search] Roon's own search didn't answer for ${JSON.stringify(q)}: ${r.error}`); return null; }
    return r.hits;
  }

  const key = (/** @type {string} */ t, /** @type {string} */ a) => d.normalize(t) + "\u0000" + d.normalize(a);

  /**
   * @param {string} q
   * @returns {Promise<{ found: Found[], answered: boolean }>} answered: either of Roon's searches answered
   */
  async function find(q) {
    const [hits, offi] = await Promise.all([
      own(q).catch((e) => { log(`[search] Roon's own search failed: ${e && e.message}`); return null; }),
      official(q).catch((e) => { log(`[search] Roon's search (official) failed: ${e && e.message}`); return null; })
    ]);
    /** @type {Found[]} */
    const out = [];
    const seen = new Set();
    const add = (/** @type {Found} */ f) => {
      const k = key(f.album, f.artist);
      if (seen.has(k) || out.length >= MAX) return;
      seen.add(k);
      out.push(f);
    };
    if (hits) {
      const sameTitle = (/** @type {string} */ a, /** @type {string} */ b) => (d.normalize(a) || a.trim()) === (d.normalize(b) || b.trim());
      for (const h of hits) {
        const service = h.contentSource !== null ? /** @type {any} */ (STREAMING)[h.contentSource] : undefined;
        if (!service || h.inLibrary || h.albumId === null || !h.title) continue;
        const pic = (offi || []).find((o) => sameTitle(o.title, h.title) && (!h.artist || d.creditHasArtist(o.artist, h.artist)));
        add({ album: h.title, artist: h.artist, service, album_id: h.albumId, image_key: pic ? pic.image_key : null });
      }
      return { found: out, answered: true };
    }
    for (const o of offi || []) {
      if (d.inLibrary(o.title, o.artist)) continue;
      add({ album: o.title, artist: o.artist, service: null, album_id: null, image_key: o.image_key });
    }
    return { found: out, answered: offi !== null };
  }

  return {
    /**
     * Albums from your streaming services for the words typed, not in your library, eight at most. Under two
     * characters, none: Roon is not asked for a letter.
     * @param {string} raw @returns {Promise<Found[]>}
     */
    search(raw) {
      const q = String(raw || "").trim();
      if (q.length < 2) return Promise.resolve([]);
      const k = q.toLowerCase();
      const hit = kept.get(k);
      if (hit && now() - hit.at < KEEP_MS) return hit.list;
      const run = find(q);
      const list = run.then((r) => r.found);
      kept.delete(k);
      kept.set(k, { at: now(), list });
      while (kept.size > KEEP) kept.delete(/** @type {string} */ (kept.keys().next().value));
      // A search that fails, or that neither of Roon's searches answered (no server yet; 2.0.10-t31), is not kept: the
      // next one asks again, rather than an empty answer standing for five minutes.
      const drop = () => { if (kept.get(k)?.list === list) kept.delete(k); };
      run.then((r) => { if (!r.answered) drop(); }, drop);
      return list;
    }
  };
}

module.exports = { createStreamingSearch, STREAMING, MAX, ROOM };
