// @ts-check
"use strict";
/*
 * listen-later.js — the Listen later list's routes, moved out of index.js in v1.9.45, and Roon's own
 * list in place of Rouen's with native mode on (N2c-2, dev/design/native-remote.md §10.4).
 *
 *   GET  /api/listen-later            the list, newest first (Roon's when it can be read, else Rouen's)
 *   POST /api/listen-later { title, artist, on, service?, album_id?, image?, source? }
 *   GET  /api/roon-later/move         how Rouen's own list's move onto Roon's stands (v1.9.47): it moves by
 *                                     itself, once a connection, when Roon's list is read on it
 *   GET  /api/live (index.js's, passed through) Roon's list read again while Listen later is looked at and it is over 20 s old
 *
 * With native mode on, a change goes to Roon's list (lib/roon-direct/later.js), believed once that list
 * shows it. One that can't be sent is kept today's way, on Rouen's own list, and the answer says so
 * (`kept`); one sent and not shown is only said. Native mode off: Rouen's own list, as before. Listen later off since a
 * read-back after an update (first-writes.js, roon-native.md §3, 2.1.1-t13): as with native mode off, Rouen's own list is
 * the list, shown and changed, each change saying why, until the next update moves it onto your server's.
 *
 * Whose each album is (dev/design/profiles.md §12, 2.0.7-t5): each profile sees the albums it put aside and those no
 * profile did (lib/listen-later/owners.js); taking one off that another profile also has takes only this profile's tag.
 */

const { asHousehold } = require("../profiles/context");
const { tagKey, ownKey } = require("../listen-later/owners");
const { WHY_NOBODY } = require("../roon-direct/session");

/**
 * @typedef {ReturnType<typeof import("../roon-direct/later").createLater>} Later
 * @typedef {{ title: string, subtitle: string, offset: number, image_key?: string | null }} Rec  a library album
 */

const REFRESH_MS = 5 * 60 * 1000;
const WATCHED_MS = 20 * 1000;          // how old Roon's list may be while Listen later is looked at
const WATCHED_FOR_MS = 10 * 60 * 1000;   // how long after a device asked for the list it counts as looked at

/**
 * @param {{ get: Function, post: Function }} app
 * @param {{ native: () => Later | null, rows: () => any[], record: (title: string, artist: string) => Rec | null,
 *           matches: (title: string, artist: string, rows?: any[]) => any[], add: (entry: any) => boolean,
 *           remove: (title: string, artist: string) => number, favourites: () => Promise<{ qobuz: Set<string> | null, tidal: Set<string> | null }>,
 *           withSource: (album: any, rec: any) => any, serviceUrl: (service: string, albumId: string) => string | null,
 *           keyOf: (title: string, artist: string) => string | null, dbReady: () => boolean, writable: () => boolean,
 *           refreshMs?: number, now?: () => number, cover?: (serverKey: string) => string | null,
 *           owners?: ReturnType<typeof import("../listen-later/owners").createLaterOwners>, viewer?: () => string | null,
 *           linked?: () => boolean }} d
 *   cover: a cover's key as /api/image serves it, for the server's own key (v1.9.62, native-remote.md §12.17); none given,
 *   the key as it came
 *   record: the library album these strings name now (exact first, index.js listenLaterLibraryRecord);
 *   matches: Rouen's own rows naming that album; writable: Rouen's own list may change now (not restarting after a restore);
 *   refreshMs: how often Roon's list is read unasked (0: never); owners: whose each album is, and viewer: the asking
 *   device's profile ('' on Guest, null outside a request: everything) — none given, every album is everyone's; linked:
 *   the device acts for a Roon profile of its own (profiles.md §5), whose list is already its own: no tags there
 */
function mountListenLater(app, d) {
  const now = d.now || Date.now;
  /**
   * Your server's Listen later in force, or null: native mode off, or Listen later off since a read-back after an update,
   * when Rouen keeps it itself (the review: kept on Rouen's own list while your server's was shown, a change vanished).
   */
  const roonLater = () => { const n = d.native(); return n && !n.offWhy() ? n : null; };
  /** When a device last asked for the list, and when the live poll last had it read (below). */
  let lastAsked = -Infinity, lastTry = -Infinity;
  /** The album asked about, as later.js takes it: with the library's own strings when Rouen has it. @param {string} title @param {string} artist @param {string} [service] */
  const wanted = (title, artist, service) => {
    const rec = d.record(title, artist);
    return { title, artist, service: service || "", alt: rec ? { title: rec.title, artist: rec.subtitle } : null };
  };

  /** The tags, for the list in force: none on a linked device's own Roon list, which is its own already (the review). */
  const tagsNow = () => (d.owners && !(d.linked && d.linked()) ? d.owners : null);
  const viewer = () => (d.viewer ? d.viewer() : null);
  /**
   * An album as its tags name it (profiles.md §12): its library album's key when the library has it, else its own, else
   * as written ("+"); Roon's AlbumId when the list gave it. @param {string} title @param {string} artist @param {string | null} [albumId]
   */
  const albumOf = (title, artist, albumId) => ({ key: tagKey(d.record(title, artist), d.keyOf, title, artist), alt: ownKey(d.keyOf, title, artist),
    albumId: albumId || null, title, artist });
  /** What the asking device's profile sees, read once for a list. */
  const seenNow = () => { const o = tagsNow(); return o ? o.viewFor(viewer()) : () => true; };

  /** Off Rouen's own list, while it may change (each time: a restore may begin while a move runs, the review). @param {{ title: string, artist: string }} w */
  const leave = (w) => { if (d.writable()) d.remove(w.title, w.artist); };
  /**
   * What makes an entry playable: its place in the library and Roon's own strings (the play routes check identity
   * against them), and the album as every other Home row sends it, badges included. @param {Rec | null} rec
   */
  const libraryPart = (rec) => ({
    offset: rec ? rec.offset : null, library_title: rec ? rec.title : "", library_subtitle: rec ? rec.subtitle : "",
    image_key: rec ? (rec.image_key || null) : null,
    album: rec ? d.withSource({ offset: rec.offset, title: rec.title, subtitle: rec.subtitle, image_key: rec.image_key || null }, rec) : null,
  });
  /** One of Rouen's own rows as the client sees it (v1.8.67). @param {any} row @param {any} favs */
  function rouenJson(row, favs) {
    const rec = d.record(row.title, row.artist);
    const set = row.service === "qobuz" ? (favs && favs.qobuz) : row.service === "tidal" ? (favs && favs.tidal) : null;
    return {
      key: row.key, title: row.title, artist: row.artist, service: row.service || "", album_id: row.album_id || "",
      image: row.image || "", source: row.source, added_at: row.ts,
      // Whether a service-only entry is already favourited; null when the service could not be asked.
      added: set && row.album_id ? set.has(String(row.album_id)) : null,
      service_url: d.serviceUrl(row.service, row.album_id),
      ...libraryPart(rec),
    };
  }
  /**
   * One album on Roon's list, in the same shape (§10.4): no service album id (Roon names it by its own), its cover
   * your server's. @param {import("../roon-direct/later").Entry} e @param {number} readAt
   */
  // The server's own cover key, which /api/image serves from the server itself (native-remote.md §18.2, 2.0.9).
  /** @param {string | null | undefined} k */
  const coverOf = (k) => (!k ? null : d.cover ? d.cover(k) : k);
  const roonJson = (e, readAt) => ({
    key: d.keyOf(e.title, e.artist) || e.albumId, title: e.title, artist: e.artist, service: e.service, album_id: "",
    image: coverOf(e.imageKey) ? `/api/image/${encodeURIComponent(/** @type {string} */ (coverOf(e.imageKey)))}?size=500` : "", source: "roon",
    added_at: (e.at && Date.parse(e.at.replace(" (the server's local time)", "Z"))) || readAt, added: null, service_url: null,
    ...libraryPart(d.record(e.title, e.artist)),
  });

  app.get("/api/listen-later", async (/** @type {any} */ req, /** @type {any} */ res) => {
    lastAsked = now();   // the list is being looked at: the live poll keeps it read (below)
    try {
      const n = roonLater();
      const l = n ? await n.list() : null;
      const seen = seenNow();
      if (l && "entries" in l) {
        tryMove();
        return res.json({ albums: l.entries.filter((e) => seen(albumOf(e.title, e.artist, e.albumId))).map((e) => roonJson(e, l.at)), roon: true });
      }
      const rows = d.rows().filter((r) => seen(albumOf(r.title, r.artist)));
      // The favourites are read only when an entry needs them: one that Roon does not have and that names a service
      // album it could be added from — and never for the Home row (?favs=0), which must not wait on a service to paint.
      const needFavs = req.query.favs !== "0" && rows.some((r) => r.album_id && !d.record(r.title, r.artist));
      const favs = needFavs ? await d.favourites() : { qobuz: null, tidal: null };
      res.json({ albums: rows.map((r) => rouenJson(r, favs)) });
    } catch (e) {
      res.status(500).json({ error: /** @type {any} */ (e).message });
    }
  });

  // `on` is the state ASKED FOR, not a toggle: two devices tapping at once must both end where they meant to.
  app.post("/api/listen-later", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const body = req.body || {};
    const title = String(body.title || "").trim();
    const artist = String(body.artist || "").trim();
    if (!title) return res.status(400).json({ error: "title required" });
    if (typeof body.on !== "boolean") return res.status(400).json({ error: "on must be true or false" });
    const all = d.native(), offWhy = all ? all.offWhy() : null, n = offWhy ? null : all;
    const who = viewer(), owners = tagsNow(), source = body.source === "picks" ? "picks" : "album";
    // Whose it is (profiles.md §12): already on Roon's list, putting it aside is this profile's tag only; taken off while
    // another profile has it, only this profile's tag goes. Neither writes to Roon.
    const entry = n ? n.entryOf(wanted(title, artist)) : null;
    const album = albumOf(title, artist, entry ? entry.albumId : null);
    if (owners && body.on && entry) { owners.claim(who, album, source); return res.json({ ok: true, on: true, roon: true }); }
    if (owners && !body.on && !owners.release(who, album)) return res.json(n ? { ok: true, on: false, roon: true } : { ok: true, on: false });
    /**
     * Done: this profile's tag on what it put aside; the tags of what left the list — only when it left Roon's too, or
     * there is no Roon list: one Roon's list still holds keeps them (the review). @param {string | null} [albumId] @param {boolean} [roonOk]
     */
    const tag = (albumId, roonOk) => {
      if (!owners) return;
      const a = Object.assign({}, album, { albumId: albumId || album.albumId });
      if (body.on) owners.claim(who, a, source); else if (!n || roonOk) owners.forget(a);
    };
    /** Why it is kept on Rouen's own list: not sent, or Listen later off since a read-back (which says so itself). */
    let kept = offWhy;
    if (n) {
      try {
        const out = await n.set(wanted(title, artist, body.service), body.on);
        // Taken off Roon's list: off Rouen's own too, should a move have left it there (the review).
        if ("ok" in out) { if (!out.on) leave({ title, artist }); tag(out.albumId, true); return res.json({ ok: true, on: out.on, roon: true }); }
        // Sent and not shown: Roon may hold it, so put aside it is this profile's (taken off, its tags stay).
        if ("notShown" in out) { if (body.on) tag(); return res.status(502).json({ error: out.notShown }); }
        // No Roon profile of the device's own (profiles.md §13.2): nothing put aside, on Rouen's own list either, since a
        // move would carry it onto the household's (the review).
        if ("notSent" in out && out.notSent === WHY_NOBODY) return res.status(409).json({ error: WHY_NOBODY });
        if ("notSent" in out) kept = out.notSent;   // today's way, said
      } catch (e) {
        kept = "Native mode couldn't send it: " + /** @type {any} */ (e).message;
      }
    }
    // Rouen's own list keys an album by its title's ASCII letters and digits; your server's names it by its own id, so only
    // today's way needs the key (v1.9.49: Ed Sheeran's "+" was refused before your server was asked). Such a title is
    // never on Rouen's own list, so taking one off it changes nothing there; still on your server's, that's said.
    if (!d.keyOf(title, artist)) {
      if (!body.on) return res.json(kept ? { ok: true, on: false, kept } : { ok: true, on: false });
      return res.status(400).json({ error: (kept ? kept + " " : "") + "Rouen's own Listen later can't hold an album with a title like this one." });
    }
    if (!d.dbReady()) return res.status(503).json({ error: kept || "History database unavailable" });
    const also = kept && !offWhy ? (body.on ? " It's on Rouen's own Listen later instead, shown while your server's can't be read or native mode is off."
      : " It's taken off Rouen's own Listen later instead.") : "";
    if (body.on) {
      const ok = d.add({ title, artist, service: body.service, album_id: body.album_id, image: body.image, source: body.source });
      if (!ok) return res.status(500).json({ error: "Couldn't save that" });
      tag();
      return res.json(kept ? { ok: true, on: true, kept: kept + also } : { ok: true, on: true });
    }
    d.remove(title, artist);
    tag();
    res.json(kept ? { ok: true, on: false, kept: kept + also } : { ok: true, on: false });
  });

  /**
   * Rouen's own list moved onto Roon's (v1.9.47, the owner: "Move it"): once a connection, when Roon's list has been read
   * on it; each album Roon's list shows leaves Rouen's own, and what it couldn't take stays, tried again on the next.
   */
  /** @type {number | null} */
  let movedOn = null;
  function maybeMove() {
    const n = roonLater();
    const on = n ? n.listedOn() : null;
    if (!n || !on || !d.writable()) return;
    // Every read: what Roon's list holds now leaves Rouen's own — one shown only after its move gave up on it, or put
    // back there by hand — so a removal in Roon is never undone by the next move (the review).
    const rows = d.rows().filter((r) => { const w = wanted(r.title, r.artist); if (n.has(w) !== true) return true; leave(w); return false; });
    tidyTags(n);
    const p = n.moveProgress();
    // Once a connection; again on it only when its move couldn't read Roon's list (the review).
    if (on === movedOn && !(p.error && !p.running)) return;
    if (!rows.length) { movedOn = on; return; }
    if ("running" in n.move(rows.map((r) => wanted(r.title, r.artist, r.service)), leave)) movedOn = on;
  }
  /**
   * Tags of albums on neither list (taken off in Roon's own app): gone, so the album put there again is everyone's
   * (profiles.md §12, the review). Only after a whole read of the household's list, on this connection. @param {Later} n
   */
  function tidyTags(n) {
    const listed = d.owners ? n.entries() : null;
    if (!d.owners || !listed) return;
    const ids = new Set(listed.map((e) => e.albumId));
    d.owners.prune((t) => (!!t.album_id && ids.has(t.album_id)) || !!n.entryOf(wanted(t.title, t.artist)) || d.matches(t.title, t.artist).length > 0);
  }
  /**
   * Roon's list read again on a schedule of `every` (the 5-minute timer, the live poll's 20 s), then the move and tidy as
   * on any read. Half the interval as the age asked for: a read begun at the last slot always counts as old by this one,
   * where the full interval would find it just short of that and wait a second slot (the reviews).
   * @param {Later} n @param {number} every
   */
  function readAndMove(n, every) {
    n.refresh(every / 2).then(tryMove, () => { /* list() answers notRead rather than rejecting; the next slot reads again */ });
  }
  // The household's list onto the Roon profile chosen in Native mode (profiles.md §5), whichever device's request asked.
  function tryMove() { try { asHousehold(maybeMove); } catch (e) { console.error("[later] the move couldn't start: " + /** @type {any} */ (e).message); } }
  app.get("/api/roon-later/move", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const all = d.native(), n = roonLater();
    if (!n) return res.json(all ? { available: false, why: all.offWhy() } : { available: false });
    try {
      const l = await n.list();
      if ("entries" in l) tryMove();
      const p = n.moveProgress();
      // Running: how many it has been through (sent ones are believed only at the end, the review); done: how many moved.
      res.json({ available: "entries" in l, why: "notRead" in l ? l.notRead : null, rouen: d.rows().length, running: p.running, total: p.total,
        moved: p.running ? p.done.length : p.done.filter((x) => x.result === "moved" || x.result === "already").length,
        left: p.running ? [] : p.done.filter((x) => x.result === "failed" || x.result === "not-shown"), error: p.error });
    } catch (e) {
      res.status(500).json({ error: /** @type {any} */ (e).message });
    }
  });

  // While Listen later is being looked at, a change made in Roon's own apps reaches the open screen within about 20 s
  // (the owner, v1.9.48: a removal in Roon showed only once the screen was left and opened again). Every open app asks
  // /api/live every 3 s (index.js's GET, registered after this module's mount — test/static/listen-later-live.test.js
  // holds that order); for 10 minutes after any device asked for the list, that poll has Roon's list read again once it
  // is over 20 s old — one try in 20 s, whether it read or failed, so a list that can't be read isn't asked for on every
  // poll of every device, and a Shelf left on, which never asks for Listen later, reads nothing (the review).
  app.get("/api/live", (/** @type {any} */ req, /** @type {any} */ res, /** @type {() => void} */ next) => {
    const n = roonLater(), t = now();
    if (n && t - lastAsked < WATCHED_FOR_MS && t - lastTry >= WATCHED_MS) {
      lastTry = t;
      readAndMove(n, WATCHED_MS);
    }
    next();
  });

  const every = d.refreshMs === undefined ? REFRESH_MS : d.refreshMs;
  if (every) {
    // Roon's list read unasked, so a change made in Roon's own apps reaches every open screen (§10.4).
    const t = setInterval(() => {
      const n = roonLater();
      if (n) readAndMove(n, every);
    }, every);
    if (t.unref) t.unref();
  }

  return {
    /** The move onto Roon's list, when there is something new to move (the status board asks on each open, §13). */
    tryMove,
    /**
     * Whether the album is on the list in force: Roon's as last read, else Rouen's own.
     * @param {string} title @param {string} artist @param {any[]} [rows]  Rouen's rows, read once by a caller asking many
     */
    has(title, artist, rows) {
      const n = roonLater();
      const e = n ? n.entryOf(wanted(title, artist)) : null;
      if (e === false) return false;
      // On the list, and the asking device's profile's to see (profiles.md §12).
      if (e) return seenNow()(albumOf(title, artist, e.albumId));
      return d.matches(title, artist, rows).length > 0 && seenNow()(albumOf(title, artist));
    },
    /**
     * Put on the list in force (a Smart Pick sent to Listen later): Roon's, else — or when it can't be sent — Rouen's;
     * tagged for the profile whose pick it is (profiles.md §12).
     * @param {{ title: string, artist: string, service?: string, album_id?: string, image?: string, source?: string, profile?: string }} entry
     */
    async put(entry) {
      const n = roonLater();
      const owners = tagsNow();   // a linked profile's picks go on its own Roon list (index.js): no tag there
      const mine = (/** @type {string | null | undefined} */ albumId) => {
        if (owners && entry.profile !== undefined) owners.claim(entry.profile, albumOf(entry.title, entry.artist, albumId), "picks");
      };
      if (n) {
        /** @type {any} */
        let out = null;
        try { out = await n.set(wanted(entry.title, entry.artist, entry.service), true); }
        catch (e) { console.error("[later] a Smart Pick for your server's Listen Later failed: " + /** @type {any} */ (e).message); }
        if (out && ("ok" in out || "notShown" in out)) { mine(out.albumId); return; }   // sent: not kept twice
        // A profile with no Roon profile (profiles.md §13.2): its picks are not put aside anywhere, since Rouen's own list
        // is moved onto the household's (the review).
        if (out && out.notSent === WHY_NOBODY) return;
      }
      // A title Rouen's own list can't key ("+") isn't kept there either: said in the log, the pick itself stays (v1.9.49).
      if (!d.add(entry)) console.error("[later] a Smart Pick couldn't go on Listen later: " + JSON.stringify(entry.title));
      else mine(null);
    },
  };
}

module.exports = { mountListenLater };
