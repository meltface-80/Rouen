// @ts-check
"use strict";
/*
 * edit-facts.js — t4 (dev/design/catalogue.md §4, v1.9.67-t4): what Roon itself holds of every library album's
 * catalogue number, kinds and labels, read after each library read on connections of the walk's own (§4.1, 2.0.8-t5,
 * walk-conn.js; native mode's own when it is given none: the tests' stage 1), and kept beside
 * the tags' and Discogs' (lib/release-facts.js, ranked between them, fact by fact). Nothing is written to Roon.
 *
 * The t3 probe (the owner's run, 2026-10-26) proved the call and its answer: Library::GetMultiAlbumEditInfo with
 * the albums as the connection's own objects and no languages, answered by value with a LengthPrefixed collection
 * of inline AlbumEditInfo structs. Each gives a Type (AlbumType) and, beside it, IsLive, IsBootleg and IsCompilation
 * flags; Rouen reads them as several kinds at once (the owner's decision on the run: Main + Live is album and live).
 * Its CatalogNumber (sparse: none on the ten the probe read), and its Labels (the file's own where it has one, else
 * the metadata service's), which fill the gaps Rouen's label scan left.
 *
 * The walk: the albums the connection was sent (`known`), BATCH a call, a rest between calls (below); on native mode's
 * connection each in turn with its other traffic, on one of its own (§4.1) alone, to within OWN_ROOM of its cap, then
 * the next opened, up to MAX_CONNECTIONS in a go; and again after EVERY_MS. Each item is taken by the album
 * the answer names, and only one of its batch: never by position.
 *
 * Kept as it goes (v1.9.68-t3: on the owner's library of thirteen thousand albums Roon's layer held nothing — a
 * walk is some nine minutes of calls, and one kept only whole lost all of it to anything in them, then waited for
 * the next library read). Every KEEP_EVERY calls, and when a walk is cut short, what it has read since is kept
 * (lib/roon-releases.js, whole: false — written over Roon's own, nothing dropped). A walk cut short — the
 * connection gone, native mode off, three refusals, an answer that couldn't be read — says why, and goes on where it
 * stopped after RETRY_MS on its own timer (a new connection starts it from the first album). While the connection is
 * being checked it waits, up to WAIT_MAX pauses, rather than ending. Only a pass that reached the last album replaces
 * Roon's layer whole (whole: true), so what Roon no longer says goes then.
 *
 * Room (v2.0.3-t17, catalogue.md §4): every object an answer names stays in the connection's graph (the server sends
 * each once a connection, so none can be let go and asked again), some thirty-five an album on the owner's library.
 * Walked whole, thirteen thousand albums would need far more than the graph's cap; until t17 the walk filled it, the
 * link cycled the connection ("the Core's objects reached the cap"), and the next connection began the walk at the first
 * album again — never whole, the board red for ever. Now it stops while ROOM objects of room are left (what searches,
 * a smart playlist's page and an album's page need), not tried again on that connection, and a pass goes on on the
 * next connection where it stopped, by album (the albums it has read are kept by title and artist, the library read
 * again on the new connection), to the whole pass across as many connections as it takes.
 *
 * Paced by the Core (2.1.1-t6, catalogue.md §4): after each call a rest SPACE times as long as the Core took to answer it,
 * and before each next connection of its own SPACE times as long as the last one's library read took (walk-conn.js);
 * never less than PAUSE_MS nor more than SPACE_MAX_MS. A Core slow to answer is asked less often; the log says how fast
 * it answered. A rest ends at once when the walk is stopped, and none is taken when the next call would not be made
 * (this connection out of room).
 */
const fs = require("node:fs");
const crypto = require("node:crypto");
const { isRef, memberOf } = require("./objects");
const { SIG } = require("./methods");
const { editInfoArgs, readAnswer, layers } = require("./edit-info");
const { catalogueNumber, normTypes } = require("../release-facts");

const BATCH = 40, PAUSE_MS = 1500, EVERY_MS = 12 * 60 * 60 * 1000, RETRY_MS = 10 * 60 * 1000, MAX_REFUSALS = 3;
const KEEP_EVERY = 10, WAIT_MAX = 40, ROOM = 60000;
/** On a connection of its own (catalogue.md §4.1): the room it leaves, only what one more batch can name; and how many it
 * opens, one after another, in a pass before waiting for the timer. */
const OWN_ROOM = 15000, MAX_CONNECTIONS = 40;
/** The rest after a request, as a multiple of how long the Core took over it, and the longest rest (2.1.1-t6). */
const SPACE = 4, SPACE_MAX_MS = 60000;
/** Roon's AlbumType → Rouen's kind; Unknown (5) says nothing. */
const TYPE_KIND = Object.freeze({ 0: "album", 1: "single", 2: "live", 3: "compilation", 4: "other", 6: "ep", 7: "soundtrack" });

/**
 * An album's kinds from Roon's Type and flags: Main + Live is album and live; a Bootleg has no kind of Rouen's own
 * and shows by its Type; Unknown alone is nothing.
 * @param {number | null | undefined} type @param {{ live?: boolean | null, compilation?: boolean | null }} flags
 * @returns {string[]}  in TYPES' order
 */
function kindsFromRoon(type, flags) {
  const out = [];
  const t = typeof type === "number" ? (/** @type {any} */ (TYPE_KIND))[type] : null;
  if (t) out.push(t);
  if (flags && flags.live === true) out.push("live");
  if (flags && flags.compilation === true) out.push("compilation");
  return normTypes(out);
}

/**
 * One AlbumEditInfo as Rouen keeps it: the value Roon shows of each fact.
 * @param {any} graph @param {any} it  the inline struct
 * @returns {{ catno: string | null, types: string[], labels: string[] }}
 */
function factsOf(graph, it) {
  const value = (/** @type {string} */ name) => { const l = layers(graph, memberOf(it, name)); return l && !("as" in l) ? l.value : undefined; };
  const labels = value("Labels"), catno = value("CatalogNumber");
  return {
    // A number that is no string (a server declaring the member otherwise) is not read as "[object Object]" (the review).
    catno: typeof catno === "string" ? catalogueNumber({ catalognumber: catno }) : null,
    types: kindsFromRoon(value("Type"), { live: value("IsLive"), compilation: value("IsCompilation") }),
    labels: Array.isArray(labels) ? labels.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()) : [],
  };
}

/**
 * One answer's items, each by the album the answer itself names, and only one of the batch asked: never by position
 * (the review: a short or reordered answer must not give one album its neighbour's facts). One it can't name is left.
 * @param {any} graph @param {Buffer} payload @param {Set<string>} asked  the batch's album oids
 * @returns {{ items: Array<{ oid: string, facts: { catno: string | null, types: string[], labels: string[] } }>, unpaired: number } | { undecoded: string }}
 */
function itemsOf(graph, payload, asked) {
  const got = readAnswer(graph, payload);
  if ("undecoded" in got) return { undecoded: got.why };
  const items = [];
  let unpaired = 0;
  for (const it of got.items) {
    const ref = memberOf(it, "Album");
    if (!isRef(ref) || !asked.has(String(ref.$ref)) || "$inline" in it) { unpaired++; continue; }
    items.push({ oid: String(ref.$ref), facts: factsOf(graph, it) });
  }
  return { items, unpaired };
}

/**
 * @typedef {{ title: string, artist: string, catno: string | null, types: string[], labels: string[] }} RoonRelease
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, on: () => boolean,
 *           known: (session: any) => Map<string, import("./albums").RoonAlbum> | null,
 *           keep: ((records: RoonRelease[], whole: boolean) => any) | null, log?: (line: string) => void, now?: () => number,
 *           batch?: number, pauseMs?: number, everyMs?: number, retryMs?: number, sleep?: (ms: number) => Promise<void>,
 *           timer?: (fn: () => void, ms: number) => any, clearTimer?: (t: any) => void, itemsOf?: typeof itemsOf,
 *           keepEvery?: number, waitMax?: number, room?: number, saved?: { read(): any, write(v: any): void } | null,
 *           fresh?: (() => Promise<{ session: any, known: Map<string, any>, readMs?: number, close: () => void } | { why: string }>) | null }} deps
 *   fresh: a connection of its own for each part of the walk (walk-conn.js, catalogue.md §4.1, 2.0.8-t5); given, the walk
 *   never calls on native mode's own connection, and goes on to the next connection at once rather than the next night
 *   room: the room a walk leaves the rest of native mode on a connection (ROOM; tests lower it)
 *   keep: what index.js does with a walk's records — a part merged into the cache's "roon" layer (whole: false), the
 *   whole pass replacing it (whole: true); labels filled either way. timer: the retry's own clock (setTimeout).
 *   saved: where the last whole pass's time is kept across a restart (2.1.2-t9, catalogue.md §4: a file beside the saved
 *   sources, file-cache.js), so a restart doesn't walk the library again within EVERY_MS of it.
 */
function createEditFacts(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  const batch = deps.batch || BATCH, pauseMs = deps.pauseMs === undefined ? PAUSE_MS : deps.pauseMs, everyMs = deps.everyMs || EVERY_MS;
  const sleep = deps.sleep || ((/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); }));
  const retryMs = deps.retryMs || RETRY_MS;
  const decode = deps.itemsOf || itemsOf, keepEvery = deps.keepEvery || KEEP_EVERY, waitMax = deps.waitMax || WAIT_MAX;
  const room = deps.room || ROOM;
  /** The rest after a request the Core took `took` ms over. @param {number} took */
  const spaced = (took) => Math.min(SPACE_MAX_MS, Math.max(pauseMs, SPACE * took));
  /** ms as seconds, to a tenth, for the log. @param {number} ms */
  const secs = (ms) => (ms / 1000).toFixed(1);
  /** What ends a rest early: stop(). @type {(() => void) | null} */
  let wake = null;
  /** A rest of ms, over at once if the walk is stopped meanwhile (the review: a rest is up to a minute now). @param {number} ms */
  const rest = (ms) => new Promise((done) => { wake = () => done(undefined); sleep(ms).then(() => done(undefined)); }).finally(() => { wake = null; });
  /** An album as a pass knows it across connections (an object's id is only its connection's). @param {any} a */
  const keyOf = (a) => `${a.title}\u0000${a.artist}`;
  const timer = deps.timer || ((/** @type {() => void} */ fn, /** @type {number} */ ms) => { const t = setTimeout(fn, ms); if (t && t.unref) t.unref(); return t; });
  const clearTimer = deps.clearTimer || ((/** @type {any} */ t) => clearTimeout(t));
  /** @type {any} */ let walkedOn = null;
  /** A read that came while a walk ran (a new connection's): walked once this one ends. @type {any} */
  let pending = null;
  let running = false, lastWholeAt = 0, notBefore = 0, stopped = false, wasWhole = false;
  /** The connection the retry's wait is for: a new one goes on at once. @type {any} */
  let notBeforeOn = null;
  /** @type {any} */ let retryTimer = null;
  /** The pass under way: its connection, its albums as they were when it began there, how far it has come, every
   * record it has read (the whole pass is kept from these at its end), the albums read, by keyOf, and how many of them
   * were read on earlier connections.
   * @type {{ session: any, albums: any[], at: number, records: RoonRelease[], done: Set<string>, base: number } | null} */
  let pass = null;
  /** next: "connection" when it goes on on the next connection (out of room on this one), else "timer".
   * @type {{ at: number, albums: number, read: number, unpaired: number, calls: number, whole: boolean, why: string | null, kept: any, from: number, to: number, next?: string, restored?: boolean } | null} */
  let last = null;
  const saved = deps.saved || null;
  let restored = !saved;
  /** The last run's whole pass, read at the first start (the Core is known by then): if it is in the past and within
   * EVERY_MS, a restart walks nothing until then. */
  const restore = () => {
    restored = true;
    const v = /** @type {any} */ (saved).read();
    const at = v && typeof v === "object" ? Number(v.wholeAt) : NaN;
    if (Number.isFinite(at) && at > 0 && at <= now() && now() - at < everyMs) {
      lastWholeAt = at; wasWhole = true;
      // What the board and the label scan's wait read (health.js, labels/roon-wait.js): the pass that stands, not "not
      // read yet", which would hold the label scan's outside passes back for six hours (the review).
      last = Object.assign({ albums: 0, read: 0, unpaired: 0, calls: 0, kept: null, from: 0, to: 0 },
        v.last && typeof v.last === "object" ? v.last : {}, { at, whole: true, why: null, restored: true });
      log(`edit facts: a whole pass ${((now() - at) / 3600000).toFixed(1)} h ago (kept across the restart); the next after ${everyMs / 3600000} h`);
    }
  };

  /**
   * @param {any} session @param {{ known: Map<string, any> } | null} [own]  the walk's own connection (§4.1), its albums
   * @param {number} [readMs]  how long that connection's library read took, for the log
   */
  async function walk(session, own, readMs) {
    const known = own ? own.known : deps.known(session);
    if (!known) return;
    // A pass on this connection that was cut short goes on where it stopped, over the albums it began with; one cut
    // short on another connection goes on with the albums of this one's library it has not read.
    if (!pass) pass = { session, albums: [...known.values()], at: 0, records: [], done: new Set(), base: 0 };
    else if (pass.session !== session) {
      const done = pass.done;
      pass = { session, albums: [...known.values()].filter((a) => !done.has(keyOf(a))), at: 0, records: pass.records, done, base: done.size };
    }
    const p = pass, albums = p.albums, from = p.at;
    let full = false;
    /** What is read since the last keep. @type {RoonRelease[]} */
    let part = [];
    let calls = 0, refusals = 0, unpaired = 0, sinceKeep = 0, waits = 0, took = 0;
    /** How long each call took to be answered. @type {number[]} */
    const answers = [];
    /** @type {string | null} */
    let why = null;
    /** @type {any} */ let kept = null;
    const started = now();
    const keepPart = () => {
      if (!part.length || !deps.keep) return null;
      const got = part;
      part = [];
      return deps.keep(got, false);
    };
    // A batch refused is asked again (a refusal may be the moment's), up to MAX_REFUSALS in all; then the walk ends.
    while (p.at < albums.length && !why) {
      const slice = albums.slice(p.at, p.at + batch);
      if (stopped || !deps.on()) { why = "native mode turned off"; break; }
      if (!own && (!deps.link || deps.link.session() !== session)) { why = "the connection changed"; break; }
      let ok = false, checking = false;
      // Its own connection: nothing else calls on it, so no turn to wait for (§4.1).
      await (own ? (/** @type {() => Promise<void>} */ fn) => fn() : deps.inTurn)(async () => {
        const s = own ? session : deps.link ? deps.link.session() : null;
        if (!s || s !== session) { why = "the connection changed"; return; }
        if (s.g.uncertain()) { checking = true; return; }
        // Every object an answer names stays: stop while the rest of native mode still has its room.
        if (s.graph.maxObjects - s.graph.objects.size < (own ? OWN_ROOM : room)) {
          full = true;
          why = own ? "this connection of the walk's own full (each answer's objects stay in it); on its next"
            : `the room this connection keeps for the rest of native mode reached (each answer's objects stay in it); on the next connection`;
          return;
        }
        calls++;
        const asked = now();
        const r = await s.g.call(s.root.library.oid, SIG.albumEditInfo, editInfoArgs(s.g, slice.map((a) => BigInt(a.oid)), []));
        took = now() - asked;
        answers.push(took);
        if (!r.success) {
          refusals++;
          if (refusals >= MAX_REFUSALS) why = `refused ${refusals} times (${String(r.status)})`;
          return;
        }
        // An answer bigger than the room left: what it named past the cap was dropped (objects.js), so its facts would be
        // read short and kept as Roon's. Not read: this batch again, first, on the next connection (the review).
        if (own && s.graph.overflowed) { full = true; why = "this connection of the walk's own full mid-answer; this batch again on its next"; return; }
        ok = true;
        const got = decode(s.graph, r.payload, new Set(slice.map((a) => String(a.oid))));
        if ("undecoded" in got) { why = "an answer that couldn't be read: " + got.undecoded; return; }
        unpaired += got.unpaired;
        for (const { oid, facts } of got.items) {
          const a = known.get(oid);
          if (!a) { unpaired++; continue; }
          const rec = Object.assign({ title: a.title, artist: a.artist }, facts);
          part.push(rec);
          p.records.push(rec);
          p.done.add(keyOf(a));
        }
      });
      // The connection being checked: the same batch again once it is through, rather than the walk ended.
      if (checking) {
        if (++waits > waitMax) why = "the connection is being checked";
        else await sleep(pauseMs);
        continue;
      }
      waits = 0;
      if (ok && !why) {
        p.at += batch;
        if (++sinceKeep >= keepEvery) { sinceKeep = 0; kept = keepPart() || kept; }
      }
      // No rest when the next call won't be made: this connection out of room (the review).
      const roomLeft = session.graph.maxObjects - session.graph.objects.size >= (own ? OWN_ROOM : room);
      if (!why && p.at < albums.length && roomLeft) await rest(spaced(took));
    }
    if (!why && !p.records.length) why = albums.length || p.done.size ? "nothing came back" : "no albums to ask about";
    try {
      if (!why) { part = []; kept = deps.keep ? deps.keep(p.records, true) : null; }
      else kept = keepPart() || kept;
    } catch (e) { why = (why ? why + "; " : "") + "keeping them failed: " + String(e && /** @type {any} */ (e).message); }
    const whole = !why;
    if (whole) { lastWholeAt = now(); wasWhole = true; pass = null; }
    else if (!stopped && deps.on() && !full) {
      // cut short: again on its own timer where it stopped (a new connection goes on at once, start below); out of room,
      // not on this connection at all, whose room only shrinks: on the next one
      notBefore = now() + retryMs;
      notBeforeOn = session;
      if (retryTimer) clearTimer(retryTimer);
      // the timer is the time it waits for: notBefore is cleared, not compared (a clock a moment behind would refuse it)
      retryTimer = timer(() => { retryTimer = null; notBefore = 0; const s = deps.link ? deps.link.session() : null; if (s || deps.fresh) start(s); }, retryMs);
    }
    last = { at: now(), albums: p.base + albums.length, read: p.records.length, unpaired, calls, whole, why, kept,
      from, to: Math.min(p.at, albums.length), next: full ? "connection" : "timer" };
    if (whole && saved) {
      try { saved.write({ wholeAt: lastWholeAt, last }); }
      catch (e) { log("edit facts: the whole pass's time couldn't be kept: " + String(e && /** @type {any} */ (e).message) + "; it stands until Rouen restarts"); }
    }
    const byTime = answers.slice().sort((a, b) => a - b);
    log(`edit facts: albums ${from + 1}–${last.to} of ${albums.length} read in ${calls} call(s), ${Math.round((now() - started) / 1000)} s` +
      (byTime.length ? `, answers ${secs(byTime[byTime.length >> 1])} s typical, ${secs(byTime[byTime.length - 1])} s slowest` : "") +
      (readMs === undefined ? "" : `, the library read on its connection in ${secs(readMs)} s`) +
      (unpaired ? `, ${unpaired} unpaired` : "") + (whole ? ", the whole library kept" : `, kept so far; ${why}`));
  }

  /**
   * The walk on connections of its own (§4.1): one opened, walked till it is full, closed; the next opened where it
   * stopped, until the pass is whole, cut short, or MAX_CONNECTIONS have been used. Native mode's connection is never
   * called on, so its room stays whole.
   */
  async function onOwn() {
    /** Again on its own timer, the next start being up to the next library read (the review): not after native mode off. */
    const armRetry = () => {
      if (stopped || !deps.on()) return;
      notBefore = now() + retryMs;
      if (retryTimer) clearTimer(retryTimer);
      retryTimer = timer(() => { retryTimer = null; notBefore = 0; start(null); }, retryMs);
    };
    for (let n = 0; ; n++) {
      if (stopped || !deps.on()) return;
      // The most connections a pass opens in one go: on later, on its own timer, as the board says (the review).
      if (n >= MAX_CONNECTIONS) { armRetry(); return; }
      const c = await /** @type {NonNullable<typeof deps.fresh>} */ (deps.fresh)();
      if ("why" in c) {
        if (stopped || !deps.on()) return;
        last = { at: now(), albums: pass ? pass.base + pass.albums.length : 0, read: pass ? pass.records.length : 0, unpaired: 0, calls: 0,
          whole: false, why: "a connection of its own for the walk: " + c.why, kept: null, from: 0, to: 0, next: "timer" };
        log("edit facts: " + last.why);
        armRetry();
        return;
      }
      // A call that threw (no answer in time, the connection dropped): this connection closed, and on later (the review).
      const readMs = typeof c.readMs === "number" ? c.readMs : 0;
      try { await walk(c.session, c, readMs); }
      catch (e) {
        last = { at: now(), albums: pass ? pass.base + pass.albums.length : 0, read: pass ? pass.records.length : 0, unpaired: 0, calls: 0,
          whole: false, why: "the walk failed on its own connection: " + String(e && /** @type {any} */ (e).message), kept: null, from: 0, to: 0, next: "timer" };
        log("edit facts: " + last.why);
        armRetry();
        return;
      } finally { c.close(); }
      if (!last || last.next !== "connection") return;
      // A connection full before a single answer (no room for one batch): another would be the same (the review).
      if (!last.calls) { armRetry(); return; }
      // The next opening reads the library again: a rest by how long this one's read took.
      await rest(spaced(readMs));
    }
  }

  /**
   * After a library read on `session`, or the retry's timer: a walk, in the background, unless one ran whole on this
   * connection within EVERY_MS. @param {any} session @returns {boolean} whether one started
   */
  function start(session) {
    if (!deps.keep || (!session && !deps.fresh) || !deps.on()) return false;   // no keeper (a test's stage1): no walk
    if (!restored) restore();
    if (running) { if (walkedOn !== session) pending = session; return false; }   // a new connection's read: after this walk
    // A whole pass stands EVERY_MS, whichever connection asks: one takes several connections now (v2.0.3-t17).
    if (!pass && wasWhole && now() - lastWholeAt < everyMs) return false;
    if ((deps.fresh || notBeforeOn === session) && now() < notBefore) return false;
    if (retryTimer && notBeforeOn !== session) { clearTimer(retryTimer); retryTimer = null; }
    running = true; stopped = false; walkedOn = session;
    (deps.fresh ? onOwn() : walk(session))
      .catch((e) => {
        notBefore = now() + retryMs;
        last = { at: now(), albums: 0, read: 0, unpaired: 0, calls: 0, whole: false, why: "the walk failed: " + String(e && e.message), kept: null, from: 0, to: 0 };
        log("edit facts: " + last.why);
      })
      .finally(() => { running = false; if (pending) { const q = pending; pending = null; start(q); } });
    return true;
  }

  return {
    start,
    /** Native mode off: a walk under way ends at its next call, keeping what it has read; no retry. */
    stop() { stopped = true; if (retryTimer) { clearTimer(retryTimer); retryTimer = null; } if (wake) wake(); },
    /** pass: a pass cut short that will go on (how far it has come, of how many). */
    status: () => ({ running, last, pass: pass ? { at: pass.base + pass.at, albums: pass.base + pass.albums.length } : null }),
  };
}

/**
 * What reads Roon's values into facts — this file, edit-info.js and release-facts.js — as a digest (2.1.2-t9, the review):
 * a whole pass kept by other code, an update that changed how they are read, is not this code's.
 */
const READER = (() => {
  try {
    const files = [__filename, require.resolve("./edit-info"), require.resolve("../release-facts")];
    return crypto.createHash("sha256").update(files.map((f) => fs.readFileSync(f, "utf8")).join("\u0000")).digest("hex").slice(0, 16);
  } catch (e) { return ""; }   // unreadable (a bundled build): no pass kept is ever this code's, so each start walks, as before t9
})();

/**
 * The walk's last whole pass kept in `file` (file-cache.js sibling, 2.1.2-t9) for the Core it was walked on and the code
 * that read it (READER): another Core's (Rouen moved to another server), another code's, or one kept with no Core known
 * is never read.
 * @param {{ read(): any, write(v: any): void }} file @param {() => string} coreId  the Core paired now, or ""
 * @returns {{ read(): any, write(v: any): void }}
 */
function savedFor(file, coreId) {
  return {
    read() {
      const v = file.read();
      return v && typeof v === "object" && v.coreId && v.coreId === coreId() && v.reader && v.reader === READER ? v : null;
    },
    write(v) { file.write(Object.assign({}, v, { coreId: coreId(), reader: READER })); },
  };
}

module.exports = { createEditFacts, savedFor, READER, kindsFromRoon, factsOf, itemsOf, BATCH, PAUSE_MS, EVERY_MS, RETRY_MS, KEEP_EVERY, WAIT_MAX, ROOM, OWN_ROOM, MAX_CONNECTIONS,
  SPACE, SPACE_MAX_MS };
