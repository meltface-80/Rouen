// @ts-check
"use strict";
/*
 * album-of-the-day.js — Home's Album of the day: its day, its choice and its route. Moved out of index.js in 2.0.9-t4
 * (dev/quality.md: a session that touches index.js moves code out of it), with the switch that stops it added
 * (dev/design/home-switches.md §3).
 *
 *   GET /api/home/album-of-the-day   { album, played, day } | { album: null, off: true, day }
 *
 * The same album on every device from 00:01 (server time) until it is played, from any device, any zone or any Roon
 * app; then it is gone everywhere until the next 00:01. The app re-reads the strip when the `plays` or `aotd` live
 * revision moves, so a play on one device takes it off every other one within a poll.
 */

/**
 * @typedef {{ title?: string, subtitle?: string, offset?: number, image_key?: string | null }} Album
 * @typedef {{
 *   on: () => boolean,
 *   connected: () => boolean,
 *   albums: () => Album[],
 *   builtAt: () => number,
 *   ensureIndex: () => Promise<any>,
 *   dayOf: (d: Date) => string,
 *   albumKey: (title: string | undefined, subtitle: string | undefined) => string,
 *   hash: (s: string) => number,
 *   cacheGet: (key: string, ttlMs: number) => any,
 *   cacheSet: (key: string, value: any) => void,
 *   playedSince: (al: Album, since: number) => boolean,
 *   withSource: (out: Record<string, any>, al: Album) => Record<string, any>,
 * }} Deps
 */

const MINUTE = 60 * 1000;
const KEPT_MS = 3 * 24 * 60 * 60 * 1000;

/** @param {Deps} d */
function createAlbumOfTheDay(d) {
  // The day ("2026-10-03"), on the server's clock. It turns over at 00:01, not midnight, so a minute is taken off
  // before the date is read. Every device asks the SERVER, so every device has the same day and the same album.
  /** @param {Date} [now] */
  const dayKey = (now) => d.dayOf(new Date((now ? now.getTime() : Date.now()) - MINUTE));
  // When that day began: today's 00:01 (yesterday's, in the minute after midnight).
  /** @param {Date} [now] */
  const dayStart = (now) => {
    const t = new Date((now ? now.getTime() : Date.now()) - MINUTE);
    t.setHours(0, 1, 0, 0);
    return t.getTime();
  };
  // What the `aotd` live revision reads: the day, or "off" so no device re-reads the strip at 00:01 while it is off.
  const revision = () => (d.on() ? dayKey() : "off");

  // The day's album. Chosen ONCE, at the first ask after 00:01, and kept on the data volume (smart_cache, key "aotd")
  // as an album IDENTITY: only a new day, or the album leaving the library, chooses again (Mandarin's rule,
  // v0.6.0-RC8). The memo keeps the route, read on every Home visit and every live re-read, from canonicalising the
  // whole library each time.
  let memo = { builtAt: -1, day: "", al: /** @type {Album | null} */ (null) };
  /** @param {Album[]} albums @param {string} day @returns {Album} */
  function resolve(albums, day) {
    const kept = d.cacheGet("aotd", KEPT_MS);
    if (kept && kept.day === day && kept.key) {
      const al = albums.find((a) => d.albumKey(a.title, a.subtitle) === kept.key);
      if (al) return al;
    }
    // Ordered by identity, not by snapshot position, so the pick for a given day does not depend on the order Roon
    // happened to list the library in.
    const keyed = albums.map((a) => ({ a, k: d.albumKey(a.title, a.subtitle) || "" }))
      .sort((x, y) => (x.k < y.k ? -1 : x.k > y.k ? 1 : 0));
    const pick = keyed[d.hash(day) % keyed.length];
    d.cacheSet("aotd", { day, key: pick.k, title: pick.a.title || "", subtitle: pick.a.subtitle || "" });
    return pick.a;
  }
  /** @param {Date} [now] @returns {Album | null} */
  function choose(now) {
    const albums = d.albums();
    if (!albums.length) return null;
    const day = dayKey(now);
    if (memo.al && memo.day === day && memo.builtAt === d.builtAt()) return memo.al;
    const al = resolve(albums, day);
    memo = { builtAt: d.builtAt(), day, al };
    return al;
  }

  /** @param {{ get: Function }} app */
  function mount(app) {
    app.get("/api/home/album-of-the-day", async (/** @type {any} */ req, /** @type {any} */ res) => {
      res.set("Cache-Control", "no-store");
      // Switched off (home-switches.md §3): answered before anything else, so no index is built or waited for, no
      // album chosen, nothing written and no play looked up.
      if (!d.on()) return res.json({ album: null, off: true, day: dayKey() });
      if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
      try {
        await d.ensureIndex();
        const day = dayKey();
        const al = choose();
        if (!al) return res.json({ album: null, day });
        // Played (the whole album, dev/design/listening.md §5) since today's 00:01?
        if (d.playedSince(al, dayStart())) return res.json({ album: null, played: true, day });
        const out = { offset: al.offset, title: al.title || "", subtitle: al.subtitle || "", image_key: al.image_key || null };
        res.json({ album: d.withSource(out, al), played: false, day });
      } catch (e) {
        res.status(500).json({ error: /** @type {Error} */ (e).message });
      }
    });
  }

  return { dayKey, dayStart, revision, choose, mount };
}

module.exports = { createAlbumOfTheDay };
