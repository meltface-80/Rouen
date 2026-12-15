// @ts-check
"use strict";
/*
 * queue-rows.js — a queue's items said as the official API says them (dev/design/native-remote.md §19.7, 2.0.10-t8):
 * TransportService_3.MakeQueueItem (Roon.Broker.RoonApi, the decompiled Roon Server 2.75 b1727) builds the official
 * queue item from these very objects; here each member is turned the same way.
 *
 *   queue_item_id  the TransportItem's TransportItemId
 *   length         the sum of its tracks' LengthSeconds
 *   image_key      its first track's album's Image
 *   lines          the first track's Title, or its Performance's Work's Title when the item holds more than one track;
 *                  the first track's credits of type MainPerformer, Conductor and Ensemble (and Composer when the
 *                  album's genres name Jazz, Classical or "vocal"), each name once, joined " / "; the album's Title
 *
 * Pure: the graph in, plain values out. Nothing is asked of the server. A library album, which the server never sends
 * again on the connection its library was read on, is said as that read kept it (zone-feed.js albumOf, 2.0.10-t28).
 */
const { field, memberOf, isRef, imageKeyFrom } = require("./objects");
const { objOf, itemsOf, albumOf, performerName, ellipsize, CREDIT } = require("./zone-feed");

/** A number as sent, or null. @param {any} v */
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "bigint" ? Number(v) : null);

/**
 * @typedef {{ queue_item_id: number, length: number, image_key?: string,
 *   one_line: { line1: string }, two_line: { line1: string, line2: string },
 *   three_line: { line1: string, line2: string, line3: string } }} QueueItem
 */

/**
 * One item of the queue, as MakeQueueItem says it; or why it can't be said: `final` when no push can mend it (a member
 * the server sent without), else an object it names not pushed yet, which may still come.
 * @param {any} graph @param {string | null} oid the TransportItem's object id
 * @param {Map<string, any> | null} [known] the library's albums kept for this connection (zone-feed.js albumOf)
 * @returns {{ whole: true, item: QueueItem } | { whole: false, why: string, final: boolean }}
 */
function queueItemOf(graph, oid, known) {
  /** @param {string} why @param {boolean} final */
  const no = (why, final) => ({ whole: /** @type {false} */ (false), why, final });
  /** Named by reference and not held: its push may yet come. @param {any} v */
  const pending = (v) => isRef(v) && !objOf(graph, v);
  if (!oid) return no("an item not sent by reference", true);
  const item = objOf(graph, { $ref: BigInt(oid) });
  if (!item) return no("an item named, never pushed", false);
  const id = num(field(item, "TransportItemId"));
  if (id === null) return no("an item came without its TransportItemId", true);
  const list = itemsOf(graph, item, "Tracks");
  if (list === null) return no("an item's tracks couldn't be read whole", false);
  if (!list.length) return no("an item came without tracks", true);
  const held = list.map((t) => objOf(graph, t));
  if (held.some((tt, k) => (tt ? pending(field(tt, "Track")) : pending(list[k])))) return no("an item's track named, never pushed", false);
  const tracks = held.map((tt) => (tt ? objOf(graph, field(tt, "Track")) : null));
  if (tracks.some((t) => !t)) return no("an item's track came without its track", true);
  const track = /** @type {any} */ (tracks[0]);
  const album = albumOf(graph, track, known);
  if (album.pending) return no("a track's album named, never pushed", false);
  const albumTitle = album.title;
  if (typeof albumTitle !== "string") return no("a track came without its album's title", true);
  /** @type {any} */
  let title = field(track, "Title");
  if (tracks.length > 1) {
    if (pending(field(track, "Performance"))) return no("a work named, never pushed", false);
    const perf = objOf(graph, field(track, "Performance"));
    if (perf && pending(field(perf, "Work"))) return no("a work named, never pushed", false);
    const work = perf ? objOf(graph, field(perf, "Work")) : null;
    title = work ? field(work, "Title") : undefined;
  }
  if (typeof title !== "string") return no(tracks.length > 1 ? "a work came without its title" : "a track came without its title", true);
  const credits = itemsOf(graph, track, "Credits");
  if (credits === null) return no("a track's credits couldn't be read whole", false);
  const genreList = album.genres;
  if (genreList === null) return no("an album's genres couldn't be read whole", false);
  const withComposers = genreList.some((g) => g === "Jazz" || g === "Classical" || g === "vocal");
  /** @type {string[]} */
  const names = [];
  let missing = false;
  const add = (/** @type {any} */ c, /** @type {number[]} */ types) => {
    if (!c || typeof c !== "object" || isRef(c)) return;
    if (!types.includes(num(memberOf(c, "Type")) ?? 0)) return;
    const n = performerName(graph, memberOf(c, "Performer"));
    if (n === undefined) missing = true;
    else if (n && !names.includes(n)) names.push(n);
  };
  for (const c of credits) add(c, [CREDIT.MAIN, CREDIT.CONDUCTOR, CREDIT.ENSEMBLE]);
  if (withComposers) for (const c of credits) add(c, [CREDIT.COMPOSER]);
  if (missing) return no("a performer a track credits named, never pushed", false);
  const imageRef = album.imageRef;
  if (pending(imageRef)) return no("an album's image named, never pushed", false);
  const artists = names.join(" / ");
  // LengthSeconds left out is its default, 0 (a sparse struct).
  const length = tracks.reduce((sum, t) => sum + (num(field(t, "LengthSeconds")) ?? 0), 0);
  const line1 = /** @type {string} */ (ellipsize(title)), line2 = /** @type {string} */ (ellipsize(artists));
  /** @type {QueueItem} */
  const out = { queue_item_id: id, length,
    one_line: { line1: /** @type {string} */ (ellipsize(title + " - " + artists)) },
    two_line: { line1, line2 },
    three_line: { line1, line2, line3: /** @type {string} */ (ellipsize(albumTitle)) } };
  const image = album.imageKey !== undefined ? album.imageKey : imageKeyFrom(graph, imageRef);
  if (image) out.image_key = image;
  return { whole: true, item: out };
}

module.exports = { queueItemOf };
