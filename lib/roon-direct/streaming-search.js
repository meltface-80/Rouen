// @ts-check
"use strict";
/*
 * streaming-search.js — Roon's search, as the streaming screen shows it, from your server itself
 * (dev/design/native-remote.md §19.18, 2.0.10-t19), as its own browse makes it (Universe.cs LoadSearch):
 *
 *   Library::UnifiedSearch(SearchParameters { ProfileId, Terms, MaxCount 50, MaxTopResultCount 10 }) (proven, §9.1),
 *   its result object waited for whole, then
 *
 *   the level   the top hit (the last of LoadSearch's Top… the result holds, in its order: an artist, an album's
 *               versions or a track's here; a composer or a work, the official level), then each list that holds
 *               any: Artists, Albums, Composers, Playlists, Tags, Tracks, Works, each "N Results"; "No Results" alone
 *               when none
 *   a list      Artists (MakeArtistItem: Name, "N Albums", Avatar), Albums (MakeAlbumVersionsItem: each versions'
 *               first album, as MakeAlbumItem), Playlists (MakePlaylistItem), Tracks (MakeTrackVersionsItem: each
 *               versions' first track, as MakeTrackItem); Composers, Tags and Works the official browse's
 *
 * The result is kept per connection, profile and terms a minute (the 5 latest), so the client's pages and the lists
 * opened from the level are one search; one let go (asked for again after its minute, or the oldest of more than 5)
 * is UnifiedSearchResults::Dispose()d (proven, §9.1), sent without waiting, and this side's copy of it forgotten.
 * One not shown (not whole within the wait, a top hit the official way's, a busy turn) is remembered as such the same
 * minute, so its pages and lists go the official way at once rather than each asking again.
 * The search sent in a turn, waited for no longer than a play waits for one; the result waited for outside it, every
 * list shown whole, or not sent. Nothing opened from a list is read here (an item of a list: the official way opens
 * it); `albumAt`, `playlistAt` and `trackAt` name what it shows for streaming-search-open.js (§19.19, §19.20), and
 * `held` sends one of its own for a disc's review (disc-review.js), let go once used; `seen` gives the official walk what each place it steps through
 * showed (its subtitle), so it takes that one of two of one title. Read only.
 */
const { SIG, searchArgs } = require("./methods");
const { readFlexLong } = require("./wire");
const { isRef, memberOf, waitFor } = require("./objects");
const { profileFor } = require("./session");
const { noRoom, plainCredit } = require("./find");
const { loadedOf } = require("./album-page");
const { itemOf, shownOf } = require("./streaming-levels");
const { TURN_WAIT_MS } = require("./play");

/** playlistAt's answer for the top hit, whatever its title: not the Playlists list (streaming-search-open.js opens it as an album). */
const TOP_NOT_PLAYLIST = "The search's top hit, not a playlist.";
const MAX_COUNT = 50, ANSWER_MS = 8000, KEEP_MS = 60000, KEEP = 5, KEEP_FAILED = 20;

/** LoadSearch's top hits, in its order: the last the result holds is the one shown. */
const TOPS = Object.freeze(/** @type {Array<[string, "artist" | "composer" | "album" | "track" | "work"]>} */ ([
  ["TopPerformer", "artist"], ["TopComposer", "composer"], ["TopAlbum", "album"], ["TopTrack", "track"], ["TopWork", "work"],
  ["TopLibraryPerformer", "artist"], ["TopLibraryComposer", "composer"], ["TopLibraryAlbum", "album"], ["TopLibraryTrack", "track"],
  ["TopLibraryWork", "work"]]));
/** LoadSearch's lists, in its order: its member, its title, how an item of it is made here (null: the official browse's). */
const LISTS = Object.freeze(/** @type {Array<{ member: string, title: string, kind: "artist" | "album" | "playlist" | "track" | null, hint: string | null }>} */ ([
  { member: "Performers", title: "Artists", kind: "artist", hint: "list" }, { member: "Albums", title: "Albums", kind: "album", hint: "list" },
  { member: "Composers", title: "Composers", kind: null, hint: "list" }, { member: "Playlists", title: "Playlists", kind: "playlist", hint: "list" },
  { member: "Tags", title: "Tags", kind: null, hint: null }, { member: "Tracks", title: "Tracks", kind: "track", hint: "list" },
  { member: "Works", title: "Works", kind: null, hint: "list" }]));

/** Universe.cs NResults, NAlbums. @param {number} n */
const nResults = (n) => (n === 1 ? "1 Result" : `${n} Results`);
/** @param {any} n */
const nAlbums = (n) => { const k = Number(n) || 0; return k === 1 ? "1 Album" : `${k} Albums`; };

/**
 * @typedef {import("./streaming-levels").Item} Item
 * @typedef {{ notSent: string }} NotSent
 * @typedef {{ rid: bigint, s: any }} Result  the result object, on the connection it was asked on
 * @typedef {{ items: Item[], lists: Map<string, any[]>, top: boolean, hit: { kind: string, v: any } | null }} Level
 *   top: whether the level's first item is the top hit; hit: the top hit's kind and object
 */

/**
 * A list member of the result as it stands: its items and how many it holds; undefined while it hasn't all come.
 * @param {any} graph @param {any} holder @param {string} name
 * @returns {{ items: any[], count: number } | undefined}
 */
function listIn(graph, holder, name) {
  const v = memberOf(holder, name);
  if (Array.isArray(v)) return { items: v, count: v.length };
  if (!isRef(v)) return { items: [], count: 0 };   // none (null), or not there: a list that holds none
  const o = loadedOf(graph, v);
  if (o === undefined) return undefined;
  const items = o && Array.isArray(o.$items) ? o.$items : [];
  const count = o && typeof o.$count === "number" ? o.$count : items.length;
  // Cut short (-1), or a list whose items are still to come (find.js walk's rule).
  return count < 0 || items.length < count ? undefined : { items, count };
}

/**
 * The first of a versions object's albums or tracks (MakeAlbumVersionsItem, MakeTrackVersionsItem); undefined while it
 * hasn't come, null when it holds none.
 * @param {any} graph @param {any} v @param {"Albums" | "Tracks"} name
 */
function firstOf(graph, v, name) {
  const o = loadedOf(graph, v);
  if (o === undefined) return undefined;
  const l = listIn(graph, o, name);
  if (l === undefined) return undefined;
  return l.items.length ? l.items[0] : null;
}

/**
 * An item of the search as its browse makes it; undefined while it hasn't all come, null when it never will be one.
 * @param {any} graph @param {"artist" | "album" | "playlist" | "track"} kind @param {any} v
 * @returns {Item | null | undefined}
 */
function searchItemOf(graph, kind, v) {
  if (kind === "album" || kind === "track") {
    const first = firstOf(graph, v, kind === "album" ? "Albums" : "Tracks");
    return first === undefined || first === null ? first : itemOf(graph, kind, first);
  }
  const it = itemOf(graph, kind, v);
  if (!it || kind !== "artist") return it;
  const o = loadedOf(graph, v);
  return Object.assign({}, it, { subtitle: nAlbums(memberOf(o, "MainPerformerAlbumCount")) });
}

/**
 * The search's level from its result: the top hit (`top`: whether there is one, the level's first item), then its
 * lists; undefined while it hasn't all come; null when its top hit is one made only by the official browse (a
 * composer, a work) or never to be shown.
 * @param {any} graph @param {bigint} rid
 * @returns {Level | null | undefined}
 */
function levelOf(graph, rid) {
  const root = graph.get(rid);
  if (!root || !root.loaded) return undefined;
  const r = root.fields;
  /** @type {Item[]} */
  const items = [];
  let top = null;
  for (const [member, kind] of TOPS) { const v = memberOf(r, member); if (v !== null && v !== undefined) top = { v, kind }; }
  if (top) {
    if (top.kind === "composer" || top.kind === "work") return null;
    const it = searchItemOf(graph, top.kind, top.v);
    if (it === undefined) return undefined;
    if (it === null) return null;
    items.push(it);
  }
  /** @type {Map<string, any[]>} */
  const lists = new Map();
  for (const l of LISTS) {
    const got = listIn(graph, r, l.member);
    if (got === undefined) return undefined;
    if (!got.count) continue;
    lists.set(l.title, got.items);
    items.push({ title: l.title, subtitle: nResults(got.count), hint: /** @type {string} */ (l.hint), image_key: null });
  }
  if (!items.length) items.push({ title: "No Results", subtitle: null, hint: /** @type {string} */ (/** @type {unknown} */ (null)), image_key: null });
  return { items, lists, top: !!top, hit: top };
}

/**
 * A versions object's albums (LoadAlbumVersions: each as MakeAlbumItem) and their objects; undefined while they
 * haven't all come, null when one never will be shown.
 * @param {any} graph @param {any} v  the AlbumLiteVersions
 * @returns {{ refs: any[], items: Item[] } | null | undefined}
 */
function versionsOf(graph, v) {
  const o = loadedOf(graph, v);
  if (o === undefined) return undefined;
  const l = listIn(graph, o, "Albums");
  if (l === undefined) return undefined;
  /** @type {Item[]} */
  const items = [];
  for (const ref of l.items) {
    const it = itemOf(graph, "album", ref);
    if (it === undefined) return undefined;
    if (it === null) return null;
    items.push(it);
  }
  return items.length ? { refs: l.items, items } : null;
}

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           profile: () => string | null, log?: (line: string) => void, waitMs?: number, answerMs?: number, now?: () => number }} deps
 *   off: why nothing may be sent (native mode off, a check after an update); profile: the Roon profile searched as
 */
function createStreamingSearch(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  /** Per connection, a search's result and its level, by profile and terms, with when it was asked. @type {WeakMap<object, Map<string, { at: number, rid: bigint, level: Level }>>} */
  const kept = new WeakMap();
  /** Per connection, why a search wasn't shown, by profile and terms, with when (the latest KEEP_FAILED). @type {WeakMap<object, Map<string, { at: number, notSent: string }>>} */
  const failed = new WeakMap();
  /** Per connection, a search under way (asked again meanwhile: the same search). @type {WeakMap<object, Map<string, Promise<any>>>} */
  const asking = new WeakMap();
  /** @template V @param {WeakMap<object, Map<string, V>>} wm @param {object} s */
  const mapOf = (wm, s) => { let m = wm.get(s); if (!m) wm.set(s, (m = new Map())); return m; };

  /** A result let go: on the server, once, without waiting; and this side's copy of the result object alone. @param {any} s @param {bigint} rid */
  const letGo = (s, rid) => { s.g.callNoReply(rid, SIG.searchDispose, Buffer.alloc(0)); s.graph.forget(rid); };

  /** @param {any} s @param {string} key @param {{ at: number, rid: bigint, level: any }} v  the latest KEEP kept, the rest let go */
  function keep(s, key, v) {
    const m = mapOf(kept, s);
    m.delete(key);
    m.set(key, v);
    while (m.size > KEEP) {
      const oldest = /** @type {string} */ (m.keys().next().value);
      letGo(s, /** @type {any} */ (m.get(oldest)).rid);
      m.delete(oldest);
    }
  }

  /** fn in the connection's turn, or why not when it isn't free within a play's wait (streaming-levels.js turn). @template T @param {() => Promise<T>} fn */
  function turn(fn) {
    let gaveUp = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @type {Promise<NotSent>} */
    const late = new Promise((resolve) => {
      timer = setTimeout(() => { gaveUp = true; resolve({ notSent: "Your server was busy (a library read) for longer than a search waits." }); },
        deps.waitMs ?? TURN_WAIT_MS);
    });
    return Promise.race([late, deps.inTurn(() => {
      if (timer) clearTimeout(timer);
      return gaveUp ? Promise.resolve(/** @type {T | NotSent} */ ({ notSent: "given up on" })) : /** @type {Promise<T | NotSent>} */ (fn());
    })]);
  }

  /**
   * The search sent in a turn and answered outside it: its result object's id; or why not.
   * @param {any} s0 @param {string} terms @returns {Promise<bigint | NotSent>}
   */
  async function send(s0, terms) {
    /** @type {{ p: Promise<any> } | NotSent} */
    const sent = await turn(async () => {
      const off = deps.off();
      if (off) return { notSent: off };
      const s = deps.link ? deps.link.session() : null;
      if (s !== s0) return { notSent: "The connection to your server changed." };
      if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
      const full = noRoom(s);
      if (full) return { notSent: full };
      const pid = /** @type {Buffer} */ (profileFor(s.root, deps.profile()));
      const p = s.g.call(s.root.library.oid, SIG.unifiedSearch, searchArgs(s.g, pid, terms, MAX_COUNT));
      p.catch(() => {});   // taken below, once awaited outside the turn; this keeps it from going unhandled meanwhile
      return { p };
    });
    if ("notSent" in sent) return sent;
    /** @type {{ v: any } | { e: any }} */
    const got = await sent.p.then((v) => ({ v }), (e) => ({ e }));
    if ("e" in got) return { notSent: `Your server didn't answer the search (${String(got.e && got.e.message)}).` };
    const res = got.v;
    if (!res || !res.success) return { notSent: `Your server refused the search ("${res ? res.status : "no answer"}").` };
    const r = readFlexLong(res.payload, 0);
    if (!r || r[0] < 2n || r[1] !== res.payload.length) return { notSent: "Your server's search came back with no result object." };
    return r[0];
  }

  /**
   * The search sent and its result waited for whole; or why not.
   * @param {any} s0 @param {string} key @param {string} terms
   * @returns {Promise<Level | NotSent>}
   */
  async function ask(s0, key, terms) {
    const rid = await send(s0, terms);
    if (typeof rid !== "bigint") return rid;
    const level = await waitFor(deps.answerMs ?? ANSWER_MS, () => levelOf(s0.graph, rid));
    if (!level || (deps.link ? deps.link.session() : null) !== s0) {
      letGo(s0, rid);
      return { notSent: level === null ? "The search's top hit is one Rouen doesn't make (a composer, a work): the official way shows it."
        : level ? "The connection to your server changed." : "Your server's search didn't all come within the wait." };
    }
    keep(s0, key, { at: now(), rid, level });
    log(`[streaming] search "${terms}": ${level.items.length} from your server`);
    return level;
  }

  /**
   * The search's level for these terms, kept a minute; or why not.
   * @param {string} terms
   * @returns {Promise<Level & { s: any } | NotSent>}
   */
  async function searched(terms) {
    const off = deps.off();
    if (off) return { notSent: off };
    const s0 = deps.link ? deps.link.session() : null;
    if (!s0) return { notSent: "Rouen isn't connected to your server." };
    const key = String(deps.profile() || "") + "\u0000" + terms;
    const no = mapOf(failed, s0), was = no.get(key);
    if (was && now() - was.at < KEEP_MS) return { notSent: was.notSent };
    const m = mapOf(kept, s0), had = m.get(key);
    if (had && now() - had.at < KEEP_MS) { keep(s0, key, had); return Object.assign({ s: s0 }, had.level); }
    if (had) { m.delete(key); letGo(s0, had.rid); }
    const under = mapOf(asking, s0), going = under.get(key);
    if (going) return going;
    const p = ask(s0, key, terms).then((l) => {
      if (!("notSent" in l)) return Object.assign({ s: s0 }, l);
      no.set(key, { at: now(), notSent: l.notSent });
      while (no.size > KEEP_FAILED) no.delete(/** @type {string} */ (no.keys().next().value));
      return l;
    }).finally(() => { under.delete(key); });
    under.set(key, p);
    return p;
  }

  /** The items of the kept search's list `title` that have come, by place (undefined where not yet). @param {any} s @param {any} level @param {string} title */
  function listItems(s, level, title) {
    const list = LISTS.find((l) => l.title === title), refs = level.lists.get(title);
    if (!list || !list.kind || !refs) return [];
    return refs.map((/** @type {any} */ v) => searchItemOf(s.graph, /** @type {any} */ (list.kind), v) || undefined);
  }

  /**
   * The search's level for these terms only as kept on this connection, whatever its age (a play's, §19.17), never asked.
   * @param {string} terms @returns {(Level & { s: any }) | NotSent}
   */
  function keptLevel(terms) {
    const off = deps.off();
    if (off) return { notSent: off };
    const s = deps.link ? deps.link.session() : null;
    const had = s ? mapOf(kept, s).get(String(deps.profile() || "") + "\u0000" + terms) : null;
    return had ? Object.assign({ s }, had.level) : { notSent: "That search isn't kept: the official way plays it." };
  }

  /** A title as the official walk and streaming-tree.js placeOf compare it. @param {any} t */
  const norm = (t) => String(t).trim().toLowerCase();
  /** The place of `title` on a level: at `pos` when it is there, else the first so titled; -1 when none. @param {Array<Item | null | undefined>} items @param {string} title @param {number} pos */
  const placeIn = (items, title, pos) => {
    const is = (/** @type {Item | null | undefined} */ x) => !!x && norm(x.title) === norm(title);
    return is(items[pos]) ? pos : items.findIndex(is);
  };

  /**
   * The item of the search's list `title` a path names (its first step the list, its second the item, at its place,
   * else the first of its title): its object, the item shown, and the steps after it; or why not.
   * @param {Level & { s: any }} got @param {Array<[string, number]>} path @param {"Albums" | "Playlists" | "Artists"} title
   * @param {"album" | "playlist" | "artist"} kind @param {boolean} only  the list and the item at their very places
   * @returns {{ v: any, item: Item, rest: Array<[string, number]> } | NotSent}
   */
  function ofList(got, path, title, kind, only) {
    const [t0, p0] = path[0];
    const at = placeIn(got.items, t0, p0), refs = got.lists.get(title);
    // The top hit (an album titled as the list too) is not the list: none without one.
    if (norm(t0) !== norm(title) || at < 0 || !refs || path.length < 2) return { notSent: `Not ${kind === "playlist" ? "a" : "an"} ${kind} of the search: the official way opens it.` };
    if (only && at !== p0) return { notSent: `The search's ${title} have moved.` };
    const shown = refs.map((v) => searchItemOf(got.s.graph, kind, v));
    const [t1, p1] = path[1];
    const i = placeIn(shown, t1, p1);
    if (i < 0) return { notSent: `"${t1}" isn't on the search's ${title}.` };
    if (only && i !== p1) return { notSent: `"${t1}" has moved on the search's ${title}.` };
    return { v: refs[i], item: /** @type {Item} */ (shown[i]), rest: path.slice(2) };
  }

  return {
    /**
     * The album a path names from the search's own level: its top hit, or an item of its Albums list (at its place, else
     * the first of its title); its AlbumLiteVersions, the item shown, the connection, and the steps after it; or why not.
     * `only` (a play's): the search kept, whatever its age, and the album at its very place.
     * @param {string} terms @param {Array<[string, number]>} path @param {boolean} [only]
     * @returns {Promise<{ s: any, versions: any, item: Item, rest: Array<[string, number]> } | NotSent>}
     */
    async albumAt(terms, path, only = false) {
      if (!path.length) return { notSent: "The search's own level." };
      const got = only ? keptLevel(terms) : await searched(terms);
      if ("notSent" in got) return got;
      const [t0, p0] = path[0];
      if (got.hit && p0 === 0 && norm(got.items[0].title) === norm(t0)) {
        if (got.hit.kind !== "album") return { notSent: "The search's top hit, not an album: the official way opens it." };
        return { s: got.s, versions: got.hit.v, item: got.items[0], rest: path.slice(1) };
      }
      const r = ofList(got, path, "Albums", "album", only);
      return "notSent" in r ? r : { s: got.s, versions: r.v, item: r.item, rest: r.rest };
    },

    /**
     * A search of its own (a disc's review, disc-review.js, box-sets.md §4.1): sent as the screen's, `read` from its
     * result object until it gives anything but undefined (whatever the top hit), that given to `use` on the connection
     * while the result is held, then the result let go. Neither kept nor remembered: not one of the screen's five.
     * @template R, T @param {string} terms @param {(graph: any, result: any) => R | undefined} read
     * @param {(s: any, got: R) => Promise<T>} use @returns {Promise<{ value: T } | NotSent>}
     */
    async held(terms, read, use) {
      const s0 = deps.link ? deps.link.session() : null;
      if (!s0) return { notSent: "Rouen isn't connected to your server." };
      const rid = await send(s0, terms);   // not while native mode is off: send's own check, in the turn
      if (typeof rid !== "bigint") return rid;
      try {
        const got = await waitFor(deps.answerMs ?? ANSWER_MS, () => { const o = s0.graph.get(rid); return o && o.loaded ? read(s0.graph, o.fields) : undefined; });
        if (got === undefined) return { notSent: "Your server's search didn't all come within the wait." };
        if ((deps.link ? deps.link.session() : null) !== s0) return { notSent: "The connection to your server changed." };
        return { value: await use(s0, got) };
      } finally { letGo(s0, rid); }
    },

    /**
     * The playlist a path names from the search's Playlists list (at its place, else the first of its name): its
     * Playlist, the item shown, the connection, and the steps after it; or why not. `only` as albumAt's.
     * @param {string} terms @param {Array<[string, number]>} path @param {boolean} [only]
     * @returns {Promise<{ s: any, playlist: any, item: Item, rest: Array<[string, number]> } | NotSent>}
     */
    async playlistAt(terms, path, only = false) {
      if (!path.length) return { notSent: "The search's own level." };
      const got = only ? keptLevel(terms) : await searched(terms);
      if ("notSent" in got) return got;
      // The top hit (never a playlist, whatever its title) is not the list: an album's way opens it.
      if (got.top && path[0][1] === 0) return { notSent: TOP_NOT_PLAYLIST };
      const r = ofList(got, path, "Playlists", "playlist", only);
      return "notSent" in r ? r : { s: got.s, playlist: r.v, item: r.item, rest: r.rest };
    },

    /**
     * The artist a path names from the search's own level (§19.22): its top hit, or an item of its Artists list (at its
     * place, else the first of its name); its PerformerLite, the item shown, the connection, and the steps after it; or
     * why not. `only` as albumAt's.
     * @param {string} terms @param {Array<[string, number]>} path @param {boolean} [only]
     * @returns {Promise<{ s: any, performer: any, item: Item, rest: Array<[string, number]> } | NotSent>}
     */
    async artistAt(terms, path, only = false) {
      if (!path.length) return { notSent: "The search's own level." };
      const got = only ? keptLevel(terms) : await searched(terms);
      if ("notSent" in got) return got;
      const [t0, p0] = path[0];
      if (got.hit && p0 === 0 && norm(got.items[0].title) === norm(t0)) {
        if (got.hit.kind !== "artist") return { notSent: "The search's top hit, not an artist: the official way opens it." };
        return { s: got.s, performer: got.hit.v, item: got.items[0], rest: path.slice(1) };
      }
      const r = ofList(got, path, "Artists", "artist", only);
      return "notSent" in r ? r : { s: got.s, performer: r.v, item: r.item, rest: r.rest };
    },

    /**
     * The track a search's own level (its top hit, pos 0) or its Tracks list shows at `pos`, titled `title`: its versions'
     * first (MakeTrackVersionsItem), from the search kept, whatever its age; or why not.
     * @param {string} terms @param {Array<[string, number]>} path @param {number} pos @param {string} title
     * @returns {{ oid: string, title: string, session: any } | NotSent}
     */
    trackAt(terms, path, pos, title) {
      const got = keptLevel(terms);
      if ("notSent" in got) return got;
      /** @type {any} */
      let v = null;
      if (!path.length && got.hit && got.hit.kind === "track" && pos === 0) v = got.hit.v;
      else if (path.length === 1 && path[0][0] === "Tracks" && got.items[path[0][1]] && got.items[path[0][1]].title === "Tracks"
        && !(got.top && path[0][1] === 0)) v = /** @type {any[]} */ (got.lists.get("Tracks"))[pos];
      else return { notSent: "Not the search's tracks: the official way plays it." };
      const it = v ? searchItemOf(got.s.graph, "track", v) : null;
      const first = v ? firstOf(got.s.graph, v, "Tracks") : null;
      if (!it || it.title !== title || !isRef(first)) return { notSent: "That track has moved." };
      return { oid: String(first.$ref), title, session: got.s };
    },

    /**
     * What the kept search for `terms` showed at each step of `path` and at `pos` on the level it ends on: each place's
     * subtitle as plain words (null where it had none, or that place isn't one this side showed), so the official walk takes that one
     * of two of one title (§19.18); null when the search isn't kept. Sends nothing.
     * @param {string} terms @param {Array<[string, number]>} path @param {number} pos
     * @returns {Array<string | null> | null}
     */
    seen(terms, path, pos) {
      const s = deps.link ? deps.link.session() : null;
      const had = s ? mapOf(kept, s).get(String(deps.profile() || "") + "\u0000" + terms) : null;
      if (!had) return null;
      const subOf = (/** @type {any} */ it, /** @type {string | null} */ title) => (it && (title === null || it.title === title) && it.subtitle ? plainCredit(String(it.subtitle)) : null);
      /** @type {Array<string | null>} */
      const out = [...path.map(() => null), null];
      const items = had.level.items;
      if (!path.length) { out[0] = subOf(items[pos], null); return out; }
      const [t0, p0] = path[0];
      out[0] = subOf(items[p0], t0);
      // One of the search's own lists (not the top hit, whatever its title) opens to its items; nothing further was shown here.
      if (!(items[p0] && items[p0].title === t0) || (had.level.top && p0 === 0)) return out;
      const shown = listItems(s, had.level, t0);
      out[1] = path.length === 1 ? subOf(shown[pos], null) : subOf(shown[path[1][1]], path[1][0]);
      return out;
    },

    /**
     * A level of Roon's search, in the official answer's shape: the search's own (no path), or one of its lists; or why
     * not (anything opened from a list, a list the official browse makes: the official way's).
     * @param {string} terms @param {Array<[string, number]>} path @param {number} offset @param {number} count
     */
    async search(terms, path, offset, count) {
      if (path.length > 1) return { notSent: "An item of a list: the official way opens it." };
      const got = await searched(terms);
      if ("notSent" in got) return got;
      if (!path.length) {
        return { title: "Search", count: got.items.length, offset, items: got.items.slice(offset, offset + count).map((x, i) => shownOf(x, offset + i)), page: null };
      }
      const [title, pos] = path[0];
      const at = got.items[pos] && got.items[pos].title === title ? pos : got.items.findIndex((x) => x.title === title);
      const list = LISTS.find((l) => l.title === title);
      // The top hit (an album titled "Albums" too) is an item, opened the official way.
      if (at < 0 || !list || (got.top && at === 0)) return { notSent: "Not one of the search's lists: the official way opens it." };
      const kind = list.kind;
      if (!kind) return { notSent: `The search's ${title}: the official way shows them.` };
      const refs = /** @type {any[]} */ (got.lists.get(title));
      /** @type {Item[] | null | undefined} */
      const items = await waitFor(deps.answerMs ?? ANSWER_MS, () => {
        const out = refs.map((v) => searchItemOf(got.s.graph, kind, v));
        if (out.some((x) => x === null)) return null;   // an item never to be shown: no use waiting
        return out.every(Boolean) ? /** @type {Item[]} */ (out) : undefined;
      });
      if (!items) return { notSent: items === null ? `The search's ${title} hold one Rouen can't show.` : `The search's ${title} didn't all come within the wait.` };
      return { title, count: items.length, offset, items: items.slice(offset, offset + count).map((x, i) => shownOf(x, offset + i)), page: null };
    },
  };
}

module.exports = { createStreamingSearch, levelOf, versionsOf, searchItemOf, listIn, firstOf, TOP_NOT_PLAYLIST, TOPS, LISTS, MAX_COUNT };
