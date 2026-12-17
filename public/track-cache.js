// @ts-check
/*
 * track-cache.js — each album's track list as last read whole, kept in the page so the album view can show it at
 * once while the live answer is asked for (2.0.10-t41, dev/design/device-cache.md §3.1).
 *
 * Kept by the album as it was opened: its title, its artist and its cover's key when it has one (so albums of one
 * title by one artist, a self-titled run, are kept apart). One localStorage entry per album, and an index naming them
 * with their sizes, the album opened last first.
 *
 * Room: the 300 albums opened last, and 1,000,000 characters between them (about 2 MB as the page's storage counts
 * them): the one opened longest ago goes first. A list over 50,000 characters (a box set with long credits) is not
 * kept. When the page's storage is full all the same (other data in it), entries no index names go first, then the
 * oldest, one at a time until the new list fits; with every other one gone and still no room, it is not kept.
 * A short (partial), empty, or mid-change (library_moved) answer is never kept: the album view already says it is
 * not whole. Nor is one the Android app answered from the phone while Rouen can't be reached (offline.js, "rouen-offline"
 * on <html>; 2.0.10-t44): a download's list, not Rouen's.
 *
 * Only titles and second lines are kept: the rows the album view draws. A track list is the album's, the same for
 * every profile; hearts are read live (album-actions.js).
 */
(function trackCache() {
  "use strict";
  const W = /** @type {any} */ (window);
  const PREFIX = "rra-tracks:", INDEX = "rra-tracks-index", ROOM = 300, BUDGET = 1000000, MAX_ONE = 50000;

  /**
   * @typedef {{ title?: string, subtitle?: string, image_key?: string | null, version?: string, disc?: number }} Id  the album as it
   *   was opened (a version's page, 2.1.2-t11, by its version too, and a box set's disc's by its disc, box-sets.md §4: an
   *   album's own key is as it was)
   * @typedef {[string, number]} Named  an entry's key and its size in characters
   */

  /** @param {Id} id */
  const keyOf = (id) => (id && id.title ? JSON.stringify([String(id.title), String(id.subtitle || ""), String(id.image_key || "")].concat(id.version ? [String(id.version)] : [], id.disc ? ["disc", String(id.disc)] : [])) : "");

  /** @returns {Storage | null} */
  function store() {
    // Reading localStorage itself throws where the page's storage is blocked: then nothing is kept, as before.
    try { return W.localStorage || null; } catch (e) { return null; }
  }

  /** The page answered from the phone (offline.js): nothing it says is Rouen's to keep. */
  const offline = () => document.documentElement.classList.contains("rouen-offline");

  /** The kept albums, the one opened last first. @param {Storage} s @returns {Named[]} */
  function index(s) {
    try {
      const a = JSON.parse(s.getItem(INDEX) || "[]");
      return Array.isArray(a) ? a.filter((e) => Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "number") : [];
    } catch (e) { return []; } // a corrupt index starts again empty; the entries it named are swept when room is needed
  }

  /**
   * An album's kept list, or null.
   * @param {Id} id
   * @returns {Array<{ title: string, subtitle: string }> | null}
   */
  function read(id) {
    const key = keyOf(id), s = store();
    if (!key || !s) return null;
    try {
      const v = JSON.parse(s.getItem(PREFIX + key) || "null");
      if (!v || !Array.isArray(v.tracks) || !v.tracks.length) return null;
      if (!v.tracks.every((/** @type {any} */ r) => Array.isArray(r) && typeof r[0] === "string" && typeof r[1] === "string")) return null;
      return v.tracks.map((/** @type {string[]} */ r) => ({ title: r[0], subtitle: r[1] }));
    } catch (e) { return null; } // a corrupt entry is read as none; the live answer keeps a good one over it
  }

  /** Entries no index names (an index lost or corrupt), removed. @param {Storage} s @param {Named[]} named */
  function sweep(s, named) {
    const keep = new Set(named.map((e) => PREFIX + e[0]));
    const gone = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k && k.startsWith(PREFIX) && !keep.has(k)) gone.push(k);
    }
    for (const k of gone) s.removeItem(k);
    return gone.length;
  }

  /** The index written; a failure leaves the older one, whose names of removed entries read as none. @param {Storage} s @param {Named[]} order */
  function writeIndex(s, order) {
    try { s.setItem(INDEX, JSON.stringify(order)); } catch (e) { /* storage full even for the index: the older one stands */ }
  }

  /**
   * Keep an album's live answer, when it is whole. Returns whether it was kept.
   * @param {Id} id
   * @param {{ tracks?: Array<{ title?: string, subtitle?: string }>, partial?: boolean, library_moved?: boolean }} answer
   */
  function keep(id, answer) {
    const key = keyOf(id), s = store();
    if (!key || !s || !answer || answer.partial || answer.library_moved || offline()) return false;
    const tracks = Array.isArray(answer.tracks) ? answer.tracks : [];
    if (!tracks.length) return false;
    const value = JSON.stringify({ tracks: tracks.map((t) => [String((t && t.title) || ""), String((t && t.subtitle) || "")]) });
    const size = PREFIX.length + key.length + value.length;
    const rest = index(s).filter((e) => e[0] !== key);
    if (size > MAX_ONE) {
      // Too big to keep: an older list of it goes too, as it is no longer the album's.
      s.removeItem(PREFIX + key);
      writeIndex(s, rest);
      return false;
    }
    /** @type {Named[]} */
    const order = [[key, size], ...rest];
    let total = order.reduce((n, e) => n + e[1], 0);
    while (order.length > 1 && (order.length > ROOM || total > BUDGET)) {
      const old = /** @type {Named} */ (order.pop());
      s.removeItem(PREFIX + old[0]);
      total -= old[1];
    }
    // The page's storage full all the same (other data in it): lost entries first, then the oldest, one at a time, so
    // no more go than this list needs. Every other one gone and still no room: not kept.
    let swept = false;
    for (;;) {
      try {
        s.setItem(PREFIX + key, value);
        s.setItem(INDEX, JSON.stringify(order));
        return true;
      } catch (e) {
        if (!swept) { swept = true; if (sweep(s, order)) continue; }
        if (order.length > 1) { s.removeItem(PREFIX + /** @type {Named} */ (order.pop())[0]); continue; }
        s.removeItem(PREFIX + key);
        writeIndex(s, []);
        return false;
      }
    }
  }

  /** Forget an album's list (the server could not open it as asked). @param {Id} id */
  function forget(id) {
    const key = keyOf(id), s = store();
    if (!key || !s) return;
    s.removeItem(PREFIX + key);
    writeIndex(s, index(s).filter((e) => e[0] !== key));
  }

  W.RouenTrackCache = { read, keep, forget, ROOM, BUDGET, MAX_ONE };
})();
