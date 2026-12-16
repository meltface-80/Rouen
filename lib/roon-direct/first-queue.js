// @ts-check
"use strict";
/*
 * first-queue.js — where the first Add Next or Queue after an update put its tracks, read from the zone's queue
 * (dev/design/roon-native.md §3, 2.1.1-t22; first-places.js gates it and reads it back):
 *
 *   queueMark(s, official, kind)    the queue before the play, or null when Add Next's place can't be told from Queue's
 *   queueVerdict(mark, oids, now)   where a read shows the new tracks: shown, otherwise, or not known
 *   queueRead(s, official, mark)    one read after the play, judged
 */
const { readQueue } = require("./queue-edit-probe");
const { queueOf, currentIn } = require("./queue-place");

/**
 * @typedef {import("./first-places").Verdict} Verdict
 * @typedef {{ kind: "next" | "queue", q: bigint, old: Set<string>, seq: string[], radio: boolean }} QueueMark
 *   old: every item the queue held; seq: the one playing and every track to come, in order; radio: Roon Radio on
 */

/**
 * A zone's queue before an Add Next or a Queue, for where its new tracks go to be read back; null when Add Next's place
 * can't be told from Queue's: the queue not readable, where its tracks to come start not known, none to come (both
 * would land after the one playing), or one of them not sent by reference. By the play, in its turn.
 * @param {any} s @param {any} official the official zone @param {"next" | "queue"} kind @param {typeof readQueue} [read]
 * @returns {Promise<QueueMark | null>}
 */
async function queueMark(s, official, kind, read = readQueue) {
  const p = queueOf(s, official);
  if ("error" in p) return null;
  const r = await read(s, p.q, false);
  if ("error" in r) return null;
  const cur = currentIn(p.m, r);
  if (!cur) return null;
  const seq = r.oids.slice(cur.at);
  if (seq.length < 2 || seq.some((o) => !o)) return null;
  return { kind, q: p.q, old: new Set(/** @type {string[]} */ (r.oids.filter(Boolean))), seq: /** @type {string[]} */ (seq),
    radio: !!(official.settings && official.settings.auto_radio) };
}

/**
 * Where a read of the queue shows the new tracks: shown when every one stands in the place asked for (Add Next: straight
 * after the one playing, which still plays; Queue: straight after the last track to come); otherwise when none does
 * and the queue is as it was apart from them (one run of new tracks, and from the one playing on every track as it was,
 * in order); null when they haven't come, the queue changed otherwise (another app, or the one playing moved on under an
 * Add Next), some stand where asked and some don't, or Roon Radio is on (tracks it adds may stand where the new ones
 * would go).
 * @param {QueueMark} mark @param {Array<string | null>} oids @param {string | null} playing the one playing now
 * @returns {Verdict}
 */
function queueVerdict(mark, oids, playing) {
  const isNew = (/** @type {string | null | undefined} */ o) => !!o && !mark.old.has(o);
  if (!oids.some(isNew)) return null;
  const at = mark.seq.map((o) => oids.indexOf(o));
  if (at.some((x, i) => x < 0 || (i > 0 && x <= at[i - 1]))) return null;
  if (mark.kind === "next" && playing !== mark.seq[0]) return null;
  // The place asked for: [from, to) of the read.
  const from = mark.kind === "next" ? at[0] + 1 : at[at.length - 1] + 1;
  const to = mark.kind === "next" ? at[1] : oids.length;
  const inPlace = oids.slice(from, to).filter(isNew).length;
  const all = oids.filter(isNew).length;
  if (inPlace === all && isNew(oids[from])) return "shown";
  if (mark.radio) return null;
  // Otherwise only as one play's: the new tracks one run, and the one playing on as it was but for them (the review: an
  // item added or taken out by another app is not a misplaced play). One run, the old ones between the place's two ends
  // as they were: none of it stands in the place, or all of it does (shown, above).
  const first = oids.findIndex(isNew);
  if (oids.slice(first, first + all).some((o) => !isNew(o))) return null;
  return oids.slice(at[0]).filter((o) => !isNew(o)).join(",") === mark.seq.join(",") ? "otherwise" : null;
}

/**
 * One read of the queue after the play, judged. In a turn.
 * @param {any} s @param {any} official the official zone, as it is now @param {QueueMark} mark @param {typeof readQueue} [read]
 * @returns {Promise<Verdict>}
 */
async function queueRead(s, official, mark, read = readQueue) {
  if (!official) return null;
  const p = queueOf(s, official);
  if ("error" in p || p.q !== mark.q) return null;
  const r = await read(s, p.q, false);
  if ("error" in r) return null;
  const cur = currentIn(p.m, r);
  return queueVerdict(mark, r.oids, cur ? r.oids[cur.at] : null);
}

module.exports = { queueMark, queueVerdict, queueRead };
