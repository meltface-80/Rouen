"use strict";
/*
 * A device's power (lib/routes/output-standby.js): POST /api/output/standby, moved out of index.js unchanged in Rouen
 * Lite's L1, and POST /api/output/convenience-switch, moved out in 2.0.10-t9 — not paired, 503; their checks, 400;
 * standby sent; a keyed toggle first, and the keyless fallback when Roon lost the control; the keyed switch, and the
 * keyless one when Roon said it lost the control. Native mode off here: the official API's (devices-first.js).
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { mountOutputStandby } = require("../../lib/routes/output-standby");
const { createDevicesFirst } = require("../../lib/routes/devices-first");
const { indexSource } = require("../lib/extract");

function routes(core, outputs = {}) {
  /** @type {Record<string, Function>} */
  const handlers = {};
  const d = { core: () => core, outputs: () => outputs, modes: ["toggle", "standby"], roonErrorPayload: (e) => ({ error: String(e) }),
    transport: createDevicesFirst({ official: () => (core && core.services ? core.services.RoonApiTransport : null), native: () => null, log: () => {} }),
    shouldRetryKeyless: (name, had) => name === "SourceControlNotFound" && had, controlStatusOf: () => "indeterminate",
    keylessStandbyFallback: () => "wake" };
  mountOutputStandby({ post: (p, h) => { handlers[p] = h; } }, d);
  assert.deepEqual(Object.keys(handlers).sort(), ["/api/output/convenience-switch", "/api/output/standby"]);
  const call = (path) => (body) => new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ status: this.code, body: b }); } };
    handlers[path]({ body }, res);
  });
  return { standby: call("/api/output/standby"), wake: call("/api/output/convenience-switch") };
}
const route = (core, outputs) => routes(core, outputs).standby;

test("its checks, as before", async () => {
  assert.equal((await route(null)({ output_id: "o" })).status, 503);
  const r = route({});
  assert.equal((await r({})).status, 400);
  assert.match((await r({ output_id: "o", mode: "off" })).body.error, /invalid mode, allowed: toggle, standby/);
  assert.match((await r({ output_id: "o" })).body.error, /control_key required/);
  assert.match((await r({ output_id: "o", mode: "standby", control_key: 5 })).body.error, /control_key must be a string/);
});

test("standby sent; a keyed toggle, and the keyless wake when Roon lost the control", async () => {
  const calls = [];
  const t = { standby: (id, o, cb) => { calls.push(["standby", id, o]); cb(); },
    toggle_standby: (id, o, cb) => { calls.push(["toggle", id, o]); cb("SourceControlNotFound"); },
    convenience_switch: (id, o, cb) => { calls.push(["wake", id, o]); cb(); } };
  const r = route({ services: { RoonApiTransport: t } }, { o: { display_name: "DAC" } });
  assert.deepEqual((await r({ output_id: "o", mode: "standby" })).body, { ok: true });
  assert.deepEqual((await r({ output_id: "o", control_key: "k" })).body, { ok: true, form: "keyless-wake" });
  assert.deepEqual(calls, [["standby", "o", {}], ["toggle", "o", { control_key: "k" }], ["wake", "o", {}]]);
});

test("the convenience switch's checks: not paired 503, no output or a key not a string 400", async () => {
  assert.equal((await routes(null).wake({ output_id: "o" })).status, 503);
  const w = routes({}).wake;
  assert.match((await w({})).body.error, /output_id required/);
  assert.match((await w({ output_id: "o", control_key: 5 })).body.error, /control_key must be a string/);
});

test("the convenience switch: keyed first; keyless after Roon's SourceControlNotFound; any other refusal said, not broadened", async () => {
  const calls = [];
  let keyed = "SourceControlNotFound";
  const t = { convenience_switch: (id, o, cb) => { calls.push([id, o]); cb(o.control_key ? keyed : null); } };
  const w = routes({ services: { RoonApiTransport: t } }, { o: { display_name: "DAC", source_controls: [] } }).wake;
  assert.deepEqual((await w({ output_id: "o", control_key: "k" })).body, { ok: true, form: "keyless-fallback" });
  assert.deepEqual(calls, [["o", { control_key: "k" }], ["o", {}]]);
  calls.length = 0;
  assert.deepEqual((await w({ output_id: "o" })).body, { ok: true, form: "keyless" });
  assert.deepEqual(calls, [["o", {}]]);
  calls.length = 0;
  keyed = "NotAllowed";
  assert.deepEqual(await w({ output_id: "o", control_key: "k" }), { status: 500, body: { error: "NotAllowed" } });
  assert.deepEqual(calls, [["o", { control_key: "k" }]], "a refusal other than a lost control is not sent to every control");
  calls.length = 0;
  keyed = null;
  assert.deepEqual((await w({ output_id: "o", control_key: "k" })).body, { ok: true, form: "keyed(k)" });
});

test("index.js mounts it with its Core, outputs, the devices' native-first transport, modes and helpers; its own copy gone", () => {
  const src = indexSource();
  assert.match(src, /\nmountOutputStandby\(app, \{ core: \(\) => core, outputs: \(\) => outputs, transport: devicesFirst, modes: STANDBY_MODES, roonErrorPayload, shouldRetryKeyless,\n {2}controlStatusOf, keylessStandbyFallback \}\);\n/);
  assert.doesNotMatch(src, /app\.post\("\/api\/output\/convenience-switch"/);
});

test("both routes call the transport they're given (the devices' native-first one), never the Core's own", async () => {
  const asked = [];
  const never = { standby: () => assert.fail("the Core's own"), toggle_standby: () => assert.fail("the Core's own"), convenience_switch: () => assert.fail("the Core's own") };
  const handlers = {};
  const transport = { standby: (id, o, cb) => { asked.push("standby"); cb(); }, toggle_standby: (id, o, cb) => { asked.push("toggle"); cb(); },
    convenience_switch: (id, o, cb) => { asked.push("switch"); cb(); } };
  mountOutputStandby({ post: (p, h) => { handlers[p] = h; } }, { core: () => ({ services: { RoonApiTransport: never } }), outputs: () => ({}),
    transport, modes: ["toggle", "standby"], roonErrorPayload: (e) => ({ error: String(e) }), shouldRetryKeyless: () => false,
    controlStatusOf: () => null, keylessStandbyFallback: () => null });
  const call = (p, body) => new Promise((resolve) => { handlers[p]({ body }, { status() { return this; }, json: resolve }); });
  await call("/api/output/standby", { output_id: "o", mode: "standby" });
  await call("/api/output/standby", { output_id: "o", control_key: "k" });
  await call("/api/output/convenience-switch", { output_id: "o" });
  assert.deepEqual(asked, ["standby", "toggle", "switch"]);
});
