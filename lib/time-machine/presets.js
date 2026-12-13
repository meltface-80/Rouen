// @ts-check
"use strict";
/*
 * presets.js — Audio Time Machine's six presets (dev/design/time-machine.md §7, 2.0.9-t3), Mandarin's
 * (TimeMachinePresets.cs): the settings page's settings kept under a number, 1 to 6, and a name if one is given (24
 * letters at most), to come back to with one tap. A preset holds every setting (settings.js) but where Time Drift has
 * got to: loading one leaves the clock where it is, even where the preset's Time Drift starts in another year (the
 * route keeps the place, routes.js). The preset in use is the first whose settings are the settings now, the genres
 * left out in any order; none when they are no preset's.
 *
 * Kept in settings.json as `timeMachinePresets`: a list of six, each null or { name, settings }. Pure: what is kept
 * comes in, what to keep goes out.
 */
const { read } = require("./settings");

const COUNT = 6;
const NAME_MAX = 24;

/**
 * @typedef {{ name: string | null, settings: Record<string, any> }} Preset
 * @typedef {import("./settings").TimeMachineSettings} TimeMachineSettings
 */

/**
 * The six boxes as kept: a box that isn't { settings: {…} } is empty, and a name that isn't words is none.
 * @param {unknown} kept  settings.json's timeMachinePresets
 * @returns {Array<Preset | null>}
 */
function boxesOf(kept) {
  const list = Array.isArray(kept) ? kept : [];
  return Array.from({ length: COUNT }, (_, i) => {
    const p = list[i];
    if (!p || typeof p !== "object" || !p.settings || typeof p.settings !== "object" || Array.isArray(p.settings)) return null;
    return { name: typeof p.name === "string" && p.name ? p.name : null, settings: p.settings };
  });
}

/**
 * The settings as compared: as read, the genres left out in one order.
 * @param {Record<string, any>} cfg
 */
function compared(cfg) {
  const s = read(cfg);
  s.leaveOut = s.leaveOut.slice().sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return JSON.stringify(s);
}

/**
 * The six boxes as the page draws them, and the one in use (1–6), null when none.
 * @param {unknown} kept @param {TimeMachineSettings} cfg  the settings now
 * @returns {{ presets: Array<{ name: string | null } | null>, preset: number | null }}
 */
function boxes(kept, cfg) {
  const now = compared(cfg);
  /** @type {number | null} */
  let preset = null;
  const presets = boxesOf(kept).map((p, i) => {
    if (!p) return null;
    if (preset === null && compared(p.settings) === now) preset = i + 1;
    return { name: p.name };
  });
  return { presets, preset };
}

/**
 * What a press on a box asks: { slot: 1–6, save?: true, name?: "…" }. Saving keeps the settings now in the slot, under
 * the name trimmed (blank: none, the box shows its number); else the slot's settings are to become the settings now.
 * @param {unknown} kept @param {TimeMachineSettings} cfg @param {unknown} ask
 * @returns {{ error: string, status: number } | { keep: Array<Preset | null> } | { load: TimeMachineSettings }}
 */
function act(kept, cfg, ask) {
  const a = ask && typeof ask === "object" ? /** @type {Record<string, any>} */ (ask) : {};
  const slot = a.slot;
  if (!Number.isInteger(slot) || slot < 1 || slot > COUNT) return { error: "slot must be 1 to 6", status: 400 };
  const presets = boxesOf(kept);
  if (a.save === true) {
    if (a.name !== undefined && a.name !== null && typeof a.name !== "string") return { error: "a preset's name must be words", status: 400 };
    const name = typeof a.name === "string" ? a.name.trim() : "";
    if (name.length > NAME_MAX) return { error: "a preset's name is " + NAME_MAX + " letters at most", status: 400 };
    presets[slot - 1] = { name: name || null, settings: read(cfg) };
    return { keep: presets };
  }
  const p = presets[slot - 1];
  if (!p) return { error: "Preset " + slot + " holds no settings", status: 404 };
  return { load: read(p.settings) };
}

module.exports = { COUNT, NAME_MAX, boxes, act };
