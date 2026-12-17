// @ts-check
"use strict";
/*
 * version-page.js — a version of an album opened as an album page of its own (dev/design/album-versions.md §3.3,
 * 2.1.2-t11; the owner, 2026-12-16: "They must open the proper album view screens. All screen types and sizes"):
 *
 *   the copy       versions.js's, by the id its read gave it (a library copy, one of the library's other releases, a
 *                  TIDAL or Qobuz release)
 *   its page       Library::GetAlbum on the copy by its object (proven, native-remote.md §16.6; on a TIDAL or Qobuz
 *                  album, §19.13), its tracks as a library album's page shows them, hidden ones too (album-page.js
 *                  pageOf, §19.6); its title, artist and cover from its Album, else its AlbumLite
 *   its plays      the whole copy by PlayAlbum with the play's priority, the copy by its object as versions.js has
 *                  sent it since t16 (play.js streamed, §19.17): Play Now, Shuffle, Add Next, Queue, Start Radio
 *   a track's      PlayTrack on the page's Track (play.js playlistTrack, §19.5): Play Now, Add Next, Queue
 *
 * GetAlbum is sent in the connection's turn (waiting for it at most as long as a play does) and its answer waited for
 * outside it: a library copy's as album-page.js sends it, a streaming one's as streaming-album.js does (the server asks
 * the service, so longer, and not late: its answer names an object the server then holds). Not yet (`wait`), and the
 * page asks again: native mode connecting, the library not read on this connection, the connection being checked, the
 * server busy or not answering in time (the owner's log, 2026-12-16 22:22: a version's read went unanswered while the
 * server was slow, and its sheet showed the bare error). The copy's Album is kept per connection by the copy's id (the
 * last KEEP), its page made afresh from it each time; a play finds it there, or reads it first. Read only, but the plays.
 */
const { BinaryReader, BinaryWriter } = require("./wire");
const { SIG } = require("./methods");
const { P, isRef, field, waitFor } = require("./objects");
const { noRoom } = require("./find");
const { pageOf } = require("./album-page");
const { imageKeyOf } = require("./locations");
const { unanswered } = require("./versions");
const { TURN_WAIT_MS } = require("./play");

/** How long the Album, then its tracks and their artists, are waited for; a streaming copy's call's own limit. */
const ANSWER_MS = 8000, STREAM_CALL_MS = 20000;
/** How many copies' Albums are kept per connection. */
const KEEP = 20;
/** The page's plays, as a library album's (album-page.js ACTIONS); Shuffle is the album view's own (album-actions.js). */
const ACTIONS = Object.freeze([{ kind: "play_now", title: "Play Now" }, { kind: "play_next", title: "Add Next" },
  { kind: "queue", title: "Queue" }, { kind: "shuffle", title: "Shuffle" }, { kind: "radio", title: "Start Radio" }]);

/**
 * @typedef {{ why: string, wait?: boolean }} Why
 * @typedef {import("./versions").Version} Version
 * @typedef {{ title: string, subtitle: string, image_key: string | null }} Shown
 * @typedef {{ album: Shown, tracks: Array<{ oid: string, title: string, subtitle: string, disc?: number, seconds?: number, session: any }>,
 *             discs: string[] | null, version: { id: string, name: string, format: string | null, where: string },
 *             copy: string, session: any }} Page
 * @typedef {{ ok: true, invoked: string } | { notSent: string } | { error: string }} Played
 */

/** A string member of an object, trimmed, or null. @param {any} o @param {string} name */
const said = (o, name) => { const v = field(o, name); return typeof v === "string" && v.trim() ? v.trim() : null; };

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           on: () => boolean, versions: { versionIn(title: string, artist: string, id: string): Promise<{ found: Version } | { read: false, why: string, wait?: boolean }> },
 *           play: () => (null | { streamed(it: any, zoneId: string, kind: string): Promise<Played>, playlistTrack(t: any, zoneId: string, kind: string): Promise<Played> }),
 *           normalize?: (s: string) => string, log?: (line: string) => void, waitMs?: number, answerMs?: number, keep?: number }} deps
 *   keep: how many copies' Albums are kept a connection (tests; KEEP)
 */
function createVersionPage(deps) {
  const log = deps.log || (() => {});
  const norm = deps.normalize || ((/** @type {string} */ s) => s.trim().toLowerCase());
  /** Per connection: each copy's Album object id and the copy's own, by the copy's id, the latest used last. @type {WeakMap<object, Map<string, { ref: bigint, version: Version }>>} */
  const kept = new WeakMap();
  const keptFor = (/** @type {any} */ s) => { let k = kept.get(s); if (!k) { k = new Map(); kept.set(s, k); } return k; };

  /** The connection, or why not yet. @returns {{ s: any } | Why} */
  function ready() {
    const why = deps.off();
    if (why) return deps.on() ? { why, wait: true } : { why };
    const s = deps.link ? deps.link.session() : null;
    if (!s) return { why: "Native mode isn't connected to your server right now.", wait: true };
    // A connection being checked: the versions' own read (versionIn) says so.
    return { s };
  }

  /**
   * The page an Album held makes, or undefined while it isn't whole.
   * @param {any} s @param {any} o  the copy's Album @param {Version} v @param {string} artist  the artist asked for
   * @returns {Page | undefined}
   */
  function made(s, o, v, artist) {
    const page = pageOf(s.graph, o.fields, s);
    if (!page || !page.tracks.length) return undefined;
    const lite = s.graph.get(BigInt(v.oid));
    const of = (/** @type {string} */ name) => said(o, name) || (lite && lite.loaded ? said(lite, name) : null);
    return { album: { title: of("Title") || v.name, subtitle: of("PerformedBy") || artist,
      image_key: imageKeyOf(s.graph, o) || (lite && lite.loaded ? imageKeyOf(s.graph, lite) : null) },
    // Each track's length, as the Album's Tracks carry it (native-remote.md §16.6; 0 when left out, its default).
    tracks: page.tracks.map((t) => { const x = s.graph.get(BigInt(t.oid)), n = Number(x ? field(x, "LengthSeconds") : 0);
      return Object.assign({}, t, Number.isFinite(n) && n > 0 ? { seconds: Math.round(n) } : {}); }),
    discs: page.discs, version: { id: v.id, name: v.name, format: v.format, where: v.where }, copy: v.oid, session: s };
  }

  /**
   * Inside the turn: the copy found, its page made from the Album kept, or GetAlbum sent and its answer to wait for.
   * @param {string} title @param {string} artist @param {string} id
   * @returns {Promise<{ page: Page } | Why | { sent: { s: any, p: Promise<any>, version: Version } }>}
   */
  async function askIn(title, artist, id) {
    const r = ready();
    if (!("s" in r)) return r;
    const got = await deps.versions.versionIn(title, artist, id);
    if (!("found" in got)) return got.wait ? { why: got.why, wait: true } : { why: got.why };
    const s = r.s, v = got.found;
    if ((deps.link ? deps.link.session() : null) !== s) return { why: "The connection to your server changed.", wait: true };
    const k = keptFor(s), had = k.get(id);
    const o = had ? s.graph.get(had.ref) : null;
    const page = o && o.loaded ? made(s, o, v, artist) : undefined;
    if (page) { k.delete(id); k.set(id, /** @type {{ ref: bigint, version: Version }} */ (had)); return { page }; }
    const full = noRoom(s);
    if (full) return { why: full, wait: true };
    const arg = new BinaryWriter().long(BigInt(v.oid)).toBuffer();
    // A streaming copy as streaming-album.js asks for one: the server asks the service, and its answer names an object it holds.
    const p = v.group === "streaming" ? s.g.call(s.root.library.oid, SIG.getAlbum, arg, { timeoutMs: STREAM_CALL_MS, late: false })
      : s.g.call(s.root.library.oid, SIG.getAlbum, arg);
    p.catch(() => {});   // taken below, once awaited outside the turn; this keeps it from going unhandled meanwhile
    return { sent: { s, p, version: v } };
  }

  /**
   * The copy's page: kept, or read.
   * @param {string} title  the album's, as its page asked for its versions @param {string} artist @param {string} id
   * @returns {Promise<{ page: Page } | Why>}
   */
  async function read(title, artist, id) {
    const now = ready();
    if (!("s" in now)) return now;
    let gaveUp = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @type {Promise<Why>} */
    const late = new Promise((resolve) => {
      timer = setTimeout(() => { gaveUp = true; resolve({ why: "Your server was busy (a library read) for longer than a page waits.", wait: true }); },
        deps.waitMs ?? TURN_WAIT_MS);
    });
    const asked = await Promise.race([late, deps.inTurn(() => {
      if (timer) clearTimeout(timer);
      return gaveUp ? Promise.resolve(/** @type {Why} */ ({ why: "given up on", wait: true })) : askIn(title, artist, id);
    })]);
    if (!("sent" in asked)) return asked;
    const { s, p, version } = asked.sent;
    /** @type {{ v: any } | { e: any }} */
    const got = await p.then((v) => ({ v }), (e) => ({ e }));
    if ("e" in got) return { why: unanswered(got.e), wait: true };
    if (!got.v || !got.v.success) return { why: `Your server refused the version ("${got.v ? got.v.status : "no answer"}").` };
    if ((deps.link ? deps.link.session() : null) !== s) return { why: "The connection to your server changed.", wait: true };
    const v = s.graph.readValue(new BinaryReader(got.v.payload), P.Object);
    if (!isRef(v)) return { why: "Your server's answer named no album." };
    const ref = BigInt(v.$ref), ms = deps.answerMs ?? ANSWER_MS;
    const o = await waitFor(ms, () => { const x = s.graph.get(ref); return x && x.loaded ? x : undefined; });
    if (!o) return { why: "Your server's album hadn't arrived.", wait: true };
    const page = await waitFor(ms, () => made(s, o, version, artist));
    if (!page) return { why: pageOf(s.graph, o.fields, s) ? "Your server's album shows no tracks." : "Your server's album came without all its tracks and their artists.", wait: !pageOf(s.graph, o.fields, s) };
    const k = keptFor(s);
    k.delete(id);
    k.set(id, { ref, version });
    while (k.size > (deps.keep ?? KEEP)) k.delete(/** @type {string} */ (k.keys().next().value));
    log(`[version page] "${title}" (${version.name}): ${page.tracks.length} tracks from your server`);
    return { page };
  }

  return {
    read,

    /**
     * The whole copy played on the zone or output `zoneId`.
     * @param {string} title @param {string} artist @param {string} id @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    async play(title, artist, id, zoneId, kind) {
      const player = deps.play();
      if (!player) return { notSent: "Native mode is off." };
      const got = await read(title, artist, id);
      if (!("page" in got)) return { notSent: got.why };
      const { page } = got;
      return player.streamed({ what: "album", oid: BigInt(page.copy), title: `${page.album.title} (${page.version.name})`, session: page.session }, zoneId, kind);
    },

    /**
     * One track of the copy played: the one at `index` on its page, when its title is the one asked for (a page read
     * afresh since may hold others).
     * @param {string} title @param {string} artist @param {string} id @param {number} index @param {string} trackTitle
     * @param {string} zoneId @param {string} kind
     * @returns {Promise<Played & { track?: string }>}
     */
    async track(title, artist, id, index, trackTitle, zoneId, kind) {
      const player = deps.play();
      if (!player) return { notSent: "Native mode is off." };
      const got = await read(title, artist, id);
      if (!("page" in got)) return { notSent: got.why };
      const t = got.page.tracks[index];
      if (!t || norm(t.title) !== norm(trackTitle || "")) return { notSent: "This version's page has changed: open it again." };
      const r = await player.playlistTrack(t, zoneId, kind);
      return "ok" in r ? Object.assign({ track: t.title }, r) : r;
    },
  };
}

module.exports = { createVersionPage, ACTIONS };
