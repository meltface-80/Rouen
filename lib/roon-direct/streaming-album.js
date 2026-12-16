// @ts-check
"use strict";
/*
 * streaming-album.js — a TIDAL or Qobuz album's page from your server itself (dev/design/native-remote.md §19.13,
 * 2.0.10-t14), opened from a list the server sent (streaming-levels.js) or an artist's page (streaming-artist.js,
 * §19.14, 2.0.10-t15), as its own browse makes it (a playlist's page is streaming-playlist.js's, §19.15) (Universe.cs
 * LoadAlbum): the album the list holds at that place, by Library::GetAlbum (proven, §16.6), and its page
 *
 *   "Play Album"   its menu: Play Now, Add Next, Queue, Start Radio (PlayAlbum's, in that order)
 *   a track        MakeTrackItem without the album artist: "N. Title", or "M-N Title" when a track is off disc 1; its
 *                  credits' line (album-page.js lineOf)
 *
 * The album is the list's item at the place asked for when its title is the one asked for, else the first of that
 * title; the list read on this connection (kept a minute), or read again. GetAlbum sent in a turn, its answer awaited
 * outside it (the server asks the service's cloud for it), then every track, its credits and their artists waited for;
 * kept per connection while all of it stays in the graph, a refusal remembered a minute, one request for an album at a time.
 * A track hidden (LoadAlbum leaves those out, as the official browse shows them): the official page, so its places stay
 * the official ones. Read only: its plays are streaming-play.js's (§19.17), from what held() finds kept; the rest the
 * official browse's, by the path and the places this page gave, which are the official ones. Anything short of a whole
 * page says why, and the official browse opens it.
 */
const { BinaryWriter, BinaryReader } = require("./wire");
const { SIG } = require("./methods");
const { P, isRef, memberOf, waitFor } = require("./objects");
const { itemsOf } = require("./versions");
const { loadedOf, lineOf } = require("./album-page");
const { nodeAt, leafAt, placeOf } = require("./streaming-tree");
const { shownOf } = require("./streaming-levels");
const { TURN_WAIT_MS } = require("./play");

/** The album's answer: the server asks the service for it, so it is given longer than a call's 10 s. */
const CALL_MS = 20000, ANSWER_MS = 8000, KEEP = 20, KEEP_MS = 60000;
/** What room a page needs: find.js's reserve. */
const RESERVE = 25000;
/** PlayAlbum's menu, as Universe.cs makes it (album-open.js classifyAction's kinds). */
const ACTIONS = Object.freeze([{ kind: "play_now", title: "Play Now" }, { kind: "play_next", title: "Add Next" },
  { kind: "queue", title: "Queue" }, { kind: "radio", title: "Start Radio" }]);

/**
 * @typedef {{ notSent: string }} NotSent
 * @typedef {{ title: string, subtitle: string, pos: number }} PageTrack
 * @typedef {{ title: string, subtitle: string, oid: bigint }} Track  oid: its Track on the connection it was read on
 * @typedef {{ tracks: Track[], album: bigint }} Tracks  album: the Album GetAlbum answered
 */


/**
 * The album's tracks as LoadAlbum shows them, or undefined while one hasn't all come; null when one is hidden (the
 * official page leaves it out, and its places would no longer be this one's) or isn't an object.
 * @param {any} graph @param {any} album  the Album's members
 * @returns {Track[] | null | undefined}
 */
function tracksOf(graph, album) {
  const v = memberOf(album, "Tracks");
  if (isRef(v) && loadedOf(graph, v) === undefined) return undefined;
  /** @type {Array<{ title: string, subtitle: string, medium: number, number: number, oid: bigint }>} */
  const out = [];
  for (const ref of itemsOf(graph, album, "Tracks")) {
    if (!isRef(ref)) return null;
    const t = loadedOf(graph, ref);
    if (!t) return undefined;
    if (memberOf(t, "IsHidden") === true) return null;
    const title = memberOf(t, "Title"), line = lineOf(graph, t);
    if (typeof title !== "string" || line === undefined) return undefined;
    out.push({ title, subtitle: line, medium: Number(memberOf(t, "MediaNumber")) || 1, number: Number(memberOf(t, "TrackNumber")) || 0, oid: BigInt(ref.$ref) });
  }
  const discs = out.some((t) => t.medium !== 1);
  return out.map((t) => ({ title: (discs ? `${t.medium}-${t.number} ` : `${t.number}. `) + t.title, subtitle: t.subtitle, oid: t.oid }));
}

/**
 * An album's page in the official answer's shape (LoadAlbum's: "Play Album", then its tracks, each its place after it).
 * @param {Track[]} tracks @param {string} title  the item it was opened from's @param {any} self  that item, at its place
 */
function pageOf(tracks, title, self) {
  /** @type {PageTrack[]} */
  const rows = tracks.map((t, i) => ({ title: t.title, subtitle: t.subtitle, pos: i + 1 }));   // names already, as the official line reads
  return { title, count: tracks.length + 1, offset: 0, items: [],
    page: { kind: "album", menu: "Play Album", self, actions: ACTIONS.map((a) => Object.assign({}, a)), tracks: rows, shown: tracks.length + 1 } };
}

/**
 * @param {{ levels: { listAt: (service: "tidal" | "qobuz", path: Array<[string, number]>, only?: boolean) => Promise<{ items: any[], refs: any[], s: any } | NotSent>,
 *             kindOf: (service: "tidal" | "qobuz", path: Array<[string, number]>) => string | null,
 *             level: (service: string, path: Array<[string, number]>, offset: number, count: number) => Promise<any> },
 *           artist?: { isArtist: (service: "tidal" | "qobuz", path: Array<[string, number]>) => boolean,
 *             albumsOf: (service: "tidal" | "qobuz", path: Array<[string, number]>, only?: boolean) => Promise<any>,
 *             page: (service: "tidal" | "qobuz", path: Array<[string, number]>) => Promise<any> },
 *           playlist?: { isPlaylist: (service: "tidal" | "qobuz", path: Array<[string, number]>) => boolean,
 *             page: (service: "tidal" | "qobuz", path: Array<[string, number]>) => Promise<any> },
 *           link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           log?: (line: string) => void, waitMs?: number, callMs?: number, answerMs?: number, now?: () => number }} deps
 */
function createStreamingAlbum(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  /** Per connection, an album's Album object, by the list's album object, the latest used last. @type {WeakMap<object, Map<string, bigint>>} */
  const kept = new WeakMap();

  /** fn in the connection's turn, or why not when it isn't free within a play's wait. @template T @param {() => Promise<T>} fn */
  function turn(fn) {
    let gaveUp = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @type {Promise<NotSent>} */
    const late = new Promise((resolve) => {
      timer = setTimeout(() => { gaveUp = true; resolve({ notSent: "Your server was busy (a library read) for longer than a page waits." }); },
        deps.waitMs ?? TURN_WAIT_MS);
    });
    return Promise.race([late, deps.inTurn(() => {
      if (timer) clearTimeout(timer);
      return gaveUp ? Promise.resolve(/** @type {T | NotSent} */ ({ notSent: "given up on" })) : /** @type {Promise<T | NotSent>} */ (fn());
    })]);
  }

  /** Per connection, an album asked for meanwhile (the same request), and why one wasn't read with when (a minute: the official page at once). */
  /** @type {WeakMap<object, Map<string, Promise<Tracks | NotSent>>>} */
  const asking = new WeakMap();
  /** @type {WeakMap<object, Map<string, { at: number, why: string }>>} */
  const failed = new WeakMap();
  /** @template V @param {WeakMap<object, Map<string, V>>} wm @param {object} s */
  const mapOf = (wm, s) => { let m = wm.get(s); if (!m) wm.set(s, (m = new Map())); return m; };
  /** @param {Map<string, any>} m @param {string} key @param {any} v  the latest KEEP kept */
  const keep = (m, key, v) => { m.delete(key); m.set(key, v); while (m.size > KEEP) m.delete(/** @type {string} */ (m.keys().next().value)); };

  /**
   * The list's album's tracks: from the Album kept when it is all still there, else asked for; or why not. Asked for
   * again while asked: the same request; refused or not whole within a minute: not asked again. `only`: the Album kept
   * or why not, never asked for.
   * @param {any} s @param {bigint} lite  the list's album object @param {boolean} [only]
   * @returns {Promise<Tracks | NotSent>}
   */
  async function tracksFor(s, lite, only = false) {
    const id = String(lite), k = mapOf(kept, s), was = k.get(id);
    const had = was === undefined ? null : s.graph.get(was);
    const whole = had && had.loaded ? tracksOf(s.graph, had.fields) : undefined;
    if (whole) { keep(k, id, was); return { tracks: whole, album: /** @type {bigint} */ (was) }; }
    if (only) return { notSent: "That album isn't kept whole: the official way plays it." };
    if (was !== undefined) k.delete(id);   // something of it has gone from the graph since: asked for afresh
    const bad = mapOf(failed, s).get(id);
    if (bad && now() - bad.at < KEEP_MS) return { notSent: bad.why + " (a minute ago)" };
    const under = mapOf(asking, s), going = under.get(id);
    if (going) return going;
    const p = ask(s, lite).then((r) => { if ("notSent" in r && r.server) keep(mapOf(failed, s), id, { at: now(), why: r.notSent }); return r; })
      .finally(() => { under.delete(id); });
    under.set(id, p);
    return p;
  }

  /**
   * GetAlbum sent in a turn and answered outside it, then its tracks waited for; or why not (`server`: the server's
   * own answer, remembered a minute).
   * @param {any} s @param {bigint} lite
   * @returns {Promise<Tracks | (NotSent & { server?: true })>}
   */
  async function ask(s, lite) {
    /** @param {string} why @returns {NotSent & { server: true }} */
    const fail = (why) => ({ notSent: why, server: true });
    /** @type {{ p: Promise<any> } | NotSent} */
    const sent = await turn(async () => {
      const why = deps.off();
      if (why) return { notSent: why };
      if ((deps.link ? deps.link.session() : null) !== s) return { notSent: "The connection to your server changed." };
      if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
      if (s.graph.maxObjects - s.graph.objects.size < RESERVE) return { notSent: "The connection to your server has too little room left for this album." };
      // Not late (methods.js PLAIN): its answer names an object the server then holds (native-remote.md §19.13).
      const p = s.g.call(s.root.library.oid, SIG.getAlbum, new BinaryWriter().long(lite).toBuffer(), { timeoutMs: deps.callMs ?? CALL_MS, late: false });
      p.catch(() => {});   // taken below, once awaited outside the turn; this keeps it from going unhandled meanwhile
      return { p };
    });
    if ("notSent" in sent) return sent;
    /** @type {{ v: any } | { e: any }} */
    const got = await sent.p.then((v) => ({ v }), (e) => ({ e }));
    if ("e" in got) return fail(`Your server didn't answer for the album (${String(got.e && got.e.message)}).`);
    if (!got.v || !got.v.success) return fail(`Your server refused the album ("${got.v ? got.v.status : "no answer"}").`);
    if ((deps.link ? deps.link.session() : null) !== s) return { notSent: "The connection to your server changed." };
    const v = s.graph.readValue(new BinaryReader(got.v.payload), P.Object);
    if (!isRef(v)) return fail("Your server's answer named no album.");
    const ref = BigInt(v.$ref);
    const ms = deps.answerMs ?? ANSWER_MS;
    const o = await waitFor(ms, () => { const x = s.graph.get(ref); return x && x.loaded ? x : undefined; });
    if (!o) return fail("Your server's album hadn't arrived.");
    const tracks = await waitFor(ms, () => tracksOf(s.graph, o.fields));
    if (tracks === null) return fail("Your server's album holds a hidden track (the official page leaves it out).");
    if (!tracks) return fail("Your server's album came without all its tracks and their artists.");
    if (!tracks.length) return fail("Your server's album shows no tracks.");
    keep(mapOf(kept, s), String(lite), ref);
    return { tracks, album: ref };
  }

  /**
   * The albums of the level a path names: a list of albums (§19.12), or an artist's page (§19.14); or why not.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} at @param {boolean} only  only lists kept
   * @returns {Promise<{ items: any[], refs: any[], s: any, base: number } | NotSent>}
   */
  async function albumsAt(service, at, only) {
    if (deps.levels.kindOf(service, at) === "album") {
      const list = await deps.levels.listAt(service, at, only);
      return "notSent" in list ? list : Object.assign({}, list, { base: 0 });
    }
    if (deps.artist && deps.artist.isArtist(service, at)) return deps.artist.albumsOf(service, at, only);
    return { notSent: "Not an album of a list: the official way opens it." };
  }

  /**
   * The album a path ends on, as its page shows it: its Album, its tracks (each its Track), the connection they are of,
   * its item on the level it was opened from; or why not. `only` (a play's, §19.17): only what is kept, never read,
   * and only the album at the very place asked for.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path  the list's path, then the album's step
   * @param {boolean} [only]
   * @returns {Promise<(Tracks & { s: any, item: any, self: any }) | NotSent>}
   */
  async function held(service, path, only = false) {
    const list = await albumsAt(service, path.slice(0, -1), only);
    if ("notSent" in list) return list;
    const [title, pos] = path[path.length - 1];
    // Its place on the level it was opened from: a list's, or an artist's page's, after its menu (base 1).
    const at = placeOf(list.items, title, pos - list.base);
    if (at < 0) return { notSent: `"${title}" isn't on the list your server sent.` };
    if (only && at !== pos - list.base) return { notSent: `"${title}" has moved on the list.` };
    const lite = list.refs[at];
    if (!isRef(lite)) return { notSent: "Your server's list holds that album by value." };
    const got = await tracksFor(list.s, BigInt(lite.$ref), only);
    if ("notSent" in got) return { notSent: got.notSent };
    // At the place asked for, as the official page's self is.
    return { tracks: got.tracks, album: got.album, s: list.s, item: list.items[at], self: shownOf(list.items[at], pos) };
  }

  /**
   * An album's page opened from a list of albums or an artist's page, in the official answer's shape; or why not.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path  the list's path, then the album's step
   * @returns {Promise<any>}
   */
  async function page(service, path) {
    const got = await held(service, path);
    if ("notSent" in got) return got;
    const { tracks, self } = got;
    log(`[streaming] album "${self.title}": ${tracks.length} tracks from your server`);
    return pageOf(tracks, got.item.title, self);
  }

  return {
    held,
    tracksFor,
    /**
     * A level or a page of TIDAL or Qobuz from the server (streaming-levels.js's level, or an album opened from one of
     * its lists); or why not, and the official browse reads it.
     * @param {string} service @param {Array<[string, number]>} path @param {number} offset @param {number} count
     */
    async level(service, path, offset, count) {
      if ((service !== "tidal" && service !== "qobuz") || !path.length || nodeAt(service, path) || leafAt(service, path)) return deps.levels.level(service, path, offset, count);
      const why = deps.off();
      if (why) return { notSent: why };
      // A page is whole, from its start, whatever the offset (as streaming.js's own): an artist's, a playlist's (§19.15),
      // or an album's.
      if (deps.artist && deps.artist.isArtist(service, path)) return deps.artist.page(service, path);
      if (deps.playlist && deps.playlist.isPlaylist(service, path)) return deps.playlist.page(service, path);
      return page(service, path);
    },
  };
}

module.exports = { createStreamingAlbum, tracksOf, pageOf, ACTIONS };
