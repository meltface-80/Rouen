// @ts-check
"use strict";
/*
 * later.js — N2c-2 (dev/design/native-remote.md §10.4, v1.9.45): Roon's own Listen Later in place of
 * Rouen's, with native mode on, for the asking device's paired Roon profile, or the household's (profiles.md §13.2).
 *
 *   The list: GetListenLater (listen-later.js, proven on the owner's server), its albums on it — State
 *   Pending — kept here, read again when asked for and over 20 s old.
 *   A change: the album named by its AlbumId (the library read on this connection first, else Roon's own
 *   search, find.js, as an add names it) → Library::SetListenLaterState(Sooid, [AlbumLink], Pending | None)
 *   → believed once the list, read again every second for up to 10 s, shows it.
 *
 * Tried, not trusted (§3.3): SetListenLaterState has never been run upstream nor captured. What can't be
 * sent comes back as `notSent`, with why, for the caller to keep it today's way (Rouen's own list, the
 * owner's answer); what was sent and not shown comes back as `notShown`, and nothing else is done — it
 * may yet take. Rouen's own list moves onto Roon's by itself, once a connection (v1.9.47, the owner).
 *
 * The first change after an update (first-writes.js, roon-native.md §3, 2.1.1-t10): read back before a second is sent.
 * The list read and not showing it: Listen later is off until Rouen or the server updates again (each change then
 * `notSent`, kept Rouen's way); the list not read at all: not known, and the next change is the first again. A move
 * of Rouen's own list sends its first album alone, and the rest once it reads back as sent.
 */
const { SIG, listenLaterStateArgs, LATER_STATE } = require("./methods");
const { profileFor, profilesOf, NOBODY, WHY_NOBODY, WHY_HOUSEHOLD } = require("./session");
const { noRoom, asWritten } = require("./find");
const { namedAlbums } = require("./hidden");

const FRESH_MS = 20000;
const CONFIRM_MS = 10000;
const POLL_MS = 1000;
const MAX_ITEMS = 1000;
const SERVICE_OF = Object.freeze({ TIDAL: "tidal", Qobuz: "qobuz" });

/**
 * One album on Roon's list.
 * @typedef {{ title: string, artist: string, service: "tidal" | "qobuz" | "", inLibrary: boolean, albumId: string,
 *             imageKey: string | null, at: string | null }} Entry
 * @typedef {{ title: string, artist: string, service?: string, alt?: { title: string, artist: string } | null }} Wanted
 *   service: the page's, when it has one (a Smart Pick's); alt: the library's own strings for it, when Rouen has it
 * @typedef {{ entries: Entry[], at: number } | { notRead: string }} Listed
 */

/**
 * The albums on the list as the reader walked it: those still to listen to (Pending), newest first.
 * @param {any[]} items @returns {Entry[]}
 */
function entriesOf(items) {
  const out = [];
  for (const it of items) {
    const a = it && it.album;
    if (!a || !a.albumId || it.state !== LATER_STATE.pending) continue;
    out.push({ title: a.title, artist: a.artist, service: /** @type {any} */ (SERVICE_OF)[a.source] || "", inLibrary: !!a.inLibrary,
      albumId: String(a.albumId), imageKey: a.imageKey || null, at: typeof it.at === "string" ? it.at : null });
  }
  // Newest first, by when each was put aside (the server's local time sorts as its UTC does, within one list).
  const t = (/** @type {Entry} */ e) => (e.at ? Date.parse(e.at.replace(" (the server's local time)", "Z")) || 0 : 0);
  return out.map((e, i) => ({ e, i })).sort((x, y) => t(y.e) - t(x.e) || x.i - y.i).map((x) => x.e);
}

/**
 * @param {{ reader: { read(o?: { max?: number }): Promise<any> }, link: { session(): any } | null,
 *           inTurn: <T>(fn: () => Promise<T>) => Promise<T>, on: () => boolean, profile: () => string | null, chosen?: () => string | null,
 *           albums: () => import("./albums").RoonAlbum[] | null, finder: ReturnType<typeof import("./find").createFinder>,
 *           keyOf: (title: string, artist: string) => string | null, onChange?: () => void,
 *           log?: (line: string) => void, now?: () => number, confirmMs?: number, pollMs?: number, freshMs?: number,
 *           first?: ReturnType<typeof import("./first-writes").createFirstWrites> }} deps
 *   on: native mode switched on; profile: whose list a call is (a device's own in its routes, NOBODY for none; profiles.md
 *   §13.2); chosen: the household's, which the route's timer keeps read; albums: the library as read on this connection, or null;
 *   onChange: a read found the list changed (in Roon's own apps, or by a change from here); first: the first change after
 *   an update read back (first-writes.js); none: every change goes as before
 */
function createLater(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  const confirmMs = deps.confirmMs === undefined ? CONFIRM_MS : deps.confirmMs;
  const pollMs = deps.pollMs === undefined ? POLL_MS : deps.pollMs;
  const freshMs = deps.freshMs === undefined ? FRESH_MS : deps.freshMs;
  /**
   * Listen later's turn after an update (first-writes.js): a change made while the first is read back waits for it, rather
   * than kept Rouen's way (the review); with none, every change goes as the first ever did.
   */
  const turn = async () => (deps.first ? deps.first.turn("later") : { go: /** @type {const} */ (true), first: false });
  /** @param {string} title @param {boolean} on */
  const laterOtherwise = (title, on) => `Your server's Listen later didn't show "${title}" ${on ? "on it" : "taken off"} after Rouen's first change to it since the last update, so Rouen keeps Listen later itself until Rouen or your server updates again. Look at "${title}" in your server's own Listen later.`;
  /**
   * The first change since an update, judged by what the list showed: shown, or read and not shown (off), or never read.
   * @param {{ shown: Set<string>, read: boolean }} c @param {string} id @param {string} title @param {boolean} on
   */
  function judge(c, id, title, on) {
    if (!deps.first) return;
    if (c.shown.has(id)) deps.first.shown("later");
    else if (c.read) deps.first.otherwise("later", laterOtherwise(title, on));
    else deps.first.unknown("later");
  }
  /**
   * Each Roon profile's list as last read, and on which connection: the profile a call acts for
   * (profiles.md §13.2; '' the household's). One read at a time for each.
   * @type {Map<string, { session: any, at: number, entries: Entry[] }>}
   */
  const caches = new Map();
  /** @type {Map<string, Promise<Listed>>} */
  const readings = new Map();
  const pk = () => (deps.profile && deps.profile()) || "";
  const session = () => (deps.link ? deps.link.session() : null);
  /** @param {string} title @param {string} artist */
  const keyFor = (title, artist) => deps.keyOf(title, artist) || asWritten(title, artist);   // "+" has no key of Rouen's (v1.9.49)
  /** Whether an entry is the album wanted, by its own strings or the library's. @param {Entry} e @param {Wanted} w */
  const isIt = (e, w) => {
    const k = keyFor(e.title, e.artist);
    return k === keyFor(w.title, w.artist) || (!!w.alt && k === keyFor(w.alt.title, w.alt.artist));
  };
  const idsOf = (/** @type {Entry[]} */ list) => list.map((e) => e.albumId).join(",");

  /** The list read now (one read at a time: a second asker shares the first's). @returns {Promise<Listed>} */
  function read() {
    const key = pk();
    const running = readings.get(key);
    if (running) return running;
    const reading = (async () => {
      const s = session();
      /** @type {any} */
      let r;
      // Unanswered (a timeout, the connection gone): not read, said; never a rejection a caller must catch (the review).
      try { r = await deps.reader.read({ max: MAX_ITEMS }); }
      catch (e) { return { notRead: "Your server didn't answer: " + (e && /** @type {any} */ (e).message) }; }
      if (r.error) return { notRead: String(r.error) };
      if (!r.read) return { notRead: r.why || "Your server didn't send its Listen Later." };
      if (!r.complete) return { notRead: "Your server's Listen Later had not all arrived." };
      if (r.list.notList) return { notRead: "Your server's Listen Later came back as something other than a list." };
      const entries = entriesOf(r.list.items);
      // The first read too: a change made before it (a Smart Pick sent at start) must reach every open screen.
      const before = caches.get(key);
      const changed = !before || idsOf(before.entries) !== idsOf(entries);
      const c = { session: s, at: now(), entries };
      caches.set(key, c);
      if (changed && deps.onChange) deps.onChange();
      return { entries, at: c.at };
    })().finally(() => { readings.delete(key); });
    readings.set(key, reading);
    return reading;
  }

  /**
   * Roon's list, read again when the last read is older than `maxAge` or was on another connection.
   * @param {number} [maxAge] @returns {Promise<Listed>}
   */
  async function list(maxAge) {
    if (!deps.on()) return { notRead: "Native mode is off." };
    // No Roon profile of the device's own (profiles.md §13.2): no list of its, and no read asked for (the review: each
    // ask held the reader, shared by every profile, for a read that could only be refused).
    if (deps.profile && deps.profile() === NOBODY) return { notRead: WHY_NOBODY };
    const age = maxAge === undefined ? freshMs : maxAge;
    const key = pk();
    let cache = caches.get(key);
    if (cache && cache.session === session() && now() - cache.at < age) return { entries: cache.entries, at: cache.at };
    const r = await read();
    cache = caches.get(key);
    // A read that failed for now (a read already running, the connection being checked): this connection's last list,
    // rather than Rouen's own in its place and back again (the review).
    if ("notRead" in r && cache && cache.session === session()) return { entries: cache.entries, at: cache.at };
    return r;
  }

  /**
   * The library album of these strings on this connection's read, by title and artist as hearts find it (§8).
   * @param {Wanted} w @returns {{ id: string } | { error: string } | null}  null: not in the library read
   */
  function inLibrary(w) {
    const all = deps.albums();
    if (!all) return null;
    for (const t of [w, w.alt].filter(Boolean)) {
      const x = /** @type {{ title: string, artist: string }} */ (t);
      const hits = namedAlbums(all, x.title, x.artist, keyFor);   // the visible copy, as before hidden albums were read (§19.6)
      if (hits.length > 1) return { error: "Your server has two albums by that name and artist; Rouen can't tell which is meant." };
      if (hits.length) return hits[0].albumId ? { id: hits[0].albumId } : { error: "Your server didn't give this album the id Listen Later names it by." };
    }
    return null;
  }

  /**
   * The album named, then the call sent, in its turn with reads, hearts and searches.
   * @param {Wanted} w @param {boolean} on @param {string | null} known  the AlbumId, when Roon's list gave it
   * @returns {Promise<{ sentId: string } | { notSent: string } | { unsure: string }>}
   */
  function send(w, on, known) {
    return deps.inTurn(async () => {
      const s = session();
      if (!s) return { notSent: "Native mode isn't connected to your server right now." };
      if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
      const full = noRoom(s);
      if (full) return { notSent: full };
      // A write, for the device's own Roon profile (profiles.md §13.2): none, refused; the household's, with several, once paired.
      const profiles = profilesOf(s.root);
      if (deps.profile() === NOBODY || (profiles.length > 1 && !profiles.some((p) => p.id === deps.profile()))) return { notSent: deps.profile() === NOBODY ? WHY_NOBODY : WHY_HOUSEHOLD };
      let id = known;
      if (!id) {
        const lib = inLibrary(w);
        if (lib && "error" in lib) return { notSent: lib.error };
        if (lib && "id" in lib) id = lib.id;
      }
      if (!id) {
        const service = w.service === "qobuz" ? "qobuz" : "tidal";   // either: pickCopy takes the other's copy when this one has none
        /** @type {Awaited<ReturnType<typeof deps.finder.searchIn>>} */
        let r;
        try { r = await deps.finder.searchIn(s, { title: w.title, artist: w.artist, service }); }
        catch (e) { return { notSent: "Your server's search didn't answer: " + (e && /** @type {any} */ (e).message) }; }
        if ("error" in r) return { notSent: r.error };
        if (r.finding.verdict === "incomplete" || r.finding.verdict === "error") return { notSent: r.finding.why || "Your server's search didn't answer." };
        const mine = r.same.find((h) => h.inLibrary && h.albumId);
        const hit = mine || (r.pick ? r.pick.hit : null);
        if (!hit) return { notSent: r.same.length ? "Your server's search found this album, but not with the id Listen Later names it by." : "Your server's search didn't find this album on TIDAL or Qobuz." };
        id = /** @type {string} */ (hit.albumId);
      }
      const broker = s.graph.ofType("Broker")[0];
      if (!broker) return { notSent: "Your server's graph came without its Broker, which Listen Later names." };
      const args = listenLaterStateArgs(s.g, /** @type {Buffer} */ (profileFor(s.root, deps.profile())), broker.oid, [BigInt(id)], on ? LATER_STATE.pending : LATER_STATE.none);
      /** @type {{ success: boolean, status?: string }} */
      let res;
      // Unanswered (a timeout, the connection gone): it may have reached your server, so nothing is kept elsewhere.
      try { res = await s.g.call(s.root.library.oid, SIG.setListenLater, args); }
      catch (e) { return { unsure: "Your server didn't answer (" + (e && /** @type {any} */ (e).message) + "); look at its Listen Later." }; }
      if (!res.success) return { notSent: `Your server refused it ("${res.status}").` };
      return { sentId: id };
    });
  }

  /**
   * Whether Roon's list shows each album as asked, read again until it does or `confirmMs` has passed.
   * @param {string[]} ids @param {boolean} on @returns {Promise<{ shown: Set<string>, read: boolean }>} the ids shown so, and
   *   whether the list was read at all (a list not read says nothing of them; the first change after an update, §3)
   */
  async function confirm(ids, on) {
    const until = now() + confirmMs;
    let wasRead = false;
    for (;;) {
      const l = await read();
      if ("entries" in l) wasRead = true;
      const shown = new Set(ids.filter((id) => "entries" in l && l.entries.some((e) => e.albumId === id) === on));
      if (shown.size === ids.length || now() >= until) return { shown, read: wasRead };
      await new Promise((r) => { setTimeout(r, pollMs); });
    }
  }

  /**
   * Rouen's own list moved onto Roon's (v1.9.47, the owner: "Move it"), as the page follows it: each album sent as an
   * add is, and handed to `moved` once Roon's list shows it (or already did) — for the caller to take off Rouen's list.
   */
  let moving = { running: false, total: 0, /** @type {any[]} */ done: [], error: /** @type {string | null} */ (null) };
  /** Each connection's number, so a caller can tell connections apart without holding one (the review). */
  const ids = new WeakMap();
  let lastId = 0;
  const idOf = (/** @type {any} */ s) => { if (!s) return null; if (!ids.has(s)) ids.set(s, ++lastId); return ids.get(s); };

  /** @param {Wanted[]} rows @param {(w: Wanted) => void} moved */
  async function moveAll(rows, moved) {
    moving = { running: true, total: rows.length, done: [], error: null };
    try {
      const l = await list();   // the read that started the move, when still fresh (the review: not a second one)
      if ("notRead" in l) { moving.error = l.notRead; return; }
      /** @type {Map<string, { d: any, w: Wanted }>} */
      const sent = new Map();
      for (const w of rows) {
        const d = { title: w.title, artist: w.artist, result: "", why: /** @type {string | null} */ (null) };
        moving.done.push(d);
        if (l.entries.some((e) => isIt(e, w))) { d.result = "already"; moved(w); continue; }
        // The first since an update goes alone and is read back before the next, which waits for it (first-writes.js).
        const g = await turn();
        if ("why" in g) { d.result = "failed"; d.why = g.why; continue; }
        /** @type {Awaited<ReturnType<typeof send>>} */
        let out;
        try { out = await send(w, true, null); }
        catch (e) { if (g.first && deps.first) deps.first.unknown("later"); throw e; }
        if ("sentId" in out && g.first) {
          const c = await confirm([out.sentId], true);
          judge(c, out.sentId, w.title, true);
          d.result = c.shown.has(out.sentId) ? "moved" : "not-shown";
          if (c.shown.has(out.sentId)) moved(w);
          else d.why = "Your server took it, but its Listen Later didn't show it.";
          continue;
        }
        if (g.first && deps.first) deps.first.unknown("later");   // not sent: nothing to read back
        if ("sentId" in out) { d.result = "sent"; sent.set(out.sentId, { d, w }); }
        else { d.result = "failed"; d.why = "notSent" in out ? out.notSent : out.unsure; }
      }
      const shown = sent.size ? (await confirm([...sent.keys()], true)).shown : new Set();
      for (const [id, x] of sent) {
        x.d.result = shown.has(id) ? "moved" : "not-shown";
        if (shown.has(id)) moved(x.w);
        else x.d.why = "Your server took it, but its Listen Later didn't show it.";
      }
    } finally {
      moving.running = false;
      log(`moved Rouen's Listen Later: ${moving.done.filter((d) => d.result === "moved" || d.result === "already").length} of ${moving.total}`);
    }
  }

  /**
   * The entry on Roon's list, as last read, that is the album (2.0.7-t5: whose it is goes by its AlbumId); false when
   * the list doesn't hold it; null when there is none to say (as has()). @param {Wanted} w @returns {Entry | false | null}
   */
  function entryOf(w) {
    const c = caches.get(pk());
    if (!deps.on()) return null;
    if (!c || c.session !== session()) {
      // A linked device's list, never read on this connection: read now for its next ask (the household's is kept read
      // by the route's timer, as before). Meanwhile nothing to say. (profiles.md §5, the review of 2.0.7-t4)
      if (pk() !== ((deps.chosen && deps.chosen()) || "")) list().catch(() => { /* list() answers notRead rather than rejecting; nothing to say here */ });
      return null;
    }
    // Stale: read again for the next asker (the album view, Smart Picks), as GET's own asking does.
    if (now() - c.at >= freshMs) list().catch(() => { /* list() answers notRead rather than rejecting; nothing to say here */ });
    return c.entries.find((e) => isIt(e, w)) || false;
  }

  return {
    list,
    /**
     * Whether Roon's list, as last read, holds the album; null when there is none to say (native mode off,
     * nothing read yet): the caller uses Rouen's own list. @param {Wanted} w
     */
    has(w) { const e = entryOf(w); return e === null ? null : !!e; },
    entryOf,
    /** Roon's list as last read on this connection, or null (not read on it): the tags' tidy-up (profiles.md §12). @returns {Entry[] | null} */
    entries: () => { const c = caches.get(pk()); return deps.on() && c && c.session === session() ? c.entries : null; },
    /** Read again when the last read is older than `maxAge` (the route's timer). @param {number} maxAge */
    refresh(maxAge) { return list(maxAge); },
    /**
     * Put on Roon's list, or taken off it.
     * @param {Wanted} w @param {boolean} on
     * @returns {Promise<{ off: true } | { ok: true, on: boolean, albumId?: string } | { notSent: string } | { notShown: string }>}
     *   albumId: the album Roon's list names it by (2.0.7-t5: whose it is is kept by it, profiles.md §12)
     */
    async set(w, on) {
      if (!deps.on()) return { off: true };
      let known = null;
      if (!on) {
        const l = await list();
        if ("notRead" in l) return { notSent: l.notRead };
        const e = l.entries.find((x) => isIt(x, w));
        if (!e) return { ok: true, on: false };   // not on Roon's list: nothing to take off
        known = e.albumId;
      }
      // The first change since an update is read back before a second is sent, which waits for it; off since one: kept
      // Rouen's way, and the route shows Rouen's own list meanwhile (§3).
      const g = await turn();
      if ("why" in g) { log(`not sent "${w.title}" (${on ? "on" : "off"}): ${g.why}`); return { notSent: g.why }; }
      /** @type {Awaited<ReturnType<typeof send>>} */
      let out;
      try { out = await send(w, on, known); }
      catch (e) { if (g.first && deps.first) deps.first.unknown("later"); throw e; }
      if (!("sentId" in out) && g.first && deps.first) deps.first.unknown("later");   // not sent, or not answered: nothing read back
      if ("notSent" in out) { log(`not sent "${w.title}" (${on ? "on" : "off"}): ${out.notSent}`); return out; }
      if ("unsure" in out) { log(`"${w.title}" (${on ? "on" : "off"}): ${out.unsure}`); return { notShown: out.unsure }; }
      log(`"${w.title}" ${on ? "put on" : "taken off"} Listen Later (album ${out.sentId}); waiting for the list to show it`);
      const c = await confirm([out.sentId], on);   // confirm() reads by read(), which never rejects
      if (g.first) judge(c, out.sentId, w.title, on);
      if (c.shown.size) return { ok: true, on, albumId: out.sentId };
      log(`"${w.title}": the list didn't show it ${on ? "on" : "off"} within ${confirmMs / 1000} s`);
      if (g.first && c.read) return { notShown: laterOtherwise(w.title, on) };
      return { notShown: `Your server took it, but its Listen Later didn't show it ${on ? "on the list" : "taken off"}.` };
    },
    /**
     * Why Listen later is off since a read-back after an update (first-writes.js, §3), or null: the route keeps it Rouen's
     * way meanwhile, its own list shown and changed, as with native mode off (the review).
     */
    offWhy: () => (deps.first ? deps.first.offWhy("later") : null),
    /** The connection Roon's list was last read on (native mode on), or null: a new one is when Rouen's own list moves. */
    listedOn: () => { const c = caches.get(pk()); return deps.on() && c ? idOf(c.session) : null; },
    /**
     * Rouen's own list moved onto Roon's, begun (one at a time); `moved` told of each album Roon's list shows.
     * @param {Wanted[]} rows @param {(w: Wanted) => void} moved
     */
    move(rows, moved) {
      if (!deps.on()) return { error: "Native mode is off." };
      if (moving.running) return { error: "Rouen's Listen Later is already being moved." };
      moveAll(rows, moved).catch((e) => { moving.error = "The move stopped: " + (e && e.message); });
      return { running: true, total: rows.length };
    },
    moveProgress: () => ({ running: moving.running, total: moving.total, done: moving.done.map((d) => Object.assign({}, d)), error: moving.error }),
  };
}

module.exports = { createLater, entriesOf };
