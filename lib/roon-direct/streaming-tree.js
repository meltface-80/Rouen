// @ts-check
"use strict";
/*
 * streaming-tree.js — TIDAL's and Qobuz's levels as your server's own browse lays them out (Universe.cs LoadTidal…,
 * LoadQobuz…, the decompiled Roon.Broker, 2026-12-14; dev/design/native-remote.md §19.12, 2.0.10-t13): each service's
 * menus, their titles in their order, and under each a menu again or a list the server reads by one call.
 *
 *   menu   { title, kids }                         a level of fixed lists, each opened as a list
 *   list   { title, call, kind, count, genres? }   a level of the call's answer, `count` asked for from 0 (the browse's
 *                                                  own: 50, or 4,700 for the favourites); genres: Qobuz's editorial
 *                                                  reads, sent with no genre, as the browse sends them
 *
 * kind: what each item of a list is (album, playlist, track, artist, mood, genre), so its row is made as the browse's
 * MakeAlbumItem, MakePlaylistItem, MakeTrackItem, MakeTidalArtistItem / MakeQobuzArtistItem, or a mood's or a genre's
 * item makes it. An album of a list opens as its page from the server (streaming-album.js, §19.13, 2.0.10-t14), an
 * artist as its page (streaming-artist.js, §19.14, 2.0.10-t15), a playlist as its page (streaming-playlist.js, §19.15,
 * 2.0.10-t16); a mood's or a genre's level (whose reads take it), the official way.
 */

/**
 * @typedef {"album" | "playlist" | "track" | "artist" | "mood" | "genre"} Kind
 * @typedef {{ title: string, kids: Node[] } | { title: string, call: string, kind: Kind, count: number, genres?: boolean }} Node
 */

/** @param {string} title @param {Node[]} kids @returns {Node} */
const menu = (title, kids) => ({ title, kids });
/** @param {string} title @param {string} call @param {Kind} kind @param {number} [count] @returns {Node} */
const list = (title, call, kind, count = 50) => ({ title, call, kind, count });
/** Qobuz's editorial lists, asked for with no genre. @param {string} title @param {string} call @param {Kind} kind @returns {Node} */
const qlist = (title, call, kind) => ({ title, call, kind, count: 50, genres: true });
const FAVORITES = 4700;

/** @type {Record<"tidal" | "qobuz", Node>} */
const TREE = Object.freeze({
  tidal: menu("TIDAL", [
    menu("What's New", [
      menu("Albums", [list("New", "newAlbums", "album"), list("Recommended", "recommendedAlbums", "album"),
        list("Top 20", "topAlbums", "album"), list("Masters", "mastersAlbums", "album")]),
      menu("Playlists", [list("New", "newPlaylists", "playlist"), list("Recommended", "recommendedPlaylists", "playlist"),
        list("Exclusive", "exclusivePlaylists", "playlist")]),
      menu("Tracks", [list("New", "newTracks", "track"), list("Recommended", "recommendedTracks", "track"),
        list("Top20", "topTracks", "track")]),
    ]),
    menu("TIDAL Rising", [list("Albums", "risingAlbums", "album"), list("Tracks", "risingTracks", "track")]),
    list("Playlists", "moods", "mood"),
    list("Genres", "genres", "genre"),
    menu("Your Favorites", [list("Artists", "favoriteArtists", "artist", FAVORITES), list("Albums", "favoriteAlbums", "album", FAVORITES),
      list("Tracks", "favoriteTracks", "track", FAVORITES)]),
  ]),
  qobuz: menu("Qobuz", [
    menu("New Releases", [qlist("Qobuz grand selection", "newAlbums", "album"), qlist("Still Trending", "stillTrendingAlbums", "album"),
      qlist("Press Awards", "pressAwardsAlbums", "album"), qlist("Top albums on Qobuz", "topAlbums", "album")]),
    menu("Playlists", [qlist("New Releases", "newPlaylists", "playlist"), qlist("Focus", "focusPlaylists", "playlist"),
      qlist("Listening With", "listeningWithPlaylists", "playlist"), qlist("Label Stories", "labelStoriesPlaylists", "playlist"),
      qlist("Moods", "moodPlaylists", "playlist"), qlist("Events and Media", "eventPlaylists", "playlist")]),
    menu("Taste of Qobuz", [qlist("Ideal Discography", "idealDiscographyAlbums", "album"), qlist("Qobuzzissimes", "qobuzissimesAlbums", "album")]),
    menu("My Qobuz", [list("My Playlists", "myPlaylists", "playlist"), list("Favorite Artists", "favoriteArtists", "artist", FAVORITES),
      list("Favorite Albums", "favoriteAlbums", "album", FAVORITES), list("Favorite Tracks", "favoriteTracks", "track", FAVORITES)]),
  ]),
});

/** A title as the official walk compares it. @param {string} t */
const same = (t) => String(t || "").trim().toLowerCase();

/**
 * The node a path of [title, position] steps names, each step the menu's kid of that title (no menu holds two of one
 * title, so the position, which streaming.js's walk tries first, names the same one); or null when a step names no
 * menu's kid (an item of a list, which is the official way's).
 * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
 * @returns {Node | null}
 */
function nodeAt(service, path) {
  /** @type {Node} */
  let at = TREE[service];
  for (const [title] of path) {
    if (!("kids" in at)) return null;
    const hit = at.kids.find((k) => same(k.title) === same(title));
    if (!hit) return null;
    at = hit;
  }
  return at;
}

module.exports = { TREE, nodeAt, FAVORITES };
