// @ts-check
"use strict";
/*
 * live-albums.js — the Library wall and Home's Library row from the server's own album query while Rouen's list of it is
 * not read yet (dev/design/native-remote.md §19.30, 2.0.10-t38), as Roon's own remote shows its albums: in Roon's order,
 * the pages that hold the range asked, in the connection's turn. Each album is made as the library read makes it
 * (album-record.js) and kept for the connection (kept.js) before its page lets it go: the server sends an album's
 * details once a connection, so the read, given what was kept, takes it from there.
 *
 * A tile's offset is a live one, from LIVE_BASE up: one per album by its AlbumId, for as long as the process runs. A live
 * offset is that album wherever it is asked for (the album page and its plays, lib/album-play.js recordAt): on the list
 * once it is read, else as kept for this connection.
 */
const { SIG, openAlbumQueryOrdered } = require("./methods");
const { pageThrough } = require("./paging");
const { readCount } = require("./locations");
const { profileFor } = require("./session");
const { field, plain, isRef } = require("./objects");
const { sentWhole } = require("./albums");
const { ALBUM_ROW, recordOf, letGo } = require("./album-record");
const { ORDERING } = require("./focus-map");
const { MEDIA } = require("./albumsource");
const { noRoom } = require("./find");
const { TURN_WAIT_MS } = require("./play");
const { isHidden, preferVisible } = require("./hidden");

/** Where live offsets start: past any place in Rouen's list (library.js PAST_END plus a library's size). */
const LIVE_BASE = 1000000000;
/** How many albums' live offsets are remembered, the oldest let go first. */
const IDS_KEPT = 50000;
/** A run's live numbers: SPAN of them from run × SPAN, a run being one of RUNS (the second Rouen began, wrapped). */
const SPAN = 1000000;
const RUNS = 1000000;
/** A page of the query, as the library read asks. */
const PAGE = 100;
/** How long the ranges read are kept, per connection, order and direction. */
const KEEP_MS = 60000;
/** Rouen's sorts Roon's query has (§19.30's table); Random draws afresh for each query, so pages of two would not join. */
const ORDERS = Object.freeze({ album: ORDERING.album, artist: ORDERING.artist, year: ORDERING.year, added: ORDERING.added });
/** What a wall's request may carry and still be the whole library in an order. */
const PLAIN = new Set(["sort", "dir", "seed", "offset", "count"]);
const NOT_SENT = "That album hasn't been sent on this connection to your server yet; open the Library again.";

/**
 * The order a wall's request asks of Roon's query, or null when the query can't serve it: a sort it has no order for, a
 * Focus filter, a played filter or a letter jump.
 * @param {Record<string, any>} q
 * @returns {{ ordering: number, direction: number, key: string } | null}
 */
function orderOf(q) {
  const sort = String(q.sort || "album");
  if (!Object.prototype.hasOwnProperty.call(ORDERS, sort)) return null;
  for (const [k, v] of Object.entries(q)) {
    if (PLAIN.has(k) || (k === "played" && v === "any") || (k === "prefix" && !v)) continue;
    return null;
  }
  const desc = String(q.dir || "asc") === "desc";
  return { ordering: /** @type {Record<string, number>} */ (ORDERS)[sort], direction: desc ? 2 : 1, key: sort + (desc ? "|desc" : "|asc") };
}

/** @param {number} offset */
const isLive = (offset) => Number.isFinite(offset) && offset >= LIVE_BASE;

/**
 * @typedef {import("./albums").RoonAlbum} RoonAlbum
 * @typedef {Awaited<ReturnType<typeof readCount>>} Counted
 * @typedef {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>,
 *             kept: { on(s: any): Map<string, RoonAlbum> | null, keep(s: any, list: RoonAlbum[]): void },
 *             profile: () => string | null, off?: () => string | null, log?: (line: string) => void, waitMs?: number,
 *             timeoutMs?: number, keepMs?: number, now?: () => number }} Deps
 *   inTurn: the connection's turns (turns.js); kept: what the server has sent each connection (kept.js); profile: the
 *   household's Roon profile, whose hearts the read's records carry (profiles.md §13.2); off: why nothing may be sent
 *   (native mode off, or checking the server after an update: services.js playlistOff), the rule its tiles' pages and
 *   plays go by
 */

/** @param {Deps} d */
function createLiveAlbums(d) {
  const log = d.log || (() => {});
  const now = d.now || Date.now;
  const keepMs = d.keepMs ?? KEEP_MS;
  const timeoutMs = d.timeoutMs ?? 10000;
  /** Each album's live number by its key (its AlbumId; else its title, artist and whether hidden), and what it was. */
  const numbers = new Map();
  /** @type {Map<number, { key: string, albumId: string | null, title: string, artist: string, hidden: boolean }>} */
  const byNumber = new Map();
  // This run's numbers start at a place of their own (the second it began, of RUNS), so a tile drawn before a restart
  // never names an album this run numbered the same; the title and artist it carries are checked as well (albumAt). One
  // number an album, so a run numbers no more albums than the library holds: far fewer than SPAN.
  const run = Math.floor(now() / 1000) % RUNS;
  let next = 0;
  /** The ranges read: per order and direction, the albums by their place, for the connection `cacheOn`. */
  /** @type {Map<string, { at: number, total: number, rows: Array<RoonAlbum | undefined> }>} */
  let cache = new Map();
  /** @type {any} */
  let cacheOn = null;

  /** @param {RoonAlbum} a */
  function numberOf(a) {
    const key = a.albumId ? "id:" + a.albumId : "as:" + a.title + "\u0000" + a.artist + (a.hidden ? "\u0000hidden" : "");
    let n = numbers.get(key);
    if (n === undefined) {
      n = run * SPAN + next++;
      numbers.set(key, n);
      while (byNumber.size >= IDS_KEPT) {
        const [oldest, was] = /** @type {[number, { key: string }]} */ (byNumber.entries().next().value);
        byNumber.delete(oldest);
        numbers.delete(was.key);
      }
    }
    byNumber.set(n, { key, albumId: a.albumId, title: a.title, artist: a.artist, hidden: !!a.hidden });
    return n;
  }

  /**
   * A step on the connection in its turn, waiting at most as long as a play does (4 s) for the turn to come.
   * @template T @param {() => Promise<T>} fn @returns {Promise<T | { why: string }>}
   */
  function inTurnSoon(fn) {
    let gaveUp = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @type {Promise<{ why: string }>} */
    const late = new Promise((resolve) => {
      timer = setTimeout(() => { gaveUp = true; resolve({ why: "your server was busy for longer than a page waits" }); }, d.waitMs ?? TURN_WAIT_MS);
    });
    const run = /** @type {() => Promise<T | { why: string }>} */ (() => {
      if (timer) clearTimeout(timer);
      return gaveUp ? Promise.resolve({ why: "given up on" }) : fn();
    });
    // Its timer goes however the turn ends, a throw included.
    return Promise.race([late, d.inTurn(run)]).finally(() => { if (timer) clearTimeout(timer); });
  }

  /**
   * The range read on the connection `s`: the query opened in the order asked and counted in one turn (waited for as a
   * play waits), each page that holds [offset, offset + count) read and released in a turn of its own, as the library
   * read's (§19.29), and the query disposed as it ends, in no turn, as the read's is.
   * @param {any} s @param {{ ordering: number, direction: number }} ord @param {number} offset @param {number} count
   * @returns {Promise<{ total: number, start: number, albums: RoonAlbum[] } | { why: string }>}
   */
  async function readRange(s, ord, offset, count) {
    const { g, graph, root } = s;
    const lifetime = { pagesRetained: 0, pagesReleased: 0, queriesOpened: 0, queriesDisposed: 0, unsent: 0 };
    if (!root || !root.library || !root.profileId) return { why: "your server's library isn't known on this connection" };
    const profileId = /** @type {Buffer} */ (profileFor({ profiles: root.profiles || [], profileId: root.profileId }, d.profile()));
    /** @type {bigint | null} */
    let q = null;
    try {
      const opened = await inTurnSoon(/** @type {() => Promise<{ why: string } | { id: bigint, c: Counted }>} */ (async () => {
        if (g.uncertain()) return { why: "the connection to your server is being checked" };
        const full = noRoom(s);
        if (full) return { why: full };
        const id = await openAlbumQueryOrdered(g, root.library.oid, profileId, ord.ordering, ord.direction, PAGE, true);
        q = id;
        lifetime.queriesOpened++;
        return { id, c: await readCount(graph, id, timeoutMs) };
      }));
      if ("why" in opened) return opened;
      const qid = opened.id, c = opened.c;
      if ("error" in c) return { why: `the album list's ${c.error}` };
      const held = Number(plain(field(root.library, "AlbumCount")) || 0);
      if (c.inferred && held > 0) return { why: `the album list's count never arrived, though the library holds ${held} albums` };
      const total = c.count;
      if (offset >= total) return { total, start: offset, albums: [] };
      const from = Math.floor(offset / PAGE);
      const pages = Math.ceil(Math.min(total, offset + count) / PAGE) - from;
      /** Each album's row on the page held, in the order the rows came. @type {Map<string, bigint>} */
      const rowOf = new Map();
      /** @type {RoonAlbum[]} */
      const albums = [];
      const made = new Set();
      let whole = true;
      const arrived = (/** @type {string} */ id) => sentWhole(graph.get(BigInt(id))) || !!(d.kept.on(s) || new Map()).has(id);
      const paged = await pageThrough(g, graph, qid, total, {
        pageSize: PAGE, timeoutMs, lifetime, retain: SIG.albumRetainPage, release: SIG.albumReleasePage,
        stopWhenShort: true, rows: true, from, maxPages: pages, ready: arrived, turn: d.inTurn,
        // Between its pages a call may have gone unanswered, the graph filled, or native mode gone off: no page after.
        cut: () => (g.uncertain() ? `a call went unanswered between its pages (${g.uncertain()})`
          : graph.overflowed ? "what your server sent on this connection filled Rouen's copy of it" : d.off ? d.off() : null),
        take: (obj) => {
          if (!ALBUM_ROW.test(obj.typeName)) return null;
          const v = field(obj, "Data");
          if (!isRef(v)) return null;
          rowOf.set(v.$ref.toString(), obj.oid);
          return v.$ref.toString();
        },
        afterPage: (_page, pageWhole) => {
          if (!pageWhole) whole = false;
          /** @type {RoonAlbum[]} */
          const page = [];
          for (const [id, row] of rowOf) {
            // One not come yet stays for the read to find when it does: only its row goes.
            if (!arrived(id)) { graph.forget(row); continue; }
            if (!made.has(id)) { made.add(id); page.push(recordOf(graph, id, (d.kept.on(s) || new Map()).get(id), profileId)); }
            letGo(graph, id, row);
          }
          rowOf.clear();
          // Kept inside the page's turn, before anything else runs on the connection: the read, given what was kept,
          // takes these from there.
          if (page.length) d.kept.keep(s, page);
          albums.push(...page);
        },
      });
      if (paged.cut) return { why: paged.cut };
      if (paged.error) return { why: paged.error.replace(/^the Core/, "your server") };
      if (!whole || paged.short) return { why: "a page didn't come whole" };
      if (paged.repeats) return { why: "your library changed while it was read" };
      return { total, start: from * PAGE, albums };
    } finally {
      if (q !== null) {
        if (g.callNoReply(q, SIG.albumDispose, Buffer.alloc(0))) lifetime.queriesDisposed++;
        else lifetime.unsent++;
        graph.forget(q);
      }
    }
  }

  /**
   * The range from what was read, or null when part of it wasn't.
   * @param {{ total: number, rows: Array<RoonAlbum | undefined> }} c @param {number} offset @param {number} count
   */
  function cached(c, offset, count) {
    const end = Math.min(c.total, offset + count);
    const out = [];
    for (let i = offset; i < end; i++) { const a = c.rows[i]; if (!a) return null; out.push(a); }
    return out;
  }

  /** @param {RoonAlbum[]} albums @param {number} offset @param {number} total */
  const answer = (albums, offset, total) => ({
    albums: albums.map((a) => ({ offset: LIVE_BASE + numberOf(a), title: a.title, subtitle: a.artist, image_key: a.imageKey,
      roonSource: a.contentSource === null ? null : /** @type {Record<number, string>} */ (MEDIA)[a.contentSource] || null })),
    offset, total });

  /** Of the albums one title and artist name, the visible one (hidden.js), as everywhere Rouen finds an album by its name. */
  const visibleOf = (/** @type {any[]} */ hits, /** @type {(h: any) => any} */ albumOf) => (hits.length ? preferVisible(hits, (h) => isHidden(albumOf(h)))[0] : null);

  return {
    LIVE_BASE,
    isLive,
    /** Whether a wall's request is one Roon's query serves (§19.30). @param {Record<string, any>} q */
    serves: (q) => orderOf(q) !== null,

    /**
     * A page of the wall from the server's query: its tiles in Roon's order and the server's count, or why not (the
     * caller then answers as before, and the log says why). A range read in the last minute on this connection asks
     * nothing.
     * @param {Record<string, any>} q  the wall's request @param {number} offset @param {number} count
     * @returns {Promise<{ albums: any[], offset: number, total: number } | { why: string }>}
     */
    async page(q, offset, count) {
      const ord = orderOf(q);
      if (!ord) return { why: "not a view your server's query has" };
      // What its tiles' pages and plays wait for (native mode on, not checking after an update): the wall waits for it too.
      const off = d.off ? d.off() : null;
      if (off) return { why: off };
      const s = d.link ? d.link.session() : null;
      if (!s) return { why: "Rouen isn't connected to your server" };
      if (cacheOn !== s) { cache = new Map(); cacheOn = s; }
      const c = cache.get(ord.key);
      const had = c && now() - c.at < keepMs ? cached(c, offset, count) : null;
      if (c && had) return answer(had, offset, c.total);
      /** @type {{ total: number, start: number, albums: RoonAlbum[] } | { why: string }} */
      let r;
      try { r = await readRange(s, ord, offset, count); }
      catch (e) { r = { why: "it failed (" + String(e && /** @type {any} */ (e).message) + ")" }; }
      if ("why" in r) { log(`[live] the Library from your server: ${r.why}`); return r; }
      if (cacheOn !== s) return { why: "the connection to your server changed" };
      const now_ = cache.get(ord.key);
      const fresh = now_ && now() - now_.at < keepMs && now_.total === r.total ? now_ : { at: now(), total: r.total, rows: [] };
      r.albums.forEach((a, i) => { fresh.rows[r.start + i] = a; });
      cache.set(ord.key, fresh);
      const got = cached(fresh, offset, count) || [];
      log(`[live] the Library in Roon's order (${ord.key}): albums ${offset + 1}–${offset + got.length} of ${r.total} from your server`);
      return answer(got, offset, r.total);
    },

    /**
     * The album a live offset names, for its page and its plays: on the list once it is read (`list`, Rouen's records),
     * else as kept for this connection. By its AlbumId when this run numbered it and the request's title and artist are
     * its own; else (a tile from before a restart, or one let go) by the title and artist the request carries. By name,
     * the visible copy (hidden.js). null for an offset that isn't a live one.
     * @param {number} offset @param {{ title: string, subtitle: string } | null} expect
     * @param {any[] | null} list  Rouen's records, each with its server's album (`roon`), once read and in force
     * @returns {{ rec: any } | { why: string } | null}
     */
    albumAt(offset, expect, list) {
      if (!isLive(offset)) return null;
      const known = byNumber.get(offset - LIVE_BASE);
      const was = known && (!expect || (expect.title === known.title && expect.subtitle === known.artist)) ? known : null;
      const id = was ? was.albumId : null;
      const title = was ? was.title : expect ? expect.title : null;
      const artist = was ? was.artist : expect ? expect.subtitle : null;
      if (title === null && !id) return { why: "That album isn't known any more; open the Library again." };
      /** @param {{ albumId?: string | null, title: string, artist: string, hidden?: boolean }} a */
      const named = (a) => (id ? a.albumId === id : a.title === title && a.artist === artist && (!was || !!a.hidden === was.hidden));
      if (list) {
        const rec = visibleOf(list.filter((r) => r.roon && named(r.roon)), (r) => r.roon);
        return rec ? { rec } : { why: "That album isn't in your library as read." };
      }
      const s = d.link ? d.link.session() : null;
      const k = s ? d.kept.on(s) : null;
      const a = k ? visibleOf([...k.values()].filter(named), (x) => x) : null;
      return a ? { rec: { offset, title: a.title, subtitle: a.artist, image_key: a.imageKey, roon: a } } : { why: NOT_SENT };
    },

    /**
     * Whether an album is one the server sent this connection (kept), so its page and its plays may go by it before the
     * list is read: the same object id there and the same AlbumId. @param {any} album  a RoonAlbum
     */
    sent(album) {
      const s = d.link ? d.link.session() : null;
      const k = s ? d.kept.on(s) : null;
      const a = k && album ? k.get(String(album.oid)) : null;
      return !!a && (a === album || (!!a.albumId && a.albumId === album.albumId));
    },
  };
}

module.exports = { createLiveAlbums, orderOf, isLive, LIVE_BASE, PAGE };
