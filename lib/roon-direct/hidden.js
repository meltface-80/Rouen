// @ts-check
"use strict";
/*
 * hidden.js — hidden albums shown (dev/design/native-remote.md §19.6, 2.0.10-t6). The library read asks for hidden
 * albums too, as Roon's "Show hidden" does, so a duplicate (a Qobuz copy of a local album, say) is listed beside the
 * album it duplicates, under the same title and artist. Where Rouen finds the library's album from a title and an
 * artist (a heart, Listen Later, a playlist add, credits, review, versions, track lengths, a release date, a source),
 * the visible copy is the one meant, as before hidden albums were read; a hidden one only when no visible album has
 * that name. Pure.
 */

/** Whether a library album (albums.js's RoonAlbum) is hidden in Roon: only when the server said so. @param {any} a */
const isHidden = (a) => !!a && a.hidden === true;

/**
 * Of the albums found by one title and artist, the visible ones; all of them when none is.
 * @template T @param {T[]} hits @param {(a: T) => boolean} [hiddenOf]
 * @returns {T[]}
 */
function preferVisible(hits, hiddenOf = isHidden) {
  const shown = hits.filter((a) => !hiddenOf(a));
  return shown.length ? shown : hits;
}

/**
 * The albums a lookup by title and artist reads: every visible one, in order, then each hidden one whose key no visible
 * album has (a key of null is nobody's, so its hidden albums stay).
 * @template T @param {T[]} list @param {(a: T) => string | null} keyOf @param {(a: T) => boolean} [hiddenOf]
 * @returns {T[]}
 */
function visibleFirst(list, keyOf, hiddenOf = isHidden) {
  /** @type {Set<string>} */
  const shown = new Set();
  const hidden = [];
  const out = [];
  for (const a of list) {
    if (hiddenOf(a)) { hidden.push(a); continue; }
    out.push(a);
    const k = keyOf(a);
    if (k) shown.add(k);   // "" is no key, as namedAlbums has it
  }
  // A key of null is never in shown, so its hidden albums stay.
  for (const a of hidden) { const k = keyOf(a); if (!shown.has(k)) out.push(a); }
  return out;
}

/**
 * The library's albums of one title and artist, as a heart, Listen Later or a playlist's add finds them: the same
 * strings, else the same key (none for a key of null or ""); of those, the visible ones when any is.
 * @template {{ title: string, artist: string }} T
 * @param {T[]} list @param {string} title @param {string} artist @param {(title: string, artist: string) => string | null} keyOf
 * @returns {T[]}
 */
function namedAlbums(list, title, artist, keyOf) {
  let hits = list.filter((a) => a.title === title && a.artist === artist);
  if (!hits.length) {
    const k = keyOf(title, artist);
    if (k) hits = list.filter((a) => keyOf(a.title, a.artist) === k);
  }
  return preferVisible(hits);
}

module.exports = { isHidden, preferVisible, visibleFirst, namedAlbums };
