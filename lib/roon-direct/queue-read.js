// @ts-check
"use strict";
/*
 * queue-read.js — a zone's queue read, and played from an item on, through the server itself
 * (dev/design/native-remote.md §19.7, 2.0.10-t8), as the official API's own subscribe_queue and play_from_here do it on
 * the server (TransportService_3): the items from the one playing on, each said as MakeQueueItem says it
 * (queue-rows.js), and Queue::PlayFromHere(long) with the item's id.
 *
 *   read:  in one turn, the zone's queue (at most MAX_QUEUE items, queue-place.js) → Queue::GetItems (proven) → where
 *          the one playing is (currentIn) → the next `count` items; outside the turn, those items waited for (ITEM_MS)
 *          until each can be said whole, else the whole read is the official API's.
 *   play from here: in one turn, the zone's Queue → PlayFromHere(the item's id), no answer comes.
 *
 * Each answers `{ fallback: why }` when it can't be done this way: the caller then does it the official way and logs why.
 */
const { field, isRef, waitFor } = require("./objects");
const { SIG } = require("./methods");
const { queueArgs } = require("./args");
const { readQueue } = require("./queue-edit-probe");
const { queueOf, currentIn } = require("./queue-place");
const { zoneFor } = require("./smart");
const { queueItemOf } = require("./queue-rows");

/** How long the items to be shown are waited for: they come in their own pushes, a moment after GetItems answers. */
const ITEM_MS = 3000;

/**
 * @typedef {import("./queue-rows").QueueItem} QueueItem
 * @typedef {{ items: QueueItem[] } | { fallback: string }} ReadAnswer
 */

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, on: () => boolean,
 *           zones: () => any[], log?: (line: string) => void, read?: typeof readQueue, itemOf?: typeof queueItemOf,
 *           known?: (session: any) => Map<string, any> | null,
 *           itemMs?: number }} deps
 *   zones: the zones as the official API says them (zone-live.js); read, itemOf: stand in for the queue's read and an
 *   item's in tests; itemMs: ITEM_MS
 */
function createQueueRead(deps) {
  const log = deps.log || (() => {});
  const read = deps.read || readQueue;
  const itemOf = deps.itemOf || queueItemOf;

  /** The zone a page names, by its zone id or one of its outputs'. @param {string} id */
  const zoneNamed = (id) => (deps.zones() || []).find((z) => z.zone_id === id || (z.outputs || []).some((/** @type {any} */ o) => o.output_id === id)) || null;

  /**
   * The connection and the zone, or why not.
   * @param {string} zoneId @returns {{ fallback: string } | { s: any, z: any }}
   */
  function where(zoneId) {
    if (!deps.on()) return { fallback: "native mode is off" };
    const s = deps.link ? deps.link.session() : null;
    if (!s) return { fallback: "native mode isn't connected" };
    const z = zoneNamed(zoneId);
    if (!z) return { fallback: "no zone of that id" };
    return { s, z };
  }

  /**
   * The items from the one playing on, at most `count`, as the official API says them; or why not.
   * @param {string} zoneId @param {number} count
   * @returns {Promise<ReadAnswer>}
   */
  async function items(zoneId, count) {
    try {
      /** @type {{ fallback: string } | { s: any, graph: any, oids: Array<string | null> }} */
      const got = await deps.inTurn(async () => {
        const w = where(zoneId);
        if ("fallback" in w) return { fallback: w.fallback };
        const p = queueOf(w.s, w.z);
        if ("error" in p) return { fallback: p.error };
        const r = await read(w.s, p.q, false);
        if ("error" in r) return { fallback: r.error };
        const cur = currentIn(p.m, r);
        // As the official API's Skip(CurrentItemIndex ?? Count): the one playing by NowPlaying or CurrentItemIndex; none,
        // nothing to come. Not by Count less TrackCountRemaining, which counts tracks against items (a work has several).
        const from = cur && cur.by !== "TrackCountRemaining" ? cur.at : r.count;
        return { s: w.s, graph: w.s.graph, oids: r.oids.slice(from, from + Math.max(0, count)) };
      });
      if ("fallback" in got) return got;
      /** @type {Array<ReturnType<typeof queueItemOf>>} */
      let said = [];
      // Waited for until each is whole, or one can't be (a member the server sent without): no push will mend that.
      const whole = await waitFor(deps.itemMs ?? ITEM_MS, () => {
        said = got.oids.map((oid) => itemOf(got.graph, oid, deps.known ? deps.known(got.s) : null));
        return said.every((x) => x.whole) ? true : said.some((x) => !x.whole && "final" in x && x.final) ? false : undefined;
      });
      if (!whole) {
        const nots = /** @type {Array<{ whole: false, why: string, final: boolean }>} */ (said.filter((x) => !x.whole));
        const not = nots.find((x) => x.final) || nots[0];
        return { fallback: (not && not.final ? "the queue's items can't all be said: " : "the queue's items weren't all come in time: ") + (not ? not.why : "unknown") };
      }
      return { items: said.map((x) => /** @type {{ item: QueueItem }} */ (x).item) };
    } catch (e) {
      return { fallback: "the queue's read failed: " + String((e && /** @type {any} */ (e).message) || e) };
    }
  }

  /**
   * Play from the queue's item of that id on; or why not. Sent, not answered: the server sends no answer.
   * @param {string} zoneId @param {number | string} itemId the official queue_item_id, the item's TransportItemId
   * @returns {Promise<{ ok: true } | { fallback: string }>}
   */
  async function playFromHere(zoneId, itemId) {
    // A number, or a string of digits: "", " ", true or [] are not an id, though Number() makes them 0 or 1.
    const id = typeof itemId === "number" ? itemId : typeof itemId === "string" && /^\d+$/.test(itemId) ? Number(itemId) : NaN;
    if (!Number.isSafeInteger(id) || id < 0) return { fallback: "not a queue item's id" };
    try {
      /** @type {{ ok: true } | { fallback: string }} */
      const a = await deps.inTurn(async () => {
        const w = where(zoneId);
        if ("fallback" in w) return { fallback: w.fallback };
        const m = zoneFor(w.s.graph, w.z);
        if ("notSent" in m) return { fallback: m.notSent };
        const qref = field(m.zone, "Queue");
        if (!isRef(qref)) return { fallback: "the zone's queue wasn't sent by reference" };
        if (!w.s.g.callNoReply(BigInt(qref.$ref), SIG.queuePlayFromHere, queueArgs.playFromHere(BigInt(id)))) {
          return { fallback: "the connection closed before PlayFromHere could be sent" };
        }
        log(`queue: played from item ${id} through your server`);
        return /** @type {{ ok: true }} */ ({ ok: true });
      });
      return a;
    } catch (e) {
      return { fallback: "PlayFromHere wasn't sent: " + String((e && /** @type {any} */ (e).message) || e) };
    }
  }

  return { items, playFromHere };
}

module.exports = { createQueueRead, ITEM_MS };
