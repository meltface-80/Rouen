// @ts-check
"use strict";
/*
 * format-sets.js — Focus counted as Roon counts it (dev/design/shelf-focus.md §4, 2.0.10-t3): every file format, sample
 * rate, bit depth and channel layout each library album is under, as Roon's own Focus has them (each album under every
 * distinct value its tracks hold), read in the background after a library read on native mode's connection. Read only.
 *
 *   1. Library::GetAlbumQueryInfo(the household's profile, criteria holding only UiLanguage and IncludeHidden — hidden
 *      albums too, as the library read since 2.0.10-t6, native-remote.md §19.6) → an AlbumQueryInfo by
 *      reference, whose FileFormat, SampleRate, BitsPerSample and ChannelLayout are DataLists of HistogramItem
 *      { Value, Count } by reference, pushed with it; read once all four have come, with its FilteredTotalCount, waited for between turns (playing, hearts and
 *      album pages go meanwhile). Then AlbumQueryInfo::Dispose(), in a turn, sent once without waiting whatever
 *      happened, the object forgotten here and its lists released (roon-native.md §12).
 *   2. For each value, a VirtualAlbumQuery holding UiLanguage, IncludeHidden and one Require… member with that value alone; its rows
 *      paged each page in a turn of its own (so playing, hearts and album pages go between pages), each row's Data an
 *      album the library read was sent, by object id. Rows are forgotten once read; albums never are (one pushed whole,
 *      added since the read, stays for the next library read to find); the query is disposed.
 *   3. A facet is believed only when every value's query count equals its histogram count and every row came: the
 *      read-back of criteria never sent before (RequireChannelLayout). A facet not believed is not kept: each album
 *      keeps its AlbumFormat's one value (lib/album-format-facets.js setsFor).
 *
 * Kept in memory, by AlbumId, until the next whole read: again after a library read whose list changed, or EVERY_MS
 * after the last whole one; a read cut short goes on at the next library read, the last whole one kept meanwhile.
 */
const { BinaryWriter, readFlexLong } = require("./wire");
const { field, memberOf, plain, waitFor, isRef } = require("./objects");
const { SIG, inlineStruct, pageArg, INCLUDE_HIDDEN } = require("./methods");
const { ALBUM_QUERY_CRITERIA, VIRTUAL_QUERY_PARAMETERS } = require("./schemas");
const { profileFor } = require("./session");
const { noRoom } = require("./find");
const { ownRefs } = require("./album-facts");
const { readCount } = require("./locations");

const SETTLE_MS = 8000, TIMEOUT_MS = 10000, PAGE = 250, EVERY_MS = 12 * 60 * 60 * 1000;
const ALBUM_ROW = /(?:^|\.)VirtualQueryElement<(?:Sooloos\.Broker\.Api\.)?AlbumLite>$/;
const ALBUM = /(?:^|\.)AlbumLite$/;
const UI_LANGUAGE = "string Sooloos.Broker.Api.AlbumQueryCriteria::UiLanguage";

/**
 * The four facets: their key in a set, their histogram on the AlbumQueryInfo, the criteria member that requires one of
 * their values, and the kind of value (an int or an enum as the protocol's integer, or a string).
 * @type {ReadonlyArray<{ id: "f" | "r" | "b" | "c", list: string, member: string, kind: "int" | "string" }>}
 */
const FACETS = Object.freeze([
  { id: "f", list: "FileFormat", kind: "int",
    member: "System.Collections.Generic.IList<Sooloos.Broker.Api.FileFormat> Sooloos.Broker.Api.AlbumQueryCriteria::RequireFileFormats" },
  { id: "r", list: "SampleRate", kind: "int", member: "System.Collections.Generic.IList<int> Sooloos.Broker.Api.AlbumQueryCriteria::RequireSampleRates" },
  { id: "b", list: "BitsPerSample", kind: "int", member: "System.Collections.Generic.IList<int> Sooloos.Broker.Api.AlbumQueryCriteria::RequireBitsPerSample" },
  { id: "c", list: "ChannelLayout", kind: "string", member: "System.Collections.Generic.IList<string> Sooloos.Broker.Api.AlbumQueryCriteria::RequireChannelLayout" },
]);

/** A list of one value, LengthPrefixed as the server declares its lists (native-remote.md §12.6, focus-write.js). @param {number | string} v */
function oneValueList(v) {
  const w = new BinaryWriter().flexInt(1);
  if (typeof v === "string") w.string(v); else w.integer(v);
  const inner = w.toBuffer();
  return new BinaryWriter().integer(inner.length).bytes(inner).toBuffer();
}

/** The language, and hidden albums too, as the library read asks (native-remote.md §19.6, 2.0.10-t6). */
const BASE = () => /** @type {Array<[string, Buffer]>} */ ([[UI_LANGUAGE, new BinaryWriter().string("en").toBuffer()],
  [INCLUDE_HIDDEN, new BinaryWriter().boolean(true).toBuffer()]]);

/** GetAlbumQueryInfo's arguments: the profile, then criteria holding only BASE. @param {any} g @param {Buffer} profileId */
function queryInfoArgs(g, profileId) {
  const criteria = inlineStruct(g, ALBUM_QUERY_CRITERIA, BASE());
  return Buffer.concat([new BinaryWriter().sooid(profileId).toBuffer(), criteria]);
}

/** VirtualAlbumQuery's arguments for one value of one facet. @param {any} g @param {Buffer} profileId @param {string} member @param {number | string} v */
function valueQueryArgs(g, profileId, member, v) {
  const criteria = inlineStruct(g, ALBUM_QUERY_CRITERIA, [...BASE(), [member, oneValueList(v)]]);
  const params = inlineStruct(g, VIRTUAL_QUERY_PARAMETERS, [["int Sooloos.Broker.Api.VirtualQueryParameters::PageSize", new BinaryWriter().integer(PAGE).toBuffer()]]);
  return Buffer.concat([new BinaryWriter().sooid(profileId).toBuffer(), criteria, params]);
}

/**
 * A histogram's items as values and counts, the ones of the wrong kind or with no value apart.
 * @param {any[]} items @param {"int" | "string"} kind
 * @returns {{ values: Array<{ value: number | string, albums: number }>, odd: number }}
 */
function histogramOf(items, kind) {
  /** @type {Array<{ value: number | string, albums: number }>} */
  const values = [];
  let odd = 0;
  for (const it of items) {
    // A member a struct leaves out is its default: no Count is 0, no Value is the value's default (0, null).
    const raw = memberOf(it, "Value"), c = memberOf(it, "Count");
    const v = typeof raw === "bigint" ? Number(raw) : raw, n = c === undefined ? 0 : plain(c);
    if (!(typeof n === "number" && Number.isInteger(n) && n >= 0)) { odd++; continue; }
    if (v === undefined || v === null || v === "" || v === 0) continue;   // no value: no tile, nothing to ask
    if (kind === "int" ? !(typeof v === "number" && Number.isInteger(v) && v > 0) : typeof v !== "string") { odd++; continue; }
    values.push({ value: v, albums: n });
  }
  return { values, odd };
}

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, on: () => boolean,
 *           profile: () => string | null, onFacts?: () => void, log?: (line: string) => void, now?: () => number,
 *           settleMs?: number, timeoutMs?: number, everyMs?: number, enabled?: boolean }} deps
 *   enabled: index.js's stage 1 asks for the read; a test's stage 1, which doesn't, never sends it
 */
function createFormatSets(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  const settleMs = deps.settleMs || SETTLE_MS, timeoutMs = deps.timeoutMs || TIMEOUT_MS, everyMs = deps.everyMs || EVERY_MS;
  /** The last whole read's sets, by AlbumId; the albums it read; the facets believed. */
  /** @type {Map<string, Record<string, Array<number | string>>>} */
  let sets = new Map();
  /** @type {Set<string>} */
  let known = new Set();
  /** @type {string[]} */
  let believed = [];
  let wholeAt = 0, total = /** @type {number | null} */ (null);
  let running = false, stopped = false;
  /** @type {any} */
  let pending = null;
  /** @type {any} */
  let last = null;
  /** Albums pushed whole during a read, object id → AlbumId (added since the library read). @type {Map<string, string>} */
  const pushedIds = new Map();
  /** An album's values in each believed facet, by its AlbumId; null for an album the last whole read didn't see. @param {string | null | undefined} albumId */
  const of = (albumId) => (albumId && known.has(albumId) ? sets.get(albumId) || {} : null);
  /**
   * What lib/album-format-facets.js reads (its Focus): one object for the life of this connection's stage 1, its facets
   * replaced by each whole read, so the Library Focus asks for it once an album without a copy each time.
   * @type {{ of: typeof of, facets: string[] }}
   */
  const view = { of, facets: [] };

  /** Why the read can't go on on this session now, or "". @param {any} session */
  function cut(session) {
    if (stopped || !deps.on()) return "native mode is off";
    if (!deps.link || deps.link.session() !== session) return "the connection changed";
    if (session.g.uncertain()) return "the connection is being checked";
    return noRoom(session) || "";
  }

  /**
   * Step 1: the four histograms and the album total. The call in a turn; the wait for its lists between turns; the
   * let-go in a turn of its own, whatever happened. @param {any} session @param {Buffer} pid
   * @returns {Promise<{ total: number | null, by: Record<string, ReturnType<typeof histogramOf>> } | { why: string }>}
   */
  async function histograms(session, pid) {
    const { g, graph, root } = session;
    const opened = await deps.inTurn(async () => {
      const why = cut(session);
      if (why) return { why };
      const res = await g.call(root.library.oid, SIG.albumQueryInfo, queryInfoArgs(g, pid));
      if (!res.success) return { why: `your server refused its Focus ("${res.status}")` };
      const r = readFlexLong(res.payload, 0);
      if (!r || r[0] < 2n) return { why: "your server's Focus came back with no object" };
      return { qid: r[0] };
    });
    if ("why" in opened) return { why: opened.why };
    const qid = opened.qid;
    try {
      const listOf = (/** @type {any} */ q, /** @type {string} */ name) => {
        const v = field(q, name);
        const o = isRef(v) ? graph.get(BigInt(v.$ref)) : null;
        return o && o.loaded && Array.isArray(o.fields.$items) && o.fields.$count === o.fields.$items.length ? o.fields.$items : null;
      };
      const q = await waitFor(settleMs, () => { const x = graph.get(qid); return x && x.loaded && FACETS.every((f) => listOf(x, f.list)) ? x : undefined; });
      if (!q) return { why: "your server's Focus did not arrive whole" };
      const t = plain(field(q, "FilteredTotalCount"));
      /** @type {Record<string, ReturnType<typeof histogramOf>>} */
      const out = {};
      for (const f of FACETS) out[f.id] = histogramOf(/** @type {any[]} */ (listOf(q, f.list)), f.kind);
      return { total: typeof t === "number" ? t : t === undefined ? 0 : null, by: out };
    } finally {
      await deps.inTurn(async () => {
        const q = graph.get(qid);
        if (q) for (const ref of ownRefs(graph, q)) graph.release(ref);
        graph.forget(qid);
        // Sent once, whatever happened above, while the connection that made it is the one up; a send that throws is
        // said, not raised over the read's own outcome.
        if (deps.link && deps.link.session() === session) {
          try { g.callNoReply(qid, SIG.albumQueryInfoDispose, Buffer.alloc(0)); } catch (e) { log("format sets: the Focus's Dispose was not sent: " + String(e && /** @type {any} */ (e).message)); }
        }
      });
    }
  }

  /**
   * Step 2: the albums one value leaves, by object id; each page in a turn of its own. Null when cut short.
   * @param {any} session @param {Buffer} pid @param {string} member @param {number | string} v
   * @returns {Promise<{ count: number, ids: Set<string> } | { why: string }>}
   */
  async function albumsOf(session, pid, member, v) {
    const { g, graph, root } = session;
    const opened = await deps.inTurn(async () => {
      const why = cut(session);
      if (why) return { why };
      const res = await g.call(root.library.oid, SIG.albumQuery, valueQueryArgs(g, pid, member, v));
      if (!res.success) return { why: `your server refused the album query ("${res.status}")` };
      const r = readFlexLong(res.payload, 0);
      if (!r || r[0] < 2n) return { why: "the album query came back with no query object" };
      const c = await readCount(graph, r[0], timeoutMs);
      return { qid: r[0], c };
    });
    if ("why" in opened) return { why: opened.why };
    const qid = opened.qid;
    try {
      if ("error" in opened.c) return { why: `the album query's ${opened.c.error}` };
      const count = opened.c.count;
      /** @type {Set<string>} */
      const ids = new Set();
      for (let page = 0; page * PAGE < count; page++) {
        const want = Math.min(count, (page + 1) * PAGE);
        const got = await deps.inTurn(async () => {
          const why = cut(session);
          if (why) return why;
          /** @type {bigint[]} */
          const rows = [];
          const before = graph.onObject;
          graph.onObject = (/** @type {any} */ obj) => {
            if (ALBUM_ROW.test(obj.typeName)) {
              const d = field(obj, "Data");
              if (isRef(d)) { ids.add(String(d.$ref)); rows.push(obj.oid); }
            } else if (ALBUM.test(obj.typeName)) {
              const aid = field(obj, "AlbumId");   // an album added since the read, pushed whole: kept for the next read
              if (typeof aid === "bigint" || typeof aid === "number") pushedIds.set(String(obj.oid), String(aid));
            }
          };
          try {
            const r = await g.call(qid, SIG.albumRetainPage, pageArg(page));
            if (!r.success) return `your server refused page ${page} ("${r.status}")`;
            let full;
            try { full = await waitFor(timeoutMs, () => (ids.size >= want ? true : undefined)); }
            finally { g.callNoReply(qid, SIG.albumReleasePage, pageArg(page)); }
            return full ? "" : `page ${page} came short`;
          } finally {
            graph.onObject = before;
            for (const row of rows) graph.forget(row);
          }
        });
        if (got) return { why: got };
      }
      return { count, ids };
    } finally {
      await deps.inTurn(async () => { if (deps.link && deps.link.session() === session) g.callNoReply(qid, SIG.albumDispose, Buffer.alloc(0)); });
    }
  }

  /** @param {any} session @param {Array<{ oid: string, albumId: string | null }>} list */
  async function read(session, list) {
    const t0 = now();
    pushedIds.clear();
    /** @type {Map<string, string>} */
    const idOf = new Map();
    for (const a of list) if (a.albumId) idOf.set(String(a.oid), a.albumId);
    const { root } = session;
    if (!root.library || !root.profileId) return { at: t0, whole: false, why: "the Core's graph arrived without its Library or a profile", ms: now() - t0 };
    const pid = /** @type {Buffer} */ (profileFor({ profiles: root.profiles || [], profileId: root.profileId }, deps.profile()) || root.profileId);
    const h = await histograms(session, pid);
    if ("why" in h) return { at: t0, whole: false, why: h.why, ms: now() - t0 };
    /** @type {Map<string, Record<string, Array<number | string>>>} */
    const got = new Map();
    /** @type {Record<string, any>} */
    const facets = {};
    const good = [];
    let queries = 0;
    for (const f of FACETS) {
      const hist = h.by[f.id];
      /** @type {Array<{ value: number | string, roon: number, query: number | null, rows: number }>} */
      const values = [];
      let ok = hist.odd === 0;
      for (const { value, albums } of hist.values) {
        const res = await albumsOf(session, pid, f.member, value);
        queries++;
        if ("why" in res) return { at: t0, whole: false, why: res.why, ms: now() - t0, queries };
        values.push({ value, roon: albums, query: res.count, rows: res.ids.size });
        if (res.count !== albums || res.ids.size !== albums) ok = false;
        for (const oid of res.ids) {
          const id = idOf.get(oid) || pushedIds.get(oid);
          if (!id) { ok = false; continue; }   // an album the read didn't give: this facet can't be said whole
          const e = got.get(id) || {};
          (e[f.id] = e[f.id] || []).push(value);
          got.set(id, e);
        }
      }
      facets[f.id] = { believed: ok, odd: hist.odd, values };
      if (ok) good.push(f.id);
    }
    // Facets not believed are not kept: their albums keep their AlbumFormat's one value.
    for (const e of got.values()) for (const k of Object.keys(e)) if (!good.includes(k)) delete e[k];
    sets = got; believed = good; wholeAt = now(); total = h.total;
    view.facets = good.slice();
    known = new Set([...idOf.values(), ...pushedIds.values()]);
    return { at: t0, whole: true, ms: now() - t0, queries, total: h.total, facets };
  }

  /**
   * After a library read on `session`: a read in the background, unless one was whole within everyMs and the list is
   * the same. @param {any} session @param {Array<{ oid: string, albumId: string | null }>} list @param {boolean} changed
   * @returns {boolean} whether one started
   */
  function start(session, list, changed) {
    if (!session || !deps.enabled) return false;
    if (running) { pending = { session, list, changed: changed || (pending && pending.changed) }; return false; }
    if (!changed && wholeAt && now() - wholeAt < everyMs && last && last.whole) return false;
    running = true; stopped = false;
    read(session, list)
      .then((r) => {
        last = r;
        log(r.whole ? `format sets: ${r.queries} queries in ${r.ms} ms; believed ${believed.join(", ") || "none"}` : `format sets: cut short: ${r.why}`);
        if (r.whole && deps.onFacts) deps.onFacts();
      })
      .catch((e) => { last = { at: now(), whole: false, why: String(e && e.message || e) }; log("format sets: " + last.why); })
      .finally(() => { running = false; if (pending) { const p = pending; pending = null; start(p.session, p.list, p.changed); } });
    return true;
  }

  return {
    start,
    /** Native mode off: a read under way ends at its next turn; what the last whole read said is kept. */
    stop() { stopped = true; pending = null; },
    of,
    /** Roon's Focus as the last whole read gave it (album-format-facets.js's Focus). */
    focus: () => view,
    /** The facets believed by the last whole read, when it was and Roon's album total. */
    info: () => ({ facets: believed.slice(), at: wholeAt || null, total }),
    status: () => ({ running, last, believed: believed.slice(), at: wholeAt || null, albums: known.size }),
  };
}

module.exports = { createFormatSets, histogramOf, queryInfoArgs, valueQueryArgs, oneValueList, FACETS, PAGE };
