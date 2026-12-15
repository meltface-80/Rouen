"use strict";
// ---------------------------------------------------------------------------
// The devices' native-first transport (lib/routes/devices-first.js, 2.0.10-t9, native-remote.md §19.8): the server
// itself first; the official API when native mode can't send it, the server refuses it, or a safe control wasn't
// seen; an error said, never sent again, when it was sent and not known taken. On fakes.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createDevicesFirst } = require("../../lib/routes/devices-first");

function rig(answer, o = {}) {
  const official = [], native = [], logs = [];
  const t = {};
  for (const name of ["group_outputs", "ungroup_outputs", "transfer_zone", "pause_all", "mute_all", "standby", "toggle_standby", "convenience_switch"]) {
    t[name] = (...a) => { const cb = a.pop(); official.push([name, ...a]); cb(o.officialErr || null); };
  }
  const n = {};
  for (const name of ["group", "ungroup", "transfer", "pauseAll", "muteAll", "standby", "toggle", "convenience"]) {
    n[name] = (...a) => { native.push([name, ...a]); return typeof answer === "function" ? answer(name) : Promise.resolve(answer); };
  }
  const d = createDevicesFirst({ official: () => (o.unpaired ? null : t), native: () => (o.off ? null : n), log: (l) => logs.push(l) });
  const run = (fn) => new Promise((resolve) => { fn(d, (err, via) => resolve({ err, via })); });
  return { run, official, native, logs };
}

test("THE one: taken by the server itself, the official API never asked", async () => {
  const r = rig({ ok: true });
  assert.deepEqual(await r.run((d, cb) => d.group_outputs(["o2", "o1"], cb)), { err: null, via: { via: "roon" } });
  assert.deepEqual(await r.run((d, cb) => d.transfer_zone("z1", "z2", cb)), { err: null, via: { via: "roon" } });
  assert.deepEqual(await r.run((d, cb) => d.mute_all("unmute", cb)), { err: null, via: { via: "roon" } });
  assert.deepEqual(await r.run((d, cb) => d.standby("o1", { control_key: "k" }, cb)), { err: null, via: { via: "roon" } });
  assert.deepEqual(await r.run((d, cb) => d.convenience_switch("o1", {}, cb)), { err: null, via: { via: "roon" } });
  assert.deepEqual(r.native, [["group", ["o2", "o1"]], ["transfer", "z1", "z2"], ["muteAll", false], ["standby", "o1", "k"], ["convenience", "o1", undefined]]);
  assert.deepEqual(r.official, []);
});

test("not sent, refused, or a safe one not seen: the official API takes it, with its own arguments, logged with why", async () => {
  const r = rig({ official: "Your server refused it (NotSupported)." });
  assert.deepEqual(await r.run((d, cb) => d.pause_all(cb)), { err: null, via: { via: "official", why: "Your server refused it (NotSupported)." } });
  await r.run((d, cb) => d.toggle_standby("o1", { control_key: "k" }, cb));
  await r.run((d, cb) => d.ungroup_outputs(["o1"], cb));
  assert.deepEqual(r.official, [["pause_all"], ["toggle_standby", "o1", { control_key: "k" }], ["ungroup_outputs", ["o1"]]]);
  assert.match(r.logs[0], /^pause all: through the official API \(Your server refused it/);
  // The official API's own error stands.
  const e = rig({ official: "no" }, { officialErr: "OutputNotFound" });
  assert.equal((await e.run((d, cb) => d.group_outputs(["x", "y"], cb))).err, "OutputNotFound");
});

test("sent and not known taken: the error, the official API not asked", async () => {
  const r = rig({ error: "Your server took the standby toggle, but didn't show it in time." });
  assert.deepEqual(await r.run((d, cb) => d.toggle_standby("o1", { control_key: "k" }, cb)),
    { err: "Your server took the standby toggle, but didn't show it in time.", via: { via: "roon" } });
  assert.deepEqual(r.official, []);
});

test("native mode absent: the official API; not paired either: said; a throw before sending: the official API", async () => {
  const off = rig({ ok: true }, { off: true });
  assert.deepEqual(await off.run((d, cb) => d.pause_all(cb)), { err: null, via: { via: "official" } });
  assert.deepEqual(off.native, []);
  const none = rig({ ok: true }, { off: true, unpaired: true });
  assert.deepEqual(await none.run((d, cb) => d.pause_all(cb)), { err: "Not paired with Roon Core", via: { via: "official" } });
  const threw = rig(() => Promise.reject(new Error("bad args")));
  assert.deepEqual(await threw.run((d, cb) => d.transfer_zone("a", "b", cb)), { err: null, via: { via: "official", why: "bad args" } });
});

test("a toggle without a key isn't sent natively (the official API's needs one); a key not a string is no key", async () => {
  const r = rig({ ok: true });
  assert.deepEqual((await r.run((d, cb) => d.toggle_standby("o1", {}, cb))).via, { via: "official", why: "no source control named" });
  await r.run((d, cb) => d.standby("o1", { control_key: 5 }, cb));
  assert.deepEqual(r.native, [["standby", "o1", undefined]]);
});

test("a route's answer that throws is logged, not an unhandled rejection", async () => {
  const r = rig({ ok: true });
  const d = createDevicesFirst({ official: () => null, native: () => ({ pauseAll: () => Promise.resolve({ ok: true }) }), log: (l) => r.logs.push(l) });
  d.pause_all(() => { throw new Error("headers already sent"); });
  await new Promise((res) => { setImmediate(res); });
  assert.match(r.logs[0], /pause all: the answer failed: headers already sent/);
});

test("index.js gives every device route, and the phone's handover, the native-first transport", () => {
  const src = require("../lib/extract").indexSource();
  assert.match(src, /\nconst devicesFirst = createDevicesFirst\(\{ official: \(\) => \(core \? core\.services\.RoonApiTransport : null\), native: \(\) => roonDirect\.devices \}\);\n/);
  for (const mount of ["mountGroupOutputs(app, { connected: () => connection.reachable(), outputs: () => outputs, transport: devicesFirst });",
    "mountAllZones(app, { connected: () => connection.reachable(), outputs: () => outputs, transport: devicesFirst });",
    "mountTransferZone(app, { connected: () => connection.reachable(), zones: () => zones, transport: devicesFirst });",
    "  transfer: (from, to, done) => devicesFirst.transfer_zone(from, to, (err) => done(err)),"]) assert.ok(src.includes("\n" + mount + "\n"), mount);
  assert.doesNotMatch(src, /RoonApiTransport\.(group_outputs|ungroup_outputs|transfer_zone|pause_all|mute_all|standby|toggle_standby|convenience_switch)\(/);
});

test("a safe control not seen is asked again through the official API, unless a newer control for the same thing followed", async () => {
  const r = rig({ again: "Your server didn't show it within 3 s." });
  assert.deepEqual(await r.run((d, cb) => d.pause_all(cb)), { err: null, via: { via: "official", why: "Your server didn't show it within 3 s." } });
  assert.deepEqual(r.official, [["pause_all"]]);
  assert.match(r.logs[0], /^pause all: not seen from your server; sent again through the official API/);
  // Mute all, then unmute all before the first is given up on: the mute is never sent again over the unmute.
  let release;
  const first = new Promise((res) => { release = res; });
  const order = rig((name) => (order.native.length === 1 ? first : Promise.resolve({ ok: true })));
  const muted = order.run((d, cb) => d.mute_all("mute", cb));
  const unmuted = await order.run((d, cb) => d.mute_all("unmute", cb));
  release({ again: "not seen" });
  assert.deepEqual(unmuted, { err: null, via: { via: "roon" } });
  assert.deepEqual(await muted, { err: null, via: { via: "roon", why: "A newer control followed it." } });
  assert.deepEqual(order.official, []);
  // A newer control for something else doesn't stop it: a device's power is its own.
  let free;
  const held = new Promise((res) => { free = res; });
  const two = rig((name) => (two.native.length === 1 ? held : Promise.resolve({ ok: true })));
  const standby = two.run((d, cb) => d.standby("o1", {}, cb));
  await two.run((d, cb) => d.standby("o2", {}, cb));
  free({ again: "not seen" });
  assert.equal((await standby).via.via, "official");
  assert.deepEqual(two.official, [["standby", "o1", {}]]);
});

test("the official client throwing as it is called is the answer, not an unhandled rejection", async () => {
  const d = createDevicesFirst({ official: () => ({ pause_all: () => { throw new Error("connection gone"); } }),
    native: () => ({ pauseAll: () => Promise.resolve({ official: "off" }) }), log: () => {} });
  const r = await new Promise((resolve) => { d.pause_all((err, via) => resolve({ err, via })); });
  assert.deepEqual(r, { err: "connection gone", via: { via: "official" } });
});
