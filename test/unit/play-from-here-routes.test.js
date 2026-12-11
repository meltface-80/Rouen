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
