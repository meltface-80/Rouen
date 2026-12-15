"use strict";
// POST /api/play-from-here (lib/routes/play-from-here.js, moved out of index.js unchanged in 2.0.9-t2): Roon's
// play_from_here for the zone and queue item asked for, its refusal said, and the asks it can't send refused.

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountPlayFromHere } = require("../../lib/routes/play-from-here");

function world(core) {
  let handler = null;
  mountPlayFromHere({ post: (p, h) => { assert.equal(p, "/api/play-from-here"); handler = h; } }, { core: () => core });
  return (body) => {
    let status = 200, out = null;
    const res = { status: (s) => { status = s; return res; }, json: (j) => { out = j; return res; } };
    handler({ body }, res);
    return { status, body: out };
  };
}
const transport = (err, asked) => ({ services: { RoonApiTransport: {
  play_from_here: (zone, item, cb) => { asked.push([zone, item]); cb(err); } } } });

test("THE one: Roon is asked to play from that queue item on that zone", () => {
  const asked = [];
  assert.deepEqual(world(transport(false, asked))({ zone_or_output_id: "z1", queue_item_id: 0 }), { status: 200, body: { ok: true } });
  assert.deepEqual(asked, [["z1", 0]], "queue item 0 is an item, not a missing one");
});

test("Roon's refusal is said; an ask missing its zone or item is refused; not paired, 503", () => {
  const asked = [];
  assert.deepEqual(world(transport("Gone", asked))({ zone_or_output_id: "z1", queue_item_id: 7 }), { status: 500, body: { error: "Gone" } });
  assert.equal(world(transport(false, asked))({ queue_item_id: 7 }).status, 400);
  assert.equal(world(transport(false, asked))({ zone_or_output_id: "z1" }).status, 400);
  assert.equal(world(null)({ zone_or_output_id: "z1", queue_item_id: 7 }).status, 503);
  assert.deepEqual(asked, [["z1", 7]]);
});

/** The route with play from here through your server (2.0.10-t8, native-remote.md §19.7), and what it logged. */
function nativeWorld(core, play) {
  let handler = null;
  const logged = [];
  mountPlayFromHere({ post: (p, h) => { handler = h; } }, { core: () => core, log: (l) => logged.push(l), native: () => ({ playFromHere: play }) });
  const call = (body) => new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); return this; } };
    handler({ body }, res);
  });
  return { call, logged };
}

test("through your server first: sent there, the official API not asked, no Core needed", async () => {
  const sent = [];
  const w = nativeWorld(null, async (zone, item) => { sent.push([zone, item]); return { ok: true }; });
  assert.deepEqual(await w.call({ zone_or_output_id: "z1", queue_item_id: 0 }), { status: 200, body: { ok: true, native: true } });
  assert.deepEqual(sent, [["z1", 0]]);
  assert.deepEqual(w.logged, []);
});

test("the official way when your server's can't be sent, with why; a throw too", async () => {
  const asked = [];
  const w = nativeWorld(transport(false, asked), async () => ({ fallback: "native mode is off" }));
  assert.deepEqual(await w.call({ zone_or_output_id: "z1", queue_item_id: 7 }), { status: 200, body: { ok: true } });
  assert.deepEqual(asked, [["z1", 7]]);
  assert.deepEqual(w.logged, ["[play-from-here] the official way: native mode is off"]);
  const t = nativeWorld(transport(false, asked), async () => { throw new Error("boom"); });
  await t.call({ zone_or_output_id: "z1", queue_item_id: 8 });
  assert.deepEqual(asked, [["z1", 7], ["z1", 8]]);
  assert.deepEqual(t.logged, ["[play-from-here] the official way: boom"]);
  // A bad ask is refused before either is asked.
  assert.equal((await nativeWorld(null, async () => { throw new Error("not asked"); }).call({ zone_or_output_id: "z1" })).status, 400);
});
