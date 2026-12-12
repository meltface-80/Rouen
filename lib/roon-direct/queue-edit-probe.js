// @ts-check
"use strict";
/*
 * queue-edit-probe.js — a zone's queue: its last track moved and moved back, and with remove=1 removed, tried once by hand
 * before anything is built on Queue::MoveItems and Queue::RemoveItems (2.0.9-t10, dev/design/queue-select.md §2). The
 * owner, 2026-12-11: "Queue multi-select via the Roon reverse code".
 *
 * On a paused zone, else the one playing (or the one named), touching only its last two tracks still to come:
 *   Queue::GetItems (proven, the reads probe) → MoveItems(the last, Before, the one ahead of it) → read again →
 *   MoveItems(the same, After, that one: back as it was) → read again → [remove=1: RemoveItems(the last; no answer
 *   comes) → read again].
 * Each step says what was sent, what came back, and the last tracks' order before and after; a verdict for each method.
 *
 * With ids=1 (2.0.9-t13, §2.2) it writes nothing: the official API's queue and the server's, from the one playing, laid
 * side by side, to see whether a TransportItemId is the official queue_item_id and whether the titles come.
 */
const { field, isRef, waitFor } = require("./objects");
const { SIG } = require("./methods");
const { queueArgs } = require("./args");
const { listOf } = require("./answer-list");
const { zoneFor } = require("./smart");
const { itemOf, compare, WINDOW } = require("./queue-items");

/** How many of the last tracks each read reports. */
const TAIL = 4;
/** How long a track's name is waited for, once its item is named. */
const NAME_MS = 3000;
/**
 * The most items a queue may hold, history with it, for the probe to read it. GetItems answers the whole queue: 8,000
 * items took 10.5 s on the owner's server (§16.5 of native-remote.md), past the shared connection's 10 s for a call, and
 * a call not answered in time leaves the connection uncertain. The Queue's Count is held without a call, so it is
 * looked at first.
 */
const MAX_QUEUE = 1000;

/**
 * A pushed value's title, looked for in the object and what it names, two steps deep (an item names its tracks, a
 * track its title): the first member whose name ends "Title". Null when none is held.
 * @param {any} graph @param {any} v @param {number} [depth]
 * @returns {string | null}
 */
function titleIn(graph, v, depth = 2) {
  if (isRef(v)) {
    const o = graph.get(BigInt(v.$ref));
    if (!o || !o.loaded) return null;
    for (const [k, x] of Object.entries(o.fields)) if (/::Title$/.test(k) && typeof x === "string" && x) return x;
    if (depth <= 0) return null;
    for (const x of Object.values(o.fields)) { const t = titleIn(graph, x, depth - 1); if (t) return t; }
    return null;
  }
  if (Array.isArray(v)) { for (const x of v) { const t = titleIn(graph, x, depth); if (t) return t; } return null; }
  if (v && typeof v === "object" && !Buffer.isBuffer(v)) {
    for (const [k, x] of Object.entries(v)) if (/::Title$/.test(k) && typeof x === "string" && x) return x;
    if (depth <= 0) return null;
    for (const x of Object.values(v)) { const t = titleIn(graph, x, depth - 1); if (t) return t; }
  }
  return null;
}

/** A held number, or null. @param {any} v */
const num = (v) => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null);

/**
 * The queue read whole, as GetItems answers it: each item's object id in its place (null for one not sent by
 * reference, so places still line up with the Queue's own count), the Queue's CurrentItemIndex and
 * TrackCountRemaining as held, and the last TAIL items' names. The names are waited for only when `names`, so a later
 * read does not wait again for names that may never come.
 * @param {any} s @param {bigint} queueOid @param {boolean} [names]
 * @returns {Promise<{ count: number, current: number | null, remaining: number | null, oids: Array<string | null>,
 *   tail: Array<{ oid: string | null, title: string | null }> } | { error: string }>}
 */
async function readQueue(s, queueOid, names = true) {
  const res = await s.g.call(queueOid, SIG.queueItems, Buffer.alloc(0));
  if (!res.success) return { error: `Your server refused GetItems ("${res.status}").` };
  const l = listOf(s.graph, res.payload);
  if (!l) return { error: "GetItems' answer wasn't a list." };
  const oids = l.items.map((/** @type {any} */ r) => (isRef(r) ? String(r.$ref) : null));
  const queue = s.graph.get(queueOid);
  const last = oids.slice(-TAIL);
  const nameOf = (/** @type {string | null} */ id) => (id ? titleIn(s.graph, { $ref: BigInt(id) }) : null);
  if (names) await waitFor(NAME_MS, () => (last.every((id) => !id || nameOf(id) !== null) ? true : undefined));
  return { count: oids.length, current: num(field(queue, "CurrentItemIndex")), remaining: num(field(queue, "TrackCountRemaining")),
    oids, tail: last.map((oid) => ({ oid, title: nameOf(oid) })) };
}

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           zones: () => any[], log?: (line: string) => void, settleMs?: number, sleep?: (ms: number) => Promise<void>,
 *           read?: typeof readQueue, official?: (zoneId: string) => Promise<any>, items?: typeof itemOf, nameMs?: number }} deps
 *   zones: the official API's zones; read: stands in for the queue's read in tests; official: the official API's queue
 *   of a zone, the one playing first (official-queue.js); items: stands in for an item's read in tests; nameMs: how long
 *   the ids trial waits for titles (NAME_MS)
 */
function createQueueEditProbe(deps) {
  const log = deps.log || (() => {});
  const settleMs = deps.settleMs ?? 2000;
  const sleep = deps.sleep || ((ms) => new Promise((r) => { setTimeout(r, ms); }));
  const read = deps.read || readQueue;
  const items = deps.items || itemOf;
  let busy = false;

  /** The queue, read until `done` holds of it (a change lands a moment after its answer), or the third read. */
  async function readUntil(/** @type {any} */ s, /** @type {bigint} */ q, /** @type {(r: any) => boolean} */ done) {
    /** @type {any} */
    let got = null;
    for (let i = 0; i < 3; i++) {
      got = await read(s, q, false);
      if (!("error" in got) && done(got)) return got;
      await sleep(settleMs);
    }
    return got;
  }
  /** The last tracks' names, for the answer. @param {any} r */
  const tailOf = (r) => ("tail" in r ? r.tail.map((/** @type {any} */ t) => t.title || `item ${t.oid}`) : null);
  /** Where an item is in a read; -1 when absent or the read failed. @param {any} r @param {string} id */
  const pos = (r, id) => ("oids" in r ? r.oids.indexOf(id) : -1);

  /**
   * The zone's queue on the server, said in `out`, when it may be read whole.
   * @param {any} s @param {any} z @param {any} out
   * @returns {{ m: any, q: bigint } | { error: string }}
   */
  function queueOf(s, z, out) {
    const m = zoneFor(s.graph, z);
    if ("notSent" in m) return { error: m.notSent };
    const qref = field(m.zone, "Queue");
    if (!isRef(qref)) return { error: "Your server didn't send the zone's queue by reference, so there is nothing to ask." };
    const q = BigInt(qref.$ref);
    out.zone = { official: z.display_name || z.zone_id, matchedBy: m.by, queue: String(q) };
    const size = num(field(s.graph.get(q), "Count"));
    if (size === null) return { error: "The zone's queue hasn't said how many items it holds, so it isn't read (a long one can take longer than the connection waits)." };
    if (size > MAX_QUEUE) {
      return { error: `This zone's queue holds ${size} items with its history, more than ${MAX_QUEUE}. Reading it whole could take ` +
        "longer than the connection waits for an answer, so it isn't read. Try a zone whose queue is shorter." };
    }
    return { m, q };
  }

  /*
   * Where the tracks to come start, in a read: the zone's NowPlaying item found in it; else the Queue's
   * CurrentItemIndex; else Count less TrackCountRemaining (which counts the one playing, §16.5: 8000, 7980, 20). Each
   * only when it falls inside the queue read: a value held from before the queue was cleared does not.
   */
  const currentIn = (/** @type {any} */ m, /** @type {any} */ r) => {
    const np = field(m.zone, "NowPlaying");
    const at = isRef(np) ? r.oids.indexOf(String(np.$ref)) : -1;
    if (at >= 0) return { at, by: "NowPlaying" };
    if (r.current !== null && r.current >= 0 && r.current < r.count) return { at: r.current, by: "CurrentItemIndex" };
    if (r.remaining !== null && r.remaining > 0 && r.remaining <= r.count) return { at: r.count - r.remaining, by: "TrackCountRemaining" };
    return null;
  };

  /**
   * The ids trial: nothing written. The official queue read first (its own answer, outside the turn), then the server's,
   * and the two laid side by side from the one playing.
   * @param {any} s @param {any} z @param {any[]} official the official API's queue @param {any} out
   * @returns {Promise<{ ok?: true, error?: string }>}
   */
  async function idsOf(s, z, official, out) {
    const at = queueOf(s, z, out);
    if ("error" in at) return at;
    const r = await read(s, at.q, false);
    if ("error" in r) return { error: r.error };
    const cur = currentIn(at.m, r);
    if (!cur) return { error: "Where the tracks to come start couldn't be told: the zone's NowPlaying isn't in the queue read, and its CurrentItemIndex and TrackCountRemaining weren't sent or fall outside it." };
    const window = r.oids.slice(cur.at, cur.at + WINDOW);
    // An item's title comes in the items' own pushes, a moment after the answer: waited for while an object on its way is
    // still a stub, but not past NAME_MS; an item held whole without a title does not hold the turn.
    await waitFor(deps.nameMs ?? NAME_MS, () => (window.every((oid) => !items(s.graph, oid).waiting) ? true : undefined));
    const c = compare(official, window.map((oid) => items(s.graph, oid)));
    out.counts = { official: official.length, native: r.count - cur.at, current: cur };
    out.rows = c.rows;
    out.ids = c.ids;
    out.titles = c.titles;
    return { ok: true };
  }

  /**
   * The new calls, on the zone's queue, in the connection's turn.
   * @param {any} s @param {any} z the official zone @param {boolean} remove @param {any[]} steps @param {any} out
   * @returns {Promise<{ ok?: true, error?: string }>}
   */
  async function tryIt(s, z, remove, steps, out) {
    const at = queueOf(s, z, out);
    if ("error" in at) return at;
    const { m, q } = at;
    const before = await read(s, q);
    if ("error" in before) { steps.push({ step: "read (proven)", error: before.error }); return { error: before.error }; }
    const cur = currentIn(m, before);
    const toCome = cur ? before.count - cur.at - 1 : null;
    steps.push({ step: "read (proven)", count: before.count, current: cur, held: { CurrentItemIndex: before.current, TrackCountRemaining: before.remaining },
      toCome, last: tailOf(before) });
    if (toCome === null) return { error: "Where the tracks to come start couldn't be told: the zone's NowPlaying isn't in the queue read, and its CurrentItemIndex and TrackCountRemaining weren't sent or fall outside it." };
    if (toCome < 3) return { error: "Fewer than three tracks still to come in this zone's queue: queue an album, pause it, then run again." };
    const [ahead, last] = before.oids.slice(-2);
    if (!ahead || !last) return { error: "One of the queue's last two items wasn't sent by reference, so it can't be named in a call." };
    const nameOf = (/** @type {string} */ id) => (before.tail.find((/** @type {any} */ t) => t.oid === id) || {}).title || `item ${id}`;
    const [L, A] = [nameOf(last), nameOf(ahead)];
    // By their places relative to each other, so a track Roon Radio adds at the end doesn't change the verdicts.
    const swapped = (/** @type {any} */ r) => pos(r, last) >= 0 && pos(r, last) + 1 === pos(r, ahead);
    const asBefore = (/** @type {any} */ r) => pos(r, ahead) >= 0 && pos(r, ahead) + 1 === pos(r, last);
    /** Both still to come in a read (a playing zone moves on); a read that failed says nothing. @param {any} r */
    const stillToCome = (r) => { if (!("oids" in r)) return true; const c = currentIn(m, r); return !c || Math.min(pos(r, ahead), pos(r, last)) > c.at; };

    // 2. The last before the one ahead of it.
    const mv = await s.g.call(q, SIG.queueMoveItems, queueArgs.moveItems([BigInt(last)], "before", BigInt(ahead)));
    await sleep(settleMs);
    const moved = mv.success ? await readUntil(s, q, swapped) : await read(s, q, false);
    steps.push({ step: "MoveItems (new): the last before the one ahead of it", answer: { success: mv.success, status: String(mv.status) },
      last: tailOf(moved), expected: [L, A], error: moved.error });
    const unread = !("oids" in moved);
    out.move = swapped(moved) ? "moved as asked"
      : unread ? (mv.success ? `answered Success, but the queue couldn't be read back: check in Roon whether "${L}" is now before "${A}"` : "refused (and the queue couldn't be read back)")
      : mv.success ? "answered Success, but the order read back is not the one asked" : "refused";
    // Moving it after the one ahead of it again leaves the queue as it was whether or not the first move landed.
    if (!(swapped(moved) || (unread && mv.success))) return { ok: true };
    if (!stillToCome(moved)) {
      out.moveBack = `not tried: the zone reached those tracks; check "${L}" and "${A}" at the end of the queue in Roon`;
      return { ok: true };
    }

    // 3. And back: the same after that one.
    const bk = await s.g.call(q, SIG.queueMoveItems, queueArgs.moveItems([BigInt(last)], "after", BigInt(ahead)));
    await sleep(settleMs);
    const back = bk.success ? await readUntil(s, q, asBefore) : await read(s, q, false);
    steps.push({ step: "MoveItems (new): back after it, as it was", answer: { success: bk.success, status: String(bk.status) },
      last: tailOf(back), error: back.error });
    out.moveBack = asBefore(back) ? "moved back: the queue is as it was"
      : !("oids" in back) ? `answered ${bk.success ? "Success" : "with a refusal"}, but the queue couldn't be read back: check in Roon that "${A}" comes before "${L}"`
      : swapped(back) ? `NOT moved back: "${L}" is now before "${A}" at the end of the queue; put them back in Roon`
      : `NOT moved back: the order read back is neither; check "${L}" and "${A}" at the end of the queue in Roon`;

    // 4. Only when asked, and only on a queue read back as it was: the last removed. No answer comes; what it did is read back.
    if (!remove) return { ok: true };
    if (!asBefore(back) || !stillToCome(back)) { out.remove = "not tried: the queue wasn't read back as it was, with both tracks still to come"; return { ok: true }; }
    s.g.callNoReply(q, SIG.queueRemoveItems, queueArgs.removeItems([BigInt(last)]));
    await sleep(settleMs);
    const gone = (/** @type {any} */ r) => pos(r, ahead) >= 0 && pos(r, last) < 0;
    const removed = await readUntil(s, q, gone);
    steps.push({ step: "RemoveItems (new): the last, no answer", count: removed.count, last: tailOf(removed), error: removed.error });
    out.remove = gone(removed) ? `removed "${L}" (add it again in Roon if you want it)` : "not removed (the track is still in the queue read back, or it couldn't be read)";
    return { ok: true };
  }

  return {
    /**
     * @param {{ zoneId?: string | null, remove?: boolean, ids?: boolean }} [o]  ids: the read-only trial of §2.2 instead
     * @returns {Promise<any>} each step, or { error, status } when nothing could be tried
     */
    async run(o = {}) {
      const why = deps.off();
      if (why) return { error: why, status: 409 };
      if (busy) return { error: "A probe is already running.", status: 409 };
      const zones = deps.zones() || [];
      // A paused zone first: its queue stands still while the probe works on it.
      const z = o.zoneId ? zones.find((x) => x.zone_id === o.zoneId) : zones.find((x) => x.state === "paused") || zones.find((x) => x.state === "playing");
      if (!z) return { error: o.zoneId ? "No zone of that id." : "No zone is paused or playing: name one with &zone=.", status: 404 };
      const s = deps.link ? deps.link.session() : null;
      if (!s) return { error: "Native mode isn't connected to your server right now.", status: 503 };
      if (o.ids) return ids(s, z);
      busy = true;
      /** @type {any[]} */
      const steps = [];
      const out = { design: "dev/design/queue-select.md §2", zone: /** @type {any} */ (null), steps,
        move: "not tried", moveBack: "not tried", remove: o.remove ? "not tried" : "not asked (add &remove=1)" };
      try {
        const trial = await deps.inTurn(() => tryIt(s, z, !!o.remove, steps, out));
        if (trial.error) steps.push({ step: "trial", error: trial.error });
      } catch (e) {
        // A call never answered, or refused by throwing: said with the steps so far.
        steps.push({ step: "trial", error: String((e && /** @type {any} */ (e).message) || e) });
      } finally {
        busy = false;
      }
      log(`queue edit probe: move ${out.move}; back ${out.moveBack}; remove ${out.remove}`);
      return out;
    },
  };

  /** The ids trial (§2.2): nothing written. @param {any} s @param {any} z @returns {Promise<any>} */
  async function ids(s, z) {
    if (!deps.official) return { error: "The official queue can't be read here.", status: 503 };
    busy = true;
    /** @type {any} */
    const out = { design: "dev/design/queue-select.md §2.2", writes: "none", zone: null };
    try {
      const official = await deps.official(z.zone_id);
      if ("error" in official) out.error = official.error;
      else {
        const r = await deps.inTurn(() => idsOf(s, z, official.items, out));
        if (r.error) out.error = r.error;
      }
    } catch (e) {
      // A read never answered: said, with what was read so far.
      out.error = String((e && /** @type {any} */ (e).message) || e);
    } finally {
      busy = false;
    }
    log(`queue ids probe: ids ${out.ids || "not compared"}; titles ${out.titles || "not compared"}${out.error ? "; " + out.error : ""}`);
    return out;
  }
}

module.exports = { createQueueEditProbe, readQueue, titleIn, MAX_QUEUE };
