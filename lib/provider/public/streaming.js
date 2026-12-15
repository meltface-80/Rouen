// @ts-check
"use strict";
/*
 * streaming.js — N2c-1 (dev/design/native-remote.md §10.3, v1.9.39): TIDAL and Qobuz as Roon
 * shows them, through the official extension API's browse, whatever is in the library.
 *
 *   GET  /api/streaming/services
 *        which of TIDAL and Qobuz your server's browse root offers: the side menu shows those, whatever
 *        Rouen's own sign-in (the owner, v1.9.42 — browsing them is your server's, not Rouen's); from the server
 *        itself first, each one's LoginStatus as its root reads it (§19.31, 2.0.10-t39), with or without the extension
 *   GET  /api/streaming/level?service=tidal|qobuz|search&q=&path=&offset=&count=&zone_or_output_id=
 *        a level's items, or — when the path ends on an album, a playlist or an artist — its page:
 *        the actions its menu offers, its tracks, the lists it also holds (an artist's Albums), and
 *        whether the album is in the library. A search is read in the zone given (Roon's search is
 *        the zone's), so a play walks the very tree that was shown; its own level and lists, when your server
 *        sent them (§19.18), say what each place showed, so the walk takes that one of two of one title
 *   POST /api/streaming/play        {service, q?, path, kind, zone_or_output_id}
 *   POST /api/streaming/play-track  {service, q?, path, pos, title, kind, zone_or_output_id}
 *        a track: on a page, or on a level of tracks, by its position there, its title the proof
 *
 * A page is named by its path of titles from the service's own level (or from a search's terms),
 * each with its position on its level to tell two of one title apart: an item's key belongs to the
 * load that gave it, so every request walks from the root, the position tried first and the title
 * the proof. Only lists are opened on the way; a page's menu (an action_list) is opened to read its
 * actions; an action is carried out only when it is the one asked for, with the zone.
 *
 * A level holding only the album it was opened from (what an album in Roon's search opens) is
 * entered at once, and the answer says the step taken (`entered`, v1.9.40).
 */
const { plainCredit } = require("../../roon-direct/find");

/** What a native side without the search's plays answers: the official browse plays it, unlogged. */
const NO_SEARCH_PLAYS = Object.freeze({ notSent: "Rouen can't send the search's plays to your server." });

/** An item's subtitle as plain words (its credit's links taken out), or null. @param {any} it */
const creditOf = (it) => (it && it.subtitle ? plainCredit(String(it.subtitle)) : null);

const SERVICES = Object.freeze({ tidal: "TIDAL", qobuz: "Qobuz" });
const KINDS = new Set(["play_now", "play_next", "queue", "shuffle", "radio"]);
const MAX_STEPS = 10;
const PAGE_ITEMS = 500;
const LEVEL_MAX = 100;

/**
 * A page's opening menu: its first item, an action_list named "Play …" with no credit — the rule the
 * album view's own walk uses (index.js), since a track is an action_list too, and carries one.
 * @param {any} it
 */
const isPageMenu = (it) => !!it && it.hint === "action_list" && !it.subtitle && /^play\b/i.test(String(it.title || ""));
/** @param {any[]} items */
const pageMenu = (items) => (isPageMenu(items[0]) ? items[0] : null);
/** An item as a page shows it: never its key; a credit read as names (§9.1). @param {any} it @param {number} pos */
const shown = (it, pos) => ({ title: String(it.title || ""), subtitle: it.subtitle ? plainCredit(String(it.subtitle)) : null,
  hint: it.hint || null, image_key: it.image_key || null, pos });

/** @param {string} message @param {number} status */
function failure(message, status) {
  const e = /** @type {Error & { status?: number }} */ (new Error(message));
  e.status = status;
  return e;
}

/**
 * Where a request starts, and the steps from there, as the route takes them; null when malformed.
 * @param {any} q  { service, q, path }  path: JSON of [[title, position], …]
 * @returns {{ root: { service?: string, search?: string }, path: Array<[string, number]> } | null}
 */
function parseWhere(q) {
  const service = String(q.service || "");
  /** @type {{ service?: string, search?: string }} */
  let root;
  if (service === "search") {
    const terms = typeof q.q === "string" ? q.q.trim() : "";
    if (!terms || terms.length > 200) return null;
    root = { search: terms };
  } else if (Object.prototype.hasOwnProperty.call(SERVICES, service)) root = { service: SERVICES[/** @type {"tidal"|"qobuz"} */ (service)] };
  else return null;
  let path;
  try { path = typeof q.path === "string" ? JSON.parse(q.path || "[]") : (q.path || []); } catch (e) { return null; }   // a malformed path is refused below
  if (!Array.isArray(path) || path.length > MAX_STEPS) return null;
  if (!path.every((s) => Array.isArray(s) && s.length === 2 && typeof s[0] === "string" && s[0].length <= 500 && Number.isInteger(s[1]) && s[1] >= -1)) return null;
  return { root, path: /** @type {Array<[string, number]>} */ (path) };
}

/**
 * @param {{ browse: (o: any) => Promise<any>, load: (o: any) => Promise<any>, withBrowseSession: <T>(fn: (key: string) => Promise<T>) => Promise<T>,
 *           drillActionMenu: (hierarchy: string, key: string, itemKey: string) => Promise<Array<{ item_key: string, title: string, kind: string }>>,
 *           matchAction: (actions: any[], kind: string) => any, libraryRecord: (title: string, artist: string) => { offset: number, title: string, subtitle: string } | null,
 *           defaultZone: () => string | null, hasCore: () => boolean,
 *           native?: () => ({ level: (service: string, path: Array<[string, number]>, offset: number, count: number) => Promise<any>,
 *             play?: (service: string, path: Array<[string, number]>, kind: string, zone: string) => Promise<any>,
 *             playTrack?: (service: string, path: Array<[string, number]>, pos: number, title: string, kind: string, zone: string) => Promise<any>,
 *             search?: (terms: string, path: Array<[string, number]>, offset: number, count: number) => Promise<any>,
 *             seen?: (terms: string, path: Array<[string, number]>, pos: number) => Array<string | null> | null,
 *             searchPlay?: (terms: string, path: Array<[string, number]>, kind: string, zone: string) => Promise<any>,
 *             searchPlayTrack?: (terms: string, path: Array<[string, number]>, pos: number, title: string, kind: string, zone: string) => Promise<any>,
 *             offered?: () => ({ services: string[] } | { notSent: string }) } | null),
 *           log?: (line: string) => void }} deps
 *   native: TIDAL's and Qobuz's menus and lists from the server itself (roon-direct/streaming-levels.js, §19.12,
 *   2.0.10-t13), an album, an artist or a playlist opened from one (streaming-album.js, -artist.js, -playlist.js), tried
 *   first; what it doesn't send (any other item of a list, native mode off, any failure) is the official browse's;
 *   and their plays (streaming-play.js, §19.17, 2.0.10-t18), sent by the server first, the official browse's when not sent;
 *   and Roon's search's own level and its lists (streaming-search.js, §19.18, 2.0.10-t19), an album opened from them and
 *   its plays and a track's (streaming-search-open.js, §19.19, 2.0.10-t20); and which services the server's own browse
 *   root lists (streaming-offered.js, §19.31, 2.0.10-t39)
 */
function createStreaming(deps) {
  /**
   * The item titled `title` on this level: at `pos` if it is there, else the first so titled. With `seen` (what the
   * server's own search showed at that place, §19.18), the one so titled that also says it first, wherever it is.
   * @param {string} key @param {string} hierarchy @param {string} title @param {number} pos @param {string | null} [seen]
   */
  async function find(key, hierarchy, title, pos, seen) {
    const want = title.trim().toLowerCase();
    const same = (/** @type {any} */ it) => !!it && String(it.title || "").trim().toLowerCase() === want;
    const proven = (/** @type {any} */ it) => same(it) && (!seen || creditOf(it) === plainCredit(seen));
    const one = async (/** @type {number} */ at) => (await deps.load({ hierarchy, offset: at, count: 1, multi_session_key: key })).items || [];
    let atPos = false, first = -1;
    if (pos >= 0) {
      const it = (await one(pos))[0];
      if (proven(it)) return it;
      atPos = same(it);
    }
    for (let off = 0; off < 2000; off += 100) {
      const r = await deps.load({ hierarchy, offset: off, count: 100, multi_session_key: key });
      const items = r.items || [];
      const hit = items.find(proven);
      if (hit) return hit;
      if (first < 0 && items.some(same)) first = off + items.findIndex(same);
      if (off + 100 >= (r.list && r.list.count ? r.list.count : 0) || !items.length) break;
    }
    // None says it: the one so titled at its place, else the first, loaded again (a key belongs to its load).
    const at = atPos ? pos : first;
    const it = at >= 0 ? (await one(at))[0] : null;
    return same(it) ? it : null;
  }

  /** What the server's own search showed at each step of `path` and at `pos` (§19.18); null when it showed none. @param {any} root @param {Array<[string, number]>} path @param {number} pos */
  function seenOf(root, path, pos) {
    const n = root.search && deps.native ? deps.native() : null;
    if (!n || !n.seen) return null;
    try { return n.seen(root.search, path, pos); } catch (e) {
      return null;   // a walk without it takes what is at each place, as before §19.18: nothing is sent either way
    }
  }

  /**
   * From the root to the end of `path`, opening only lists; the last item entered (its title,
   * credit and cover name the page it opened). The zone is given on every step when playing.
   * A search begins in `zone`, else `searchZone` (the zone the level was read in), else the first there is.
   * @param {string} key @param {{ service?: string, search?: string }} root @param {Array<[string, number]>} path @param {string | null} zone
   * @param {string | null} [searchZone] @param {Array<string | null> | null} [seen]  what the server's own search showed at each step
   */
  async function walk(key, root, path, zone, searchZone, seen) {
    const z = zone ? { zone_or_output_id: zone } : {};
    const hierarchy = root.search ? "search" : "browse";
    const steps = root.search ? path : /** @type {Array<[string, number]>} */ ([[/** @type {string} */ (root.service), -1]]).concat(path);
    if (root.search) {
      // Roon's search is the zone's (album-search.js): the zone chosen, else the first there is.
      const sz = zone || searchZone || deps.defaultZone();
      await deps.browse(Object.assign({ hierarchy, input: root.search, pop_all: true, multi_session_key: key }, sz ? { zone_or_output_id: sz } : {}));
    } else await deps.browse(Object.assign({ hierarchy, pop_all: true, multi_session_key: key }, z));
    let last = null;
    for (const [i, [title, pos]] of steps.entries()) {
      const item = await find(key, hierarchy, title, pos, seen && root.search ? seen[i] : null);
      if (!item) throw failure(`"${title}" isn't there any more. Go back and open it again.`, 404);
      if (item.hint !== "list" || !item.item_key) throw failure(`"${title}" can't be opened here.`, 409);
      const b = await deps.browse(Object.assign({ hierarchy, item_key: item.item_key, multi_session_key: key }, z));
      if (!b || b.action !== "list") throw failure(`"${title}" didn't open.`, 502);
      last = item;
    }
    return { hierarchy, last };
  }

  /**
   * A service's own level from the server, or Roon's search's (§19.18: `terms`); null for the official browse to read.
   * @param {string} service @param {Array<[string, number]>} path @param {number} offset @param {number} count @param {string} [terms]
   */
  async function nativeLevel(service, path, offset, count, terms) {
    const n = deps.native ? deps.native() : null;
    if (!n || (terms !== undefined && !n.search)) return null;
    let r;
    try {
      r = terms !== undefined ? await /** @type {NonNullable<typeof n.search>} */ (n.search)(terms, path, offset, count) : await n.level(service, path, offset, count);
    } catch (e) { r = { notSent: String((e && /** @type {any} */ (e).message) || e) }; }
    if (r && !("notSent" in r)) {
      // An album's page: in the library, where and under Roon's own strings, as the official page says (v1.9.41).
      const self = r.page && r.page.kind === "album" ? r.page.self : null;
      const lib = self ? deps.libraryRecord(self.title, self.subtitle || "") : null;
      if (r.page) Object.assign(r.page, { library_offset: lib ? lib.offset : null, library_title: lib ? lib.title : null, library_subtitle: lib ? lib.subtitle : null });
      return r;
    }
    const why = r ? String(r.notSent) : "no answer";
    // The usual reasons are said once each where they arise; a list's failure is worth a line.
    if (deps.log && !/^Native mode is|^An item of a list|^Not an album of a list|^Only TIDAL|^Rouen isn't connected|the official way (opens|shows) (it|them)\.$/.test(why)) {
      deps.log(`[streaming] ${service} level from the official browse: ${why}`);
    }
    return null;
  }

  /**
   * A play sent by the server itself (§19.17): what it invoked; null when not sent (the official browse plays it); a
   * play sent and not answered throws, never played again the official way.
   * @param {(n: any) => Promise<any>} fn
   * @returns {Promise<string | null>}
   */
  async function nativePlay(fn) {
    const n = deps.native ? deps.native() : null;
    if (!n || !n.play) return null;
    let r;
    try { r = await fn(n); } catch (e) { r = { notSent: String((e && /** @type {any} */ (e).message) || e) }; }
    if (r && r.ok) return String(r.invoked);
    if (r && r.error) throw failure(String(r.error), 502);
    const why = r ? String(r.notSent) : "no answer";
    // The usual reasons (native mode off, a play the official browse's by design, not kept) aren't worth a line each.
    if (deps.log && !/^Native mode is|^Rouen can't|^Rouen isn't connected|^Only TIDAL|^Not an? |the official browse's\.$|the official way (plays|opens) it\.$/.test(why)) {
      deps.log(`[streaming] play from the official browse: ${why}`);
    }
    return null;
  }

  /** The last reason the server's own answer wasn't had that was logged: each said once while it lasts. @type {string | null} */
  let saidWhy = null;
  /**
   * Which services the server's own browse root lists (§19.31); null for the official browse to say. None offered,
   * with the extension enabled: the official browse's too (§19.31: until the server's reading is seen on a server, an
   * empty answer never hides what the official browse lists).
   */
  function nativeOffered() {
    const n = deps.native ? deps.native() : null;
    if (!n || !n.offered) return null;
    let r;
    try { r = n.offered(); } catch (e) { r = { notSent: String((e && /** @type {any} */ (e).message) || e) }; }
    if (r && !("notSent" in r)) {
      saidWhy = null;
      return r.services.length || !deps.hasCore() ? { services: r.services } : null;
    }
    const why = r && "notSent" in r ? String(r.notSent) : "no answer";
    // Asked every 30 s while unanswered (public/streaming.js offered()): a passing state isn't said, and any other once.
    if (deps.log && why !== saidWhy && !/^Native mode is|^Rouen isn't connected|^The connection to your server|hasn't (sent|named) its/.test(why)) {
      saidWhy = why;
      deps.log(`[streaming] services from the official browse: ${why}`);
    }
    return null;
  }

  return {
    /** Which of the services your server's browse root offers, by Rouen's names for them: the server's own first. */
    async services() {
      const own = nativeOffered();
      if (own) return own;
      if (!deps.hasCore()) throw failure("Not paired with Roon Core yet", 503);
      return deps.withBrowseSession(async (key) => {
        await deps.browse({ hierarchy: "browse", pop_all: true, multi_session_key: key });
        const r = await deps.load({ hierarchy: "browse", offset: 0, count: 100, multi_session_key: key });
        const there = new Set((r.items || []).filter((/** @type {any} */ it) => it.hint === "list").map((/** @type {any} */ it) => String(it.title || "")));
        return { services: Object.keys(SERVICES).filter((k) => there.has(SERVICES[/** @type {"tidal"|"qobuz"} */ (k)])) };
      });
    },

    /**
     * A level's items, or the page the path ends on.
     * @param {any} q  the query: service, q, path, offset, count
     */
    async level(q) {
      const where = parseWhere(q);
      if (!where) throw failure("service (tidal, qobuz or search with q) and a path, please", 400);
      const offset = Math.max(0, Number.parseInt(q.offset, 10) || 0);
      const count = Math.min(LEVEL_MAX, Math.max(1, Number.parseInt(q.count, 10) || 60));
      const own = where.root.service ? await nativeLevel(String(q.service), where.path, offset, count)
        : await nativeLevel("search", where.path, offset, count, where.root.search);
      if (own) return own;
      if (!deps.hasCore()) throw failure("Not paired with Roon Core yet", 503);
      return deps.withBrowseSession(async (key) => {
        const searchZone = typeof q.zone_or_output_id === "string" && q.zone_or_output_id ? q.zone_or_output_id : null;
        const walked = await walk(key, where.root, where.path, null, searchZone, seenOf(where.root, where.path, -1));
        const { hierarchy } = walked;
        let last = walked.last;
        let head = await deps.load({ hierarchy, offset: 0, count, multi_session_key: key });
        let items = head.items || [];
        const title = (head.list && head.list.title) || (last ? String(last.title || "") : where.root.service || where.root.search || "");
        // A level holding only the album it was opened from, by the same name — what an album in Roon's search
        // opens (the owner, v1.9.39: opened twice to reach its tracks) — is entered at once, and the step said.
        /** @type {Array<[string, number]>} */
        const entered = [];
        const only = items[0];
        if (where.path.length && !offset && items.length === 1 && head.list && head.list.count === 1 && only && only.hint === "list" && only.item_key
            && String(only.title || "").trim().toLowerCase() === title.trim().toLowerCase()) {
          const b = await deps.browse({ hierarchy, item_key: only.item_key, multi_session_key: key });
          if (!b || b.action !== "list") throw failure(`"${title}" didn't open.`, 502);
          entered.push([String(only.title || ""), 0]);
          last = only;
          head = await deps.load({ hierarchy, offset: 0, count, multi_session_key: key });
          items = head.items || [];
        }
        /** The answer, with the step taken when one was. @param {any} out */
        const said = (out) => (entered.length ? Object.assign(out, { entered }) : out);
        const menu = where.path.length ? pageMenu(items) : null;
        if (!menu) {
          const got = offset ? (await deps.load({ hierarchy, offset, count, multi_session_key: key })).items || [] : items.slice(0, count);
          return said({ title, count: head.list ? head.list.count : got.length, offset, items: got.map((it, i) => shown(it, offset + i)), page: null });
        }
        // A page: its items up to PAGE_ITEMS (the rest read once, after the head), then its menu's actions
        // (that opens the menu, carrying nothing out).
        const total = head.list && head.list.count ? head.list.count : items.length;
        const all = total > items.length
          ? items.concat((await deps.load({ hierarchy, offset: items.length, count: Math.min(total, PAGE_ITEMS) - items.length, multi_session_key: key })).items || [])
          : items;
        // Its tracks: every action_list after its menu, each with its position on the page; and the lists
        // it also holds (an artist's Albums, Singles …), as a level shows them.
        const tracks = all.map((t, pos) => ({ t, pos })).filter(({ t, pos }) => pos > 0 && t && t.hint === "action_list")
          .map(({ t, pos }) => ({ title: String(t.title || ""), subtitle: t.subtitle ? plainCredit(String(t.subtitle)) : null, pos }));
        const lists = all.map((it, pos) => ({ it, pos })).filter(({ it, pos }) => pos > 0 && it && it.hint === "list").map(({ it, pos }) => shown(it, pos));
        // A key belongs to the load that gave it: after the rest was read, the menu's is asked for again (one item).
        const menuNow = all === items ? menu : pageMenu((await deps.load({ hierarchy, offset: 0, count: 1, multi_session_key: key })).items || []);
        if (!menuNow) throw failure("That page changed while it was read. Open it again.", 409);
        const actions = (await deps.drillActionMenu(hierarchy, key, menuNow.item_key)).map((a) => ({ kind: a.kind, title: a.title }));
        const self = last ? shown(last, entered.length ? 0 : where.path[where.path.length - 1][1]) : null;
        const kind = /album/i.test(String(menu.title)) ? "album" : /playlist/i.test(String(menu.title)) ? "playlist" : "other";
        // In the library: where, and under Roon's own strings, which the album view opens it by (v1.9.41, the review).
        const lib = self && kind === "album" ? deps.libraryRecord(self.title, self.subtitle || "") : null;
        return said({ title, count: total, offset: 0, items: lists, page: { kind, menu: String(menu.title), self, actions, tracks,
          library_offset: lib ? lib.offset : null, library_title: lib ? lib.title : null, library_subtitle: lib ? lib.subtitle : null, shown: all.length } });
      });
    },

    /**
     * The page's menu, the action asked for, carried out in the zone.
     * @param {any} b  the body: service, q, path, kind, zone_or_output_id
     */
    async play(b) {
      const where = parseWhere(b);
      if (!where || !where.path.length || !KINDS.has(b.kind) || typeof b.zone_or_output_id !== "string" || !b.zone_or_output_id) {
        throw failure("service, path, kind and zone_or_output_id, please", 400);
      }
      const own = await nativePlay((n) => (where.root.service ? n.play(String(b.service), where.path, b.kind, b.zone_or_output_id)
        : n.searchPlay ? n.searchPlay(where.root.search, where.path, b.kind, b.zone_or_output_id) : NO_SEARCH_PLAYS));
      if (own) return { invoked: own };
      if (!deps.hasCore()) throw failure("Not paired with Roon Core yet", 503);
      return deps.withBrowseSession(async (key) => {
        const { hierarchy } = await walk(key, where.root, where.path, b.zone_or_output_id, null, seenOf(where.root, where.path, -1));
        const items = (await deps.load({ hierarchy, offset: 0, count: 1, multi_session_key: key })).items || [];
        const menu = pageMenu(items);
        if (!menu) throw failure("There's nothing to play here.", 409);
        const action = deps.matchAction(await deps.drillActionMenu(hierarchy, key, menu.item_key), b.kind);
        if (!action) throw failure(`Roon doesn't offer that here.`, 409);
        await deps.browse({ hierarchy, item_key: action.item_key, zone_or_output_id: b.zone_or_output_id, multi_session_key: key });
        return { invoked: action.title };
      });
    },

    /**
     * One track: on a page, or on a level of tracks, by its position there, its title the proof.
     * @param {any} b  the body: service, q, path, pos, title, kind, zone_or_output_id
     */
    async playTrack(b) {
      const where = parseWhere(b);
      // A track at the top of a search's answer (its Top result) is on the search's own level: no path (2.0.6-t16).
      if (!where || (!where.path.length && !where.root.search) || !KINDS.has(b.kind) || !Number.isInteger(b.pos) || b.pos < 0 || typeof b.title !== "string"
          || typeof b.zone_or_output_id !== "string" || !b.zone_or_output_id) {
        throw failure("service, path, pos, title, kind and zone_or_output_id, please", 400);
      }
      const own = await nativePlay((n) => (where.root.service ? n.playTrack(String(b.service), where.path, b.pos, b.title, b.kind, b.zone_or_output_id)
        : n.searchPlayTrack ? n.searchPlayTrack(where.root.search, where.path, b.pos, b.title, b.kind, b.zone_or_output_id) : NO_SEARCH_PLAYS));
      if (own) return { invoked: own, track: b.title };
      if (!deps.hasCore()) throw failure("Not paired with Roon Core yet", 503);
      return deps.withBrowseSession(async (key) => {
        const seen = seenOf(where.root, where.path, b.pos);
        const { hierarchy } = await walk(key, where.root, where.path, b.zone_or_output_id, null, seen);
        const atPos = async () => ((await deps.load({ hierarchy, offset: b.pos, count: 1, multi_session_key: key })).items || [])[0];
        let t = await atPos();
        // The one the server's own search showed there (§19.18), if this search has it elsewhere; else the one at its
        // place, loaded again (a key belongs to its load).
        const want = seen ? seen[where.path.length] : null;
        if (want && t && creditOf(t) !== plainCredit(want)) {
          const other = await find(key, hierarchy, b.title, -1, want);
          t = other && creditOf(other) === plainCredit(want) ? other : await atPos();
        }
        // A track is an action_list; a page's own menu ("Play Album") is not one to play as a track.
        if (!t || t.hint !== "action_list" || !t.item_key || String(t.title || "") !== b.title || (b.pos === 0 && isPageMenu(t))) {
          throw failure("That track has moved. Go back and open the page again.", 409);
        }
        const action = deps.matchAction(await deps.drillActionMenu(hierarchy, key, t.item_key), b.kind);
        if (!action) throw failure(`Roon doesn't offer that for this track.`, 409);
        await deps.browse({ hierarchy, item_key: action.item_key, zone_or_output_id: b.zone_or_output_id, multi_session_key: key });
        return { invoked: action.title, track: t.title };
      });
    },
  };
}

/**
 * @param {{ get: Function, post: Function }} app
 * @param {ReturnType<typeof createStreaming>} s
 */
function mountStreaming(app, s) {
  /** An answer, or the error's own status and words. @param {(req: any) => Promise<any>} fn */
  const route = (fn) => async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    try { res.json(await fn(req)); }
    catch (e) {
      const err = /** @type {any} */ (e);
      res.status(err && err.status ? err.status : 502).json({ error: String(err && err.message || err) });
    }
  };
  app.get("/api/streaming/services", route(() => s.services()));
  app.get("/api/streaming/level", route((req) => s.level(req.query || {})));
  app.post("/api/streaming/play", route((req) => s.play(req.body || {})));
  app.post("/api/streaming/play-track", route((req) => s.playTrack(req.body || {})));
}

module.exports = { createStreaming, mountStreaming, parseWhere, SERVICES };
