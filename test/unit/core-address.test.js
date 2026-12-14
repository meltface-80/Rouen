"use strict";
// ROON_CORE_IP / ROON_CORE_PORT, moved out of index.js unchanged (lib/core-address.js, 2.0.10-t22).
const test = require("node:test");
const assert = require("node:assert/strict");
const { coreAddress } = require("../../lib/core-address");

test("ROON_CORE_IP in the shapes people paste: a bare host, its port the embedded one, else ROON_CORE_PORT's, else 9330", () => {
  const warned = [];
  const of = (env) => coreAddress(env, (l) => warned.push(l));
  assert.deepEqual(of({}), { host: "", port: 9330 });
  assert.deepEqual(of({ ROON_CORE_IP: " http://192.168.1.5/ " }), { host: "192.168.1.5", port: 9330 });
  assert.deepEqual(of({ ROON_CORE_IP: "192.168.1.5:9100" }), { host: "192.168.1.5", port: 9100 });
  assert.deepEqual(of({ ROON_CORE_IP: "192.168.1.5:9100", ROON_CORE_PORT: "9200" }), { host: "192.168.1.5", port: 9200 }, "the env's wins");
  assert.deepEqual(of({ ROON_CORE_IP: "192.168.1.5:99999" }), { host: "192.168.1.5", port: 9330 }, "out of range: the default");
  assert.deepEqual(of({ ROON_CORE_IP: "fe80::1" }), { host: "fe80::1", port: 9330 }, "IPv6 untouched");
  assert.equal(warned.length, 0);
  assert.deepEqual(of({ ROON_CORE_IP: "core:9100", ROON_CORE_PORT: "nope" }), { host: "core", port: 9100 });
  assert.deepEqual(warned, ['[roon] ROON_CORE_PORT="nope" is not a valid port — ignoring it']);
});
