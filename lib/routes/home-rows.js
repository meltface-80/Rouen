// @ts-check
"use strict";
/*
 * home-rows.js — the Home screen's rows: which appear, and in what order. Moved out of index.js unchanged in
 * v1.9.67 (dev/quality.md: a session that touches index.js moves code out of it).
 *
 *   GET  /api/settings/home-rows   { rows: [{ id, on, unavailable }] }
 *   POST /api/settings/home-rows   body: { rows: [{ id, on }] }   — answered with what was stored
 *   POST /api/settings/home-top    body: { greeting?, aotd? }      — answered { greeting, aotd } as stored
 *
 * The GET answers the two switches at the top of the settings page beside the rows (dev/design/home-switches.md):
 * the greeting and Album of the day, each on unless switched off (`homeGreeting`, `homeAotd`).
 *
 * The vocabulary lives HERE and the client renders both the Home screen and the settings list from it, so the
 * two can never drift. Same reasoning as the theme table: a list built from the thing it describes cannot
 * disagree with it.
 *
 * Stored as an array of { id, on } rather than a set of booleans plus a separate order, because order and
 * membership are one fact and splitting them is how they end up contradicting each other.
 */

/**
 * Every row the Home screen can show, in default order. "downloads" (v1.9.72-t32): the albums on the Android app's
 * phone, which only the app draws (public/home-downloads.js); a browser keeps it in the layout and shows it nowhere.
 * "favs" (2.1.3-t3): the albums hearted in Roon, newest in the library first (public/home-favourites.js).
 * @returns {string[]}
 */
function homeRowIds() {
  return ["downloads", "unplayed", "history", "later", "favs", "picks", "discover", "random", "library", "lotw", "genres"];
}

/** Rows that go FIRST in a stored layout that predates them, rather than at its end (the owner, 2026-10-30). */
const FIRST_WHEN_ADDED = new Set(["downloads"]);
/** Rows that go right AFTER another in a stored layout that predates them (2.0.8-t8: Discover after Smart Picks;
 * 2.1.3-t3: Favourites after Listen later, dev/design/favourites.md §3). */
const AFTER_WHEN_ADDED = new Map([["discover", "picks"], ["favs", "later"]]);

/** The order and enablement a fresh install gets. History is on — it is the row people expect to exist — and
 * sits second, right after the discovery row. @returns {Array<{ id: string, on: boolean }>} */
function homeRowsDefault() {
  return homeRowIds().map((id) => ({ id, on: true }));
}

/**
 * The rows as sent or stored, cleaned: unknown ids dropped (a row removed by an update), a duplicate kept once,
 * `on` read as a boolean. @param {any} rows @returns {Array<{ id: string, on: boolean }>}
 */
function cleanHomeRows(rows) {
  const valid = new Set(homeRowIds());
  /** @type {Array<{ id: string, on: boolean }>} */
  const out = [];
  const seen = new Set();
  if (Array.isArray(rows)) {
    for (const r of rows) {
      const id = r && typeof r.id === "string" ? r.id : null;
      if (!id || !valid.has(id) || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, on: r.on !== false });
    }
  }
  return out;
}

/**
 * The stored layout, repaired against the current vocabulary: cleaned, then the missing ids appended in default
 * order and switched on (a row ADDED by an update must appear, not silently stay hidden because an old layout
 * predates it). Downloaded, added in v1.9.72-t32, goes first instead.
 * @param {any} stored  the persisted `homeRows`
 * @returns {Array<{ id: string, on: boolean }>}
 */
function repairHomeRows(stored) {
  const out = cleanHomeRows(stored);
  const seen = new Set(out.map((r) => r.id));
  const first = [];
  for (const { id, on } of homeRowsDefault()) {
    if (seen.has(id)) continue;
    const after = AFTER_WHEN_ADDED.get(id);
    const at = after ? out.findIndex((r) => r.id === after) : -1;
    if (FIRST_WHEN_ADDED.has(id)) first.push({ id, on });
    else if (at > -1) out.splice(at + 1, 0, { id, on });
    else out.push({ id, on });
  }
  return first.concat(out);
}

/**
 * A row whose FEATURE is switched off is not a layout choice, and the two must not be confused. The user's
 * stored `on` stays exactly as they left it — so switching Smart Picks or Labels back on restores the Home
 * screen they had — while the row is off everywhere until then. Reported by the server rather than worked out
 * in the client, because the client would otherwise need to know which rows belong to which feature.
 * @param {string} id @param {boolean} picksOn @param {boolean} labelsOn @returns {string | null} why, or null
 */
function homeRowUnavailable(id, picksOn, labelsOn, discoverOn = true) {
  if (id === "picks" && !picksOn) return "Smart Picks is off in Settings";
  if (id === "lotw" && !labelsOn) return "Labels is off in Settings";
  if (id === "discover" && !discoverOn) return "Discover is off in Settings";
  return null;
}

/** The two switches above the rows, as stored: on unless switched off. @param {any} s @returns {{ greeting: boolean, aotd: boolean }} */
function homeTop(s) {
  return { greeting: (s || {}).homeGreeting !== false, aotd: (s || {}).homeAotd !== false };
}

/**
 * A change to the switches, checked: each sent one a boolean, at least one sent. @param {any} body
 * @returns {{ error: string } | { patch: Record<string, boolean> }}
 */
function homeTopPatch(body) {
  /** @type {Record<string, boolean>} */
  const patch = {};
  for (const [field, key] of [["greeting", "homeGreeting"], ["aotd", "homeAotd"]]) {
    const v = (body || {})[field];
    if (v === undefined) continue;
    if (typeof v !== "boolean") return { error: field + " must be true or false" };
    patch[key] = v;
  }
  return Object.keys(patch).length ? { patch } : { error: "greeting or aotd required" };
}

/**
 * @param {{ get: Function, post: Function }} app
 * @param {{ load: () => any, save: (patch: Record<string, any>) => boolean, picksOn: () => boolean, labelsOn: () => boolean }} d
 *   load/save: the persisted settings; picksOn/labelsOn: whether Smart Picks and Labels are switched on
 */
function mountHomeRows(app, d) {
  const homeRowsLayout = () => repairHomeRows(d.load().homeRows);
  app.get("/api/settings/home-rows", (/** @type {any} */ req, /** @type {any} */ res) => {
    res.json(Object.assign({ rows: homeRowsLayout().map((r) => Object.assign({}, r, { unavailable: homeRowUnavailable(r.id, d.picksOn(), d.labelsOn(), (d.load() || {}).discoverEnabled === true) })) }, homeTop(d.load())));
  });
  app.post("/api/settings/home-top", (/** @type {any} */ req, /** @type {any} */ res) => {
    const got = homeTopPatch(req.body);
    if ("error" in got) return res.status(400).json({ error: got.error });
    d.save(got.patch);
    res.json(homeTop(d.load()));
  });
  app.post("/api/settings/home-rows", (/** @type {any} */ req, /** @type {any} */ res) => {
    const rows = (req.body || {}).rows;
    if (!Array.isArray(rows)) return res.status(400).json({ error: "rows array required" });
    const clean = cleanHomeRows(rows);
    if (!clean.length) return res.status(400).json({ error: "no recognisable rows" });
    d.save({ homeRows: clean });
    // Answered from the same repair path the GET uses, so the client is told what was actually stored rather
    // than what it sent.
    res.json({ ok: true, rows: homeRowsLayout() });
  });
}

module.exports = { homeRowIds, homeRowsDefault, cleanHomeRows, repairHomeRows, homeRowUnavailable, homeTop, homeTopPatch, mountHomeRows };
