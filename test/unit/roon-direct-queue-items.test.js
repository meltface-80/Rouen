"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t13 (lib/roon-direct/queue-items.js, official-queue.js; dev/design/queue-select.md §2.2): a queue's items as the
// server holds them (TransportItemId, the first track's title), laid beside the official API's rows; and the official
// queue read once and let go. The graph and the Core here are stand-ins shaped as §16.5 of native-remote.md recorded
// them; they are not evidence of what Roon sends — the owner's run is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { itemOf, compare, WINDOW } = require("../../lib/roon-direct/queue-items");
const { readOfficialQueue } = require("../../lib/roon-direct/official-queue");

const T = "Sooloos.Broker.Api.";
/** A graph of items 500.., each with a DataList of one TransportTrack naming a TrackLite. */
function graphOf(items) {
  const objs = new Map();
  const put = (oid, fields, loaded = true) => objs.set(String(oid), { oid: BigInt(oid), loaded, fields });
  items.forEach((it, i) => {
    const base = 1000 + i * 10;
    if (it.stub) { put(it.oid, {}, false); return; }
    put(base + 3, it.title === undefined ? {} : { [`string ${T}TrackLite::Title`]: it.title }, it.trackLoaded !== false);
    put(base + 2, { [`${T}TrackLite ${T}TransportTrack::Track`]: { $ref: BigInt(base + 3) } });
    put(base + 1, { $items: [{ $ref: BigInt(base + 2) }] });
    put(it.oid, { ...(it.id === undefined ? {} : { [`long ${T}TransportItem::TransportItemId`]: it.id }),
      [`${T}DataList ${T}TransportItem::Tracks`]: it.inline ? [{ [`${T}TrackLite ${T}TransportTrack::Track`]: { $ref: BigInt(base + 3) } }] : { $ref: BigInt(base + 1) } });
  });
  return { get: (oid) => objs.get(String(oid)) };
}

test("THE read: an item's TransportItemId and its first track's title, four steps down", () => {
  const g = graphOf([{ oid: 500, id: 39334212, title: "So What" }, { oid: 501, id: 7n, title: "Blue in Green", inline: true }]);
  assert.deepEqual(itemOf(g, "500"), { oid: "500", itemId: 39334212, title: "So What", waiting: false });
  assert.deepEqual(itemOf(g, "501"), { oid: "501", itemId: 7, title: "Blue in Green", waiting: false }, "a bigint id, and tracks held inline");
});

test("what isn't held is null, never guessed: a stub, no id, a title not come, no item", () => {
  const g = graphOf([{ oid: 500, stub: true }, { oid: 501, title: "x" }, { oid: 502, id: 3, title: "y", trackLoaded: false }, { oid: 503, id: 4 }]);
  assert.deepEqual(itemOf(g, "500"), { oid: "500", itemId: null, title: null, waiting: true }, "a stub item: its push may come");
  assert.deepEqual(itemOf(g, "501"), { oid: "501", itemId: null, title: "x", waiting: false });
  assert.deepEqual(itemOf(g, "502"), { oid: "502", itemId: 3, title: null, waiting: true }, "the track still a stub: waited for");
  assert.deepEqual(itemOf(g, "503"), { oid: "503", itemId: 4, title: null, waiting: false }, "held whole without a title: not waited for");
  assert.deepEqual(itemOf(g, null), { oid: null, itemId: null, title: null, waiting: false });
  assert.deepEqual(itemOf(g, "999"), { oid: "999", itemId: null, title: null, waiting: true });
});

test("side by side: the same ids and titles; different; not held; not come; nothing to compare", () => {
  const off = [{ queue_item_id: 11, title: "So What" }, { queue_item_id: 12, title: "Freddie Freeloader" }];
  const same = compare(off, [{ oid: "1", itemId: 11, title: "so what" }, { oid: "2", itemId: 12, title: "Freddie  Freeloader" }]);
  assert.equal(same.ids, "the same: TransportItemId is the official queue_item_id");
  assert.equal(same.titles, "the same", "compared as the playlist's titles are: case and spacing aside");
  assert.deepEqual(same.rows[0], { place: 0, official: { id: 11, title: "So What" }, native: { item: "1", id: 11, title: "so what" }, sameId: true, sameTitle: true });
  const diff = compare(off, [{ oid: "1", itemId: 900, title: "So What" }, { oid: "2", itemId: 901, title: "Blue in Green" }]);
  assert.deepEqual([diff.ids, diff.titles], ["different", "different"]);
  const missing = compare(off, [{ oid: "1", itemId: null, title: null }, { oid: "2", itemId: 12, title: "Freddie Freeloader" }]);
  assert.deepEqual([missing.ids, missing.titles], ["not held: an item came without its TransportItemId", "not come: an item's title wasn't held in time"]);
  assert.deepEqual([compare([], []).ids, compare([], []).titles], ["nothing to compare", "nothing to compare"]);
  const mixed = compare(off, [{ oid: "1", itemId: null, title: null }, { oid: "2", itemId: 901, title: "Blue in Green" }]);
  assert.deepEqual([mixed.ids, mixed.titles], ["different", "different"], "a held pair that disagrees outweighs one not held");
  const blank = compare([{ queue_item_id: 11, title: "" }, off[1]], [{ oid: "1", itemId: 11, title: "So What" }, { oid: "2", itemId: 12, title: "Freddie Freeloader" }]);
  assert.equal(blank.titles, "the same", "an empty official title is left out of the titles' verdict");
  const long = Array.from({ length: 30 }, (_, i) => ({ queue_item_id: i, title: "t" + i }));
  assert.equal(compare(long, []).rows.length, WINDOW, "at most the window, one side short shown as null");
  assert.equal(compare(long, []).rows[0].native, null);
});

/** A Core whose subscribe_queue answers as told. */
function coreOf(answer) {
  const asked = { unsubscribed: 0, subscribed: [] };
  const sub = { unsubscribe: () => { asked.unsubscribed++; } };
  const core = { services: { RoonApiTransport: { subscribe_queue: (zone, n, cb) => {
    asked.subscribed.push([zone, n]);
    if (answer === "throw") throw new Error("socket closed");
    if (answer === "sync") cb("Subscribed", { items: [{ queue_item_id: 5, one_line: { line1: "Only one line" } }] });
    else if (answer !== "silent") setImmediate(() => { cb(answer.response, answer.msg); cb("Changed", {}); });
    return sub;
  } } } };
  return { core, asked };
}

test("the official queue: read once, the one playing first, and the subscription let go", async () => {
  const c = coreOf({ response: "Subscribed", msg: { items: [{ queue_item_id: 11, three_line: { line1: "So What" }, one_line: { line1: "So What - Miles Davis" } }] } });
  assert.deepEqual(await readOfficialQueue(c.core, "z1"), { items: [{ queue_item_id: 11, title: "So What" }] });
  assert.deepEqual(c.asked.subscribed, [["z1", 100]]);
  assert.equal(c.asked.unsubscribed, 1, "not left subscribed for the Core to keep pushing to");
  const sync = coreOf("sync");
  assert.deepEqual(await readOfficialQueue(sync.core, "z1"), { items: [{ queue_item_id: 5, title: "Only one line" }] });
  assert.equal(sync.asked.unsubscribed, 1, "an answer inside subscribe_queue itself is let go too");
});

test("the official queue: refused, thrown, silent past its time, no Core: each said, and let go", async () => {
  const bad = coreOf({ response: "NetworkError" });
  assert.deepEqual(await readOfficialQueue(bad.core, "z1"), { error: "The official queue refused: NetworkError" });
  assert.equal(bad.asked.unsubscribed, 1);
  assert.match((await readOfficialQueue(coreOf("throw").core, "z1")).error, /couldn't be asked: socket closed/);
  const silent = coreOf("silent");
  assert.deepEqual(await readOfficialQueue(silent.core, "z1", 20), { error: "The official queue didn't answer within 0.02 s." });
  assert.equal(silent.asked.unsubscribed, 1);
  assert.deepEqual(await readOfficialQueue(null, "z1"), { error: "Not paired with Roon Core." });
});
