"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t10 (lib/roon-direct/queue-edit-probe.js, dev/design/queue-select.md §2): a zone's queue, its last track moved
// before the one ahead of it and back (Queue::MoveItems), and with remove=1 removed (Queue::RemoveItems), tried once by
// hand. The server here is a stand-in that does what it is asked (or, for the review's cases, does not); it is not
// evidence of what Roon does — the owner's run is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createQueueEditProbe, titleIn, readQueue, MAX_QUEUE } = require("../../lib/roon-direct/queue-edit-probe");
const { mountQueueEditProbe } = require("../../lib/routes/queue-edit-probe");
const { SIG, ALLOWED } = require("../../lib/roon-direct/methods");
const { queueArgs } = require("../../lib/roon-direct/args");

const ZONE_ID = "1601aa";

/**
 * @param {{ ignoreMove?: boolean, refuseMove?: boolean, ignoreBack?: boolean, ignoreRemove?: boolean, toCome?: number,
 *   size?: number | null, noQueueRef?: boolean, noCurrent?: boolean, throwMove?: boolean, nowPlaying?: string,
 *   current?: number | null, remaining?: number | null, unreadMove?: boolean, advance?: boolean, radio?: boolean,
 *   lastNotRef?: boolean, zones?: any[], idOffset?: number, noTitle?: boolean, stubs?: boolean, official?: () => Promise<any> }} [o]
 */
function rig(o = {}) {
  const history = 3, toCome = o.toCome ?? 3;
  // Items 200.. in order; names "T0".. as the read reports them. The trial's two are the last two: A (ahead) and L.
  let items = Array.from({ length: history + 1 + toCome }, (_, i) => String(200 + i));
  const L = items[items.length - 1], A = items[items.length - 2];
  let current = o.current !== undefined ? o.current : o.noCurrent ? null : history;
  const sent = [], log = [];
  const zoneObj = { oid: 70n, loaded: true, typeName: "Sooloos.Broker.Api.Zone",
    fields: { "System.Sooid Sooloos.Broker.Api.Zone::ZoneId": Buffer.from(ZONE_ID, "hex"),
      ...(o.noQueueRef ? {} : { "Sooloos.Broker.Api.Queue Sooloos.Broker.Api.Zone::Queue": { $ref: 80n } }),
      ...(o.nowPlaying ? { "Sooloos.Broker.Api.TransportItem Sooloos.Broker.Api.Zone::NowPlaying": { $ref: BigInt(o.nowPlaying) } } : {}) } };
  const size = o.size === undefined ? items.length : o.size;
  const queueObj = { oid: 80n, loaded: true, typeName: "Sooloos.Broker.Api.Queue",
    fields: size === null ? {} : { "int Sooloos.Broker.Api.Queue::Count": size } };
  const graph = {
    get: (oid) => (oid === 70n ? zoneObj : oid === 80n ? queueObj : undefined),
    ofType: (t) => (t === "Zone" ? [zoneObj] : []),
  };
  let swapped = false;
  const s = { graph, g: {
    call: async (oid, sig, args) => {
      sent.push({ oid, sig, args: args.toString("hex") });
      if (sig === SIG.queueMoveItems) {
        if (o.throwMove) throw new Error("the Core did not answer call 9 within 10000 ms");
        if (o.refuseMove) return { success: false, status: "InvalidArguments" };
        const back = swapped;
        if (back ? !o.ignoreBack : !o.ignoreMove) {
          const [i, j] = [items.indexOf(A), items.indexOf(L)];
          [items[i], items[j]] = [items[j], items[i]];
          swapped = !swapped;
        }
        if (!back && o.advance) current = items.length - 2; // a short track ended, and the next, while the probe worked
        if (!back && o.radio) items.push("300"); // Roon Radio adds one at the end
      }
      return { success: true, status: "Success" };
    },
    callNoReply: (oid, sig, args) => {
      sent.push({ oid, sig, args: args.toString("hex"), noReply: true });
      if (sig === SIG.queueRemoveItems && !o.ignoreRemove) items = items.filter((x) => x !== L);
    },
  } };
  const reads = [];
  const read = async (_s, _q, names = true) => {
    reads.push(names);
    if (o.unreadMove && swapped) return { error: "the Core did not answer call 12 within 10000 ms" };
    const oids = items.map((x) => (o.lastNotRef && x === L ? null : x));
    return { count: items.length, current, remaining: o.remaining ?? null, oids,
      tail: oids.slice(-4).map((oid) => ({ oid, title: oid && "T" + (Number(oid) - 200) })) };
  };
  const zones = o.zones || [{ zone_id: ZONE_ID, display_name: "Lounge", state: "playing" }, { zone_id: "2bb2", display_name: "Kitchen", state: "stopped" }];
  // The ids trial's two sides (§2.2): the official queue from the one playing, as the official API names it, and each
  // item as the server holds it — the same id unless idOffset says otherwise.
  const officialAsked = [];
  const official = o.official || (async (zoneId) => {
    officialAsked.push(zoneId);
    return { items: items.slice(current).map((x) => ({ queue_item_id: Number(x), title: "T" + (Number(x) - 200) })) };
  });
  // noTitle: held whole without a title (not waited for); stubs: an object on the way still a stub (waited for).
  const looks = { first: 0 };
  const itemsOf = (_g, oid) => (oid === "203" && looks.first++, { oid, itemId: oid === null ? null : Number(oid) + (o.idOffset || 0),
    title: o.noTitle || o.stubs || oid === null ? null : "t" + (Number(oid) - 200), waiting: !!o.stubs && oid !== null });
  const probe = createQueueEditProbe({ link: { session: () => s }, inTurn: (fn) => fn(), off: () => null, zones: () => zones,
    log: (l) => log.push(l), settleMs: 0, sleep: async () => {}, read, official, items: itemsOf, nameMs: 30 });
  return { probe, sent, log, reads, items: () => items, officialAsked, looks };
}

test("THE trial: the last moved before the one ahead of it, then back; the queue as it was; nothing removed unasked", async () => {
  const r = rig();
  const out = await r.probe.run();
  assert.equal(out.move, "moved as asked");
  assert.equal(out.moveBack, "moved back: the queue is as it was");
  assert.equal(out.remove, "not asked (add &remove=1)");
  assert.deepEqual(r.items().slice(-2), ["205", "206"], "the queue is as it was");
  const moves = r.sent.filter((x) => x.sig === SIG.queueMoveItems);
  assert.equal(moves.length, 2);
  assert.ok(moves.every((x) => x.oid === 80n), "sent to the zone's Queue object");
  assert.equal(moves[0].args, queueArgs.moveItems([206n], "before", 205n).toString("hex"));
  assert.equal(moves[0].args, "03" + "01" + "814e" + "03" + "814d", "3 bytes: one item, 206; Before (3); relative to 205");
  assert.equal(moves[1].args, "0301814e" + "02" + "814d", "the same, After (2), 205");
  assert.ok(!r.sent.some((x) => x.sig === SIG.queueRemoveItems), "RemoveItems not sent without remove=1");
  assert.deepEqual(out.steps.find((x) => /the last before/.test(x.step)).last, ["T3", "T4", "T6", "T5"]);
  assert.equal(out.zone.official, "Lounge");
  assert.deepEqual(r.reads, [true, false, false], "names are waited for on the first read only");
});

test("remove=1: the last removed, sent without waiting for an answer, and named", async () => {
  const r = rig();
  const out = await r.probe.run({ remove: true });
  assert.equal(out.remove, 'removed "T6" (add it again in Roon if you want it)');
  const rm = r.sent.find((x) => x.sig === SIG.queueRemoveItems);
  assert.equal(rm.noReply, true);
  assert.equal(rm.args, "0301814e", "one item: the last (206)");
  assert.equal(r.items().length, 6);
});

test("the review: a Success that moved nothing, a refusal, a move back that didn't happen, a removal that didn't happen", async () => {
  const a = await rig({ ignoreMove: true }).probe.run({ remove: true });
  assert.equal(a.move, "answered Success, but the order read back is not the one asked");
  assert.equal(a.moveBack, "not tried", "nothing more after a move that didn't show");
  assert.equal(a.remove, "not tried");
  assert.equal((await rig({ refuseMove: true }).probe.run()).move, "refused");
  assert.match((await rig({ ignoreBack: true }).probe.run()).moveBack, /^NOT moved back: "T6" is now before "T5" .* put them back in Roon$/);
  assert.match((await rig({ ignoreRemove: true }).probe.run({ remove: true })).remove, /^not removed/);
  const noBack = rig({ ignoreBack: true });
  assert.equal((await noBack.probe.run({ remove: true })).remove, "not tried: the queue wasn't read back as it was, with both tracks still to come");
  assert.ok(!noBack.sent.some((x) => x.sig === SIG.queueRemoveItems), "nothing removed from a queue left swapped");
});

test("the review: a move that answered Success but couldn't be read back is said, and moved back all the same", async () => {
  const r = rig({ unreadMove: true });
  const out = await r.probe.run();
  assert.equal(out.move, 'answered Success, but the queue couldn\'t be read back: check in Roon whether "T6" is now before "T5"');
  assert.equal(out.moveBack, "moved back: the queue is as it was");
  assert.deepEqual(r.items().slice(-2), ["205", "206"]);
});

test("the review: a zone that reached the two tracks while the probe worked is left alone, and said", async () => {
  const r = rig({ advance: true });
  const out = await r.probe.run({ remove: true });
  assert.equal(out.moveBack, 'not tried: the zone reached those tracks; check "T6" and "T5" at the end of the queue in Roon');
  assert.equal(r.sent.filter((x) => x.sig === SIG.queueMoveItems).length, 1);
  assert.ok(!r.sent.some((x) => x.sig === SIG.queueRemoveItems));
});

test("the review: a track Roon Radio adds at the end doesn't change the verdicts", async () => {
  const out = await rig({ radio: true }).probe.run({ remove: true });
  assert.equal(out.move, "moved as asked");
  assert.equal(out.moveBack, "moved back: the queue is as it was");
  assert.equal(out.remove, 'removed "T6" (add it again in Roon if you want it)');
});

test("the review: where the tracks to come start, from NowPlaying, else CurrentItemIndex, else TrackCountRemaining, each only inside the queue", async () => {
  // A fresh queue: CurrentItemIndex not sent, the zone's NowPlaying named in the list.
  const fresh = await rig({ current: null, nowPlaying: "203" }).probe.run();
  assert.equal(fresh.move, "moved as asked");
  assert.deepEqual(fresh.steps[0].current, { at: 3, by: "NowPlaying" });
  // A CurrentItemIndex held from before the queue was cleared (7980 of 7): TrackCountRemaining (4, the playing one with it) instead.
  const stale = await rig({ current: 7980, remaining: 4 }).probe.run();
  assert.deepEqual(stale.steps[0].current, { at: 3, by: "TrackCountRemaining" });
  assert.equal(stale.move, "moved as asked");
  // Too near the end by TrackCountRemaining: refused.
  const near = rig({ current: 7980, remaining: 2 });
  assert.match((await near.probe.run()).steps.at(-1).error, /Fewer than three/);
  assert.ok(!near.sent.some((x) => x.sig === SIG.queueMoveItems));
});

test("a paused zone first: its queue stands still", async () => {
  const out = await rig({ zones: [{ zone_id: "2bb2", display_name: "Kitchen", state: "playing" },
    { zone_id: ZONE_ID, display_name: "Lounge", state: "paused" }] }).probe.run();
  assert.equal(out.zone.official, "Lounge");
});

test("nothing new is sent: too few to come, too long a queue, no count held, no queue, no current index", async () => {
  for (const [o, why] of [[{ toCome: 2 }, /Fewer than three tracks/], [{ size: MAX_QUEUE + 1 }, /holds 4001 items/],
    [{ size: null }, /hasn't said how many/], [{ noQueueRef: true }, /didn't send the zone's queue by reference/],
    [{ noCurrent: true }, /couldn't be told/], [{ current: 50 }, /couldn't be told/], [{ lastNotRef: true }, /wasn't sent by reference/]]) {
    const r = rig(o);
    const out = await r.probe.run();
    assert.ok(!r.sent.some((x) => x.sig === SIG.queueMoveItems || x.sig === SIG.queueRemoveItems), JSON.stringify(o));
    assert.equal(out.move, "not tried");
    assert.match(out.steps.find((x) => x.step === "trial").error, why);
  }
});

test("GetItems is given 20 s to answer (2.1.2-t6), not the connection's 10 s, after which the connection is cycled", async () => {
  // 8,000 items took 10.5 s on the owner's server (native-remote.md §16.5), so 4,000 about 5 s: 20 s is room for a busy one.
  const asked = [];
  const s = { graph: { get: () => undefined },
    g: { call: async (oid, sig, args, opts) => { asked.push({ oid, sig, args: args.length, opts }); return { success: false, status: "X" }; } } };
  assert.deepEqual(await readQueue(s, 60n), { error: 'Your server refused GetItems ("X").' });
  assert.deepEqual(asked, [{ oid: 60n, sig: SIG.queueItems, args: 0, opts: { timeoutMs: 20000 } }]);
});

test("a call that threw is said with the steps so far", async () => {
  const out = await rig({ throwMove: true }).probe.run();
  assert.ok(out.steps.some((x) => x.step === "trial" && /within 10000 ms/.test(x.error)));
});

test("which zone: the one named, else a paused one, else the one playing; none is said", async () => {
  const r = rig();
  assert.equal((await r.probe.run({ zoneId: "nope" })).status, 404);
  const none = createQueueEditProbe({ link: null, inTurn: (fn) => fn(), off: () => null, zones: () => [{ zone_id: "x", state: "stopped" }] });
  assert.match((await none.run()).error, /No zone is paused or playing/);
  const off = createQueueEditProbe({ link: null, inTurn: (fn) => fn(), off: () => "Native mode is off.", zones: () => [] });
  assert.deepEqual(await off.run(), { error: "Native mode is off.", status: 409 });
});

test("a track's name: the first Title in the item or what it names, two steps deep", () => {
  const objs = new Map([[1n, { loaded: true, fields: { "x Sooloos.Broker.Api.TransportItem::Tracks": [{ $ref: 2n }] } }],
    [2n, { loaded: true, fields: { "x Sooloos.Broker.Api.TransportTrack::Track": { $ref: 3n } } }],
    [3n, { loaded: true, fields: { "string Sooloos.Broker.Api.Track::Title": "So What" } }]]);
  const graph = { get: (oid) => objs.get(oid) };
  assert.equal(titleIn(graph, { $ref: 1n }), "So What");
  assert.equal(titleIn(graph, { $ref: 9n }), null);
});

test("THE ids trial (§2.2): nothing written; the official queue and the server's side by side from the one playing", async () => {
  const r = rig();
  const out = await r.probe.run({ ids: true });
  assert.deepEqual(r.sent, [], "no call to the server at all: GetItems is the read, stood in for here");
  assert.deepEqual(r.officialAsked, [ZONE_ID]);
  assert.equal(out.writes, "none");
  assert.equal(out.ids, "the same: TransportItemId is the official queue_item_id");
  assert.equal(out.titles, "the same");
  assert.deepEqual(out.counts, { official: 4, native: 4, current: { at: 3, by: "CurrentItemIndex" } });
  assert.deepEqual(out.rows[0], { place: 0, official: { id: 203, title: "T3" }, native: { item: "203", id: 203, title: "t3" }, sameId: true, sameTitle: true });
  assert.equal(out.rows.length, 4);
  assert.match(r.log.at(-1), /^queue ids probe: ids the same/);
});

test("the ids trial says what differs, what didn't come, and why it couldn't compare", async () => {
  const differ = await rig({ idOffset: 1000 }).probe.run({ ids: true });
  assert.deepEqual([differ.ids, differ.titles], ["different", "the same"]);
  const whole = rig({ noTitle: true });
  const untitled = await whole.probe.run({ ids: true });
  assert.equal(untitled.titles, "not come: an item's title wasn't held in time");
  assert.equal(whole.looks.first, 2, "items held whole without a title don't hold the turn: looked at once, then compared");
  const stubbed = rig({ stubs: true });
  assert.equal((await stubbed.probe.run({ ids: true })).titles, "not come: an item's title wasn't held in time", "waited for, then said");
  assert.ok(stubbed.looks.first > 2, "an item still a stub is waited for: looked at again");
  const refused = await rig({ official: async () => ({ error: "The official queue refused: NetworkError" }) }).probe.run({ ids: true });
  assert.deepEqual([refused.error, refused.ids], ["The official queue refused: NetworkError", undefined]);
  const lost = await rig({ noCurrent: true }).probe.run({ ids: true });
  assert.match(lost.error, /Where the tracks to come start couldn't be told/);
  const thrown = await rig({ official: async () => { throw new Error("socket closed"); } }).probe.run({ ids: true });
  assert.equal(thrown.error, "socket closed");
  const big = await rig({ size: MAX_QUEUE + 1 }).probe.run({ ids: true });
  assert.match(big.error, /more than 4000/);
  assert.equal(big.zone && big.zone.official, "Lounge", "the zone is named also when its queue isn't read (the review)");
  const r = rig();
  await r.probe.run({ ids: true, remove: true });
  assert.ok(!r.sent.length, "remove is never sent by the ids trial");
});

test("the two methods are on the allowlist, as the catalogue spells them", () => {
  assert.ok(ALLOWED.has(SIG.queueMoveItems) && ALLOWED.has(SIG.queueRemoveItems));
  assert.equal(SIG.queueMoveItems, "Sooloos.Broker.Api.Queue::MoveItems(System.Collections.Generic.IEnumerable<Sooloos.Broker.Api.TransportItem>, Sooloos.Broker.Api.InsertionPoint, Sooloos.Broker.Api.TransportItem, Base.ResultCallback)");
  assert.equal(SIG.queueRemoveItems, "Sooloos.Broker.Api.Queue::RemoveItems(System.Collections.Generic.IEnumerable<Sooloos.Broker.Api.TransportItem>)");
});

test("the route: says what a run does without run=1; passes zone and remove=1 only as given; a refusal's status", async () => {
  const routes = {};
  const app = { get: (p, h) => { routes[p] = h; } };
  const calls = [];
  const call = async (query, probe) => {
    mountQueueEditProbe(app, probe);
    const res = { code: 200, body: null, set() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes["/api/debug/roon-queue-edit"]({ query }, res);
    return res;
  };
  const probe = { run: async (x) => { calls.push(x); return { move: "moved as asked" }; } };
  const idle = await call({}, probe);
  assert.equal(idle.body.ran, false);
  assert.equal(calls.length, 0, "nothing run without run=1");
  await call({ run: "1", zone: "abc", remove: "0" }, probe);
  await call({ run: "1", remove: "1" }, probe);
  await call({ run: "1", zone: "x".repeat(201), remove: "true" }, probe);
  await call({ run: "1", ids: "1", remove: "1", zone: "abc" }, probe);
  assert.deepEqual(calls, [{ zoneId: "abc", remove: false }, { zoneId: null, remove: true }, { zoneId: null, remove: false },
    { zoneId: "abc", ids: true }], "ids=1 runs the read-only trial, never remove");
  assert.match(idle.body.how, /&ids=1 instead: nothing is written/);
  assert.equal((await call({ run: "1" }, null)).code, 503);
  const refused = await call({ run: "1" }, { run: async () => ({ error: "Native mode is off.", status: 409 }) });
  assert.deepEqual([refused.code, refused.body], [409, { error: "Native mode is off." }]);
  assert.equal((await call({ run: "1" }, { run: async () => { throw new Error("boom"); } })).code, 500);
});
