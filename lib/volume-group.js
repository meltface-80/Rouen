// @ts-check
"use strict";
/*
 * volume-group.js — what a volume asked of a zone or an output sends to each output (dev/design/volume.md). Pure.
 *
 * Rouen's apps show a zone's volume as its lead output's: the first of its outputs that has one. A value asked of
 * the zone is on that output's scale, so the lead takes it as it is, and every other output with an absolute
 * volume moves by the same share of its own range, keeping its place relative to the lead. Before, the lead's
 * number went to every output: outputs at different levels jumped to one level, and an output on a dB scale given
 * a 0–100 number went to its top.
 *
 * No output is sent past its ceiling (§2): its top, or Roon's volume limit for it where it has one, as the apps'
 * slider already keeps to. Before 2.1.1-t4 only the apps kept to it; the server sent whatever it was asked.
 */

/**
 * @typedef {{ type?: string, min?: number, max?: number, value?: number, step?: number, soft_limit?: number }} Volume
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
 * The highest value an output takes (§2): its volume limit (Roon's soft limit) where it has one inside its range, else
 * its top; the apps' volCeiling. A limit outside the range is not one.
 * @param {{ min: number, max: number, soft_limit?: number }} v
 */
function ceilingOf(v) {
  const s = v.soft_limit;
  return typeof s === "number" && s >= v.min && s < v.max ? s : v.max;
}

/** A value inside an output's range, under its ceiling. @param {number} x @param {{ min: number, max: number, soft_limit?: number }} v */
const inside = (x, v) => Math.min(ceilingOf(v), Math.max(v.min, x));

/**
 * A target on an output's scale: to its step counted from its bottom, then inside its range and under its ceiling.
 * Six places, so a step of 0.5 never leaves −31.499999999.
 * @param {number} target @param {{ min: number, max: number, step?: number, soft_limit?: number }} v
 */
function onScale(target, v) {
  const step = typeof v.step === "number" && v.step > 0 ? v.step : 0;
  const stepped = step ? v.min + Math.round((target - v.min) / step) * step : target;
  return Number(inside(stepped, v).toFixed(6));
}

/**
 * What to send for an absolute volume asked of a zone, in the zone's order, the lead first among them.
 * - No output has a volume: nothing (the route refuses).
 * - The lead's volume has no scale to read the value on (it only steps, or its range is empty), or the value is
 *   not a number: the lead alone takes it, as a single output would.
 * - Otherwise the lead takes the value kept inside its range and under its ceiling, and each other output with an
 *   absolute volume takes its own value moved by the lead's change times the ratio of their ranges, on its own step,
 *   inside its range and under its ceiling.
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
  const asked = inside(value, l);
  const share = (asked - l.value) / (l.max - l.min);
  /** @type {{ output_id: string, value: number }[]} */
  const out = [];
  for (const o of list) {
    if (o === lead) { out.push({ output_id: o.output_id, value: asked }); continue; }
    if (!absolute(o.volume)) continue;
    const v = /** @type {Required<Volume>} */ (o.volume);
    const target = onScale(v.value + share * (v.max - v.min), v);
    if (target !== v.value) out.push({ output_id: o.output_id, value: target });
  }
  return out;
}

/**
 * What to send for an absolute volume asked of one output: the value inside its range and under its ceiling, or as
 * it is when the output has no scale to read it on.
 * @param {Output} o @param {number} value
 * @returns {{ output_id: string, value: number }[]}
 */
function outputVolume(o, value) {
  return [{ output_id: o.output_id, value: absolute(o.volume) ? inside(value, /** @type {Required<Volume>} */ (o.volume)) : value }];
}

/**
 * What to send for a step asked of a zone's outputs, or of one (§2): each output the step, except that a step up on
 * an output with an absolute volume that would pass its ceiling sets the ceiling instead, and one already at or over
 * it is sent nothing. An output that only steps has no value to check: Roon keeps it to its limit.
 * @param {Output[]} outputs @param {number} step
 * @returns {{ output_id: string, how: "relative" | "absolute", value: number }[]}
 */
function stepVolume(outputs, step) {
  /** @type {{ output_id: string, how: "relative" | "absolute", value: number }[]} */
  const out = [];
  for (const o of Array.isArray(outputs) ? outputs : []) {
    if (step > 0 && absolute(o.volume)) {
      const v = /** @type {Required<Volume>} */ (o.volume);
      const top = ceilingOf(v);
      if (v.value >= top) continue;
      if (v.value + step > top) { out.push({ output_id: o.output_id, how: "absolute", value: top }); continue; }
    }
    out.push({ output_id: o.output_id, how: "relative", value: step });
  }
  return out;
}

module.exports = { groupVolume, outputVolume, stepVolume, ceilingOf };
