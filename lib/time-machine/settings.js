// @ts-check
"use strict";
/*
 * settings.js — Audio Time Machine's settings (dev/design/time-machine.md §6, 2.0.9-t1), as kept in settings.json
 * (`timeMachine`), Mandarin's: the tiles and their order, the years, the genres left out, widening, Time Drift's start
 * and step, and the birthdays Turning marks. Shared by every device and profile, as Home's rows are. Read here: a value
 * not understood is left at its first one, so a settings file from elsewhere never stops the tiles. Changing them
 * (checked, each refusal saying why) comes with Settings → Audio Time Machine (T2).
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

module.exports = { TILE_IDS, TILE_NAMES, defaults, read };
