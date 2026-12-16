"use strict";
/*
 * GET /api/queue, moved out of index.js unchanged in 2.0.6-t2 (lib/routes/queue.js): not paired, 503; no zone, 400;
 * the queue's first payload as rows (three_line first) beside what the zone already played; the subscription let go once
 * answered; an error name, 502. And from 2.0.10-t8 (native-remote.md §19.7), through your server first, the official
 * way when that can't be had.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountQueue } = require("../../lib/routes/queue");
const { indexSource } = require("../lib/extract");

/** The route, and a call of it. */
function route(core) {
  let handler = null;
  mountQueue({ get: (p, h) => { assert.equal(p, "/api/queue"); handler = h; } }, { core: () => core, history: (z) => [{ zone: z, title: "Earlier" }] });
  return (query) => new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); } };
    handler({ query }, res);
  });
}

test("not paired, or no zone: said", async () => {
  // With no native read to say why, the 503 is as it was (2.1.2-t6 adds why only when there is one).
  assert.deepEqual(await route(null)({ zone: "z" }), { status: 503, body: { error: "Not paired with Roon Core" } });
  assert.equal((await route({})({})).status, 400);
});

test("the queue as rows beside what was played, and the subscription let go", async () => {
  let unsubscribed = 0;
  const core = { services: { RoonApiTransport: { subscribe_queue: (zone, count, cb) => {
    assert.equal(count, 100);
    setTimeout(() => cb("Subscribed", { items: [{ queue_item_id: 7, three_line: { line1: "Big Big Train", line2: "The Artist" }, one_line: { line1: "Big Big Train - The Artist" }, image_key: "k", length: 300 }] }), 5);
    return { unsubscribe: () => { unsubscribed++; } };
  } } } };
  const r = await route(core)({ zone: "z1" });
  assert.deepEqual(r.body, { items: [{ queue_item_id: 7, title: "Big Big Train", subtitle: "The Artist", image_key: "k", length: 300 }], history: [{ zone: "z1", title: "Earlier" }] });
  assert.equal(unsubscribed, 1);
  const bad = { services: { RoonApiTransport: { subscribe_queue: (z, c, cb) => { setTimeout(() => cb("NetworkError"), 5); return { unsubscribe() {} }; } } } };
  const e = await route(bad)({ zone: "z1" });
  assert.equal(e.status, 502);
  assert.match(e.body.error, /NetworkError/);
});

test("index.js mounts it with its Core, the native read and what each zone played, capped at 50", () => {
  assert.match(indexSource(), /\nmountQueue\(app, \{ core: \(\) => core, native: \(\) => roonDirect\.queueRead, history: \(zoneId\) => recentHistory\(zoneHistory\.get\(zoneId\), 50\) \}\);\n/);
});

/** The route with a native read, and what it logged. */
function nativeRoute(core, items) {
  let handler = null;
  const logged = [];
  const asked = [];
  mountQueue({ get: (p, h) => { handler = h; } }, { core: () => core, history: () => [], log: (l) => logged.push(l),
    native: () => ({ items: (zone, count) => { asked.push([zone, count]); return items(zone, count); } }) });
  const call = (query) => new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); } };
    handler({ query }, res);
  });
  return { call, logged, asked };
}

test("through your server first (2.0.10-t8): its items as rows, no Core needed, 100 asked", async () => {
  const r = nativeRoute(null, async () => ({ items: [{ queue_item_id: 216, length: 245, image_key: "img",
    one_line: { line1: "Counterpart - Big Big Train" }, three_line: { line1: "Counterpart", line2: "Big Big Train", line3: "Album" } }] }));
  const a = await r.call({ zone: "z1" });
  assert.equal(a.status, 200);
  assert.deepEqual(a.body, { items: [{ queue_item_id: 216, title: "Counterpart", subtitle: "Big Big Train", image_key: "img", length: 245 }], history: [] });
  assert.deepEqual(r.asked, [["z1", 100]]);
  assert.deepEqual(r.logged, []);
});

test("the official way when your server's can't be had, the reason said once until it changes", async () => {
  let n = 0;
  const core = { services: { RoonApiTransport: { subscribe_queue: (zone, count, cb) => {
    n++;
    setTimeout(() => cb("Subscribed", { items: [{ queue_item_id: 1, three_line: { line1: "Official" } }] }), 1);
    return { unsubscribe() {} };
  } } } };
  let why = "a queue too long";
  const r = nativeRoute(core, async () => ({ fallback: why }));
  assert.equal((await r.call({ zone: "z1" })).body.items[0].title, "Official");
  assert.equal((await r.call({ zone: "z1" })).body.items[0].title, "Official");
  why = "native mode is off";
  await r.call({ zone: "z1" });
  assert.equal(n, 3);
  assert.deepEqual(r.logged, ["[queue] the official way: a queue too long", "[queue] the official way: native mode is off"]);
  // A read that throws is the official way too.
  const t = nativeRoute(core, async () => { throw new Error("boom"); });
  assert.equal((await t.call({ zone: "z1" })).body.items[0].title, "Official");
  assert.deepEqual(t.logged, ["[queue] the official way: boom"]);
  // The answer failing to be made is said, never left hanging.
  let handler = null;
  mountQueue({ get: (p, h) => { handler = h; } }, { core: () => null, history: () => { throw new Error("bad history"); }, log: () => {},
    native: () => ({ items: async () => ({ items: [] }) }) });
  const failed = await new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); } };
    handler({ query: { zone: "z1" } }, res);
  });
  assert.deepEqual(failed, { status: 500, body: { error: "bad history" } });
  // Not paired and the native read not had: 503, saying why your server's way couldn't (2.1.2-t6), not only "Not
  // paired with Roon Core": the owner saw only that, and the reason was in the log alone.
  const long = await nativeRoute(null, async () => ({ fallback: "This zone's queue holds 5000 items with its history, more than 4000." })).call({ zone: "z1" });
  assert.deepEqual(long, { status: 503, body: { error: "Not paired with Roon Core, and your server's own way couldn't read this queue: This zone's queue holds 5000 items with its history, more than 4000." } });
  const threw = await nativeRoute(null, async () => { throw new Error("the connection closed"); }).call({ zone: "z1" });
  assert.deepEqual(threw, { status: 503, body: { error: "Not paired with Roon Core, and your server's own way couldn't read this queue: the connection closed" } });
});
