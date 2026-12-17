// @ts-check
"use strict";
/*
 * queue-place.js — a zone's queue on the server, and where its tracks to come start in a read of it: moved out of
 * queue-edit-probe.js unchanged (2.0.9-t16), so the probe (dev/design/queue-select.md §2) and the Queue tab's edits (§1)
 * find them the same way.
 */
const { field, isRef } = require("./objects");
const { zoneFor } = require("./smart");

/**
 * The most items a queue may hold, history with it, to be read. GetItems answers the whole queue: 8,000 items took
 * 10.5 s on the owner's server (§16.5 of native-remote.md), so 4,000 about 5 s, inside the 20 s GetItems is given
 * (queue-edit-probe.js's GETITEMS_MS); a call not answered in time cycles the connection. 1,000 until 2.1.2-t6, when the
 * owner's queue held 1,204 and its tab failed without the extension (the owner, 2026-12-16: "4,000 now", Select too).
 * There is no paged read to go past it: Queue::ItemsQuery sends the whole queue too (native-remote.md §19.7). The
 * Queue's Count is held without a call, so it is looked at first.
 */
const MAX_QUEUE = 4000;

/** A held number, or null. @param {any} v */
const num = (v) => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null);

/**
 * The zone's queue on the server, when it may be read whole: the zone as matched, the Queue's object id, and what to
 * say of it; or why not (`tooLong`: the items it holds, more than MAX_QUEUE). Reads only what the connection holds.
 * @param {any} s @param {any} z the official zone
 * @returns {{ m: any, q: bigint, info: { official: string, matchedBy: string, queue: string } }
 *   | { error: string, tooLong?: number, info?: { official: string, matchedBy: string, queue: string } }}
 */
function queueOf(s, z) {
  const m = zoneFor(s.graph, z);
  if ("notSent" in m) return { error: m.notSent };
  const qref = field(m.zone, "Queue");
  if (!isRef(qref)) return { error: "Your server didn't send the zone's queue by reference, so there is nothing to ask." };
  const q = BigInt(qref.$ref);
  const info = { official: z.display_name || z.zone_id, matchedBy: m.by, queue: String(q) };
  const size = num(field(s.graph.get(q), "Count"));
  if (size === null) return { error: "The zone's queue hasn't said how many items it holds, so it isn't read (a long one can take longer than the connection waits).", info };
  if (size > MAX_QUEUE) return { error: `This zone's queue holds ${size} items with its history, more than ${MAX_QUEUE}.`, tooLong: size, info };
  return { m, q, info };
}

/**
 * Where the tracks to come start, in a read: the zone's NowPlaying item found in it; else the Queue's
 * CurrentItemIndex; else Count less TrackCountRemaining (which counts the one playing, §16.5: 8000, 7980, 20). Each
 * only when it falls inside the queue read: a value held from before the queue was cleared does not.
 * @param {any} m the zone as matched @param {{ oids: Array<string | null>, count: number, current: number | null, remaining: number | null }} r
 * @returns {{ at: number, by: string } | null}
 */
function currentIn(m, r) {
  const np = field(m.zone, "NowPlaying");
  const at = isRef(np) ? r.oids.indexOf(String(np.$ref)) : -1;
  if (at >= 0) return { at, by: "NowPlaying" };
  if (r.current !== null && r.current >= 0 && r.current < r.count) return { at: r.current, by: "CurrentItemIndex" };
  if (r.remaining !== null && r.remaining > 0 && r.remaining <= r.count) return { at: r.count - r.remaining, by: "TrackCountRemaining" };
  return null;
}

module.exports = { queueOf, currentIn, num, MAX_QUEUE };
