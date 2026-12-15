// @ts-check
"use strict";
/*
 * streaming-levels.js — TIDAL's and Qobuz's levels from your server itself (dev/design/native-remote.md §19.12,
 * 2.0.10-t13), as its own browse makes them (Universe.cs LoadTidal…, LoadQobuz…; streaming-tree.js lays them out):
 *
 *   a menu    its lists' titles, in their order, each opened as a list
 *   a list    the service's call (streaming-sig.js) from 0 for the browse's own count, each item made as the browse
 *             makes it: an album its Title, its PerformedBy, its Image; a playlist its Name and "N Tracks"; a track as
 *             MakeTrackItem (playlist-rows.js trackRowOf); an artist its Name and Avatar; a mood or a genre its Name and
 *             Image
 *
 * The call in a turn, waited for no longer than a play waits for one (play.js TURN_WAIT_MS); what it answers waited
 * for outside it, every item whole or the level not sent. A list read is kept a minute per connection, so the
 * client's pages of it are one read. A TIDAL mood or genre opened from its list is read here too (§19.16, 2.0.10-t17:
 * its playlists, or its menu and its lists, each asked for by the mood or the genre object the list holds, on the
 * connection that list was read on). No other item of a list is opened here: an album's page is streaming-album.js's
 * (§19.13), an artist's streaming-artist.js's (§19.14, its albums a list read here, by its PerformerId), each from the
 * list kept here (list()), and a playlist's streaming-playlist.js's (§19.15); a search, the official browse's. Read only.
 */
const { BinaryWriter, BinaryReader } = require("./wire");
const { P, field, isRef, waitFor, imageKeyFrom, memberOf } = require("./objects");
const { STREAM_SIG } = require("./streaming-sig");
const { TREE, nodeAt, leafAt, placeOf } = require("./streaming-tree");
const { trackRowOf } = require("./playlist-rows");
const { loadedOf } = require("./album-page");
const { listOf } = require("./answer-list");
const { plainCredit } = require("./find");
const { TURN_WAIT_MS } = require("./play");

/** The call: the service answers once its cloud has (as the review, review.js), so it is sent quiet. */
const CALL_MS = 15000, ANSWER_MS = 8000, KEEP_MS = 60000, KEEP = 12;
/** Room the connection keeps: find.js's reserve, and ten objects an item asked for. */
const RESERVE = 25000, PER_ITEM = 10;
const SERVICE_MEMBER = Object.freeze({ tidal: "Tidal", qobuz: "Qobuz" });

/** An item as the official answer shows it (streaming.js shown): a credit read as names, its place. @param {Item} x @param {number} pos */
const shownOf = (x, pos) => Object.assign({}, x, { subtitle: x.subtitle ? plainCredit(x.subtitle) : null, pos });

/** Universe.cs NTracks. @param {number | null | undefined} n */
const nTracks = (n) => (n === 1 ? "1 Track" : `${n || 0} Tracks`);

/**
 * @typedef {{ title: string, subtitle: string | null, hint: string, image_key: string | null }} Item
 * @typedef {{ title: string, count: number, offset: number, items: Array<Item & { pos: number }>, page: null }} Level
 * @typedef {{ notSent: string }} NotSent
 * @typedef {{ items: Item[], refs: any[], s: any }} Got  a list read: its items, what each is on it, the connection it was read on
 * @typedef {{ call: string, kind: import("./streaming-tree").Kind, count: number, genres?: boolean, performer?: bigint, of?: bigint, on?: any }} ListNode
 *   performer: an artist's albums (GetPerformerMainAlbumLites, §19.14), asked for by the artist's PerformerId; of: a
 *   mood's playlists or a genre's list (§19.16), asked for by the mood or the genre object the list of them sent; on:
 *   the connection that object is of (an object id names an object on its own connection alone)
 */

/**
 * A list's item as the browse makes it, from what the graph holds now; undefined while it hasn't all come; null when
 * it never will be one (no item, a track not by reference, an object without its name).
 * @param {any} graph @param {import("./streaming-tree").Kind} kind @param {any} v  a reference, or an inline value
 * @returns {Item | null | undefined}
 */
function itemOf(graph, kind, v) {
  if (kind === "track") {
    if (!isRef(v)) return null;
    const r = trackRowOf(graph, v);
    return r && { title: r.title, subtitle: r.subtitle || null, hint: "action_list", image_key: r.image };
  }
  const o = loadedOf(graph, v);
  if (o === undefined) return undefined;   // none (null) has no name below: never one
  const pic = (/** @type {string} */ name) => {
    const img = memberOf(o, name);
    if (isRef(img) && loadedOf(graph, img) === undefined) return undefined;   // its picture's object still to come
    return img ? imageKeyFrom(graph, img) : null;
  };
  const name = memberOf(o, kind === "album" ? "Title" : "Name");
  if (typeof name !== "string") return null;   // a loaded object has all its members: one without its name never shows
  if (kind === "playlist") return { title: name, subtitle: nTracks(memberOf(o, "TrackCount")), hint: "list", image_key: null };
  const image = pic(kind === "album" ? "Image" : kind === "artist" ? "Avatar" : "Image");
  if (image === undefined) return undefined;
  const by = kind === "album" ? memberOf(o, "PerformedBy") : null;
  return { title: name, subtitle: typeof by === "string" && by ? by : null, hint: "list", image_key: image };
}

/**
 * The items an answer names: a PartialList's Items (an inline value whose Items is a LengthPrefixed list), or a bare
 * IList (moods, genres); null when it is neither.
 * @param {any} graph @param {Buffer} payload @param {boolean} partial
 * @returns {any[] | null}
 */
function answered(graph, payload, partial) {
  if (!partial) { const l = listOf(graph, payload); return l ? l.items : null; }
  try {
    const v = graph.readValue(new BinaryReader(payload), P.Object);
    const raw = v && memberOf(v, "Items");
    if (!Buffer.isBuffer(raw)) return null;
    const r = new BinaryReader(raw);
    const n = r.integer();
    if (n < 0 || n > r.remaining) return null;
    const out = [];
    for (let i = 0; i < n; i++) out.push(graph.readValue(r, P.Object));
    return r.remaining ? null : out;
  } catch (e) {
    return null;   // cut short: not a list this reads, which the caller says (the official way reads the level)
  }
}

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           log?: (line: string) => void, waitMs?: number, callMs?: number, answerMs?: number, now?: () => number }} deps
 *   off: why nothing may be sent (native mode off, a check after an update)
 */
function createStreamingLevels(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  /** Per connection, a list's items and what each is on it (its object, or its value), by service and call, with when it was read. @type {WeakMap<object, Map<string, { at: number, got: Got }>>} */
  const kept = new WeakMap();

  /** fn in the connection's turn, or why not when it isn't free within a play's wait (as playlist-page.js). @template T @param {() => Promise<T>} fn */
  function turn(fn) {
    let gaveUp = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @type {Promise<NotSent>} */
    const late = new Promise((resolve) => {
      timer = setTimeout(() => { gaveUp = true; resolve({ notSent: "Your server was busy (a library read) for longer than a level waits." }); },
        deps.waitMs ?? TURN_WAIT_MS);
    });
    return Promise.race([late, deps.inTurn(() => {
      if (timer) clearTimeout(timer);
      return gaveUp ? Promise.resolve(/** @type {T | NotSent} */ ({ notSent: "given up on" })) : /** @type {Promise<T | NotSent>} */ (fn());
    })]);
  }

  /** Per connection, a list's read under way (asked again meanwhile: the same read), by service and call. @type {WeakMap<object, Map<string, Promise<Got | NotSent>>>} */
  const reading = new WeakMap();
  /** Per connection, why a list wasn't read, by service and call, with when (asked again within a minute: the official way at once). @type {WeakMap<object, Map<string, { at: number, why: string }>>} */
  const failed = new WeakMap();
  /** @template V @param {WeakMap<object, Map<string, V>>} wm @param {object} s */
  const mapOf = (wm, s) => { let m = wm.get(s); if (!m) wm.set(s, (m = new Map())); return m; };
  /** @param {Map<string, any>} m @param {string} key @param {any} v  the latest KEEP kept */
  const keep = (m, key, v) => { m.delete(key); m.set(key, v); while (m.size > KEEP) m.delete(/** @type {string} */ (m.keys().next().value)); };

  /**
   * A list's items, read from the server (or kept from a read a minute ago); or why not. `only`: only what is kept,
   * whatever its age, never read (a play's, §19.17: the list its page was shown from, and nothing waited for).
   * @param {"tidal" | "qobuz"} service @param {ListNode} node @param {boolean} [only]
   * @returns {Promise<Got | NotSent>}
   */
  async function read(service, node, only = false) {
    const why = deps.off();
    if (why) return { notSent: why };
    const s0 = deps.link ? deps.link.session() : null;
    if (!s0) return { notSent: "Rouen isn't connected to your server." };
    // An object of another connection is never sent, nor its answer kept, on this one.
    if (node.on !== undefined && node.on !== s0) return { notSent: "The connection to your server changed." };
    const key = service + ":" + node.call + (node.performer === undefined ? "" : ":" + node.performer) + (node.of === undefined ? "" : "@" + node.of);
    const held = mapOf(kept, s0);
    const had = held.get(key);
    // Kept as the latest again, so a list its pages are opened from (an artist's from a list of artists) stays.
    if (had && (only || now() - had.at < KEEP_MS)) { keep(held, key, had); return had.got; }
    if (only) return { notSent: "That list isn't kept: the official way plays it." };
    const bad = mapOf(failed, s0).get(key);
    if (bad && now() - bad.at < KEEP_MS) return { notSent: bad.why + " (a minute ago)" };
    const under = mapOf(reading, s0);
    const going = under.get(key);
    if (going) return going;
    const p = readNow(service, node, s0, key).finally(() => { under.delete(key); });
    under.set(key, p);
    return p;
  }

  /**
   * The read itself: the call sent in a turn, answered outside it (it waits on the service's cloud, so it is a quiet
   * call: unanswered, it marks nothing uncertain), then every item waited for.
   * @param {"tidal" | "qobuz"} service @param {ListNode} node
   * @param {any} s0 @param {string} key
   * @returns {Promise<Got | NotSent>}
   */
  async function readNow(service, node, s0, key) {
    /** The server's own reason, remembered a minute on this connection. @param {string} why @returns {NotSent} */
    const fail = (why) => { keep(mapOf(failed, s0), key, { at: now(), why }); return { notSent: why }; };
    /** @type {{ p: Promise<any> } | NotSent} */
    const sent = await turn(async () => {
      const off = deps.off();
      if (off) return { notSent: off };
      const s = deps.link ? deps.link.session() : null;
      if (s !== s0) return { notSent: "The connection to your server changed." };
      if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
      if (s.graph.maxObjects - s.graph.objects.size < RESERVE + node.count * PER_ITEM) return { notSent: "The connection to your server has too little room left for this list." };
      const broker = s.graph.ofType("Broker")[0];
      const ref = broker ? field(broker, SERVICE_MEMBER[service]) : undefined;
      if (!isRef(ref)) return { notSent: `Your server didn't name its ${TREE[service].title} service.` };
      const sig = /** @type {Record<string, string>} */ (STREAM_SIG[service])[node.call];
      const w = new BinaryWriter();
      if (node.performer !== undefined) w.long(node.performer);
      else if (node.of !== undefined) w.long(node.of).integer(0).integer(node.count);   // the object by reference, as GetAlbum's
      else if (node.kind !== "mood" && node.kind !== "genre") w.integer(0).integer(node.count);
      if (node.genres) w.flexInt(1).flexInt(0);   // no genre: an empty list, framed as a LengthPrefixed collection
      const p = s.g.call(BigInt(ref.$ref), sig, w.toBuffer(), { timeoutMs: deps.callMs ?? CALL_MS, quiet: true });
      p.catch(() => {});   // taken below, once awaited outside the turn; this keeps it from going unhandled meanwhile
      return { p };
    });
    if ("notSent" in sent) return sent;
    /** @type {{ v: any } | { e: any }} */
    const got = await sent.p.then((v) => ({ v }), (e) => ({ e }));
    if ("e" in got) return fail(`Your server didn't answer the list (${String(got.e && got.e.message)}).`);
    const res = got.v;
    if (!res || !res.success) return fail(`Your server refused the list ("${res ? res.status : "no answer"}").`);
    if ((deps.link ? deps.link.session() : null) !== s0) return { notSent: "The connection to your server changed." };
    const refs = answered(s0.graph, res.payload, node.performer === undefined && node.kind !== "mood" && node.kind !== "genre");
    if (!refs) return fail("Your server's answer wasn't a list Rouen can read.");
    /** @type {Item[] | null | undefined} */
    const items = await waitFor(deps.answerMs ?? ANSWER_MS, () => {
      const out = refs.map((v) => itemOf(s0.graph, node.kind, v));
      if (out.some((x) => x === null)) return null;   // an item never to be shown: no use waiting
      return out.every(Boolean) ? /** @type {Item[]} */ (out) : undefined;
    });
    if (items === null) return fail("Your server's list holds an item Rouen can't show.");
    if (!items) return fail("Your server's list didn't all come within the wait.");
    const read = { items, refs, s: s0 };
    keep(mapOf(kept, s0), key, { at: now(), got: read });
    log(`[streaming] ${TREE[service].title} ${node.call}: ${items.length} from your server`);
    return read;
  }

  /**
   * The mood or the genre a leaf hangs from, as the list of them holds it at its step (§19.16); or why not.
   * @param {"tidal" | "qobuz"} service @param {import("./streaming-tree").Leaf} leaf
   * @returns {Promise<{ of: bigint, s: any, title: string } | NotSent>}  title: the mood's or the genre's, as the server named it
   */
  async function ownerOf(service, leaf, only = false) {
    const up = nodeAt(service, leaf.from);
    if (!up || "kids" in up) return { notSent: "Not a mood's or a genre's level." };
    const list = await read(service, up, only);
    if ("notSent" in list) return list;
    const at = placeOf(list.items, leaf.step[0], leaf.step[1]);
    if (at < 0) return { notSent: `"${leaf.step[0]}" isn't on the list your server sent.` };
    const ref = list.refs[at];
    if (!isRef(ref)) return { notSent: "Your server's list holds that by value." };
    return { of: BigInt(ref.$ref), s: list.s, title: list.items[at].title };
  }

  /**
   * The list a path names, a menu's list or a mood's or a genre's (§19.16), read (`only`: only kept, read()'s); or why not.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path @param {boolean} [only]
   * @returns {Promise<Got | NotSent>}
   */
  async function listAt(service, path, only = false) {
    const node = nodeAt(service, path);
    if (node && !("kids" in node)) return read(service, node, only);
    const leaf = node ? null : leafAt(service, path);
    if (!leaf || "kids" in leaf) return { notSent: "Not a list: the official way opens it." };
    const owner = await ownerOf(service, leaf, only);
    if ("notSent" in owner) return owner;
    return read(service, { call: leaf.call, kind: leaf.kind, count: leaf.count, of: owner.of, on: owner.s }, only);
  }

  return {
    listAt,
    /**
     * What each item is on the list a path names (album, playlist, track, artist, mood, genre), a mood's or a genre's
     * list too; null when the path names no list.
     * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
     * @returns {import("./streaming-tree").Kind | null}
     */
    kindOf(service, path) {
      const node = nodeAt(service, path);
      if (node) return "kids" in node ? null : node.kind;
      const leaf = leafAt(service, path);
      return leaf && !("kids" in leaf) ? leaf.kind : null;
    },

    /**
     * A list of a service as read from the server (kept a minute), its items and what each is on it; or why not. What
     * a page opened from it (streaming-album.js) starts from.
     * @param {"tidal" | "qobuz"} service @param {ListNode} node @param {boolean} [only]  only kept (read()'s)
     * @returns {Promise<Got | NotSent>}
     */
    list: (service, node, only = false) => read(service, node, only),

    /**
     * A level of TIDAL or Qobuz from the server, in the official answer's shape; or why not (a search, an item of a
     * list, anything the server's way can't read: the official way's).
     * @param {string} service @param {Array<[string, number]>} path @param {number} offset @param {number} count
     * @returns {Promise<Level | NotSent>}
     */
    async level(service, path, offset, count) {
      if (service !== "tidal" && service !== "qobuz") return { notSent: "Only TIDAL's and Qobuz's own levels." };
      const node = nodeAt(service, path) || leafAt(service, path);
      if (!node) return { notSent: "An item of a list: the official way opens it." };
      // A menu, too, only while the server's way is in force: what is opened under it must be the server's to read.
      const off = deps.off();
      if (off) return { notSent: off };
      if (!(deps.link && deps.link.session())) return { notSent: "Rouen isn't connected to your server." };
      /** @param {import("./streaming-tree").Node[]} kids */
      const menu = (kids) => ({ items: kids.map((x) => ({ title: x.title, subtitle: null, hint: "list", image_key: null })) });
      // A genre's menu only for a genre on the list the server sent (as the official level opens it from the list);
      // a mood's or a genre's level titled as the server named it (a genre's list: its own title, the menu's).
      const owner = "from" in node && ("kids" in node || node.call === "moodPlaylists") ? await ownerOf(service, node) : null;
      if (owner && "notSent" in owner) return owner;
      const got = "kids" in node ? menu(node.kids) : await listAt(service, path);
      if ("notSent" in got) return got;
      const all = got.items;
      // Each item as the official answer shows it (streaming.js shown): a credit read as names.
      return { title: owner && !("notSent" in owner) ? owner.title : node.title, count: all.length, offset, items: all.slice(offset, offset + count).map((x, i) => shownOf(x, offset + i)), page: null };
    },
  };
}

module.exports = { createStreamingLevels, itemOf, answered, nTracks, shownOf };
