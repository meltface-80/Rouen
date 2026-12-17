// @ts-check
"use strict";
/*
 * album-page.js — a library album's page from the server's own album (dev/design/native-remote.md §19.5, 2.0.10-t5):
 * Library::GetAlbum (proven, §16.6), and its tracks shown by the rules of the official browse's own album page on the
 * server (Universe.cs LoadAlbum and MakeTrackItem), so Rouen's page shows what the official one did, a duplicate as
 * itself. Read only. Every track is shown, hidden ones too, as LoadAlbum shows them with Roon's "Show hidden" on (2.0.10-t6,
 * §19.6): what plays is the same, PlayAlbum's includehidden being true, and a copy hidden as a duplicate has no others.
 *
 * GetAlbum is sent in the connection's turn (waiting for it at most as long as a play does); its Album, its tracks, their
 * credits and the artists those name are waited for outside it. What the server answered with is what is shown: its
 * IsLoading is not waited out, as LoadAlbum does not. The Album is kept per connection (the last KEEP, the latest used
 * last), and its page made afresh from it each time, so what the server pushes to it since (a title corrected, an import)
 * is shown, and opening it again asks nothing and needs no turn; each track carries the connection it was read on, as
 * its object id names it there alone. Anything short of a whole page says why, and the caller opens the album the
 * official way.
 */
const { BinaryReader, BinaryWriter } = require("./wire");
const { SIG } = require("./methods");
const { P, isRef, memberOf, waitFor } = require("./objects");
const { noRoom } = require("./find");
const { itemsOf, membersOf } = require("./versions");
const { mergeKey } = require("./merge-key");
const { TURN_WAIT_MS } = require("./play");

/** How long the Album, then its tracks and their artists, are waited for. */
const ANSWER_MS = 3000;
/** How many albums' pages are kept per connection. */
const KEEP = 50;
/** CreditType (Roon.Broker.Api.dll): the credits a track's line names, MakeTrackItem's four. */
const LINE_TYPES = new Set([1 /* Composer */, 2 /* Conductor */, 3 /* MainPerformer */, 5 /* Ensemble */]);

/**
 * @typedef {{ oid: string, title: string, subtitle: string, disc?: number, session: any }} PageTrack
 * @typedef {{ tracks: PageTrack[], discs: string[] | null, box?: Array<{ n: number, title: string | null }> | null }} Page
 *   box: a box set's discs (dev/design/box-sets.md §2), each by its MediaNumber and its own title, in the order of discs
 * @typedef {{ page: Page } | { why: string, wait?: boolean }} Read  wait: not yet, what passes (#134, 2.1.2): native mode
 *   on and not ready, the connection being checked or busy, the album unanswered or not all come
 */

/** A loaded object's members by reference, or the struct itself; undefined while a referenced one hasn't come. @param {any} graph @param {any} v */
function loadedOf(graph, v) {
  if (isRef(v)) { const o = graph.get(BigInt(v.$ref)); return o && o.loaded ? o.fields : undefined; }
  return v && typeof v === "object" && !Buffer.isBuffer(v) ? v : null;
}

/** Whether a list member is a list by reference that hasn't come yet. @param {any} graph @param {any} holder @param {string} name */
const listLate = (graph, holder, name) => { const v = memberOf(holder, name); return isRef(v) && loadedOf(graph, v) === undefined; };

/**
 * A track's line, as MakeTrackItem writes it without the album artist: its credits of the four types, in their order,
 * each performer neither Various Artists nor Unknown Composer, a name whose merge key came before left out; joined by
 * ", "; none: "Various Artists". undefined while a performer it names hasn't come.
 * @param {any} graph @param {any} track  the Track's members
 * @returns {string | undefined}
 */
function lineOf(graph, track) {
  const got = lineNamesOf(graph, track);
  return got === undefined ? undefined : got.names.length ? got.names.join(", ") : "Various Artists";
}

/**
 * The names a track's line is made of (lineOf), and the merge keys they had; undefined while a performer it names
 * hasn't come. A playlist's row adds its album's artist by them (playlist-rows.js, 2.0.10-t12).
 * @param {any} graph @param {any} track  the Track's members
 * @returns {{ names: string[], seen: Set<string> } | undefined}
 */
function lineNamesOf(graph, track) {
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {string[]} */
  const names = [];
  if (listLate(graph, track, "Credits")) return undefined;
  for (const c of itemsOf(graph, track, "Credits")) {
    const credit = loadedOf(graph, c);
    if (credit === undefined) return undefined;
    if (!credit || !LINE_TYPES.has(Number(memberOf(credit, "Type")))) continue;
    const who = loadedOf(graph, memberOf(credit, "Performer"));
    if (who === undefined) return undefined;
    if (!who || memberOf(who, "IsVariousArtists") === true || memberOf(who, "IsUnknownComposer") === true) continue;
    const name = memberOf(who, "Name");
    if (typeof name !== "string") return undefined;
    const key = mergeKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return { names, seen };
}

/**
 * The page the Album makes, as LoadAlbum makes it, or undefined while something it needs hasn't come.
 * @param {any} graph @param {any} album  the Album's members @param {any} session
 * @returns {Page | undefined}
 */
function pageOf(graph, album, session) {
  if (listLate(graph, album, "Tracks")) return undefined;
  /** @type {Array<{ oid: string, title: string, subtitle: string, medium: number }>} */
  const shown = [];
  for (const ref of itemsOf(graph, album, "Tracks")) {
    if (!isRef(ref)) return undefined;   // a Track is an object of its own: what plays it is its id
    const t = loadedOf(graph, ref);
    if (!t) return undefined;
    const title = memberOf(t, "Title");
    const subtitle = lineOf(graph, t);
    if (typeof title !== "string" || subtitle === undefined) return undefined;
    shown.push({ oid: String(ref.$ref), title, subtitle, medium: Number(memberOf(t, "MediaNumber")) || 1 });
  }
  const media = [...new Set(shown.map((t) => t.medium))].sort((a, b) => a - b);
  if (media.length > 1 && listLate(graph, album, "Discs")) return undefined;
  if (media.length < 2) return { tracks: shown.map((t) => ({ oid: t.oid, title: t.title, subtitle: t.subtitle, session })), discs: null, box: null };
  /** Each disc's own title, by its MediaNumber, where the album's Discs name one. @type {Map<number, string>} */
  const named = new Map();
  for (const d of itemsOf(graph, album, "Discs")) {
    const disc = membersOf(graph, d), title = disc ? memberOf(disc, "Title") : null;
    if (typeof title === "string" && title.trim()) named.set(Number(memberOf(disc, "MediaNumber")), title.trim());
  }
  // A box set: two or more discs, one at least that the server names (box-sets.md §2, the owner's answer 1).
  const box = media.map((m) => ({ n: m, title: named.get(m) || null }));
  return {
    tracks: shown.map((t) => ({ oid: t.oid, title: t.title, subtitle: t.subtitle, disc: media.indexOf(t.medium) + 1, session })),
    discs: media.map((m) => "Disc " + m + (named.has(m) ? ": " + named.get(m) : "")),
    box: box.some((d) => d.title) ? box : null,
  };
}

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           inForce: () => (any[] | null), log?: (line: string) => void, waitMs?: number, answerMs?: number,
 *           sent?: (album: any) => boolean, sentOff?: () => string | null, on?: () => boolean }} deps
 *   off: why the library in force can't be used on this connection (stage1.js readsOff), or null; inForce: its albums;
 *   sent: whether an album is one the server sent this connection for the live wall (live-albums.js, native-remote.md
 *   §19.30), whose page is read before the library is, under sentOff (native mode's on and not checking) instead of off;
 *   on: native mode on (stage1.js), when off's reason passes
 */
function createAlbumPage(deps) {
  const log = deps.log || (() => {});
  /** Per connection: each album's Album object id, by the album's object id, the latest used last. @type {WeakMap<object, Map<string, bigint>>} */
  const kept = new WeakMap();
  const keptFor = (/** @type {any} */ s) => { let k = kept.get(s); if (!k) { k = new Map(); kept.set(s, k); } return k; };

  /**
   * The connection, ready for this album, or why not; and its page made from the Album kept, if it can be.
   * @param {any} album
   * @returns {{ why: string, wait?: boolean } | { s: any, page: Page | undefined }}
   */
  function ready(album) {
    const list = deps.inForce();
    const live = !(album && list && list.includes(album)) && !!deps.sent && deps.sent(album);
    const why = live && deps.sentOff ? deps.sentOff() : deps.off();
    if (why) return deps.on && deps.on() ? { why, wait: true } : { why };
    const s = deps.link ? deps.link.session() : null;
    if (!s) return { why: "Rouen isn't connected to your server.", wait: true };
    if (s.g.uncertain()) return { why: "The connection to your server is being checked.", wait: true };
    if (!live && (!album || !list || !list.includes(album))) return { why: "That album isn't in the library as last read on this connection." };
    const k = keptFor(s), id = String(album.oid), ref = k.get(id);
    const o = ref === undefined ? null : s.graph.get(ref);
    const made = o && o.loaded ? pageOf(s.graph, o.fields, s) : undefined;
    const page = made && made.tracks.length ? made : undefined;
    if (page) { k.delete(id); k.set(id, /** @type {bigint} */ (ref)); }
    return { s, page };
  }

  /**
   * Inside the turn: the page from the Album kept, or GetAlbum sent and its Album to wait for.
   * @param {any} album
   * @returns {Promise<Read | { coming: { s: any, ref: bigint } }>}
   */
  async function askIn(album) {
    const r = ready(album);
    if ("why" in r) return r;
    if (r.page) return { page: r.page };
    const s = r.s;
    const full = noRoom(s);
    if (full) return { why: full };
    /** @type {{ success: boolean, status?: string, payload: Buffer }} */
    let res;
    try { res = await s.g.call(s.root.library.oid, SIG.getAlbum, new BinaryWriter().long(BigInt(album.oid)).toBuffer()); }
    catch (e) { return { why: "Your server didn't answer for the album (" + String(e && /** @type {any} */ (e).message) + ").", wait: true }; }
    if (!res.success) return { why: `Your server refused the album ("${res.status}").` };
    const v = s.graph.readValue(new BinaryReader(res.payload), P.Object);
    if (!isRef(v)) return { why: "Your server's answer named no album." };
    return { coming: { s, ref: BigInt(v.$ref) } };
  }

  return {
    /**
     * A library album's page: its shown tracks and its discs, or why not.
     * @param {any} album  a record's `roon` (lib/roon-direct/albums.js RoonAlbum)
     * @returns {Promise<Read>}
     */
    async read(album) {
      // An album opened before needs no turn: its page is made from the Album the connection holds.
      const now = ready(album);
      if ("why" in now) return now;
      if (now.page) return { page: now.page };
      let gaveUp = false;
      /** @type {ReturnType<typeof setTimeout> | null} */
      let timer = null;
      /** @type {Promise<{ why: string, wait: boolean }>} */
      const late = new Promise((resolve) => {
        timer = setTimeout(() => { gaveUp = true; resolve({ why: "Your server was busy (a library read) for longer than a page waits.", wait: true }); },
          deps.waitMs ?? TURN_WAIT_MS);
      });
      const asked = await Promise.race([late, deps.inTurn(() => {
        if (timer) clearTimeout(timer);
        return gaveUp ? Promise.resolve({ why: "given up on" }) : askIn(album);
      })]);
      if (!("coming" in asked)) return asked;
      const { s, ref } = asked.coming;
      const ms = deps.answerMs ?? ANSWER_MS;
      const o = await waitFor(ms, () => { const x = s.graph.get(ref); return x && x.loaded ? x : undefined; });
      if (!o) return { why: "Your server's album hadn't arrived.", wait: true };
      const page = await waitFor(ms, () => pageOf(s.graph, o.fields, s));
      if (!page) return { why: "Your server's album came without all its tracks and their artists.", wait: true };
      if (!page.tracks.length) return { why: "Your server's album shows no tracks." };
      const k = keptFor(s);
      k.delete(String(album.oid));
      k.set(String(album.oid), ref);
      while (k.size > KEEP) k.delete(/** @type {string} */ (k.keys().next().value));
      log(`[album page] "${album.title}": ${page.tracks.length} tracks from your server`);
      return { page };
    },
  };
}

module.exports = { createAlbumPage, pageOf, lineOf, lineNamesOf, loadedOf, KEEP };
