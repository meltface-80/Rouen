// @ts-check
"use strict";
/*
 * album-record.js — one library album as Rouen keeps it (albums.js's RoonAlbum), made from what the server sent of it
 * on a page of an album query, and let go from the graph once made. Moved out of albums.js in 2.0.10-t38, unchanged, so
 * the library read and the live wall (live-albums.js, dev/design/native-remote.md §19.30) make and let go an album the
 * same way.
 */
const { formatOf, ownRefs, genresOf, tagsOf } = require("./album-facts");
const { field, plain } = require("./objects");
const { imageKeyOf } = require("./locations");
const { profileBool, profileBools } = require("./profile-data");
const { addedOf, nullDateText, releasedOf } = require("./album-dates");

/** A page's row for an album: its Data is the album (as locations.js reads it). */
const ALBUM_ROW = /(?:^|\.)VirtualQueryElement<(?:Sooloos\.Broker\.Api\.)?AlbumLite>$/;

/**
 * An album's ImportDate as the server sent it (recently-added.md §3.1, 2.0.6-t7), kept raw until its form is proven: a
 * long or an integer as its decimal digits (a long may not fit a Number), bytes as "hex:" and their hex, anything else
 * as JSON (bytes inside it as Buffer's own JSON, the review); null when it didn't come.
 * @param {any} a
 * @returns {string | null}
 */
function importOf(a) {
  const v = field(a, "ImportDate");
  if (v === undefined || v === null) return null;
  if (typeof v === "bigint" || typeof v === "number") return String(v);
  if (Buffer.isBuffer(v)) return "hex:" + v.toString("hex");
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? String(x) : Buffer.isBuffer(x) ? "hex:" + x.toString("hex") : x));
}

/**
 * An album's release dates (2.0.6-t15, album-dates.js): each of Roon's two as sent, or, for one an update didn't send,
 * as known; and the date they make. @param {any} a @param {any} known  the album as known on this connection, or null
 */
function datesOf(a, known) {
  const one = (/** @type {string} */ m, /** @type {string} */ k) =>
    (field(a, m) !== undefined ? nullDateText(field(a, m)) : (known && known[k]) || null);
  const originalRelease = one("OriginalReleaseDate", "originalRelease"), releaseDate = one("ReleaseDate", "releaseDate");
  return { originalRelease, releaseDate, released: releasedOf(originalRelease, releaseDate) };
}

/**
 * The album `id` as the server sent it on this page: whole, or, sent before on this connection and known (v1.9.28), as
 * known with the fields of any update sent since.
 * @param {import("./objects").ObjectGraph} graph @param {string} id  its object id
 * @param {import("./albums").RoonAlbum | null | undefined} known  as known on this connection
 * @param {Buffer} profileId  the profile whose hearts are `favorite`
 * @returns {import("./albums").RoonAlbum}
 */
function recordOf(graph, id, known, profileId) {
  const a = graph.get(BigInt(id));
  const favField = field(a, "IsFavorite");
  const has = (/** @type {string} */ k) => field(a, k) !== undefined;
  if (known && !has("AlbumId")) {
    // Not sent again (v1.9.28): as known on this connection, with the fields of any update sent
    // since. Never whole — an AlbumId never changes, so only the whole album carries it.
    const fav = favField === undefined ? known.favorite : profileBool(favField, profileId);
    const by = favField === undefined ? known.favBy : profileBools(favField);
    const cs = plain(field(a, "ContentSource"));
    return Object.assign({}, known, { favorite: fav === undefined ? null : fav, favBy: by === undefined ? null : by,
      title: has("Title") ? String(field(a, "Title")) : known.title,
      artist: has("PerformedBy") ? String(field(a, "PerformedBy")) : known.artist,
      contentSource: typeof cs === "number" ? cs : known.contentSource,
      imageKey: has("Image") ? imageKeyOf(graph, a) : known.imageKey,
      format: (has("AlbumFormat") && formatOf(graph, a)) || known.format || null,
      genres: has("GenreObjects") || has("Genres") ? genresOf(graph, a) : known.genres || null, tags: has("Tags") ? tagsOf(graph, a) : known.tags || null,
      // Hidden as known, unless an update named it (§19.6: a change made in Roon meanwhile may wait for the next connection).
      importDate: has("ImportDate") ? importOf(a) : known.importDate || null, hidden: has("IsHidden") ? field(a, "IsHidden") === true : !!known.hidden,
      added: has("ImportDate") ? addedOf(field(a, "ImportDate")) : known.added || null }, datesOf(a, known));
  }
  const cs = plain(field(a, "ContentSource"));
  const aid = field(a, "AlbumId");   // raw: an id may not fit a Number, so never plain()
  // Left out: not a favourite of anyone's — a sparse struct leaves its default out, as a Count of 0 is (v1.9.13).
  const fav = favField === undefined ? false : profileBool(favField, profileId);
  const by = favField === undefined ? {} : profileBools(favField);   // left out: no one's
  return { oid: id, title: String(field(a, "Title") || ""), artist: String(field(a, "PerformedBy") || ""),
    contentSource: typeof cs === "number" ? cs : null, imageKey: imageKeyOf(graph, a),
    albumId: typeof aid === "bigint" || typeof aid === "number" ? String(aid) : null,
    favorite: fav === undefined ? null : fav, favBy: by === undefined ? null : by, format: formatOf(graph, a), genres: genresOf(graph, a), tags: tagsOf(graph, a), importDate: importOf(a),
    added: addedOf(field(a, "ImportDate")), hidden: field(a, "IsHidden") === true, ...datesOf(a, null) };
}

/**
 * The album `id` and its row let go once read. Its Image is kept: one may be shared by several albums; so are its
 * genres (a few hundred GenreLites in all). Its AlbumFormat and every list it names go with it, once read (2.0.9: its
 * discs', performers' and tags' lists too, which filled the connection): an AlbumFormat the server shares is kept by
 * album-facts.js, not by the graph; the GenreLites and PerformerLites, shared, stay. Released, not only forgotten (2.0.9,
 * release.js): the server is told, as Roon's own client tells it. An album not held (its row alone) has nothing to let go.
 * @param {import("./objects").ObjectGraph} graph @param {string} id @param {bigint} row
 */
function letGo(graph, id, row) {
  const a = graph.get(BigInt(id));
  if (a) { for (const r of ownRefs(graph, a)) graph.release(r); graph.forget(BigInt(id)); }
  graph.forget(row);
}

module.exports = { ALBUM_ROW, recordOf, letGo, importOf, datesOf };
