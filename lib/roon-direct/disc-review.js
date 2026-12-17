// @ts-check
"use strict";
/*
 * disc-review.js — a box set's disc's own review (dev/design/box-sets.md §4.1, 2.1.2-t17; the owner, 2026-12-17: "This
 * is one thing Roon does not do"): Roon's review of the album the disc is, the album titled as the disc by the box's
 * artist. Read only: nothing is written to Roon.
 *
 *   1. the library's album of that title and artist, its review read as any album page's (review.js read);
 *   2. else a search of Roon's own (streaming-search.js held, the terms "title artist"): its top albums (TopAlbum,
 *      TopLibraryAlbum), then its Albums list, whatever else its top hit is (a composer's, a work's), each its versions'
 *      first (the one shown); the first whose title and artist are the disc's, its review read as a library album's
 *      (review.js readObject: GetAlbum, as a search's album page sends it, then GetLocalizedEntityText), the search held
 *      meanwhile and let go after.
 *
 * The same title and artist as Rouen's album keys read them (deps.keyOf: case, accents and punctuation aside), nothing
 * more: "Get Your Wings (Remastered)" is not "Get Your Wings", and no nearest match is taken. What the search found (a
 * review, or none) is kept per connection by the disc's title and artist, so the page opened again asks nothing; the
 * search itself is not kept, nor counted among the streaming screen's. An answer of { read: false } is for now: the album page shows
 * the box's review, and the same disc asked meanwhile waits for the one search under way.
 */
const { firstOf, listIn } = require("./streaming-search");
const { loadedOf } = require("./album-page");
const { isRef, memberOf, waitFor } = require("./objects");
const { plainCredit } = require("./find");

const ANSWER_MS = 8000, KEEP = 300;

/**
 * @typedef {{ text: string, source: string | null, author: string | null }} Review
 * @typedef {{ read: true, review: Review | null } | { read: false, why: string, wait?: boolean, missing?: boolean }} Answer
 */

/** A search's top albums, in LoadSearch's order. */
const TOP_ALBUMS = Object.freeze(["TopAlbum", "TopLibraryAlbum"]);

/**
 * A search's albums, each an AlbumLiteVersions: its top albums, then its Albums list; undefined while the list hasn't
 * all come (pure).
 * @param {any} graph @param {any} result  the UnifiedSearchResults' fields @returns {any[] | undefined}
 */
function albumsIn(graph, result) {
  const l = listIn(graph, result, "Albums");
  if (l === undefined) return undefined;
  return [...TOP_ALBUMS.map((m) => memberOf(result, m)).filter(isRef), ...l.items];
}

/**
 * The first of the search's albums whose title and artist are the disc's: its object id; null when none is;
 * undefined while one before it hasn't come (pure).
 * @param {any} graph @param {any[]} refs  the AlbumLiteVersions, in the search's order @param {string} key  the disc's
 * @param {(title: string, artist: string) => string | null} keyOf
 * @returns {string | null | undefined}
 */
function matchIn(graph, refs, key, keyOf) {
  for (const v of refs) {
    const first = firstOf(graph, v, "Albums");
    if (first === undefined) return undefined;
    if (!isRef(first)) continue;   // none, or held by value: nothing GetAlbum can be sent for
    const o = loadedOf(graph, first);
    if (o === undefined) return undefined;
    const title = memberOf(o, "Title"), by = memberOf(o, "PerformedBy");
    if (typeof title === "string" && keyOf(title, typeof by === "string" ? plainCredit(by) : "") === key) return String(first.$ref);
  }
  return null;
}

/**
 * @param {{ review: { read: (title: string, artist: string) => Promise<Answer>, readObject: (s: any, oid: string) => Promise<Answer> },
 *           search: { held: (terms: string, read: typeof albumsIn, use: (s: any, refs: any[]) => Promise<Answer>) => Promise<{ value: Answer } | { notSent: string }> },
 *           link: { session(): any } | null, keyOf: (title: string, artist: string) => string | null,
 *           log?: (line: string) => void, answerMs?: number }} deps
 */
function createDiscReview(deps) {
  const log = deps.log || (() => {});
  /** Per connection, what the search found for a disc (a review, or null for none), by its key. @type {WeakMap<object, Map<string, Review | null>>} */
  const kept = new WeakMap();
  /** Per connection, a disc's search under way, by its key. @type {WeakMap<object, Map<string, Promise<Answer & { s?: any }>>>} */
  const running = new WeakMap();
  /** @template V @param {WeakMap<object, Map<string, V>>} wm @param {object} s */
  const mapOf = (wm, s) => { let m = wm.get(s); if (!m) wm.set(s, (m = new Map())); return m; };

  /**
   * The album the search shows of the disc's title and artist, and its review; or why not.
   * @param {any} s @param {string} disc @param {string} artist @param {string} key @returns {Promise<Answer>}
   */
  async function found(s, disc, artist, key) {
    const got = await deps.search.held(`${disc} ${artist}`.trim(), albumsIn, async (s1, refs) => {
      if (s1 !== s) return { read: false, wait: true, why: "The connection to your server changed." };
      const oid = await waitFor(deps.answerMs ?? ANSWER_MS, () => matchIn(s.graph, refs, key, deps.keyOf));
      if (oid === undefined) return { read: false, wait: true, why: "The search's albums didn't all come within the wait." };
      if (oid === null) {
        log(`[review] no album "${disc}" by ${artist} in your server's search: the box's review`);
        return { read: true, review: null };
      }
      return deps.review.readObject(s, oid);
    });
    return "notSent" in got ? { read: false, why: got.notSent } : got.value;
  }

  return {
    /**
     * The disc's own review as Roon shows it, or null when Roon has none for the album it is (or has no such album).
     * @param {string} disc  its title @param {string} artist  the box's
     * @returns {Promise<Answer>}
     */
    async read(disc, artist) {
      const lib = await deps.review.read(disc, artist);
      if (!("missing" in lib && lib.missing)) return lib;   // read, or not readable now: no search
      const key = deps.keyOf(disc, artist);
      const s = deps.link ? deps.link.session() : null;
      if (!key) return { read: false, why: "The disc has no title to look for." };
      if (!s) return { read: false, wait: true, why: "Native mode isn't connected to your server right now." };
      const k = mapOf(kept, s);
      if (k.has(key)) return { read: true, review: /** @type {Review | null} */ (k.get(key)) };
      const runs = mapOf(running, s);
      let p = runs.get(key);
      if (!p) {
        // A throw (an answer that doesn't read) is logged here and is no review for now.
        p = found(s, disc, artist, key).catch((e) => {
          log(`[review] a disc's review couldn't be read: ${String(e && /** @type {any} */ (e).message)}`);
          return /** @type {Answer} */ ({ read: false, why: "Your server's answer couldn't be read." });
        }).finally(() => { runs.delete(key); });
        runs.set(key, p);
      }
      const got = await p;
      if (got.read) {
        k.set(key, got.review);
        while (k.size > KEEP) k.delete(/** @type {string} */ (k.keys().next().value));
      }
      return got;
    },
  };
}

module.exports = { createDiscReview, matchIn, albumsIn };
