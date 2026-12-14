// @ts-check
"use strict";
/*
 * playlist-rows.js — a Roon playlist's row as the server's own browse makes it (dev/design/native-remote.md §19.11,
 * 2.0.10-t12): Universe.cs MakePlaylistItemItem, which is MakeTrackItem of the item's Track with the album artist and
 * the picture included.
 *
 *   title     the Track's Title
 *   subtitle  the line album-page.js makes (§19.5: the credits of four types, a merge key once each), and then, as
 *             MakeTrackItem does with include_albumartist, the album's PerformedBy when the album is not Various
 *             Artists and a credit before it had the same merge key; the names made distinct, joined by ", "; none:
 *             "Various Artists"
 *   image     the Track's Album's Image, by the server's own key (objects.js imageKeyFrom; §18.2 serves it), or null
 *   track     the Track's object id, which names it on this connection alone (what PlayTrack sends)
 *
 * Pure: what the graph holds now. undefined while anything a row needs hasn't come.
 */
const { field, isRef, memberOf, imageKeyFrom } = require("./objects");
const { lineNamesOf, loadedOf } = require("./album-page");
const { mergeKey } = require("./merge-key");

/** @typedef {{ track: string, title: string, subtitle: string, image: string | null }} Row */

/**
 * The row of one PlaylistItem, or undefined while its Track, its credits' performers or its album haven't come.
 * @param {any} graph @param {any} item  the PlaylistItem object
 * @returns {Row | undefined}
 */
function rowOf(graph, item) {
  return trackRowOf(graph, item ? field(item, "Track") : undefined);
}

/**
 * A track's row, as MakeTrackItem makes it with the album artist and the picture, by the Track's (or TrackLite's)
 * reference: a playlist's item's, and a TIDAL or Qobuz list's (streaming-levels.js, §19.12); undefined while anything
 * it needs hasn't come.
 * @param {any} graph @param {any} ref
 * @returns {Row | undefined}
 */
function trackRowOf(graph, ref) {
  if (!isRef(ref)) return undefined;
  const t = loadedOf(graph, ref);
  if (!t) return undefined;
  const title = memberOf(t, "Title");
  if (typeof title !== "string") return undefined;
  const got = lineNamesOf(graph, t);
  if (got === undefined) return undefined;
  const album = loadedOf(graph, memberOf(t, "Album"));
  if (album === undefined) return undefined;
  const names = got.names.slice();
  if (album) {
    const by = memberOf(album, "PerformedBy");
    // MakeTrackItem: `!album.IsVariousArtists && !seen.Add(key)` — added only when a credit before had its key.
    if (memberOf(album, "IsVariousArtists") !== true && typeof by === "string" && got.seen.has(mergeKey(by))) names.push(by);
  }
  const line = [...new Set(names)].join(", ");
  const img = album ? memberOf(album, "Image") : null;
  if (isRef(img) && loadedOf(graph, img) === undefined) return undefined;   // its picture's object still to come
  return { track: String(ref.$ref), title, subtitle: line || "Various Artists", image: img ? imageKeyFrom(graph, img) : null };
}

module.exports = { rowOf, trackRowOf };
