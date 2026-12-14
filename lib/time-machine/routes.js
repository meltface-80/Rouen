// @ts-check
"use strict";
/*
 * routes.js — Audio Time Machine's routes (dev/design/time-machine.md §5, 2.0.9-t1), Mandarin's (its
 * TimeMachineRoutes.cs), the rules being rules.js's:
 *
 *   GET /api/time-machine                     { day, tiles: [{ id, on, count?, label?, mark?, line?, widened?, at? }] }, in the
 *                                             owner's order
 *   GET /api/time-machine/pick?tile=otd|turning|drift|ago|spin
 *                                             { tile, album: { offset, title, subtitle, image_key }, line }, or album null with
 *                                             `said` (why) when there is none; 400 for another tile
 *   GET  /api/settings/time-machine           Settings → Audio Time Machine (§6, 2.0.9-t2): { settings, genres: [{ name, count, parent }],
 *                                             days: { known, total }, drift: { at, line }, presets: [6 × null or { name }],
 *                                             preset: the one in use, 1–6 or null (presets.js, §7, 2.0.9-t3) }
 *   POST /api/settings/time-machine           a change (settings.js apply): the same answer, or 400 saying why
 *   POST /api/time-machine/drift/restart      Time Drift back to its start year (Start again): the same answer
 *   POST /api/settings/time-machine/preset    { slot: 1–6, save?: true, name? }: the settings now kept in the slot, else
 *                                             the slot's made the settings now, Time Drift's place kept; the same
 *                                             answer, or 400/404 saying why
 *
 * The day is Album of the day's (index.js aotdDayKey, turning at 00:01 on the server's clock). A Year Ago reads the plays
 * of the device's profile (profiles.md), the other tiles the albums' release dates.
 */
const R = require("./rules");
const { read, apply, TILE_IDS, TILE_NAMES } = require("./settings");
const P = require("./presets");
const { genreParentOf } = require("../roon-direct/album-facts");

/**
 * @typedef {{ offset: number, title: string, subtitle: string, image_key?: string | null }} LibraryAlbum
 * @param {any} app
 * @param {{ connected: () => boolean, albums: () => LibraryAlbum[], dateOf: (al: LibraryAlbum) => string | null,
 *           genresOf: (al: LibraryAlbum) => string[], listenKey: (al: LibraryAlbum) => string, today: () => string,
 *           settings: () => Record<string, any>, save: (patch: Record<string, any>) => void,
 *           playsAround: (windows: Array<{ from: number, to: number }>, who: any) => Map<string, number>,
 *           firstPlay: (who: any) => number | null, who: () => any,
 *           parentOf?: (genre: string) => string | null | undefined, rnd?: () => number }} d
 *   dateOf: the album's stored release date (storedReleaseDate: "YYYY-MM-DD", "YYYY-MM", "YYYY" or null); genresOf: Roon's
 *   genres for it; listenKey: its key in the plays; save: settings.json written (settingsStore.save); parentOf: a genre's
 *   parent in Roon's tree (null at the top, undefined unknown), native mode's read (album-facts.js genreParentOf) unless given
 */
function mountTimeMachine(app, d) {
  const rnd = d.rnd || Math.random;
  /** What each tile chose lately, by album: a tap again offers another while there is one. @type {Map<string, string[]>} */
  const lately = new Map();

  const cfgNow = () => read(d.settings().timeMachine);
  /** @returns {R.Day} */
  const todayNow = () => R.parseDay(d.today()) || (() => { const t = new Date(Date.now() - 60000); return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() }; })();
  /** The library's albums as the rules see them, each with its date and genres. */
  const dated = () => d.albums().map((al) => ({ al, date: d.dateOf(al), genres: d.genresOf(al) || [] }));
  /** @param {{ al: LibraryAlbum }} x */
  const idOf = (x) => x.al.offset + "\u0000" + x.al.title + "\u0000" + x.al.subtitle;
  /** A day's start on the server's clock (ms). @param {R.Day} day */
  const startOf = (day) => new Date(day.y, day.m - 1, day.d).getTime();

  /** Where Time Drift has got to: kept with the year it started from; a new start year starts it again. @param {import("./settings").TimeMachineSettings} cfg */
  function driftAt(cfg) {
    const k = d.settings().timeMachineDrift;
    const at = k && typeof k.at === "string" ? R.parseDay(k.at) : null;
    return at && k.from === cfg.driftFrom ? at : { y: cfg.driftFrom, m: 1, d: 1 };
  }

  /**
   * A Year Ago: the albums of `pool` played on today's day in the years before (± the days either side when widened),
   * each with its latest play there; widened says whether it took the days either side.
   * @param {Array<{ al: LibraryAlbum, date: string | null, genres: string[] }>} pool @param {R.Day} today @param {boolean} widen
   */
  function yearAgo(pool, today, widen) {
    const who = d.who();
    const first = d.firstPlay(who);
    if (!first) return { albums: [], widened: false };
    const firstYear = new Date(first).getFullYear();
    const byKey = new Map();
    for (const x of pool) { const k = d.listenKey(x.al); if (k && !byKey.has(k)) byKey.set(k, x); }
    for (const wide of widen ? [0, R.WIDE] : [0]) {
      const windows = R.agoWindows(today, firstYear, wide).map((w) => ({ from: startOf(w.from), to: startOf(R.addDays(w.to, 1)) }));
      const played = d.playsAround(windows, who);
      const albums = [];
      for (const [k, ts] of played) { const x = byKey.get(k); if (x) albums.push({ x, ts }); }
      if (albums.length) return { albums, widened: wide > 0 };
    }
    return { albums: [], widened: widen };
  }

  app.get("/api/time-machine", (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    const cfg = cfgNow();
    const today = todayNow();
    const all = dated();
    const pool = R.pool(all, cfg);
    const tiles = cfg.tiles.map((t) => {
      /** @type {Record<string, any>} */
      const o = { id: t.id, on: t.on, name: /** @type {any} */ (TILE_NAMES)[t.id] };
      if (t.id === "otd") { const x = R.onThisDay(pool, today, cfg.widen); Object.assign(o, { count: x.albums.length, line: R.said(today, false), widened: x.widened }); }
      else if (t.id === "turning") { const x = R.turningNow(pool, today, cfg.marks); const mark = R.turningMark(x); Object.assign(o, { count: x.length, mark, label: mark ? "Turning " + mark : "Turning" }); }
      else if (t.id === "drift") { const at = driftAt(cfg); Object.assign(o, { line: R.month(at, true), at: R.dayText(at) }); }
      else if (t.id === "ago") o.count = yearAgo(R.pool(all, cfg, false), today, cfg.widen).albums.length;
      else if (t.id === "spin") o.count = R.years(pool).size;
      return o;
    });
    res.json({ day: R.dayText(today), tiles });
  });

  app.get("/api/time-machine/pick", (/** @type {any} */ req, /** @type {any} */ res) => {
    const tile = String((req.query && req.query.tile) || "");
    if (!TILE_IDS.includes(tile)) return res.status(400).json({ error: "tile must be otd, turning, drift, ago or spin" });
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    const cfg = cfgNow();
    const today = todayNow();
    const all = dated();
    const pool = R.pool(all, cfg);
    const chosen = (/** @type {LibraryAlbum} */ al, /** @type {string} */ line) => res.json({ tile, line,
      album: { offset: al.offset, title: al.title || "", subtitle: al.subtitle || "", image_key: al.image_key || null } });
    const none = (/** @type {string} */ said) => res.json({ tile, album: null, said });
    if (tile === "otd") {
      const x = R.onThisDay(pool, today, cfg.widen);
      if (!x.albums.length) return none("No album came out on " + R.said(today, false) + " in any year");
      const p = R.fresh(lately, tile, x.albums, (c) => idOf(c.al), rnd);
      return chosen(p.al.al, R.released(p.al.date));
    }
    if (tile === "turning") {
      const x = R.turningNow(pool, today, cfg.marks);
      if (!x.length) return none("No album turns " + cfg.marks.join(", ") + " in the coming month");
      const p = R.fresh(lately, tile, x, (c) => idOf(c.al), rnd);
      return chosen(p.al.al, R.turns(p.age, p.on, today));
    }
    if (tile === "drift") {
      const x = R.drift(pool, driftAt(cfg), cfg.driftStep, cfg.driftFrom, rnd);
      if (!x.al) return none("No dated albums to drift through");
      d.save({ timeMachineDrift: { at: R.dayText(x.next), from: cfg.driftFrom } });
      const known = R.dateOf(x.al.date);
      const at = /** @type {R.Day} */ (R.driftDay(x.al.date));
      return chosen(x.al.al, (x.again ? "Back to the start · " : "Time Drift · ") + (known && known.month !== null ? R.month(at) : String(at.y)));
    }
    if (tile === "ago") {
      const x = yearAgo(R.pool(all, cfg, false), today, cfg.widen);
      if (!x.albums.length) return none("Nothing was played on " + R.said(today, false) + " in the years before");
      const p = R.fresh(lately, tile, x.albums, (c) => idOf(c.x), rnd);
      const on = new Date(p.ts);
      return chosen(p.x.al, "You played it on " + R.said({ y: on.getFullYear(), m: on.getMonth() + 1, d: on.getDate() }));
    }
    const ys = R.years(pool);
    if (!ys.size) return none("No dated albums to spin");
    const year = [...ys.keys()][Math.floor(rnd() * ys.size) % ys.size];
    const al = R.fresh(lately, tile, /** @type {any[]} */ (ys.get(year)), (c) => idOf(c), rnd);
    return chosen(al.al, String(year));
  });

  /**
   * The library's genres, each with its parent in Roon's tree (§6, 2.0.9): a parent no album of the library carries is
   * listed too, with no albums, so its subgenres sit under it. Without the tree (the official API's genres), each parent
   * null: a list with no levels.
   * @param {Map<string, { name: string, count: number }>} genres @returns {Array<{ name: string, count: number, parent: string | null }>}
   */
  function tree(genres) {
    const parentOf = d.parentOf || genreParentOf;
    /** @type {Map<string, { name: string, count: number, parent: string | null }>} */
    const out = new Map();
    const add = (/** @type {string} */ k, /** @type {{ name: string, count: number }} */ g) => {
      for (let depth = 0; depth < 8 && !out.has(k); depth++) {
        const p = parentOf(g.name);
        const parent = typeof p === "string" && p.trim() && p.trim().toLowerCase() !== k ? p.trim() : null;
        out.set(k, { name: g.name, count: g.count, parent });
        if (!parent) return;
        k = parent.toLowerCase();
        g = genres.get(k) || { name: parent, count: 0 };
      }
    };
    for (const [k, g] of genres) add(k, g);
    return [...out.values()];
  }

  /** Settings → Audio Time Machine's state: the settings, the library's genres, how many albums know their day, the drift. */
  function page() {
    const cfg = cfgNow();
    const all = dated();
    /** @type {Map<string, { name: string, count: number }>} */
    const genres = new Map();
    let known = 0;
    for (const x of all) {
      if (typeof x.date === "string" && x.date.length === 10) known++;
      for (const g of new Set(x.genres)) {
        const k = String(g).trim().toLowerCase();
        if (!k) continue;
        const e = genres.get(k);
        if (e) e.count++; else genres.set(k, { name: String(g).trim(), count: 1 });
      }
    }
    const at = driftAt(cfg);
    return { settings: cfg, genres: tree(genres).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)),
      days: { known, total: all.length }, drift: { at: R.dayText(at), line: R.month(at) },
      ...P.boxes(d.settings().timeMachinePresets, cfg) };
  }

  app.get("/api/settings/time-machine", (/** @type {any} */ req, /** @type {any} */ res) => res.json(page()));

  app.post("/api/settings/time-machine", (/** @type {any} */ req, /** @type {any} */ res) => {
    const got = apply(cfgNow(), req.body);
    if ("error" in got) return res.status(400).json({ error: got.error });
    d.save({ timeMachine: got.value });
    res.json(page());
  });

  app.post("/api/time-machine/drift/restart", (/** @type {any} */ req, /** @type {any} */ res) => {
    const cfg = cfgNow();
    d.save({ timeMachineDrift: { at: R.dayText({ y: cfg.driftFrom, m: 1, d: 1 }), from: cfg.driftFrom } });
    res.json(page());
  });

  app.post("/api/settings/time-machine/preset", (/** @type {any} */ req, /** @type {any} */ res) => {
    const cfg = cfgNow();
    const got = P.act(d.settings().timeMachinePresets, cfg, req.body);
    if ("error" in got) return res.status(got.status).json({ error: got.error });
    if ("keep" in got) d.save({ timeMachinePresets: got.keep });
    // Where Time Drift has got to stays, whatever year the preset's starts in: kept under the loaded start year.
    else d.save({ timeMachine: got.load, timeMachineDrift: { at: R.dayText(driftAt(cfg)), from: got.load.driftFrom } });
    res.json(page());
  });
}

module.exports = { mountTimeMachine };
