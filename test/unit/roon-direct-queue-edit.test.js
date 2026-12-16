"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t16 (lib/roon-direct/queue-edit.js, lib/routes/queue-edit.js, dev/design/queue-select.md §1): the Queue tab's
// tracks to come removed, played next or moved to the end, each named by its queue_item_id (the TransportItemId, §2.3)
// and believed only when the queue read back shows it. The server here is a stand-in that does what it is asked (or,
// for the review's cases, does not); it is not evidence of what Roon does — the owner's runs of the probe are (§2.1).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createQueueEdit, NOT_TAKEN, UNSEEN, MAX_IDS, MOVES_OFF } = require("../../lib/roon-direct/queue-edit");
const { createFirstWrites } = require("../../lib/roon-direct/first-writes");
const { mountQueueEdit } = require("../../lib/routes/queue-edit");
const { SIG } = require("../../lib/roon-direct/methods");
const { queueArgs } = require("../../lib/roon-direct/args");

const ZONE_ID = "1601aa";
/** A row's queue_item_id is its item's object id plus this: tied by the TransportItemId, never by the object id. */
const ID = 1000;

/**
 * Items 200.. in order: three played, the one playing (203), then `toCome` to come.
 * @param {{ toCome?: number, size?: number, ignore?: boolean, refuseAt?: number, throwMove?: boolean, unread?: boolean,
 *   on?: boolean, session?: boolean, noNowPlaying?: boolean, stubs?: number, swapSession?: boolean, radio?: boolean,
 *   ignoreRemove?: string, noId?: string, idMs?: number, nullOid?: string, first?: any, other?: (items: string[]) => string[] }} [o]
 *   nullOid: an item the read names without a reference (its place kept); first: the first writes since an update (2.1.1-t10);
 *   other: another app's change to the queue, made once the change has been sent, before it is read back (2.1.1-t13)
 */
function rig(o = {}) {
  const toCome = o.toCome ?? 5;
  let items = Array.from({ length: 4 + toCome }, (_, i) => String(200 + i));
  const sent = [], log = [];
  const zoneObj = { oid: 70n, loaded: true, typeName: "Sooloos.Broker.Api.Zone",
    fields: { "System.Sooid Sooloos.Broker.Api.Zone::ZoneId": Buffer.from(ZONE_ID, "hex"),
      "Sooloos.Broker.Api.Queue Sooloos.Broker.Api.Zone::Queue": { $ref: 80n },
      ...(o.noNowPlaying ? {} : { "Sooloos.Broker.Api.TransportItem Sooloos.Broker.Api.Zone::NowPlaying": { $ref: 203n } }) } };
  const queueObj = { oid: 80n, loaded: true, typeName: "Sooloos.Broker.Api.Queue",
    fields: { "int Sooloos.Broker.Api.Queue::Count": o.size ?? items.length } };
  // stubs: that many reads of an item before its push lands (its id comes a moment after the queue's answer).
  let stubReads = o.stubs || 0;
  const pending = new Set();
  const graph = {
    get: (oid) => (oid === 70n ? zoneObj : oid === 80n ? queueObj : oid >= 200n && oid < 400n ? { oid, loaded: !pending.has(String(oid)) } : undefined),
    ofType: (t) => (t === "Zone" ? [zoneObj] : []),
  };
  const itemsOf = (_g, oid) => {
    if (stubReads > 0) { stubReads--; pending.add(oid); return { oid, itemId: null, title: null, waiting: true }; }
    pending.delete(oid);
    if (oid === o.noId) return { oid, itemId: null, title: null, waiting: false };
    return { oid, itemId: Number(oid) + ID, title: "T" + oid, waiting: false };
  };
  let moves = 0;
  let s = null;
  const g = {
    call: async (oid, sig, args) => {
      sent.push({ oid, sig, args: args.toString("hex") });
      if (sig !== SIG.queueMoveItems) return { success: true, status: "Success" };
      if (o.throwMove) throw new Error("the Core did not answer call 9 within 10000 ms");
      moves++;
      if (o.refuseAt === moves) return { success: false, status: "InvalidArguments" };
      if (!o.ignore) {
        // The stand-in decodes nothing: it is told which track and where by the test's own expectations below, so it
        // moves by the arguments' bytes matched against each item's MoveItems(after) encoding.
        for (const it of items) {
          for (const rel of items) {
            if (it !== rel && args.toString("hex") === queueArgs.moveItems([BigInt(it)], "after", BigInt(rel)).toString("hex")) {
              items = items.filter((x) => x !== it);
              items.splice(items.indexOf(rel) + 1, 0, it);
              if (o.radio) items.push(String(300 + moves));
              if (o.swapSession) s = null;
              return { success: true, status: "Success" };
            }
          }
        }
      }
      return { success: true, status: "Success" };
    },
    callNoReply: (oid, sig, args) => {
      sent.push({ oid, sig, args: args.toString("hex"), noReply: true });
      if (sig !== SIG.queueRemoveItems || o.ignore) return;
      const it = items.find((x) => args.toString("hex") === queueArgs.removeItems([BigInt(x)]).toString("hex"));
      if (it && it !== o.ignoreRemove) items = items.filter((x) => x !== it);
    },
  };
  s = { graph, g };
  const session = s;
  let reads = 0;
  const read = async () => {
    reads++;
    if (o.unread && reads > 1) return { error: "the Core did not answer call 12 within 10000 ms" };
    if (o.other && reads === 2) items = o.other(items);
    return { count: items.length, current: o.noNowPlaying ? null : items.indexOf("203"), remaining: null,
      oids: items.map((x) => (x === o.nullOid ? null : x)), tail: [] };
  };
  const zones = [{ zone_id: ZONE_ID, display_name: "Lounge", outputs: [{ output_id: "o1" }] }];
  const turns = { n: 0 };
  const edit = createQueueEdit({ link: o.session === false ? null : { session: () => s }, inTurn: (fn) => { turns.n++; return fn(); },
    on: () => o.on !== false, zones: () => zones, log: (l) => log.push(l), settleMs: 0, sleep: async () => {}, read, items: itemsOf, idMs: o.idMs ?? 400,
    first: o.first });
  return { edit, sent, log, items: () => items, session, turns, reads: () => reads };
}

/** The queue_item_id of an object id. @param {string} oid */
const idOf = (oid) => Number(oid) + ID;

test("Remove: the tracks named by their ids gone from the queue, a track a call, no answer awaited; believed when read back", async () => {
  const r = rig();
  const out = await r.edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("206"), idOf("205")] });
  assert.deepEqual(out, { ok: true, done: 2, gone: [] });
  assert.deepEqual(r.items(), ["200", "201", "202", "203", "204", "207", "208"]);
  const rm = r.sent.filter((x) => x.sig === SIG.queueRemoveItems);
  assert.equal(rm.length, 2, "one call a track, as proven");
  assert.ok(rm.every((x) => x.noReply && x.oid === 80n), "no answer awaited; sent to the zone's Queue");
  assert.deepEqual(rm.map((x) => x.args), [queueArgs.removeItems([205n]).toString("hex"), queueArgs.removeItems([206n]).toString("hex")],
    "in queue order, whatever order they were named in");
});

test("Play next: straight after the one playing, in their queue order", async () => {
  const r = rig();
  const out = await r.edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("208"), idOf("206")] });
  assert.equal(out.ok, true);
  assert.deepEqual(r.items(), ["200", "201", "202", "203", "206", "208", "204", "205", "207"]);
  const mv = r.sent.filter((x) => x.sig === SIG.queueMoveItems).map((x) => x.args);
  assert.deepEqual(mv, [queueArgs.moveItems([206n], "after", 203n).toString("hex"), queueArgs.moveItems([208n], "after", 206n).toString("hex")],
    "each after the one before it, the first after the one playing");
});

test("Move to end: after the last track not chosen, in their queue order", async () => {
  const r = rig();
  const out = await r.edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("204"), idOf("208"), idOf("205")] });
  assert.equal(out.ok, true);
  assert.deepEqual(r.items(), ["200", "201", "202", "203", "206", "207", "204", "205", "208"]);
  const mv = r.sent.filter((x) => x.sig === SIG.queueMoveItems).map((x) => x.args);
  assert.equal(mv[0], queueArgs.moveItems([204n], "after", 207n).toString("hex"), "after 207, the last not chosen (208 is chosen)");
});

test("Move to end when every track to come is chosen: after the one playing; tracks already in place are not moved", async () => {
  const r = rig({ toCome: 2 });
  const out = await r.edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("205"), idOf("204")] });
  assert.deepEqual(out, { ok: true, done: 2, gone: [] });
  assert.equal(r.sent.filter((x) => x.sig === SIG.queueMoveItems).length, 0, "already where asked: nothing sent");
});

test("the review: Move to end never anchors on a played track, nor stops short of an item not sent by reference", async () => {
  // Every track to come picked, and the one playing not sent by reference: refused, not moved among the played.
  const a = rig({ toCome: 2, nullOid: "203" });
  const ra = await a.edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("204"), idOf("205")] });
  assert.equal(ra.ok, false);
  assert.match(ra.error, /wasn't sent by reference/);
  assert.equal(a.sent.filter((x) => x.sig === SIG.queueMoveItems).length, 0);
  // The last track to come not sent by reference: moving after the one before it would leave it after them.
  const b = rig({ nullOid: "208" });
  const rb = await b.edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("204")] });
  assert.equal(rb.ok, false);
  assert.equal(b.sent.filter((x) => x.sig === SIG.queueMoveItems).length, 0);
  // One not sent by reference before the last not picked doesn't matter.
  const c = rig({ nullOid: "205" });
  assert.equal((await c.edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("204")] })).ok, true);
  assert.equal(c.items()[c.items().length - 1], "204");
});

test("a row is named by its id: one not among the tracks to come is gone, never matched by place; the rest are done", async () => {
  const r = rig();
  // 9999 is in no queue; 1203 is the one playing; 1201 already played.
  const out = await r.edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [9999, idOf("205"), idOf("203"), idOf("201")] });
  assert.deepEqual(out, { ok: true, done: 1, gone: [9999, idOf("203"), idOf("201")] });
  assert.deepEqual(r.items(), ["200", "201", "202", "203", "204", "206", "207", "208"]);
  // The object id is not the queue_item_id: naming 206 (still to come) by its object id finds nothing.
  const none = await r.edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [206] });
  assert.equal(none.ok, false);
  assert.equal(none.status, 409);
  assert.deepEqual(none.gone, [206]);
  assert.ok(r.items().includes("206"));
  assert.equal(r.sent.filter((x) => x.sig === SIG.queueRemoveItems).length, 1, "nothing sent when none is found");
});

test("ids that come in the items' pushes a moment after the queue's answer are waited for", async () => {
  const r = rig({ stubs: 6 });
  const out = await r.edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("207")] });
  assert.equal(out.ok, true);
  assert.ok(!r.items().includes("207"));
  // 207's id comes before 204's: they still go in queue order.
  const late = rig({ stubs: 6 });
  assert.equal((await late.edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("207"), idOf("204")] })).ok, true);
  assert.equal(late.sent.filter((x) => x.sig === SIG.queueMoveItems)[0].args, queueArgs.moveItems([204n], "after", 203n).toString("hex"));
  assert.deepEqual(late.items().slice(3, 6), ["203", "204", "207"]);
});

test("an item held whole without an id doesn't hold the turn: an id not found among the rest is gone at once", async () => {
  const r = rig({ noId: "205", idMs: 5000 });
  const t0 = Date.now();
  const out = await r.edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("207"), 4242] });
  assert.ok(Date.now() - t0 < 2000, "not waited for until the time runs out");
  assert.deepEqual(out, { ok: true, done: 1, gone: [4242] });
});

test("the review: a change that never shows is not taken; a queue never read back is said as unseen", async () => {
  const a = await rig({ ignore: true }).edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("207")] });
  assert.deepEqual(a, { ok: false, error: NOT_TAKEN, status: 502 });
  const b = await rig({ ignore: true }).edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("207")] });
  assert.equal(b.error, NOT_TAKEN);
  const c = await rig({ unread: true }).edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("207")] });
  assert.deepEqual(c, { ok: false, error: UNSEEN, status: 502 });
  // One of two removals not taken: the change is not believed.
  const d = await rig({ ignoreRemove: "206" }).edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("205"), idOf("206")] });
  assert.equal(d.error, NOT_TAKEN);
});

test("the review: a move refused part way stops there and says how many moved; a call that throws is said", async () => {
  const r = rig({ refuseAt: 2 });
  const out = await r.edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("206"), idOf("207"), idOf("208")] });
  assert.equal(out.ok, false);
  assert.match(out.error, /refused moving a track \("InvalidArguments"\), after moving 1 of 3\./);
  assert.equal(r.sent.filter((x) => x.sig === SIG.queueMoveItems).length, 2, "nothing more after the refusal");
  const first = await rig({ refuseAt: 1 }).edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("205")] });
  assert.match(first.error, /nothing was moved/);
  const t = await rig({ throwMove: true }).edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("207")] });
  // A move sent and never answered may have been made (roon-native.md §3): said so, never "didn't reach".
  assert.equal(t.error, "That didn't finish (the Core did not answer call 9 within 10000 ms), so Rouen can't tell whether your server did it. Look in Roon before trying again.");
});

test("the review: Roon Radio adding at the end, or the connection changing before the read-back", async () => {
  const r = rig({ radio: true });
  assert.equal((await r.edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("205")] })).ok, true, "judged by places relative to each other");
  const sw = await rig({ swapSession: true }).edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("207")] });
  assert.match(sw.error, /connection to your server changed/);
});

test("refused before anything is read: native off or not connected, no such zone, a queue past the cap; bad input", async () => {
  assert.deepEqual(await rig({ on: false }).edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [1] }), { ok: false, error: "Native mode is off.", status: 503 });
  assert.equal((await rig({ session: false }).edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [1] })).status, 503);
  assert.equal((await rig().edit.edit({ zoneId: "nope", action: "remove", ids: [1] })).status, 404);
  const big = rig({ size: 4001 });
  const b = await big.edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("205")] });
  assert.equal(b.status, 409);
  assert.match(b.error, /4001 tracks .* more than the 4000/);
  assert.equal(big.reads(), 0, "a queue past the cap is not read");
  assert.equal((await rig().edit.edit({ zoneId: ZONE_ID, action: "shuffle", ids: [1] })).status, 400);
  assert.equal((await rig().edit.edit({ zoneId: ZONE_ID, action: "next", ids: [] })).status, 400);
  assert.equal((await rig().edit.edit({ zoneId: ZONE_ID, action: "next", ids: Array.from({ length: MAX_IDS + 1 }, (_, i) => i) })).status, 400);
  const lost = rig({ noNowPlaying: true });
  const nc = await lost.edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("207")] });
  assert.equal(nc.status, 502);
  assert.match(nc.error, /Where the tracks to come start couldn't be told/, "no NowPlaying, CurrentItemIndex or TrackCountRemaining");
  assert.equal(lost.sent.length, 0, "and nothing is sent");
});

test("offered: said from what is held, with no call; by the zone's id or one of its outputs'", async () => {
  const r = rig();
  assert.deepEqual(r.edit.offered(ZONE_ID), { offered: true });
  assert.deepEqual(r.edit.offered("o1"), { offered: true });
  assert.equal(r.reads(), 0);
  assert.equal(r.sent.length, 0);
  assert.deepEqual(rig({ on: false }).edit.offered(ZONE_ID), { offered: false, why: "Native mode is off." });
  const long = rig({ size: 4500 }).edit.offered(ZONE_ID);
  assert.match(long.why, /4500 tracks/);
  // The owner's queue (2.1.2-t6): 1,204 items with its history, Select offered (the owner, 2026-12-16: "Raise Select to
  // 4,000").
  assert.deepEqual(rig({ size: 1204 }).edit.offered(ZONE_ID), { offered: true });
  assert.equal(long.tooLong, true, "so the tab shows Select dimmed, saying why");
  assert.equal(rig({ on: false }).edit.offered(ZONE_ID).tooLong, undefined);
  assert.deepEqual(rig().edit.offered("x"), { offered: false, why: "No zone of that id." });
});

test("changes go one at a time: the second waits for the first to be believed", async () => {
  const r = rig();
  const order = [];
  const a = r.edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("205")] }).then((x) => order.push(["a", x.ok]));
  const b = r.edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("205")] }).then((x) => order.push(["b", x.ok, x.status]));
  await Promise.all([a, b]);
  assert.deepEqual(order, [["a", true], ["b", false, 409]], "the second finds the track already gone");
});

/** A stand-in for Express: the routes, and a request answered. */
function app() {
  const routes = {};
  const a = { get: (p, fn) => { routes["GET " + p] = fn; }, post: (p, fn) => { routes["POST " + p] = fn; } };
  const call = async (key, req) => {
    const res = { code: 200, body: null, headers: {}, set(k, v) { this.headers[k] = v; return this; },
      status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes[key](Object.assign({ query: {}, body: {} }, req), res);
    return res;
  };
  return { a, call };
}

test("the route: GET says whether it's offered; POST checks what it's sent, and answers as the edit does", async () => {
  const seen = [];
  const fake = { offered: (z) => (z === ZONE_ID ? { offered: true } : { offered: false, why: "No zone of that id." }),
    edit: async (o) => { seen.push(o); return o.action === "next" ? { ok: true, done: 2, gone: [7] } : { ok: false, error: "gone", status: 409, gone: [3] }; } };
  const { a, call } = app();
  mountQueueEdit(a, fake);
  assert.deepEqual((await call("GET /api/roon-queue/edit", { query: { zone: ZONE_ID } })).body, { offered: true });
  assert.equal((await call("GET /api/roon-queue/edit", {})).code, 400);
  const ok = await call("POST /api/roon-queue/edit", { body: { zone_or_output_id: ZONE_ID, action: "next", ids: [5, 7] } });
  assert.deepEqual([ok.code, ok.body], [200, { ok: true, done: 2, gone: [7] }]);
  assert.deepEqual(seen[0], { zoneId: ZONE_ID, action: "next", ids: [5, 7] });
  const no = await call("POST /api/roon-queue/edit", { body: { zone_or_output_id: ZONE_ID, action: "remove", ids: [3] } });
  assert.deepEqual([no.code, no.body], [409, { ok: false, error: "gone", gone: [3] }]);
  for (const body of [{ action: "next", ids: [1] }, { zone_or_output_id: ZONE_ID, action: "next", ids: ["1"] },
    { zone_or_output_id: ZONE_ID, action: "next", ids: [-1] }, { zone_or_output_id: ZONE_ID, ids: [1] }, { zone_or_output_id: ZONE_ID, action: "next" }]) {
    assert.equal((await call("POST /api/roon-queue/edit", { body })).code, 400, JSON.stringify(body));
  }
  assert.equal(seen.length, 2, "nothing badly formed reaches the edit");
  const { a: a2, call: call2 } = app();
  mountQueueEdit(a2, null);
  assert.deepEqual((await call2("GET /api/roon-queue/edit", { query: { zone: ZONE_ID } })).body, { offered: false, why: "Native mode isn't available here." });
  assert.equal((await call2("POST /api/roon-queue/edit", { body: {} })).code, 503);
});

// 2.1.1-t10 (gap 5, roon-native.md §3): the first move since an update read back, Queue::MoveItems' insertion point being
// a number whose meaning an update could change; off since it showed elsewhere, until the next update.
const firstWrites = () => { let kept = null; return createFirstWrites({ store: { load: () => kept, save: (v) => { kept = v; } }, since: () => "2.1.1|2.0|core" }); };
const movesState = (f) => f.status().kinds.find((k) => k.kind === "queueMoves");

test("the first move since an update: read back where it was sent, checked; the next moves as before", async () => {
  const f = firstWrites();
  const r = rig({ first: f });
  assert.equal((await r.edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("207")] })).ok, true);
  assert.equal(movesState(f).state, "checked");
  assert.equal((await r.edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("204")] })).ok, true);
});

test("the first move read back elsewhere: moves off until an update, said; removing still works", async () => {
  const f = firstWrites();
  const a = await rig({ ignore: true, first: f }).edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("207")] });
  assert.deepEqual(a, { ok: false, error: MOVES_OFF, status: 502 });
  assert.deepEqual([movesState(f).state, movesState(f).why], ["off", MOVES_OFF]);
  const r = rig({ first: f });
  assert.deepEqual(await r.edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("204")] }), { ok: false, error: MOVES_OFF, status: 409 });
  assert.equal(r.sent.filter((x) => x.sig === SIG.queueMoveItems).length, 0, "a move sent while moves are off");
  assert.equal((await r.edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("205")] })).ok, true, "removing turned off with moving");
});

test("a first move never read back, refused, or with nothing to move leaves the next as the first", async () => {
  const f = firstWrites();
  assert.equal((await rig({ unread: true, first: f }).edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("207")] })).error, UNSEEN);
  assert.equal(movesState(f).state, "unused");
  assert.match((await rig({ refuseAt: 1, first: f }).edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("205")] })).error, /nothing was moved/);
  assert.equal(movesState(f).state, "unused", "a refusal read as the queue showing it elsewhere");
  assert.equal((await rig({ toCome: 2, first: f }).edit.edit({ zoneId: ZONE_ID, action: "end", ids: [idOf("205"), idOf("204")] })).ok, true);
  assert.equal(movesState(f).state, "unused", "tracks already in place read back as a move");
  assert.equal((await rig({ first: f }).edit.edit({ zoneId: ZONE_ID, action: "remove", ids: [idOf("205")] })).ok, true);
  assert.equal(movesState(f).state, "unused", "a removal counted as a move");
});

test("the review: another app changing the queue while the first move is read back: not known, never moves off", async () => {
  const f = firstWrites();
  const next = (other) => rig({ ignore: true, first: f, other }).edit.edit({ zoneId: ZONE_ID, action: "next", ids: [idOf("207")] });
  // A track to come removed meanwhile, two swapped, or the one moved removed: not this move's read-back.
  assert.deepEqual(await next((it) => it.filter((x) => x !== "205")), { ok: false, error: NOT_TAKEN, status: 502 });
  assert.equal(movesState(f).state, "unused", "a track removed elsewhere read as the move shown elsewhere");
  assert.equal((await next((it) => it.map((x) => (x === "205" ? "206" : x === "206" ? "205" : x)))).error, NOT_TAKEN);
  assert.equal(movesState(f).state, "unused", "two tracks swapped elsewhere read as the move shown elsewhere");
  assert.equal((await next((it) => it.filter((x) => x !== "207"))).error, NOT_TAKEN);
  assert.equal(movesState(f).state, "unused", "the track itself removed elsewhere read as the move shown elsewhere");
  // A track Roon Radio adds at the end changes nothing that was there: still the move's own read-back.
  assert.deepEqual(await next((it) => it.concat(["399"])), { ok: false, error: MOVES_OFF, status: 502 });
  assert.equal(movesState(f).state, "off");
});
