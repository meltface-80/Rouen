// @ts-check
"use strict";
/*
 * playlist-items.js — one page of a playlist's items over your server's connection (v1.9.51, moved out of the
 * smart-playlist probe to be shared with smart.js; dev/design/native-remote.md §12.1–12.3).
 *
 *   Playlist::VirtualItemsQuery (UiLanguage "en", a page size of 100) → its Count → the page retained → each
 *   item named by its Track's title, album and artist, as the items or their rows arrive (a track sent before
 *   on this connection comes by reference, and is named from the graph) → the page released and the query
 *   disposed, once each, whatever happens.
 *
 * What a page brings stays in the graph (some 3,800 objects for 100 tracks on the owner's server, §12.2).
 */
const { field, isRef, waitFor } = require("./objects");
const { SIG, pageArg, openPlaylistItems } = require("./methods");
const { readCount } = require("./locations");
const { plainCredit } = require("./find");

const PAGE = 100;
/** Objects of room a page read leaves on the connection (playlist-edit.js's, and first-places.js's read-backs). */
const PAGE_ROOM = 70000;
const ITEM = /(?:^|\.)PlaylistItem$/;
const ITEM_ROW = /(?:^|\.)VirtualQueryElement<(?:Sooloos\.Broker\.Api\.)?PlaylistItem>$/;

/**
 * @typedef {{ title: string, album: string | null, artist: string | null } | { arrived: false }} Item
 * ids: each item's object id on this connection, beside items, one for one: what names an item to Playlists::MoveItems
 * and RemoveItems (2.0.4-t13, playlist-edit.md §4.2; it outlives the page's release, §3.1). Kept apart from items,
 * which reach the page (smart.js), where an id of one connection means nothing.
 * rows: with o.rowOf (2.0.10-t12, native-remote.md §19.11: playlist-rows.js's, passed in, as it reaches album-page.js and so
 * back here), each item's row as the server's browse makes it, null where it hadn't come; complete only when every row had.
 * @typedef {{ count: number | null, countSent: boolean, complete: boolean, arrived: number, items: Item[], ids: string[], pushed: Record<string, number>,
 *             rows?: Array<import("./playlist-rows").Row | null> }
 *           | { error: string, count?: number | null, query?: boolean }} Page
 */

/**
 * One page of a playlist's items, by the caller in its turn on the session.
 * @param {any} s  the session
 * @param {{ pid: Buffer, known: Map<string, import("./albums").RoonAlbum> | null, timeoutMs: number, page: number, want: number,
 *           rowOf?: (graph: any, item: any) => (import("./playlist-rows").Row | undefined) }} o
 *   pid: the profile's id; known: the library's albums as sent on this session, by object id; want: how many to name;
 *   rowOf: each item's row too, waited for as its title is
 * @param {bigint} playlistOid
 * @returns {Promise<Page>}
 */
async function readItemsPage(s, o, playlistOid) {
  const { g, graph } = s;
  const rowOf = o.rowOf;
  const qid = await openPlaylistItems(g, playlistOid, o.pid, PAGE);
  let held = false;
  try {
    const c = await readCount(graph, qid, o.timeoutMs);
    if ("error" in c) return { query: true, error: "Its items query " + c.error + "." };
    // No Count within the grace: said, and the page asked for all the same (not taken for an empty list).
    const inferred = !!(/** @type {any} */ (c).inferred);
    /** The page's items, in the order they came, and what else it pushed, by type. */
    const order = /** @type {string[]} */ ([]);
    const pushed = /** @type {Record<string, number>} */ ({});
    const before = graph.onObject;
    graph.onObject = (/** @type {any} */ x) => {
      const t = x.typeName.replace(/^Sooloos\.Broker\.Api\./, "");
      pushed[t] = (pushed[t] || 0) + 1;
      const id = ITEM.test(x.typeName) ? x.oid.toString() : ITEM_ROW.test(x.typeName) && isRef(field(x, "Data")) ? field(x, "Data").$ref.toString() : null;
      if (id && !order.includes(id)) order.push(id);
      before(x);
    };
    /** An item's track, once it and its title have arrived. @param {string} id */
    const trackOf = (id) => { const t = field(graph.get(BigInt(id)), "Track"); const x = isRef(t) ? graph.get(t.$ref) : null; return x && field(x, "Title") !== undefined ? x : null; };
    try {
      const onPage = inferred ? 1 : Math.max(0, Math.min(c.count - o.page * PAGE, PAGE));
      const want = Math.min(onPage, o.want);
      let complete = true;
      if (onPage > 0) {
        const r = await g.call(qid, SIG.playlistItemsRetainPage, pageArg(o.page));
        if (!r.success) return { count: inferred ? null : c.count, error: `Your server refused the playlist's page ("${r.status}").` };
        held = true;
        /** Every wanted item's track (and with o.rows its row) come. */
        const come = () => order.length >= want && order.slice(0, want).every((id) => trackOf(id) && (!rowOf || rowOf(graph, graph.get(BigInt(id))) !== undefined));
        complete = !!(await waitFor(o.timeoutMs, () => (come() ? true : undefined)));
      }
      const items = order.slice(0, o.want).map((id) => {
        const t = trackOf(id);
        if (!t) return /** @type {Item} */ ({ arrived: false });
        const al = field(t, "Album");
        const alObj = isRef(al) ? graph.get(al.$ref) : null;
        const k = isRef(al) && o.known ? o.known.get(al.$ref.toString()) : undefined;
        const by = field(t, "PerformedBy") ?? (alObj ? field(alObj, "PerformedBy") : undefined);
        return { title: String(field(t, "Title")), album: (alObj && field(alObj, "Title")) || (k && k.title) || null,
          artist: typeof by === "string" ? plainCredit(by) : (k && k.artist) || null };
      });
      const rows = rowOf ? order.slice(0, o.want).map((id) => rowOf(graph, graph.get(BigInt(id))) || null) : undefined;
      return Object.assign({ count: inferred ? null : c.count, countSent: !inferred, complete, arrived: order.length, items, ids: order.slice(0, o.want), pushed },
        rows ? { rows } : {});
    } finally {
      graph.onObject = before;
    }
  } finally {
    if (held) g.callNoReply(qid, SIG.playlistItemsReleasePage, pageArg(o.page));
    g.callNoReply(qid, SIG.playlistItemsDispose, Buffer.alloc(0));
  }
}

module.exports = { readItemsPage, PAGE, PAGE_ROOM };
