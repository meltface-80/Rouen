// @ts-check
"use strict";
/*
 * queue-edit.js — tracks still to come in a zone's queue removed, played next, or moved to the end, from the Queue tab
 * (2.0.9-t16, dev/design/queue-select.md §1). The owner, 2026-12-11: "Queue multi-select via the Roon reverse code".
 * Queue::MoveItems and Queue::RemoveItems were proven by the probe on the owner's server first (§2.1), and a row is tied
 * to Roon's item by its id (§2.3): the item whose TransportItemId is the row's queue_item_id.
 *
 * Each change, one at a time across the server:
 *   in one turn: the zone's queue (at most MAX_QUEUE items) → Queue::GetItems (proven) → where the tracks to come start
 *   → each id named found among them, exactly; one not there is gone, never matched by place or title →
 *   remove: Queue::RemoveItems, a track a call, no answer; next / end: Queue::MoveItems, a track a call, each after the
 *   one before it (the first after the one playing, or after the last track not chosen), so they keep their order;
 *   then the queue read back, a read a turn, until it shows the change or READS reads have passed.
 */
const { waitFor } = require("./objects");
const { SIG } = require("./methods");
const { queueArgs } = require("./args");
const { readQueue } = require("./queue-edit-probe");
const { itemOf } = require("./queue-items");
const { queueOf, currentIn, MAX_QUEUE } = require("./queue-place");
const { writeThrew } = require("./unanswered");

const READS = 3;
/** How long the items' ids are waited for, once the queue read names the items: they come in the items' own pushes. */
const ID_MS = 3000;
/** The most tracks one change names: the official queue the page shows is read 100 at a time (lib/routes/queue.js). */
const MAX_IDS = 100;
const NOT_TAKEN = "Roon didn't take that change: the queue read back doesn't show it.";
/** Read-backs that all failed: the change may have been made, and Rouen can't say. */
const UNSEEN = "Your server didn't let Rouen read the queue back to see the change; look at the queue to see whether it was made.";
const ACTIONS = ["remove", "next", "end"];

/**
 * @typedef {{ ok: true, done: number, gone: number[] } | { ok: false, error: string, status: number, gone?: number[] }} Answer
 * @typedef {{ id: number, oid: string, at: number }} Pick
 */

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, on: () => boolean,
 *           zones: () => any[], log?: (line: string) => void, settleMs?: number, sleep?: (ms: number) => Promise<void>,
 *           read?: typeof readQueue, items?: typeof itemOf, idMs?: number }} deps
 *   zones: the official API's zones; read, items: stand in for the queue's read and an item's in tests; idMs: ID_MS
 */
function createQueueEdit(deps) {
  const log = deps.log || (() => {});
  const settleMs = deps.settleMs ?? 1000;
  const sleep = deps.sleep || ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  const read = deps.read || readQueue;
  const items = deps.items || itemOf;
  /** The change before this one, settled or not: each waits for it. */
  let chain = Promise.resolve();

  /** @param {string} error @param {number} status @param {number[]} [gone] @returns {Answer} */
  const no = (error, status, gone) => Object.assign({ ok: /** @type {false} */ (false), error, status }, gone && gone.length ? { gone } : {});

  /** The official zone a page names, by its zone id or one of its outputs'. @param {string} id */
  const zoneOf = (id) => (deps.zones() || []).find((z) => z.zone_id === id || (z.outputs || []).some((/** @type {any} */ o) => o.output_id === id)) || null;

  /** Why the zone's queue can't be changed here now, or null. Reads only what is held. @param {string} zoneId */
  function why(zoneId) {
    if (!deps.on()) return { error: "Native mode is off.", status: 503 };
    const s = deps.link ? deps.link.session() : null;
    if (!s) return { error: "Native mode isn't connected to your server right now.", status: 503 };
    const z = zoneOf(zoneId);
    if (!z) return { error: "No zone of that id.", status: 404 };
    const p = queueOf(s, z);
    if ("error" in p) {
      return p.tooLong === undefined ? { error: p.error, status: 503 }
        : { error: `This queue holds ${p.tooLong} tracks with what it already played, more than the ${MAX_QUEUE} Rouen reads to change it.`, status: 409 };
    }
    return { s, z, p };
  }

  /** One change after another. @template T @param {() => Promise<T>} fn @returns {Promise<T>} */
  function inOrder(fn) {
    const run = chain.then(fn, fn);
    // The next waits for this one, however it ends; its own outcome goes to its caller.
    chain = run.then(() => {}, () => {});
    return run;
  }

  /**
   * The ids named, found among the tracks to come of a read, in queue order; and those not found (gone).
   * @param {any} graph @param {Array<string | null>} oids @param {number} from the first place to come @param {number[]} ids
   * @returns {Promise<{ picks: Pick[], gone: number[] }>}
   */
  async function find(graph, oids, from, ids) {
    /** @type {Map<number, Pick>} */
    const found = new Map();
    const scan = () => {
      let held = true;
      for (let at = from; at < oids.length; at++) {
        const oid = oids[at];
        if (!oid) continue;
        const it = items(graph, oid);
        if (it.itemId === null) { const o = graph.get(BigInt(oid)); if (!o || !o.loaded) held = false; continue; }
        if (ids.includes(it.itemId) && !found.has(it.itemId)) found.set(it.itemId, { id: it.itemId, oid, at });
      }
      // Done once every id is found, or every item to come is held whole (an id not among them is gone).
      return found.size === ids.length || held ? true : undefined;
    };
    await waitFor(deps.idMs ?? ID_MS, scan);
    const picks = [...found.values()].sort((a, b) => a.at - b.at);
    return { picks, gone: ids.filter((id) => !found.has(id)) };
  }

  /**
   * Read back until `shown` holds of the queue, a read a turn, on the session the change was sent on. A read that fails
   * is one of the READS, not the end: the next may show it.
   * @param {any} s @param {bigint} q @param {(r: any) => boolean} shown @param {number} done @param {number[]} gone
   * @returns {Promise<Answer>}
   */
  async function believe(s, q, shown, done, gone) {
    let seen = false;
    for (let i = 0; i < READS; i++) {
      await sleep(settleMs);
      const r = await deps.inTurn(async () => {
        if ((deps.link ? deps.link.session() : null) !== s) return "gone";
        const got = await read(s, q, false);
        return "error" in got ? null : shown(got);
      });
      if (r === true) return { ok: true, done, gone };
      if (r === "gone") return no("The connection to your server changed before the change could be seen; look at the queue to see whether it was made.", 502, gone);
      if (r === false) seen = true;
    }
    // Read and not there: not taken. Never read: not known either way.
    return no(seen ? NOT_TAKEN : UNSEEN, 502, gone);
  }

  /**
   * The change sent, in the turn; or why not.
   * @param {any} s @param {any} m the zone as matched @param {bigint} q @param {"remove" | "next" | "end"} action @param {number[]} ids
   * @returns {Promise<{ why: Answer } | { shown: (r: any) => boolean, done: number, gone: number[] }>}
   */
  async function send(s, m, q, action, ids) {
    const r = await read(s, q, false);
    if ("error" in r) return { why: no(r.error, 502) };
    const cur = currentIn(m, r);
    if (!cur) return { why: no("Where the tracks to come start couldn't be told from your server's queue, so nothing was changed.", 502) };
    const { picks, gone } = await find(s.graph, r.oids, cur.at + 1, ids);
    if (!picks.length) return { why: no("Those tracks have left the queue, or are playing now: nothing was changed.", 409, gone) };
    const chosen = new Set(picks.map((p) => p.oid));
    /** Where an item is in a read; -1 when absent. @param {any} x @param {string} oid */
    const pos = (x, oid) => x.oids.indexOf(oid);

    if (action === "remove") {
      // No answer comes (the catalogue gives it no callback): what it did is read back. A track a call, as proven.
      for (const p of picks) s.g.callNoReply(q, SIG.queueRemoveItems, queueArgs.removeItems([BigInt(p.oid)]));
      log(`queue edit: removed ${picks.length} track(s)`);
      return { shown: (x) => picks.every((p) => pos(x, p.oid) < 0), done: picks.length, gone };
    }

    // Next: after the one playing. End: after the last track to come not chosen, or the one playing when every track to
    // come is; only among the tracks to come, and never past one not sent by reference (the review): it would stay after them.
    let anchor = r.oids[cur.at];
    if (action === "end") {
      for (let at = r.oids.length - 1; at > cur.at; at--) {
        const oid = r.oids[at];
        if (!oid) { anchor = null; break; }
        if (!chosen.has(oid)) { anchor = oid; break; }
      }
    }
    if (!anchor) return { why: no("A track the move depends on wasn't sent by reference, so nothing was changed.", 502, gone) };
    // In their order, each straight after the one before it; by places relative to each other, so a track Roon Radio
    // adds at the end, or the one playing moving on, doesn't change the verdict.
    const inPlace = (/** @type {any} */ x) => {
      let prev = pos(x, anchor);
      if (prev < 0) return false;
      for (const p of picks) { const at = pos(x, p.oid); if (at !== prev + 1) return false; prev = at; }
      return true;
    };
    if (inPlace(r)) return { shown: inPlace, done: picks.length, gone };
    let prev = anchor;
    for (let k = 0; k < picks.length; k++) {
      const res = await s.g.call(q, SIG.queueMoveItems, queueArgs.moveItems([BigInt(picks[k].oid)], "after", BigInt(prev)));
      if (!res.success) {
        log(`queue edit: ${action} refused at ${k + 1} of ${picks.length} ("${res.status}")`);
        return { why: no(`Your server refused moving a track ("${res.status}")` + (k ? `, after moving ${k} of ${picks.length}.` : "; nothing was moved."), 502, gone) };
      }
      prev = picks[k].oid;
    }
    log(`queue edit: ${action === "next" ? "played next" : "moved to the end"} ${picks.length} track(s)`);
    return { shown: inPlace, done: picks.length, gone };
  }

  return {
    /**
     * Whether the Queue tab offers to change this zone's queue, and why not. Reads only what is held: no call.
     * tooLong: the queue holds more than MAX_QUEUE items, so the tab shows Select dimmed and says why when it is tapped.
     * @param {string} zoneId @returns {{ offered: true } | { offered: false, why: string, tooLong?: true }}
     */
    offered(zoneId) {
      const w = why(zoneId);
      if (!("error" in w)) return { offered: true };
      return w.status === 409 ? { offered: false, why: w.error, tooLong: true } : { offered: false, why: w.error };
    },

    /**
     * Tracks still to come, named by their queue_item_id, removed, played next or moved to the end; believed only when
     * the queue read back shows it.
     * @param {{ zoneId: string, action: string, ids: number[] }} o
     * @returns {Promise<Answer>}
     */
    edit(o) {
      if (!ACTIONS.includes(o.action)) return Promise.resolve(no("Remove, next or end, please.", 400));
      if (!Array.isArray(o.ids) || !o.ids.length || o.ids.length > MAX_IDS) return Promise.resolve(no(`From 1 to ${MAX_IDS} tracks, please.`, 400));
      const ids = [...new Set(o.ids)];
      const action = /** @type {"remove" | "next" | "end"} */ (o.action);
      return inOrder(async () => {
        try {
          const sent = await deps.inTurn(async () => {
            const w = why(o.zoneId);
            if ("error" in w) return { why: no(w.error, w.status) };
            return { s: w.s, q: w.p.q, out: await send(w.s, w.p.m, w.p.q, action, ids) };
          });
          if ("why" in sent) return sent.why;
          if ("why" in sent.out) return sent.out.why;
          return await believe(sent.s, sent.q, sent.out.shown, sent.out.done, sent.out.gone);
        } catch (e) {
          // A call never answered, or refused by throwing: it may have moved some (roon-native.md §3), so said as maybe
          // done; the queue read next shows where it stands.
          return no(writeThrew(e), 502);
        }
      });
    },
  };
}

module.exports = { createQueueEdit, NOT_TAKEN, UNSEEN, MAX_IDS, READS };
