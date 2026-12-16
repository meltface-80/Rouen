// @ts-check
"use strict";
/*
 * marks.js — hearts, written to your server itself (dev/design/native-remote.md
 * §8, N2a, v1.9.27): Roon's own favourite, for the profile Rouen acts for.
 *
 *  - AN ALBUM is named by its stable AlbumId, which the library read keeps on
 *    each album (albums.js), with its IsFavorite: Library::FavoriteOrBan's
 *    album form, a collection of inline AlbumLink { AlbumId, Broker }. The
 *    album objects were dropped once read, so no update of them is waited
 *    for: the heart is believed on the call's "Success", and the next
 *    library read must show it (afterRead); one that shows otherwise drops
 *    album hearts back, saying why.
 *  - TRACKS are named by their session objects, which the album view does not
 *    have (its tracks still come from the official API, N5): a track query
 *    with the album's title and artist as text filters, one page retained,
 *    the album's own tracks kept (their Album's AlbumId is the album's), and
 *    — only when they are exactly the album view's titles — each picked track
 *    hearted while the page is held, and believed once its updated IsFavorite
 *    arrives. The page is released and the query disposed whatever happens.
 *  - Tried, not trusted (§3.3): a refusal, or a heart the Core does not bear
 *    out, drops that kind of heart back for the rest of the connection (the
 *    next session tries again), and Settings → Native mode says why. Being
 *    offline, or an album that cannot be named, is an answer for that one
 *    tap, not a fallback.
 *  - The first of each kind after an update (first-writes.js, roon-native.md §3, 2.1.1-t10) is read back: a track's
 *    before a second is sent, by the push that confirms it as before; an album's, which the server does not push back,
 *    by the next library read (or a push showing it). A kind read back otherwise is off until Rouen or the server
 *    updates again, whatever the connection.
 */
const { field, waitFor } = require("./objects");
const { SIG, favoriteAlbumsArgs, favoriteTrackArgs } = require("./methods");
const { withAlbumTracks, TRACK } = require("./album-tracks");
const { profileBool } = require("./profile-data");
const { profileFor } = require("./session");
const { namedAlbums } = require("./hidden");


/**
 * @typedef {import("./albums").RoonAlbum} RoonAlbum
 * @typedef {{ ok: true } & Record<string, any>} Done
 * @typedef {{ error: string, status: number }} Refused
 * @param {{ link: { session(): any } | null, albums: () => RoonAlbum[] | null,
 *           keyOf?: (title: string, artist: string) => string | null,
 *           inTurn?: <T>(fn: () => Promise<T>) => Promise<T>, profile?: () => string | null, chosen?: () => string | null,
 *           enabled?: () => string | null, readOn?: () => any, onFacts?: () => void,
 *           log?: (line: string) => void, timeoutMs?: number, confirmMs?: number,
 *           first?: ReturnType<typeof import("./first-writes").createFirstWrites> }} deps
 *   inTurn: the session's turns, shared with the library reads (stage1.js): a heart waits for a
 *   read running, and a read for a heart, so neither watches the graph while the other does;
 *   profile: the id (hex) a heart is for, or null for the first (session.js profileFor): the asking device's paired Roon
 *   profile, NOBODY when it has none (never written for: `enabled` says why), else the household's (`chosen`, which the
 *   library read is for; profiles.md §13.2). The household's hearts are the read's `favorite`, as before; another's, its `favBy`;
 *   enabled: why hearts are not offered (no Roon profile of the device's own, the household's to pair), or null when they are;
 *   readOn: the session the album list was read on — a track's Album is matched by its object id,
 *   which belongs to one session (v1.9.28); onFacts: an album's favourite changed (the Shelf's, shelf-focus.md §2);
 *   first: the first heart of each kind after an update, read back (first-writes.js); none: every heart goes as before
 */
function createMarks(deps) {
  const log = deps.log || (() => {});
  const timeoutMs = deps.timeoutMs || 15000;
  const confirmMs = deps.confirmMs || 5000;
  const inTurn = deps.inTurn || ((/** @type {() => Promise<any>} */ fn) => fn());
  const notOn = deps.enabled || (() => null);
  /** The profile hearts are for, on this session. @param {any} s @returns {Buffer} */
  const profileOf = (s) => /** @type {Buffer} */ (profileFor(s.root, deps.profile ? deps.profile() : null));
  /** Each kind's fallback, for this connection: null while hearts of that kind are tried. */
  const fell = { album: /** @type {string | null} */ (null), track: /** @type {string | null} */ (null) };
  let fellOn = /** @type {any} */ (null);
  const tally = { albumSet: 0, albumConfirmed: 0, trackSet: 0 };
  /**
   * Album hearts set and not yet seen by a read: AlbumId → the state asked for. A heart of a profile other than the
   * chosen one is kept under "<profile>|<AlbumId>", and checked against that profile's value. @type {Map<string, boolean>}
   */
  const pending = new Map();
  /** When each pending heart was asked for, counted (native-remote.md §19.29): a read judges only those before it. */
  const askedAt = new Map();
  let asked = 0;
  /** A heart no longer waited on. @param {string} key */
  const settle = (key) => { pending.delete(key); askedAt.delete(key); };
  /** The profile a heart is for, when it isn't the chosen one (else null: the read's own `favorite`). */
  const other = () => {
    const p = deps.profile ? deps.profile() : null;
    return p && deps.chosen && p !== deps.chosen() ? p : null;
  };
  /**
   * An album's heart for a profile: the read's `favorite` for the chosen one; another's from `favBy` (no entry: not a
   * favourite), null when the read couldn't say. @param {RoonAlbum} a @param {string | null} p
   */
  const favOf = (a, p) => (p === null ? a.favorite : a.favBy ? a.favBy[p] === true : null);
  /** @param {string} id @param {string | null} p */
  const keyOf_ = (id, p) => (p === null ? id : p + "|" + id);
  /** Album hearts sent and not yet answered, by AlbumId. @type {Set<string>} */
  const inFlight = new Set();
  /** Each kind's gate after an update (first-writes.js); with none, every heart goes as the first ever did. */
  const gate = (/** @type {"albumHearts" | "trackHearts"} */ kind) => (deps.first ? deps.first.gate(kind) : { go: /** @type {const} */ (true), first: false });
  /**
   * Album hearts sent while album hearts were unchecked since an update, by their pending key: the next read (or a push)
   * that judges one judges the kind (first-writes.js late). @type {Map<string, string>} the album's title
   */
  const firstLeft = new Map();
  /** @param {string} title @param {boolean} on */
  const albumOtherwise = (title, on) => `Your server didn't show "${title}" as ${on ? "a favourite" : "no longer a favourite"} after Rouen's first album heart since the last update, so album hearts are off until Rouen or your server updates again. Look at "${title}" in your server's own app.`;
  /** A first album heart left to a read, judged: the kind with it. @param {string} key @param {boolean} ok @param {boolean} want */
  const judged = (key, ok, want) => {
    const title = firstLeft.get(key);
    if (title === undefined) return;
    firstLeft.delete(key);
    if (deps.first) deps.first.late("albumHearts", ok, albumOtherwise(title, want));
  };

  /** The session hearts go over, or why there is none. */
  function session() {
    const s = deps.link ? deps.link.session() : null;
    // A new session: whatever fell back on the last one is tried again.
    if (s && s !== fellOn) { fell.album = fell.track = null; fellOn = s; }
    return s;
  }
  /** @param {"album" | "track"} kind @param {string} why */
  function fallBack(kind, why) {
    // Held for the session it happened on — which, for a heart a read did not bear
    // out, is the session that read, not the one the heart was sent on.
    fellOn = deps.link ? deps.link.session() : null;
    fell[kind] = why;
    log(kind + " hearts fell back: " + why);
  }

  /**
   * The Core's album for the album view's title and artist: the same strings,
   * else the same once normalised as the library pairs them; one, or none.
   * @param {string} title @param {string} artist @returns {RoonAlbum | Refused}
   */
  function find(title, artist) {
    const list = deps.albums();
    if (!list) return { error: "Your server's album list hasn't been read yet.", status: 503 };
    // The visible copy, as before hidden albums were read (native-remote.md §19.6).
    const hits = namedAlbums(list, title, artist, deps.keyOf || (() => null));
    if (hits.length > 1) return { error: "Your server has two albums by that name and artist; Rouen can't tell which to heart.", status: 409 };
    if (!hits.length) return { error: "Your server's album list doesn't have this album.", status: 404 };
    if (!hits[0].albumId) return { error: "Your server didn't give this album the id a heart needs.", status: 409 };
    return hits[0];
  }

  /** @param {string} title @param {string} artist */
  function albumState(title, artist) {
    const s = session();
    if (notOn()) return { available: false, why: /** @type {string} */ (notOn()) };
    if (!s) return { available: false, why: "Native mode isn't connected to your server right now." };
    if (fell.album) return { available: false, why: fell.album };
    // Off since a read-back after an update (first-writes.js): whatever the connection, until the next update. Each kind
    // on its own (the review of 2.1.1-t13): album hearts off still shows the album's heart as your server has it, a tap
    // on it refused with albumWhy (setAlbum's gate), and leaves its tracks' hearts as they are.
    const offA = deps.first ? deps.first.offWhy("albumHearts") : null, offT = deps.first ? deps.first.offWhy("trackHearts") : null;
    const a = find(title, artist);
    if ("error" in a) return { available: false, why: a.error };
    const fav = favOf(a, other());
    if (fav === null) return { available: false, why: "Your server didn't say whether this album is a favourite." };
    return { available: true, favorite: fav, tracks: !fell.track && !offT, tracksWhy: fell.track || offT, ...(offA ? { albumWhy: offA } : {}) };
  }

  /** @param {string} title @param {string} artist @param {boolean} on @returns {Promise<Done | Refused>} */
  async function setAlbum(title, artist, on) {
    if (notOn()) return { error: /** @type {string} */ (notOn()), status: 409 };
    const s = session();
    if (!s) return { error: "Native mode isn't connected to your server right now.", status: 503 };
    if (s.g.uncertain()) return { error: "The connection to your server is being checked; try again in a moment.", status: 503 };
    if (fell.album) return { error: fell.album, status: 409 };
    const a = find(title, artist);
    if ("error" in a) return a;
    const broker = s.graph.ofType("Broker")[0];
    if (!broker) { fallBack("album", "Your server's graph came without its Broker, which a heart names."); return { error: /** @type {string} */ (fell.album), status: 409 }; }
    const g = gate("albumHearts");
    if ("why" in g) return { error: g.why, status: g.status };
    // Not read back by its answer (the server does not push the album back, §8.5): left to the next read, the next
    // heart meanwhile is sent as a first too, and each is judged by that read (firstLeft).
    try { return await sendAlbum(s, a, broker, on, g.first); }
    finally { if (g.first && deps.first) deps.first.unknown("albumHearts"); }
  }

  /**
   * The album heart sent, as before; one sent while album hearts are unchecked since an update kept for the read that
   * judges them (firstLeft).
   * @param {any} s @param {RoonAlbum} a @param {any} broker @param {boolean} on @param {boolean} first @returns {Promise<Done | Refused>}
   */
  async function sendAlbum(s, a, broker, on, first) {
    const p = other();
    const id = keyOf_(/** @type {string} */ (a.albumId), p);
    // Awaited before the call: the server may push the album's update ahead of its answer (v1.9.28).
    const before = pending.get(id), beforeAt = askedAt.get(id);
    const unwait = () => { firstLeft.delete(id); if (before === undefined) settle(id); else { pending.set(id, before); askedAt.set(id, beforeAt); } };
    pending.set(id, on);
    askedAt.set(id, ++asked);
    inFlight.add(id);
    // Kept from before the call: a push showing it may come ahead of the answer (above), and judges it then.
    if (first) firstLeft.set(id, a.title);
    /** @type {{ success: boolean, status?: string }} */
    let res;
    // Not answered (a timeout, the connection gone): not awaited, so no read holds it against the server.
    try { res = await s.g.call(s.root.library.oid, SIG.favoriteAlbums, favoriteAlbumsArgs(s.g, profileOf(s), broker.oid, [BigInt(/** @type {string} */ (a.albumId))], on)); }
    catch (e) { unwait(); throw e; }
    finally { inFlight.delete(id); }
    if (!res.success) {
      unwait();
      fallBack("album", `Your server refused an album heart ("${res.status}").`);
      return { error: /** @type {string} */ (fell.album), status: 409 };
    }
    if (p === null) a.favorite = on;
    else a.favBy = Object.assign({}, a.favBy || {}, { [p]: on });
    if (deps.onFacts) deps.onFacts();
    tally.albumSet++;
    return { ok: true, favorite: on };
  }

  /**
   * Hearts the album's tracks picked (their positions in the album view's list).
   * @param {string} title @param {string} artist @param {string[]} titles  the album view's tracks, in order
   * @param {number[]} picks @param {boolean} on @returns {Promise<Done | Refused>}
   */
  async function setTracks(title, artist, titles, picks, on) {
    if (notOn()) return { error: /** @type {string} */ (notOn()), status: 409 };
    const s = session();
    if (!s) return { error: "Native mode isn't connected to your server right now.", status: 503 };
    if (s.g.uncertain()) return { error: "The connection to your server is being checked; try again in a moment.", status: 503 };
    if (fell.track) return { error: fell.track, status: 409 };
    const a = find(title, artist);
    if ("error" in a) return a;
    const wanted = [...new Set(picks)].filter((i) => Number.isInteger(i) && i >= 0 && i < titles.length);
    if (!wanted.length) return { error: "No tracks were picked.", status: 400 };
    for (const i of wanted) {
      if (titles.filter((t) => t === titles[i]).length > 1) return { error: `Two tracks on this album are called "${titles[i]}"; Rouen can't tell which is which on your server.`, status: 409 };
    }
    // The album's object id belongs to the session it was read on (v1.9.28).
    if (deps.readOn && deps.readOn() !== s) return { error: "Your library hasn't been read on this connection yet; try again in a moment.", status: 503 };
    const { g, graph, root } = s;
    const pid = profileOf(s);
    /** How often each track was pushed: an update after a heart is the Core saying something of it. @type {Map<string, number>} */
    const pushes = new Map();
    const gt = gate("trackHearts");
    if ("why" in gt) return { error: gt.why, status: gt.status };
    /** The first track heart since an update, still to be read back (first-writes.js). */
    let trackFirst = gt.first;
    try {
      return await withAlbumTracks(s, pid, { title: a.title, artist: a.artist, oid: a.oid }, { timeoutMs, what: "no track heart was sent",
        watch: (/** @type {any} */ o) => { if (TRACK.test(o.typeName)) pushes.set(o.oid.toString(), (pushes.get(o.oid.toString()) || 0) + 1); } },
        /** @returns {Promise<Done | Refused>} */
        async (mine, titleOf) => {
          const theirs = mine.map(titleOf).sort(), ours = titles.slice().sort();
          // Not the album view's tracks: this album's hearts are refused, not every album's.
          if (theirs.length !== ours.length || theirs.some((t, i) => t !== ours[i])) {
            return { error: `Your server lists ${theirs.length} track(s) for this album, not the ${ours.length} shown here, so no track heart was sent.`, status: 409 };
          }
          let done = 0;
          for (const i of wanted) {
            const id = /** @type {string} */ (mine.find((m) => titleOf(m) === titles[i]));
            const oid = BigInt(id);
            const pushedBefore = pushes.get(id) || 0;
            // The graph merges an update into what it holds, so an IsFavorite the update leaves out
            // (a sparse struct leaves its default out) would keep the old value: it is cleared first,
            // and the update the Core pushes decides it — left out, not a favourite (the review).
            const held_ = graph.get(oid);
            if (held_) for (const k of Object.keys(held_.fields)) if (k.endsWith("::IsFavorite")) delete held_.fields[k];
            const res = await g.call(root.library.oid, SIG.favoriteTrack, favoriteTrackArgs(pid, oid, on));
            if (!res.success) { fallBack("track", `Your server refused a track heart ("${res.status}").`); break; }
            /** What the last push of it said. @type {boolean | undefined} */
            let said;
            const look = () => {
              if ((pushes.get(id) || 0) <= pushedBefore) return undefined;   // nothing said of it yet
              const raw = field(graph.get(oid), "IsFavorite");
              const v = raw === undefined ? false : profileBool(raw, pid);
              said = v;
              return v === on ? true : undefined;
            };
            let seenNow = await waitFor(confirmMs, look);
            // The first since an update, pushed otherwise: that push may have been for something else (a sparse struct
            // leaves the field out, read as not a favourite), so the heart's own push is waited for a while longer before
            // track hearts are turned off (the review of 2.1.1-t13).
            if (!seenNow && trackFirst && deps.first && said !== undefined) seenNow = await waitFor(2 * confirmMs, look);
            if (trackFirst && deps.first) {
              // The first since an update: shown, or pushed otherwise (off until the next update, said as that, not as
              // this connection's fallback); not pushed at all is not known (the finally below), and falls back for
              // this connection as before.
              trackFirst = false;
              if (seenNow) deps.first.shown("trackHearts");
              else if (said !== undefined) {
                const why = `Your server didn't show "${titles[i]}" as ${on ? "a favourite" : "no longer a favourite"} after Rouen's first track heart since the last update, so track hearts are off until Rouen or your server updates again. Look at "${titles[i]}" on "${a.title}" in your server's own app.`;
                deps.first.otherwise("trackHearts", why);
                return { error: why, status: 409 };
              }
            }
            if (!seenNow) { fallBack("track", "Your server said yes to a track heart, but its track never showed it."); break; }
            done++;
          }
          tally.trackSet += done;
          if (done < wanted.length) return { error: `${fell.track} ${done} of ${wanted.length} were set.`, status: 409 };
          return { ok: true, count: done, favorite: on };
        });
    } finally { if (gt.first && deps.first) deps.first.unknown("trackHearts"); }   // not judged: the next is the first
  }

  return {
    albumState,
    /** @param {string} title @param {string} artist @param {boolean} on */
    setAlbum: (title, artist, on) => inTurn(() => setAlbum(title, artist, on)),
    /** @param {string} title @param {string} artist @param {string[]} titles @param {number[]} picks @param {boolean} on */
    setTracks: (title, artist, titles, picks, on) => inTurn(() => setTracks(title, artist, titles, picks, on)),
    /** Where the hearts asked for stand now: a read begun here judges only those asked for before (§19.29). */
    mark: () => asked,
    /**
     * A new read of the library: each album heart set since must show in it — those asked for before `upTo` (its
     * mark()) when given. One asked for while it went on (between two of its pages) may have come after its album's
     * page: shown on its list as asked, as the screens showed it, and judged by the next read.
     * @param {RoonAlbum[]} list @param {number | null} [upTo]
     */
    afterRead(list, upTo) {
      for (const [key, want] of pending) {
        const bar = key.indexOf("|");
        const p = bar === -1 ? null : key.slice(0, bar), id = bar === -1 ? key : key.slice(bar + 1);
        const a = list.find((x) => x.albumId === id);
        if (upTo !== undefined && upTo !== null && (askedAt.get(key) || 0) > upTo) {
          if (a && p === null) a.favorite = want;
          else if (a) a.favBy = Object.assign({}, a.favBy || {}, { [p]: want });
          continue;
        }
        const fav = a ? favOf(a, p) : null;
        if (fav === null) continue;      // not in this read, or it said nothing: asked again next read
        settle(key);
        judged(key, fav === want, want);
        if (fav === want) tally.albumConfirmed++;
        else fallBack("album", "Your server said yes to an album heart, but its next read of the library didn't show it.");
      }
    },
    /**
     * A favourite your server pushed (stage1.js watches, v1.9.28): a heart set here that it shows is
     * confirmed; one it shows otherwise once the heart was answered was changed elsewhere since — no
     * longer Rouen's to check, and no sign the server refused it. Shown otherwise while the heart is
     * still unanswered, it is from before the heart, and says nothing of it (the second review).
     * @param {string} albumId @param {boolean} fav @returns {boolean} whether it confirmed one of Rouen's
     * @param {Record<string, boolean>} [by]  every profile's, for the hearts set for a profile other than the chosen one
     */
    observed(albumId, fav, by) {
      // Another profile's hearts on this album: each checked against its own value, as the household's below; one
      // confirmed is Rouen's own, not a change made elsewhere (the review of 2.0.7-t4).
      let mine = false;
      if (by) {
        for (const [key, want] of [...pending]) {
          if (!key.endsWith("|" + albumId)) continue;
          const v = by[key.slice(0, key.indexOf("|"))] === true;
          if (v === want) { tally.albumConfirmed++; settle(key); judged(key, true, want); mine = true; } else if (!inFlight.has(key)) { settle(key); firstLeft.delete(key); }
        }
      }
      if (!pending.has(albumId)) return mine;
      if (pending.get(albumId) === fav) { tally.albumConfirmed++; settle(albumId); judged(albumId, true, fav); return true; }
      // Shown otherwise once answered: changed elsewhere since (above), so a first left to a read is not judged by it.
      if (!inFlight.has(albumId)) { settle(albumId); firstLeft.delete(albumId); }
      return mine;
    },
    /** Native mode off, or another server paired: nothing set before is checked against what comes next. */
    reset() { pending.clear(); askedAt.clear(); firstLeft.clear(); fell.album = fell.track = null; fellOn = null; },
    /** For Settings → Native mode. */
    status() {
      session();   // a fallback from an earlier connection is not shown as this one's
      return { album: fell.album ? { on: false, why: fell.album } : { on: true },
        track: fell.track ? { on: false, why: fell.track } : { on: true },
        albumSet: tally.albumSet, albumConfirmed: tally.albumConfirmed, awaiting: pending.size, trackSet: tally.trackSet };
    },
  };
}

module.exports = { createMarks };
