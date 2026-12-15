// @ts-check
"use strict";
/*
 * suggested-album.js — an album asked for by its place and its name where the whole library holds nothing at that place
 * (dev/design/native-remote.md §19.32, 2.0.10-t40): a suggestion not in the library (Smart Picks, the share card's "If
 * you like this", Discover; public/streaming.js find's UNLISTED), or a place a change to the library has emptied. Its
 * page (/api/album), its plays (/api/play) and its tracks' (/api/play-track), as the official way's ladder answers them
 * (index.js loadAlbumSession: the library by that name, else lib/provider/public/album-search.js through Roon's search),
 * from the server itself first:
 *
 *   the library   the album of that name the library holds: its own page and plays at its own place (lib/album-page.js,
 *                 lib/album-play.js), the answer carrying that place, as the official way relocates
 *   Roon's search the server's own (lib/roon-direct/streaming-search-open.js, §19.18–19.19): its level's Albums list, the
 *                 album chosen by album-search.js's rules, opened (one version entered, of several the first, the one
 *                 the search's item shows); its page, its Play Now, Add Next, Queue and Start Radio, a track's play
 *
 * Anything the server's search can't send or read goes the official way, as before, and the log says why. Found nowhere
 * by the server's search: the official way when the extension is enabled (its own search; the server's reading is not
 * yet seen on a real server), else "not found", the client's 409. A play sent that went unanswered is an error, never
 * sent again the official way: an Add Next or a Queue sent twice would land twice. Every other place passes straight
 * through.
 */
const { withoutEdition } = require("./album-edition");

/** The search's list an album is chosen from (album-search.js albumFromResults: the Albums section). */
const LIST = "Albums";
/** How many of a level are read: the server's search holds 50 at most (streaming-search.js MAX_COUNT). */
const COUNT = 100;
/** The plays the search's album page makes (streaming-search-open.js KINDS) and its tracks' (TRACK): any other, the official way's. */
const PLAYS = new Set(["play_now", "play_next", "queue", "radio"]), TRACK_PLAYS = new Set(["play_now", "play_next", "queue"]);
/** A page track's number, as streaming-album.js tracksOf writes it: "N. " on one disc, "M-N " when any is off disc 1. */
const NUMBER = /^(?:\d+\.|(\d+)-\d+)\s+/;

/**
 * @typedef {{ ok: true, invoked: string } | { notSent: string } | { error: string }} Played
 * @typedef {{ title: string, subtitle: string | null, image_key: string | null, pos: number }} Shown
 * @typedef {{ self: Shown, actions: Array<{ kind: string, title: string }>, tracks: Array<{ title: string, subtitle: string, pos: number }> }} Page
 * @typedef {{ terms: string, path: Array<[string, number]>, page: Page }} Found
 * @typedef {{ why: string, missing?: true }} Missed
 * @typedef {object} SuggestedDeps
 * @property {(offset: number, filter: any, expect: any) => Promise<any>} open  lib/album-page.js openAlbum
 * @property {(offset: number, index: number, title: string, zoneId: string, kind: string, filter: any, expect: any) => Promise<any>} track
 *   lib/album-page.js invokeTrackAction
 * @property {(offset: number, zoneId: string | null, kind: string | null, filter: any, expect: any) => Promise<any>} play
 *   lib/album-play.js playAlbumByOffset
 * @property {() => any[]} albums  the library the screens read (index.js's albumIndex.albums)
 * @property {(item: any, expect: any) => boolean} matches  index.js's albumIdentityMatches
 * @property {(offset: number) => boolean} isLive  lib/album-play.js: a live wall tile's offset (§19.30), never this module's
 * @property {() => (null | { search: (terms: string, path: Array<[string, number]>, offset: number, count: number) => Promise<any>,
 *   searchPlay?: (terms: string, path: Array<[string, number]>, kind: string, zoneId: string) => Promise<Played>,
 *   searchPlayTrack?: (terms: string, path: Array<[string, number]>, pos: number, title: string, kind: string, zoneId: string) => Promise<Played> })} search
 *   the server's own search (roonDirect.streamingLevels), or null while native mode has none
 * @property {() => boolean} paired  whether the official way can answer (the extension enabled)
 * @property {(s: string) => string} normalize  index.js's
 * @property {(credit: string, artist: string) => boolean} creditHasArtist  index.js's
 * @property {(line: string) => void} [log]
 */

/** A page track's title without its number. @param {string} t */
const plainTitle = (t) => String(t || "").replace(NUMBER, "");
/** The disc a page track is on (1 on an album on one disc). @param {string} t */
const discOf = (t) => { const m = NUMBER.exec(String(t || "")); return m && m[1] ? Number(m[1]) : 1; };

/** @param {SuggestedDeps} d */
function createSuggestedAlbum(d) {
  const log = d.log || (() => {});

  /**
   * Whether this place is this module's: an album named, at a place of the whole library (no filter, or a decade's,
   * whose places are the whole library's) that holds nothing; never a live one (§19.30). While no library is read,
   * nothing says which places it holds: the official way's with the extension (it knows its own list), else this one's,
   * as the official way can't answer.
   * @param {number} offset @param {any} filter @param {any} expect
   */
  function unlisted(offset, filter, expect) {
    if (!expect || !String(expect.title || "").trim()) return false;
    if ((filter && filter.type !== "decade") || d.isLive(offset)) return false;
    const all = d.albums();
    return all.length ? !all.some((a) => a.offset === offset) : !d.paired();
  }

  /** The library's own album of that name, its place; -1 when it holds none. @param {any} expect */
  function placeOf(expect) {
    const rec = d.albums().find((a) => d.matches(a, expect));
    return rec ? rec.offset : -1;
  }

  /**
   * The album of a list chosen as album-search.js chooses it: the whole title, the artist credited by name (with no
   * artist asked for, the title alone); else a title holding the other, so credited. A title that folds to nothing is
   * told by its own string, never loosely.
   * @param {Shown[]} items @param {string} title @param {string} artist
   */
  function pick(items, title, artist) {
    const tN = d.normalize(title);
    const artistOk = (/** @type {Shown} */ i) => !artist || d.creditHasArtist(String(i.subtitle || ""), artist);
    const same = (/** @type {Shown} */ i) => (tN ? d.normalize(i.title || "") === tN : String(i.title || "").trim() === title);
    const loose = (/** @type {Shown} */ i) => { const n = d.normalize(i.title || ""); return !!n && (n.includes(tN) || tN.includes(n)) && artistOk(i); };
    return items.find((i) => same(i) && artistOk(i)) || (tN ? items.find(loose) : null) || null;
  }

  /**
   * The album named, found by the server's own search and opened to its page: the terms and the path a play names it
   * by; or why not (`missing`: the search found no such album).
   * @param {{ title: string, subtitle?: string }} expect
   * @returns {Promise<Found | Missed>}
   */
  async function locate(expect) {
    // The search's answers say why when they can't be had; a throw is from before them (the session, the graph).
    try { return await find(expect); }
    catch (e) { return { why: "it failed (" + String(e && /** @type {any} */ (e).message) + ")" }; }
  }

  /** locate's own. @param {{ title: string, subtitle?: string }} expect @returns {Promise<Found | Missed>} */
  async function find(expect) {
    const levels = d.search();
    if (!levels) return { why: "" };   // native mode has no search to give: the official way, as before, unsaid
    const title = String(expect.title || "").trim(), artist = String(expect.subtitle || "").trim();
    // The title as given; then, found nowhere, without its edition (album-search.js's order, and its reason).
    const bare = withoutEdition(title);
    for (const words of bare && bare !== title ? [title, bare] : [title]) {
      const terms = (words + " " + artist).trim();
      const level = await levels.search(terms, [], 0, COUNT);
      if ("notSent" in level) return { why: level.notSent };
      // The list, not a top hit of the same title: the lists come after it.
      let at = -1;
      level.items.forEach((/** @type {Shown} */ x, /** @type {number} */ i) => { if (x.title === LIST) at = i; });
      if (at < 0) continue;
      const list = await levels.search(terms, [[LIST, at]], 0, COUNT);
      if ("notSent" in list) return { why: list.notSent };
      const hit = pick(list.items, title, artist);
      if (!hit) continue;
      /** @type {Array<[string, number]>} */
      const path = [[LIST, at], [hit.title, hit.pos]];
      let got = await levels.search(terms, path, 0, COUNT);
      if ("notSent" in got) return { why: got.notSent };
      if (got.page) path.push(...(got.entered || []));   // one version: entered at once, the step said
      else {
        // Several (LoadAlbumVersions): the first, the one the search's item shows.
        const first = got.items[0];
        if (!first) return { why: `Your server's search shows no version of "${hit.title}".` };
        path.push([first.title, first.pos]);
        got = await levels.search(terms, path, 0, COUNT);
        if ("notSent" in got) return { why: got.notSent };
        if (!got.page) return { why: `"${first.title}" of the search opened no page.` };
      }
      return { terms, path, page: got.page };
    }
    return { why: `Roon's search found no album "${title}"${artist ? " by " + artist : ""}.`, missing: true };
  }

  /** The album as the page shows it. @param {Page} page */
  const albumOf = (page) => ({ title: page.self.title || "", subtitle: page.self.subtitle || "", image_key: page.self.image_key || null });

  /**
   * Not answered here: the official way, and the log says why; found nowhere without the extension, not found (409).
   * @param {Missed} m @param {any} expect @param {() => Promise<any>} official
   */
  function instead(m, expect, official) {
    if (m.missing && !d.paired()) {
      log(`[suggested] "${expect.title}": ${m.why}`);
      return Promise.reject(Object.assign(new Error(m.why), { stale: true }));
    }
    // Native mode off or checking the server: the official way, as everywhere, unsaid.
    if (m.why && !/^Native mode is/.test(m.why)) log(`[suggested] the official way for "${expect.title}": ${m.why}`);
    return official();
  }

  /** What a play answers when a throw came before it was sent. @param {any} e @returns {Played} */
  const unsent = (e) => ({ notSent: "it failed before sending (" + String(e && e.message) + ")" });

  return {
    /**
     * An album's page: what lib/album-page.js openAlbum answers to /api/album.
     * @param {number} offset @param {any} filter @param {any} expect
     */
    async openAlbum(offset, filter, expect) {
      if (!unlisted(offset, filter, expect)) return d.open(offset, filter, expect);
      const at = placeOf(expect);
      if (at >= 0) return d.open(at, null, expect);
      const got = await locate(expect);
      if (!("page" in got)) return instead(got, expect, () => d.open(offset, filter, expect));
      const { page } = got, many = page.tracks.some((t) => discOf(t.title) !== 1);
      const tracks = page.tracks.map((t) => (many ? { title: plainTitle(t.title), subtitle: t.subtitle || "", disc: discOf(t.title) }
        : { title: plainTitle(t.title), subtitle: t.subtitle || "" }));
      const last = many ? Math.max(...tracks.map((t) => /** @type {number} */ (/** @type {any} */ (t).disc))) : 0;
      log(`[suggested] "${expect.title}": Roon's search, "${page.self.title}" (${tracks.length} tracks) from your server`);
      // At the place asked for: a suggestion's stays one, so its ⋯ still adds it to the library (album-actions.js).
      return { album: albumOf(page), tracks, discs: many ? Array.from({ length: last }, (_, i) => `Disc ${i + 1}`) : null,
        actions: page.actions.map((a) => ({ kind: a.kind, title: a.title })), invoked: null, offset, native: true,
        library_moved: false, partial: false, declared_tracks: null };
    },

    /**
     * An album played: what lib/album-play.js playAlbumByOffset answers to /api/play.
     * @param {number} offset @param {string | null} zoneId @param {string | null} kind @param {any} filter @param {any} expect
     */
    async playAlbumByOffset(offset, zoneId, kind, filter, expect) {
      if (!unlisted(offset, filter, expect)) return d.play(offset, zoneId, kind, filter, expect);
      const at = placeOf(expect);
      if (at >= 0) return d.play(at, zoneId, kind, null, expect);
      const levels = d.search();
      // No zone, or a play the search's page doesn't make (Shuffle): the official way's own answer, as before.
      if (!zoneId || !kind || !PLAYS.has(kind) || !levels || !levels.searchPlay) return d.play(offset, zoneId, kind, filter, expect);
      const got = await locate(expect);
      if (!("page" in got)) return instead(got, expect, () => d.play(offset, zoneId, kind, filter, expect));
      /** @type {Played} */
      let r;
      // streaming-search-open.js answers every outcome of a play it sent; a throw is from before it sent.
      try { r = await levels.searchPlay(got.terms, got.path, kind, zoneId); }
      catch (e) { r = unsent(e); }
      if ("ok" in r) return { album: albumOf(got.page), tracks: [], actions: [], invoked: r.invoked, offset, native: true };
      if ("error" in r) throw new Error(r.error);
      return instead({ why: r.notSent }, expect, () => d.play(offset, zoneId, kind, filter, expect));
    },

    /**
     * One track of an album played: what lib/album-page.js invokeTrackAction answers to /api/play-track. The track at
     * its place when its title is the one tapped, else the one track of that title.
     * @param {number} offset @param {number} index @param {string} title @param {string} zoneId @param {string} kind
     * @param {any} filter @param {any} expect
     * @returns {Promise<{ invoked: string, track: string }>}
     */
    async invokeTrackAction(offset, index, title, zoneId, kind, filter, expect) {
      const official = () => d.track(offset, index, title, zoneId, kind, filter, expect);
      if (!unlisted(offset, filter, expect)) return official();
      const at = placeOf(expect);
      if (at >= 0) return d.track(at, index, title, zoneId, kind, null, expect);
      const levels = d.search();
      if (!zoneId || !TRACK_PLAYS.has(kind) || !levels || !levels.searchPlayTrack) return official();
      const got = await locate(expect);
      if (!("page" in got)) return instead(got, expect, official);
      const wanted = d.normalize(title || ""), tracks = got.page.tracks;
      let t = tracks[index];
      if (!t || (wanted && d.normalize(plainTitle(t.title)) !== wanted)) {
        const same = wanted ? tracks.filter((x) => d.normalize(plainTitle(x.title)) === wanted) : [];
        t = same.length === 1 ? same[0] : undefined;
      }
      if (!t) return instead({ why: "Track list changed — close and reopen the album", missing: true }, expect, official);
      /** @type {Played} */
      let r;
      try { r = await levels.searchPlayTrack(got.terms, got.path, t.pos, t.title, kind, zoneId); }
      catch (e) { r = unsent(e); }
      if ("ok" in r) return { invoked: r.invoked, track: plainTitle(t.title) };
      if ("error" in r) throw new Error(r.error);
      return instead({ why: r.notSent }, expect, official);
    },
  };
}

module.exports = { createSuggestedAlbum };
