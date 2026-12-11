// @ts-check
"use strict";
/*
 * settings.js — Audio Time Machine's settings (dev/design/time-machine.md §6, 2.0.9-t1), as kept in settings.json
 * (`timeMachine`), Mandarin's: the tiles and their order, the years, the genres left out, widening, Time Drift's start
 * and step, and the birthdays Turning marks. Shared by every device and profile, as Home's rows are. Read here: a value
 * not understood is left at its first one, so a settings file from elsewhere never stops the tiles. Changed from
 * Settings → Audio Time Machine (2.0.9-t2): checked here, each refusal saying why (§6's checks).
 */

/** The tiles, in their first order. */
const TILE_IDS = Object.freeze(["otd", "turning", "drift", "ago", "spin"]);
/** The tiles' names, as Home and Settings show them. */
const TILE_NAMES = Object.freeze({ otd: "On This Day", turning: "Turning", drift: "Time Drift", ago: "A Year Ago", spin: "Spin a Year" });

/**
 * @typedef {{ tiles: Array<{ id: string, on: boolean }>, from: number | null, to: number | null, leaveOut: string[], widen: boolean,
 *             driftFrom: number, driftStep: string, marks: number[] }} TimeMachineSettings
 */

/** @returns {TimeMachineSettings} */
function defaults() {
  return { tiles: TILE_IDS.map((id) => ({ id, on: true })), from: null, to: null,
    leaveOut: ["Christmas", "Holiday", "Spoken Word", "Comedy"], widen: true, driftFrom: 1965, driftStep: "3m", marks: [10, 25, 40, 50] };
}

/** @param {unknown} v */
const isYear = (v) => Number.isInteger(v) && /** @type {number} */ (v) >= 1900 && /** @type {number} */ (v) <= 2100;

/**
 * The kept settings read, anything not understood left at its first value.
 * @param {unknown} kept  settings.json's `timeMachine`, or undefined @returns {TimeMachineSettings}
 */
function read(kept) {
  const out = defaults();
  if (!kept || typeof kept !== "object") return out;
  const k = /** @type {Record<string, any>} */ (kept);
  if (Array.isArray(k.tiles)) {
    /** @type {Array<{ id: string, on: boolean }>} */
    const tiles = [];
    for (const t of k.tiles) {
      if (t && TILE_IDS.includes(t.id) && !tiles.some((x) => x.id === t.id)) tiles.push({ id: t.id, on: t.on !== false });
    }
    for (const id of TILE_IDS) if (!tiles.some((x) => x.id === id)) tiles.push({ id, on: true });
    out.tiles = tiles;
  }
  if (k.from === null || isYear(k.from)) out.from = k.from;
  if (k.to === null || isYear(k.to)) out.to = k.to;
  if (Array.isArray(k.leaveOut)) out.leaveOut = k.leaveOut.filter((g) => typeof g === "string" && g.trim()).map((g) => g.trim()).slice(0, 500);
  if (typeof k.widen === "boolean") out.widen = k.widen;
  if (isYear(k.driftFrom)) out.driftFrom = k.driftFrom;
  if (["1m", "3m", "1y"].includes(k.driftStep)) out.driftStep = k.driftStep;
  if (Array.isArray(k.marks)) {
    const marks = [...new Set(k.marks.filter((m) => Number.isInteger(m) && m >= 1 && m <= 100))].sort((a, b) => a - b).slice(0, 12);
    if (marks.length) out.marks = marks;
  }
  return out;
}

/** The birthdays Settings offers for Turning (§6). */
const MARKS = Object.freeze([5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 75]);
const STEPS = Object.freeze(["1m", "3m", "1y"]);
const KEYS = Object.freeze(["tiles", "from", "to", "leaveOut", "widen", "driftFrom", "driftStep", "marks"]);

/**
 * A change from Settings checked against §6 and laid over the settings now: the new settings, or why the change is
 * refused (nothing of it kept then). Only the settings it names change.
 * @param {TimeMachineSettings} now @param {unknown} change
 * @returns {{ value: TimeMachineSettings } | { error: string }}
 */
function apply(now, change) {
  if (!change || typeof change !== "object" || Array.isArray(change)) return { error: "a change must be an object" };
  const c = /** @type {Record<string, any>} */ (change);
  const unknown = Object.keys(c).find((k) => !KEYS.includes(k));
  if (unknown) return { error: "no such setting: " + unknown };
  /** @type {TimeMachineSettings} */
  const out = JSON.parse(JSON.stringify(now));
  if ("tiles" in c) {
    const t = c.tiles;
    if (!Array.isArray(t) || t.length !== TILE_IDS.length || new Set(t.map((x) => x && x.id)).size !== TILE_IDS.length
        || !t.every((x) => x && TILE_IDS.includes(x.id) && typeof x.on === "boolean")) {
      return { error: "the tiles must list each of the five once, each on or off" };
    }
    out.tiles = t.map((x) => ({ id: x.id, on: x.on }));
  }
  for (const k of /** @type {const} */ (["from", "to"])) {
    if (!(k in c)) continue;
    if (c[k] !== null && !isYear(c[k])) return { error: (k === "from" ? "From" : "To") + " the year must be Any or a year from 1900 to 2100" };
    out[k] = c[k];
  }
  if (out.from !== null && out.to !== null && out.from > out.to) return { error: "From the year can't be after To the year" };
  if ("leaveOut" in c) {
    const g = c.leaveOut;
    if (!Array.isArray(g) || !g.every((x) => typeof x === "string" && x.trim() && x.trim().length <= 80)) {
      return { error: "the genres left out must be names" };
    }
    if (g.length > 500) return { error: "at most 500 genres can be left out" };
    /** @type {string[]} */
    const kept = [];
    for (const x of g) if (!kept.some((y) => y.toLowerCase() === x.trim().toLowerCase())) kept.push(x.trim());
    out.leaveOut = kept;
  }
  if ("widen" in c) {
    if (typeof c.widen !== "boolean") return { error: "widen must be on or off" };
    out.widen = c.widen;
  }
  if ("driftFrom" in c) {
    if (!isYear(c.driftFrom)) return { error: "Time Drift must start in a year from 1900 to 2100" };
    out.driftFrom = c.driftFrom;
  }
  if ("driftStep" in c) {
    if (!STEPS.includes(c.driftStep)) return { error: "Time Drift moves on 1 month, 3 months or 1 year" };
    out.driftStep = c.driftStep;
  }
  if ("marks" in c) {
    const m = c.marks;
    if (!Array.isArray(m) || !m.every((x) => Number.isInteger(x) && x >= 1 && x <= 100)) return { error: "each birthday must be 1 to 100 years" };
    const marks = [...new Set(m)].sort((a, b) => a - b);
    if (!marks.length) return { error: "Turning needs one birthday at least" };
    if (marks.length > 12) return { error: "Turning marks 12 birthdays at most" };
    out.marks = marks;
  }
  return { value: out };
}

module.exports = { TILE_IDS, TILE_NAMES, MARKS, defaults, read, apply };
