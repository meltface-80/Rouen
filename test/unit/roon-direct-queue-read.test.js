"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t8 (dev/design/native-remote.md §19.7): the queue read and played from here through the server itself —
// lib/roon-direct/queue-rows.js says an item as the official API's MakeQueueItem does, queue-read.js reads the zone's
// queue from the one playing and sends PlayFromHere(long), and lib/queue-peek.js gives the waveform and the zone dump
// the next items, the official API's when the server's can't be had. The objects are built here (a fake graph): not
// evidence of what a server sends.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { queueItemOf } = require("../../lib/roon-direct/queue-rows");
const { createQueueRead } = require("../../lib/roon-direct/queue-read");
const { nowPlayingOf } = require("../../lib/roon-direct/zone-feed");
const { SIG } = require("../../lib/roon-direct/methods");
const { BinaryReader } = require("../../lib/roon-direct/wire");
const { createQueuePeek } = require("../../lib/queue-peek");

const API = "Sooloos.Broker.Api.";

/** A graph as the native connection's: objects by oid, their members by full name. */
function fakeGraph() {
  const objects = new Map();
  return {
    get: (oid) => objects.get(String(oid)),
    ofType: (t) => [...objects.values()].filter((o) => o.typeName.endsWith("." + t)),
    put(oid, type, members, loaded = true) {
      const fields = {};
      for (const [k, v] of Object.entries(members)) fields[`x ${API}${type}::${k}`] = v;
      objects.set(String(oid), { oid: BigInt(oid), typeName: API + type, fields, loaded });
    },
  };
}
const ref = (n) => ({ $ref: BigInt(n) });
const credit = (type, performer) => ({ $type: API + "Credit", [`x ${API}Credit::Type`]: type, [`x ${API}Credit::Performer`]: ref(performer) });
const ZID = "16aa01";

/**
 * A zone, Stereo Fives, whose queue (oid 60) holds items 30.. : 30 a song by Joe Bonamassa (playing), 33 a work of two
 * movements on a Classical album, 36 a song.
 */
function server(o = {}) {
  const g = fakeGraph();
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "Stereo Fives", NowPlaying: ref(30), Queue: ref(60) });
  g.put(30, "TransportItem", { TransportItemId: 216, Tracks: [ref(31)] });
  g.put(31, "TransportTrack", { Track: ref(32) });
  g.put(32, "TrackLite", { Title: "Sloe Gin", LengthSeconds: 487, Album: ref(40),
    Credits: o.credits || [credit(3, 50), credit(4, 51), credit(1, 52), credit(3, 50)] });
  g.put(40, "AlbumLite", { Title: "Sloe Gin", Image: ref(45), Genres: ["Blues"] });
  g.put(45, "Image", { Url: "broker:///image/tzqgaaaa.__ROON_IMAGE_SIZE__.jpg" });
  g.put(50, "PerformerLite", { Name: "Joe Bonamassa" });
  g.put(51, "PerformerLite", { Name: "Kevin Shirley" });
  g.put(52, "PerformerLite", { Name: "Tim Curry" });
  // A work: two tracks, its title the Work's; the composer named, as the album is Classical.
  g.put(33, "TransportItem", { TransportItemId: 217, Tracks: [ref(34), ref(35)] });
  g.put(34, "TransportTrack", { Track: ref(70) });
  g.put(35, "TransportTrack", { Track: ref(71) });
  g.put(70, "TrackLite", { Title: "I. Allegro", LengthSeconds: 300, Album: ref(41), Performance: ref(80), Credits: [credit(2, 53), credit(1, 54), credit(5, 55)] });
  g.put(71, "TrackLite", { Title: "II. Adagio", LengthSeconds: 420, Album: ref(41), Performance: ref(80), Credits: [] });
  if (!o.noWork) g.put(80, "PerformanceLite", { Work: ref(81) });
  g.put(81, "WorkLite", { Title: "Symphony No. 5" });
  g.put(41, "AlbumLite", { Title: "Beethoven: Symphonies", Genres: ["Classical"] });
  g.put(53, "PerformerLite", { Name: "Carlos Kleiber" });
  g.put(54, "PerformerLite", { Name: "Ludwig van Beethoven" });
  g.put(55, "PerformerLite", { Name: "Wiener Philharmoniker" });
  g.put(36, "TransportItem", { TransportItemId: 287, Tracks: [ref(37)] });
  g.put(37, "TransportTrack", { Track: ref(38) });
  g.put(38, "TrackLite", { Title: "Nine Acre Court", LengthSeconds: 200, Album: ref(40), Credits: [credit(3, 50)] });
  g.put(60, "Queue", { Count: o.count ?? 3 });
  return g;
}

test("THE item: as MakeQueueItem says it, and as the zone's now playing says the same item", () => {
  const g = server();
  const a = queueItemOf(g, "30");
  assert.equal(a.whole, true);
  assert.deepEqual(a.item, { queue_item_id: 216, length: 487, image_key: a.item.image_key,
    one_line: { line1: "Sloe Gin - Joe Bonamassa" }, two_line: { line1: "Sloe Gin", line2: "Joe Bonamassa" },
    three_line: { line1: "Sloe Gin", line2: "Joe Bonamassa", line3: "Sloe Gin" } });
  // The same objects said by the zone feed (§18.3), one source for both: the lines and the cover agree.
  const np = nowPlayingOf(g, g.get(10));
  assert.equal(np.whole, true);
  assert.deepEqual(a.item.three_line, np.np.three_line);
  assert.equal(a.item.image_key, np.np.image_key);
  assert.ok(a.item.image_key, "the album's image said");
});

test("a work: its Work's title, its tracks' lengths summed, the composer named on a Classical album", () => {
  const a = queueItemOf(server(), "33");
  assert.equal(a.whole, true);
  assert.equal(a.item.queue_item_id, 217);
  assert.equal(a.item.length, 720);
  assert.deepEqual(a.item.three_line, { line1: "Symphony No. 5", line2: "Carlos Kleiber / Wiener Philharmoniker / Ludwig van Beethoven", line3: "Beethoven: Symphonies" });
  assert.equal(a.item.image_key, undefined, "no image: none said");
});

test("not whole, never guessed: an item, a track, a work or a performer named and never pushed", () => {
  assert.deepEqual(queueItemOf(server(), "99"), { whole: false, why: "an item named, never pushed", final: false });
  const g = server({ noWork: true });
  assert.deepEqual(queueItemOf(g, "33"), { whole: false, why: "a work named, never pushed", final: false });
  const p = server({ credits: [credit(3, 59)] });
  assert.deepEqual(queueItemOf(p, "30"), { whole: false, why: "a performer a track credits named, never pushed", final: false });
  const t = server();
  t.put(71, "TrackLite", {}, false);
  assert.deepEqual(queueItemOf(t, "33"), { whole: false, why: "an item's track named, never pushed", final: false });
});

test("can't be whole, so not waited for: sent without its id, its tracks, a work's Performance, or by reference", () => {
  assert.deepEqual(queueItemOf(server(), null), { whole: false, why: "an item not sent by reference", final: true });
  const g = server();
  g.put(30, "TransportItem", { Tracks: [ref(31)] });
  assert.deepEqual(queueItemOf(g, "30"), { whole: false, why: "an item came without its TransportItemId", final: true });
  g.put(36, "TransportItem", { TransportItemId: 287, Tracks: [] });
  assert.deepEqual(queueItemOf(g, "36"), { whole: false, why: "an item came without tracks", final: true });
  g.put(70, "TrackLite", { Title: "I. Allegro", Album: ref(41), Credits: [] });
  assert.deepEqual(queueItemOf(g, "33"), { whole: false, why: "a work came without its title", final: true });
});

/** The queue read with the fake graph, a GetItems stand-in, and what was sent. */
function reader(o = {}) {
  const graph = o.graph || server(o);
  const sent = [];
  const session = { graph, g: { callNoReply: (oid, sig, args) => { sent.push({ oid, sig, args }); return o.sendFails ? false : true; } } };
  const q = createQueueRead({
    link: { session: () => (o.noSession ? null : session) }, inTurn: (fn) => fn(), on: () => o.off !== true, log: () => {},
    zones: () => [{ zone_id: ZID, display_name: "Stereo Fives", outputs: [{ output_id: "out1" }] }],
    read: async () => (o.readError ? { error: o.readError } : { count: 3, current: null, remaining: null, oids: o.oids || ["30", "33", "36"] }),
    itemMs: 60,
  });
  return { q, sent, graph };
}

test("the read: from the one playing, as many as asked, by the zone's id or one of its outputs'", async () => {
  const { q } = reader();
  const all = await q.items(ZID, 100);
  assert.deepEqual(all.items.map((x) => x.queue_item_id), [216, 217, 287]);
  assert.deepEqual((await q.items("out1", 2)).items.map((x) => x.queue_item_id), [216, 217]);
  // What plays is the second item: the first, already played, isn't to come.
  const later = reader({ oids: ["36", "30", "33"] });
  assert.deepEqual((await later.q.items(ZID, 100)).items.map((x) => x.queue_item_id), [216, 217]);
});

test("nothing playing: nothing to come, as the official API's Skip(CurrentItemIndex ?? Count)", async () => {
  const g = server();
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "Stereo Fives", Queue: ref(60) });
  assert.deepEqual(await reader({ graph: g }).q.items(ZID, 100), { items: [] });
});

test("the official way, with why: off, not connected, no zone, too long, refused, an item not come in time", async () => {
  assert.deepEqual(await reader({ off: true }).q.items(ZID, 100), { fallback: "native mode is off" });
  assert.deepEqual(await reader({ noSession: true }).q.items(ZID, 100), { fallback: "native mode isn't connected" });
  assert.deepEqual(await reader().q.items("nope", 100), { fallback: "no zone of that id" });
  assert.match((await reader({ count: 4001 }).q.items(ZID, 100)).fallback, /holds 4001 items with its history, more than 4000/);
  assert.deepEqual(await reader({ readError: "Your server refused GetItems (\"X\")." }).q.items(ZID, 100), { fallback: "Your server refused GetItems (\"X\")." });
  const slow = reader({ noWork: true });
  assert.deepEqual(await slow.q.items(ZID, 100), { fallback: "the queue's items weren't all come in time: a work named, never pushed" });
  // Only the items to be shown are waited for: the work is past the two asked.
  assert.equal((await reader({ noWork: true, oids: ["30", "36", "33"] }).q.items(ZID, 2)).items.length, 2);
});

test("2.1.2-t6: the owner's queue, 1,204 items with its history, is read through your server; up to 4,000 is", async () => {
  // The owner, 2026-12-16: the Queue tab answered HTTP 503 without the extension. Their log: "[queue] the official way:
  // This zone's queue holds 1204 items with its history, more than 1000." The official way needs the extension.
  assert.deepEqual((await reader({ count: 1204 }).q.items(ZID, 100)).items.map((x) => x.queue_item_id), [216, 217, 287]);
  assert.deepEqual((await reader({ count: 4000 }).q.items(ZID, 100)).items.map((x) => x.queue_item_id), [216, 217, 287]);
});

test("one that can't be whole sends the read the official way at once, not after the wait", async () => {
  const g = server();
  g.put(36, "TransportItem", { TransportItemId: 287, Tracks: [] });
  const slowRead = createQueueRead({ link: { session: () => ({ graph: g, g: {} }) }, inTurn: (fn) => fn(), on: () => true,
    zones: () => [{ zone_id: ZID }], read: async () => ({ count: 3, current: null, remaining: null, oids: ["30", "33", "36"] }), itemMs: 5000 });
  const t0 = Date.now();
  assert.deepEqual(await slowRead.items(ZID, 100), { fallback: "the queue's items can't all be said: an item came without tracks" });
  assert.ok(Date.now() - t0 < 1000, "not waited out");
});

test("where it starts is never Count less TrackCountRemaining: tracks against items", async () => {
  const g = server();
  // NowPlaying not in the read, no CurrentItemIndex: only TrackCountRemaining would place it, and it isn't believed.
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "Stereo Fives", NowPlaying: ref(99), Queue: ref(60) });
  const q = createQueueRead({ link: { session: () => ({ graph: g, g: {} }) }, inTurn: (fn) => fn(), on: () => true,
    zones: () => [{ zone_id: ZID }], read: async () => ({ count: 3, current: null, remaining: 2, oids: ["30", "33", "36"] }), itemMs: 60 });
  assert.deepEqual(await q.items(ZID, 100), { items: [] });
  // CurrentItemIndex places it.
  const c = createQueueRead({ link: { session: () => ({ graph: g, g: {} }) }, inTurn: (fn) => fn(), on: () => true,
    zones: () => [{ zone_id: ZID }], read: async () => ({ count: 3, current: 1, remaining: 2, oids: ["30", "33", "36"] }), itemMs: 60 });
  assert.deepEqual((await c.items(ZID, 100)).items.map((x) => x.queue_item_id), [217, 287]);
});

test("an item pushed while it is waited for is said", async () => {
  const r = reader({ noWork: true });
  setTimeout(() => r.graph.put(80, "PerformanceLite", { Work: ref(81) }), 10);
  assert.deepEqual((await r.q.items(ZID, 100)).items.map((x) => x.three_line.line1), ["Sloe Gin", "Symphony No. 5", "Nine Acre Court"]);
});

test("play from here: PlayFromHere(long) on the zone's Queue, the item's id as a flex long, nothing else sent", async () => {
  const r = reader();
  assert.deepEqual(await r.q.playFromHere(ZID, 216), { ok: true });
  assert.deepEqual(await r.q.playFromHere("out1", "0"), { ok: true });
  assert.equal(r.sent.length, 2);
  assert.equal(r.sent[0].oid, 60n);
  assert.equal(r.sent[0].sig, SIG.queuePlayFromHere);
  assert.equal(SIG.queuePlayFromHere, "Sooloos.Broker.Api.Queue::PlayFromHere(long)");
  assert.deepEqual([...r.sent[0].args], [0x81, 0x58], "216 as WriteFlexLong writes it");
  assert.deepEqual([...r.sent[1].args], [0]);
  // A long, not an int: an id past 32 bits read back whole.
  assert.deepEqual(await r.q.playFromHere(ZID, 2 ** 40 + 5), { ok: true });
  assert.equal(new BinaryReader(r.sent[2].args).long(), 2n ** 40n + 5n);
});

test("play from here the official way, with why: off, no zone, a queue not by reference, not sent, not an id", async () => {
  assert.deepEqual(await reader({ off: true }).q.playFromHere(ZID, 1), { fallback: "native mode is off" });
  assert.deepEqual(await reader().q.playFromHere("nope", 1), { fallback: "no zone of that id" });
  const g = server();
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "Stereo Fives" });
  assert.deepEqual(await reader({ graph: g }).q.playFromHere(ZID, 1), { fallback: "the zone's queue wasn't sent by reference" });
  assert.deepEqual(await reader({ sendFails: true }).q.playFromHere(ZID, 1), { fallback: "the connection closed before PlayFromHere could be sent" });
  const bad = reader();
  for (const id of ["x", -1, "", " ", true, [], "1.5", 1.5]) assert.deepEqual(await bad.q.playFromHere(ZID, id), { fallback: "not a queue item's id" }, JSON.stringify(id));
  assert.equal(bad.sent.length, 0);
  // Not limited to a queue Rouen may read whole: it reads nothing.
  assert.deepEqual(await reader({ count: 8000 }).q.playFromHere(ZID, 1), { ok: true });
});

test("the peek: your server's items first; the official API's otherwise, the reason said when it changes", async () => {
  const logged = [];
  let native = { items: async (zone, count) => ({ items: [{ queue_item_id: 1, count }] }) };
  let subscribed = 0;
  const core = { services: { RoonApiTransport: { subscribe_queue: (zone, count, cb) => {
    subscribed++;
    cb("Subscribed", { items: [{ queue_item_id: 9 }] });
    return { unsubscribe() { subscribed += 100; } };
  } } } };
  const { peekQueueRaw } = createQueuePeek({ core: () => core, native: () => native, log: (l) => logged.push(l), ms: 50 });
  assert.deepEqual(await peekQueueRaw("z", 2), [{ queue_item_id: 1, count: 2 }]);
  assert.equal(subscribed, 0);
  native = { items: async () => ({ fallback: "native mode is off" }) };
  assert.deepEqual(await peekQueueRaw("z", 2), [{ queue_item_id: 9 }]);
  assert.deepEqual(await peekQueueRaw("z", 2), [{ queue_item_id: 9 }]);
  assert.equal(subscribed, 202, "answered inside subscribe_queue, and still let go");
  assert.deepEqual(logged, ["[queue peek] the official way: native mode is off"]);
  // Each zone's reason its own: another zone's doesn't make the first said again.
  native = { items: async (zone) => ({ fallback: zone === "z" ? "native mode is off" : "no zone of that id" }) };
  await peekQueueRaw("y", 2);
  await peekQueueRaw("z", 2);
  await peekQueueRaw("y", 2);
  assert.deepEqual(logged, ["[queue peek] the official way: native mode is off", "[queue peek] the official way: no zone of that id"]);
  assert.deepEqual(await peekQueueRaw("", 2), []);
  native = null;
  const none = createQueuePeek({ core: () => null, native: () => null, log: () => {} });
  assert.deepEqual(await none.peekQueueRaw("z", 2), []);
});
