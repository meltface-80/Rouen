// @ts-check
"use strict";
/*
 * queue-items.js — a queue's items as the server holds them, tied to the official API's rows (2.0.9-t13,
 * dev/design/queue-select.md §2.2). Read only.
 *
 * A TransportItem names its `TransportItemId` and its `Tracks`, a list of TransportTracks; each names its `Track`, a
 * TrackLite with its `Title` (§16.5 of native-remote.md). The page's rows come from the official API, each with its
 * `queue_item_id` and title, so tying a row to an item needs one of the two to agree: that is what this reads and says.
 */
const { field, memberOf, isRef } = require("./objects");
const { norm } = require("./playlist-artists");

/** How many places, from the one playing, are laid side by side. */
const WINDOW = 10;

/** A held number, or null. @param {any} v */
const num = (v) => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null);

/**
 * What a value names: a loaded object's fields, an inline struct, or null (a stub, or nothing held).
 * @param {any} graph @param {any} v @returns {Record<string, any> | null}
 */
function open(graph, v) {
  if (isRef(v)) {
    const o = graph.get(BigInt(v.$ref));
    return o && o.loaded ? o.fields : null;
  }
  return v && typeof v === "object" && !Array.isArray(v) && !Buffer.isBuffer(v) ? v : null;
}

/** A struct's or object's member by its short name. @param {Record<string, any> | null} f @param {string} name */
const member = (f, name) => (f ? memberOf(f, name) : undefined);

/** A list's entries, whether held inline or as a DataList object ($items). @param {any} graph @param {any} v */
function entries(graph, v) {
  if (Array.isArray(v)) return v;
  const f = open(graph, v);
  return f && Array.isArray(f.$items) ? f.$items : [];
}

/**
 * One item, as held: its object id, its TransportItemId, its first track's title (null when not come), and whether an
 * object on the way to the title is still a stub, so its push may yet bring it (`waiting`); an item whose objects are all
 * held and carry no title is not waited for.
 * @param {any} graph @param {string | null} oid
 * @returns {{ oid: string | null, itemId: number | null, title: string | null, waiting: boolean }}
 */
function itemOf(graph, oid) {
  if (!oid) return { oid, itemId: null, title: null, waiting: false };
  const o = graph.get(BigInt(oid));
  if (!o || !o.loaded) return { oid, itemId: null, title: null, waiting: true };
  const stub = (/** @type {any} */ v) => isRef(v) && !open(graph, v);
  const itemId = num(field(o, "TransportItemId"));
  const tracks = field(o, "Tracks");
  const first = entries(graph, tracks)[0];
  const trackRef = member(open(graph, first), "Track");
  const title = member(open(graph, trackRef), "Title");
  const held = typeof title === "string" && title ? title : null;
  return { oid, itemId, title: held, waiting: held === null && (stub(tracks) || stub(first) || stub(trackRef)) };
}

/**
 * The official rows and the server's items, place by place from the one playing, and whether they agree.
 * @param {Array<{ queue_item_id: any, title: string }>} official  the official API's queue, the one playing first
 * @param {Array<{ oid: string | null, itemId: number | null, title: string | null }>} native  the server's, from the one playing
 */
function compare(official, native) {
  const n = Math.min(WINDOW, Math.max(official.length, native.length));
  const rows = [];
  for (let k = 0; k < n; k++) {
    const a = official[k] || null, b = native[k] || null;
    rows.push({ place: k,
      official: a && { id: a.queue_item_id, title: a.title },
      native: b && { item: b.oid, id: b.itemId, title: b.title },
      sameId: !!(a && b && b.itemId !== null && Number(a.queue_item_id) === b.itemId),
      sameTitle: !!(a && b && b.title !== null && a.title && norm(a.title) === norm(b.title)) });
  }
  // A pair that disagrees with both sides held is "different", whatever else is missing; a row whose official title is
  // empty says nothing of titles and is left out of theirs.
  const both = rows.filter((r) => r.official && r.native);
  const ids = !both.length ? "nothing to compare"
    : both.some((r) => r.native && r.native.id !== null && !r.sameId) ? "different"
      : both.some((r) => r.native && r.native.id === null) ? "not held: an item came without its TransportItemId"
        : "the same: TransportItemId is the official queue_item_id";
  const named = both.filter((r) => r.official && r.official.title);
  const titles = !named.length ? "nothing to compare"
    : named.some((r) => r.native && r.native.title !== null && !r.sameTitle) ? "different"
      : named.some((r) => r.native && r.native.title === null) ? "not come: an item's title wasn't held in time"
        : "the same";
  return { rows, ids, titles };
}

module.exports = { itemOf, compare, WINDOW };
