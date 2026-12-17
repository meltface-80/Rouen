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
 * every profile; hearts are read live (album-actions.js). A box set's own list (2.1.2, dev/design/box-sets.md §3) keeps
 * each row's disc and the box's discs too, so its kept rows show under their discs' lines (album-discs.js) at once.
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

  /** A disc's place among the box's discs, 1 up. @param {any} d */
  const isDisc = (d) => Number.isInteger(d) && d >= 1;
  /** An album's kept entry, read whole and checked, or null. @param {Id} id @returns {{ tracks: any[][], box?: any[][] } | null} */
  function entry(id) {
    const key = keyOf(id), s = store();
    if (!key || !s) return null;
    try {
      const v = JSON.parse(s.getItem(PREFIX + key) || "null");
      if (!v || !Array.isArray(v.tracks) || !v.tracks.length) return null;
      if (!v.tracks.every((/** @type {any} */ r) => Array.isArray(r) && typeof r[0] === "string" && typeof r[1] === "string" && (r.length < 3 || isDisc(r[2])))) return null;
      return v;
    } catch (e) { return null; } // a corrupt entry is read as none; the live answer keeps a good one over it
  }

  /**
   * An album's kept list, or null: a box set's rows with their discs (`disc`, its place among the box's, 1 up).
   * @param {Id} id
   * @returns {Array<{ title: string, subtitle: string, disc?: number }> | null}
   */
  function read(id) {
    const v = entry(id);
    return v ? v.tracks.map((r) => (r.length > 2 ? { title: r[0], subtitle: r[1], disc: r[2] } : { title: r[0], subtitle: r[1] })) : null;
  }

  /**
   * A box set's discs as its list was kept (Roon's number for each, and its title or null), or null for any other album.
   * @param {Id} id @returns {Array<{ n: number, title: string | null }> | null}
   */
  function box(id) {
    const v = entry(id);
    if (!v || !Array.isArray(v.box) || v.box.length < 2) return null;
    if (!v.box.every((r) => Array.isArray(r) && Number.isInteger(r[0]) && (r[1] === null || typeof r[1] === "string"))) return null;
    // Every row under one of them (a row with no disc reads undefined, which is at most nothing).
    if (!v.tracks.every((r) => r[2] <= /** @type {any[]} */ (v.box).length)) return null;
    return v.box.map((r) => ({ n: r[0], title: r[1] }));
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
   * @param {{ tracks?: Array<{ title?: string, subtitle?: string, disc?: number }>, box?: Array<{ n: number, title: string | null }> | null,
   *           partial?: boolean, library_moved?: boolean }} answer
   */
  function keep(id, answer) {
    const key = keyOf(id), s = store();
    if (!key || !s || !answer || answer.partial || answer.library_moved || offline()) return false;
    const tracks = Array.isArray(answer.tracks) ? answer.tracks : [];
    if (!tracks.length) return false;
    // A box set's own list: each row's disc, and the discs (a disc's page keeps its own rows, as they are).
    const discs = !id.disc && Array.isArray(answer.box) && answer.box.length > 1 ? answer.box : null;
    const boxed = !!discs && tracks.every((t) => t && isDisc(t.disc) && Number(t.disc) <= discs.length);
    const rows = tracks.map((t) => [String((t && t.title) || ""), String((t && t.subtitle) || "")].concat(boxed ? [Number(t.disc)] : []));
    const value = JSON.stringify(boxed && discs
      ? { tracks: rows, box: discs.map((d) => [Number(d.n), d.title ? String(d.title) : null]) }
      : { tracks: rows });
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

  W.RouenTrackCache = { read, box, keep, forget, ROOM, BUDGET, MAX_ONE };
})();
