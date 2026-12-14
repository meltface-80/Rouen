// @ts-check
/*
 * album-filter.js — the wall's filter (a genre, tag, label or decade) as the server is asked it, and the list a tile's
 * offset is a place in. Moved out of public/app.js (2.0.10-t10, with `wallListOf`, dev/design/native-remote.md §19.9).
 *
 *   RouenAlbumFilter.filterQSOf(f)        "&filter_type=…&filter_value=…[&filter_parent=…]", or "" for none
 *   RouenAlbumFilter.offsetListOf(f)      the list an offset from a wall drawn under `f` is a place in: Roon's own list
 *                                         for a genre, tag or label; null (the whole library) for a decade, which has
 *                                         none, so the server places its offsets in the whole library too
 *   RouenAlbumFilter.wallListOf(f, ans)   the same for one /api/random-albums answer: null when it says its offsets are
 *                                         the whole library's (`whole`: a draw from the album index — the server's own
 *                                         genres and tags, 2.0.10-t10), so its tiles open and play with no filter
 *   RouenAlbumFilter.pickWeightedSub(xs)  one of [{ title, count }] at random, each as likely as its count (Home's
 *                                         Pop and Rock/Metal buttons)
 *
 * Loaded before app.js, which reads it as it starts.
 *
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 */

const RouenAlbumFilter = (() => {
  "use strict";

  /** @typedef {{ type: string, value: string, parent?: string } | null} Filter */

  /** @param {Filter} f */
  function filterQSOf(f) {
    if (!f) return "";
    return "&filter_type=" + encodeURIComponent(f.type) +
           "&filter_value=" + encodeURIComponent(f.value) +
           (f.parent ? "&filter_parent=" + encodeURIComponent(f.parent) : "");
  }

  /** @param {Filter} f @returns {Filter} */
  function offsetListOf(f) { return f && f.type !== "decade" ? f : null; }

  /** @param {Filter} f @param {any} answer @returns {Filter} */
  function wallListOf(f, answer) { return answer && answer.whole === true ? null : offsetListOf(f); }

  /** @param {Array<{ title: string, count?: number }>} items @param {() => number} [rand] */
  function pickWeightedSub(items, rand) {
    const r0 = (rand || Math.random)();
    let total = 0;
    for (const it of items) total += Math.max(1, it.count || 1);
    let r = r0 * total;
    for (const it of items) { r -= Math.max(1, it.count || 1); if (r <= 0) return it; }
    return items[items.length - 1];
  }

  return { filterQSOf, offsetListOf, wallListOf, pickWeightedSub };
})();

// Node (the test suite) rather than the browser, as random-draw.js.
if (typeof module !== "undefined" && module.exports) module.exports = RouenAlbumFilter;
else /** @type {any} */ (window).RouenAlbumFilter = RouenAlbumFilter;
