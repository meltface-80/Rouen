// @ts-check
"use strict";
/*
 * volume-group.js — what an absolute volume asked of a zone sends to each of its outputs (dev/design/volume.md §1).
 * Pure.
 *
 * Rouen's apps show a zone's volume as its lead output's: the first of its outputs that has one. A value asked of
 * the zone is on that output's scale, so the lead takes it as it is, and every other output with an absolute
 * volume moves by the same share of its own range, keeping its place relative to the lead. Before, the lead's
 * number went to every output: outputs at different levels jumped to one level, and an output on a dB scale given
 * a 0–100 number went to its top.
 */

/**
 * @typedef {{ type?: string, min?: number, max?: number, value?: number, step?: number }} Volume
 * @typedef {{ output_id: string, volume?: Volume | null }} Output
 */

/**
 * Whether an output's volume has a scale to set: a numeric value inside a range that is not empty. A volume that only
 * steps ("incremental") has no value, so it is never one.
 * @param {Volume | null | undefined} v
 */
function absolute(v) {
  return !!v && Number.isFinite(v.value) && Number.isFinite(v.min) && Number.isFinite(v.max)
    && /** @type {number} */ (v.max) > /** @type {number} */ (v.min);
}

/**
 * A target on an output's scale: to its step counted from its bottom, then inside its range. Six places, so a
 * step of 0.5 never leaves −31.499999999.
 * @param {number} target @param {{ min: number, max: number, step?: number }} v
 */
function onScale(target, v) {
  const step = typeof v.step === "number" && v.step > 0 ? v.step : 0;
  const stepped = step ? v.min + Math.round((target - v.min) / step) * step : target;
  return Number(Math.min(v.max, Math.max(v.min, stepped)).toFixed(6));
}

/**
 * What to send for an absolute volume asked of a zone, in the zone's order, the lead first among them.
 * - No output has a volume: nothing (the route refuses).
 * - The lead's volume has no scale to read the value on (it only steps, or its range is empty), or the value is
 *   not a number: the lead alone takes it, as a single output would.
 * - Otherwise the lead takes the value as it is, and each other output with an absolute volume takes its own
 *   value moved by the lead's change times the ratio of their ranges, on its own step and inside its range.
 *   An output that only steps, has no volume, or would not move is left alone.
 * @param {Output[]} outputs  the zone's outputs, as the zone lists them
 * @param {number} value  the volume asked for, on the lead's scale
 * @returns {{ output_id: string, value: number }[]}
 */
function groupVolume(outputs, value) {
  const list = Array.isArray(outputs) ? outputs : [];
  const lead = list.find((o) => o.volume);
  if (!lead) return [];
  const lv = lead.volume;
  if (!Number.isFinite(value) || !absolute(lv)) return [{ output_id: lead.output_id, value }];
  const l = /** @type {Required<Volume>} */ (lv);
  const share = (value - l.value) / (l.max - l.min);
  /** @type {{ output_id: string, value: number }[]} */
  const out = [];
  for (const o of list) {
    if (o === lead) { out.push({ output_id: o.output_id, value }); continue; }
    if (!absolute(o.volume)) continue;
    const v = /** @type {Required<Volume>} */ (o.volume);
    const target = onScale(v.value + share * (v.max - v.min), v);
    if (target !== v.value) out.push({ output_id: o.output_id, value: target });
  }
  return out;
}

module.exports = { groupVolume };
