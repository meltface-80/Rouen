"use strict";
// 2.0.9-t12: POST /api/group-outputs (lib/routes/group-outputs.js), moved out of index.js unchanged. On fakes.

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountGroupOutputs } = require("../../lib/routes/group-outputs");
const { createDevicesFirst } = require("../../lib/routes/devices-first");

function world({ core = true, fail = null } = {}) {
  const routes = {}, asked = [];
  const fakeCore = { services: { RoonApiTransport: { group_outputs: (ids, cb) => { asked.push(ids); cb(fail); } } } };
  mountGroupOutputs({ post: (p, h) => { routes[p] = h; } }, {
    core: () => (core ? fakeCore : null),
    outputs: () => ({ o1: { display_name: "Lounge" }, o2: { display_name: "Kitchen" } }),
    // Native mode off: the official API's (devices-first.js, native-remote.md §19.8).
    transport: createDevicesFirst({ official: () => (core ? fakeCore.services.RoonApiTransport : null), native: () => null, log: () => {} }),
  });
  const call = (body) => new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
    routes["/api/group-outputs"]({ body }, res);
  });
  return { call, asked };
}

test("THE one: the outputs are grouped through Roon's group_outputs, in the order sent", async () => {
  const w = world();
  assert.deepEqual(await w.call({ output_ids: ["o2", "o1"] }), { code: 200, body: { ok: true } });
  assert.deepEqual(w.asked, [["o2", "o1"]]);
});

test("no Core: 503; fewer than two, an empty one, or one twice: 400; Roon refusing: 500 with its words", async () => {
  assert.equal((await world({ core: false }).call({ output_ids: ["o1", "o2"] })).code, 503);
  for (const ids of [undefined, ["o1"], ["o1", ""], ["o1", "o1"]]) assert.equal((await world().call({ output_ids: ids })).code, 400, JSON.stringify(ids));
  assert.deepEqual(await world({ fail: "busy" }).call({ output_ids: ["o1", "o2"] }), { code: 500, body: { error: "busy" } });
  assert.deepEqual((await world({ fail: { code: 2 } }).call({ output_ids: ["o1", "o2"] })).body, { error: '{"code":2}' });
});
