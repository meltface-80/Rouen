"use strict";
// ---------------------------------------------------------------------------
// Devices through the server itself (lib/roon-direct/devices.js, 2.0.10-t9, native-remote.md §19.8): grouping,
// transfer, pause and mute all, standby, its toggle and the convenience switch, each on the object and with the
// arguments the official API's own handler uses (TransportService_3), each answered or watched for. The session and
// graph are stubs shaped as objects.js and remoting.js keep them; they are not evidence the owner's server takes these.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createDevices, endpointOf } = require("../../lib/roon-direct/devices");
const { BinaryReader } = require("../../lib/roon-direct/wire");

const API = "Sooloos.Broker.Api.";
const Z1 = "16aa01", Z2 = "16bb02", O1 = "17aa01", O2 = "17bb02";
const obj = (oid, type, fields) => ({ oid, typeId: 1, typeName: API + type, fields, loaded: true });
const list = (oid, oids) => ({ oid, typeId: 2, typeName: API + "DataList", fields: { $items: oids.map(($ref) => ({ $ref })), $count: oids.length }, loaded: true });
const f = (type, member) => `${type} ${API}${member}`;

/** Two zones, each with one endpoint; O1 with two source controls (k1 can stand by, k2 can't). */
function world(o = {}) {
  const objects = new Map();
  const add = (x) => { objects.set(String(x.oid), x); return x; };
  const zone = (oid, id, state) => add(obj(oid, "Zone", { [f("System.Sooid", "Zone::ZoneId")]: Buffer.from(id, "hex"),
    [f("Sooloos.Broker.Api.ZoneState", "Zone::State")]: state, [f("bool", "Zone::IsPauseAllowed")]: true }));
  const z1 = zone(10n, Z1, 0), z2 = zone(11n, Z2, 2);
  const sc1 = add(obj(30n, "SourceControl", { [f("string", "SourceControl::ControlKey")]: "k1", [f("bool", "SourceControl::SupportsStandby")]: true,
    [f("string", "SourceControl::Status")]: "Selected" }));
  const sc2 = add(obj(31n, "SourceControl", { [f("string", "SourceControl::ControlKey")]: "k2", [f("string", "SourceControl::Status")]: "Selected" }));
  add(list(40n, [30n, 31n]));
  const endpoint = (oid, id, zoneOid, controls) => add(obj(oid, "Endpoint", { [f("System.Sooid", "Endpoint::EndpointId")]: Buffer.from(id, "hex"),
    [f("Sooloos.Broker.Api.Zone", "Endpoint::Zone")]: { $ref: zoneOid }, [f("bool", "Endpoint::IsAvailable")]: true,
    [f("Sooloos.Broker.Api.VolumeControlType", "Endpoint::VolumeControlType")]: 1,
    ...(controls ? { [f("Sooloos.Broker.Api.DataList<Sooloos.Broker.Api.SourceControl>", "Endpoint::SourceControls")]: { $ref: controls } } : {}) }));
  const e1 = endpoint(20n, O1, 10n, 40n), e2 = endpoint(21n, O2, 11n, null);
  add(list(50n, [10n, 11n]));
  add(list(51n, [20n, 21n]));
  if (!o.noTransport) {
    add(obj(1n, "Transport", { ...(o.noZoneList ? {} : { [f("Sooloos.Broker.Api.DataList<Sooloos.Broker.Api.Zone>", "Transport::Zones")]: { $ref: 50n } }),
      [f("Sooloos.Broker.Api.DataList<Sooloos.Broker.Api.Endpoint>", "Transport::Endpoints")]: { $ref: 51n } }));
  }
  const graph = { get: (oid) => objects.get(String(oid)),
    ofType: (s) => [...objects.values()].filter((x) => x.typeName === s || x.typeName.endsWith("." + s)) };
  return { graph, z1, z2, e1, e2, sc1, sc2, add };
}

/** o.takes(sig, w): what the server does when a call reaches it. */
function rig(o = {}) {
  const w = world(o);
  const sent = [];
  const g = {
    uncertain: () => "",
    callNoReply(oid, sig, args) { sent.push([oid, sig.replace(API, ""), args]); if (o.takes) o.takes(sig, w); return true; },
    call(oid, sig, args) {
      sent.push([oid, sig.replace(API, ""), args]);
      if (o.throws) return Promise.reject(new Error("no answer in 15000 ms"));
      if (o.refuses) return Promise.resolve({ success: false, status: "NotSupported" });
      return Promise.resolve({ success: true, status: "Success" });
    },
  };
  const officials = { [Z1]: { zone_id: Z1, display_name: "Lounge", outputs: [{ output_id: O1, source_controls: [{ control_key: "k1", status: o.officialStatus || "selected" }] }] },
    [Z2]: { zone_id: Z2, display_name: "Kitchen", outputs: [{ output_id: O2 }] } };
  const zone = (id) => officials[id] || Object.values(officials).find((z) => z.outputs.some((x) => x.output_id === id)) || null;
  const d = createDevices({ link: { session: () => ({ graph: w.graph, g }) }, inTurn: (fn) => fn(), on: () => o.off !== true, zone,
    waitMs: 30, pollMs: 5, log: () => {} });
  return { d, w, sent, officials };
}
/** Object ids from a refsOf collection: flexInt(length), flexInt(count), each a long. @param {any} r a BinaryReader */
function refs(r) {
  r.flexInt();
  const n = r.flexInt();
  return Array.from({ length: n }, () => r.long());
}

test("THE one: grouping is LinkEndpoints on the Transport, the first output's zone then the outputs by reference", async () => {
  const r = rig();
  assert.deepEqual(await r.d.group([O2, O1]), { ok: true });
  assert.equal(r.sent.length, 1);
  const [oid, sig, args] = r.sent[0];
  assert.equal(oid, 1n);
  assert.equal(sig, "Transport::LinkEndpoints(Sooloos.Broker.Api.Zone, System.Collections.Generic.IEnumerable<Sooloos.Broker.Api.Endpoint>, Base.ResultCallback)");
  const b = new BinaryReader(args);
  assert.equal(b.long(), 11n, "the first output's zone, whose queue is kept (req_group_outputs: list[0].Zone)");
  assert.deepEqual(refs(b), [21n, 20n], "the outputs, in the order asked");
  assert.equal(b.remaining, 0);
});

test("ungrouping is UnlinkEndpoints; transfer is Transfer(from, to), each a zone found by its id or an output's", async () => {
  const r = rig();
  assert.deepEqual(await r.d.ungroup([O1, O2]), { ok: true });
  assert.equal(r.sent[0][1], "Transport::UnlinkEndpoints(System.Collections.Generic.IEnumerable<Sooloos.Broker.Api.Endpoint>, Base.ResultCallback)");
  const u = new BinaryReader(r.sent[0][2]);
  assert.deepEqual(refs(u), [20n, 21n]);
  assert.equal(u.remaining, 0);
  assert.deepEqual(await r.d.transfer(Z1, O2), { ok: true });
  assert.equal(r.sent[1][1], "Transport::Transfer(Sooloos.Broker.Api.Zone, Sooloos.Broker.Api.Zone, Base.ResultCallback)");
  const t = new BinaryReader(r.sent[1][2]);
  assert.deepEqual([t.long(), t.long(), t.remaining], [10n, 11n, 0]);
});

test("answered calls: refused, the official API takes it; unanswered, an error, never sent again", async () => {
  assert.deepEqual(await rig({ refuses: true }).d.group([O1, O2]), { official: "Your server refused it (NotSupported)." });
  const r = rig({ throws: true });
  const res = await r.d.transfer(Z1, Z2);
  assert.match(res.error, /didn't answer the transfer \(no answer in 15000 ms\)/);
  assert.equal(r.sent.length, 1);
});

test("nothing sent, the official API's: off, not connected, an output or zone unknown, no Transport", async () => {
  assert.deepEqual(await rig({ off: true }).d.pauseAll(), { official: "Native mode is off." });
  const r = rig();
  assert.match((await r.d.group([O1, "17ffff"])).official, /couldn't tell which of your server's outputs is 17ffff/);
  assert.match((await r.d.transfer(Z1, "16ffff")).official, /doesn't hold both zones/);
  assert.match((await rig({ noTransport: true }).d.ungroup([O1])).official, /without its Transport/);
  assert.equal(r.sent.length, 0);
  const none = createDevices({ link: { session: () => null }, inTurn: (fn) => fn(), on: () => true, zone: () => null });
  assert.match((await none.muteAll(true)).official, /isn't connected/);
});

test("pause all is PauseZones, believed once no zone that was playing still plays; else the official API too", async () => {
  const r = rig({ takes: (sig, w) => { if (sig.endsWith("::PauseZones()")) w.z1.fields[f("Sooloos.Broker.Api.ZoneState", "Zone::State")] = 2; } });
  assert.deepEqual(await r.d.pauseAll(), { ok: true });
  assert.deepEqual(r.sent.map(([oid, sig, a]) => [oid, sig, a.length]), [[1n, "Transport::PauseZones()", 0]]);
  const not = await rig().d.pauseAll();
  assert.deepEqual(not, { again: "Your server didn't show it within 0 s." }, "pausing twice does no harm: asked again (devices-first.js)");
  assert.match((await rig({ noZoneList: true }).d.pauseAll()).official, /zone list isn't held whole/);
});

test("mute all is SetMute on each available output, believed once each with a volume shows it", async () => {
  const muted = (w) => { for (const e of [w.e1, w.e2]) e.fields[f("bool", "Endpoint::IsMuted")] = true; };
  const r = rig({ takes: (sig, w) => { if (sig.endsWith("::SetMute(bool)")) muted(w); } });
  assert.deepEqual(await r.d.muteAll(true), { ok: true });
  assert.deepEqual(r.sent.map(([oid, sig, a]) => [oid, sig, [...a]]), [[20n, "Endpoint::SetMute(bool)", [1]], [21n, "Endpoint::SetMute(bool)", [1]]]);
  // An output unavailable isn't sent to (req_mute_all: IsAvailable); one shown unmuted isn't believed.
  const u = rig();
  delete u.w.e2.fields[f("bool", "Endpoint::IsAvailable")];
  assert.deepEqual(await u.d.muteAll(false), { ok: true }, "already unmuted is seen");
  const v = rig();
  delete v.w.e2.fields[f("bool", "Endpoint::IsAvailable")];
  const res = await v.d.muteAll(true);
  assert.match(res.again, /didn't show it/);
  assert.deepEqual(v.sent.map(([oid]) => oid), [20n]);
});

test("standby: a key's own SourceControl::Standby; no key, Endpoint::Standby when a control can; believed once in standby", async () => {
  const stand = (w) => { w.sc1.fields[f("string", "SourceControl::Status")] = "Standby"; };
  const r = rig({ takes: (sig, w) => { if (sig.endsWith("::Standby()")) stand(w); } });
  assert.deepEqual(await r.d.standby(O1, "k1"), { ok: true });
  assert.deepEqual(r.sent.map(([oid, sig, a]) => [oid, sig, a.length]), [[30n, "SourceControl::Standby()", 0]]);
  const k = rig({ takes: (sig, w) => { if (sig.endsWith("::Standby()")) stand(w); } });
  assert.deepEqual(await k.d.standby(O1), { ok: true });
  assert.deepEqual(k.sent.map(([oid, sig]) => [oid, sig]), [[20n, "Endpoint::Standby()"]]);
  // Seen in the official feed's status too.
  const o = rig({ officialStatus: "standby" });
  assert.deepEqual(await o.d.standby(O1, "k1"), { ok: true });
  // Not seen: safe to ask again, through the official API.
  assert.match((await rig().d.standby(O1, "k1")).again, /didn't show it/);
  // Not sent: a key the server doesn't list, a control with no standby, an output with no controls read.
  const n = rig();
  assert.match((await n.d.standby(O1, "zz")).official, /doesn't list that source control/);
  assert.match((await n.d.standby(O1, "k2")).official, /has no standby/);
  assert.match((await n.d.standby(O2)).official, /None of that output's source controls/);
  assert.equal(n.sent.length, 0);
});

test("the toggle is SourceControl::ToggleStandby, believed once its status changes; not seen, said and never sent again", async () => {
  const r = rig({ takes: (sig, w) => { if (sig.endsWith("::ToggleStandby()")) w.sc1.fields[f("string", "SourceControl::Status")] = "Standby"; } });
  assert.deepEqual(await r.d.toggle(O1, "k1"), { ok: true });
  assert.deepEqual(r.sent.map(([oid, sig]) => [oid, sig]), [[30n, "SourceControl::ToggleStandby()"]]);
  const not = rig();
  assert.match((await not.d.toggle(O1, "k1")).error, /took the standby toggle, but didn't show it in time, so Rouen didn't send it again/);
  assert.equal(not.sent.length, 1);
  // Neither status known: not sent, as it couldn't be told taken.
  const u = rig();
  delete u.w.sc1.fields[f("string", "SourceControl::Status")];
  u.officials[Z1].outputs[0].source_controls = [];
  assert.match((await u.d.toggle(O1, "k1")).official, /status isn't known/);
  assert.equal(u.sent.length, 0);
});

test("the convenience switch is answered: a key's SourceControl::ConvenienceSwitch, else Endpoint::ConvenienceSwitch", async () => {
  const r = rig();
  assert.deepEqual(await r.d.convenience(O1, "k2"), { ok: true });
  assert.deepEqual(await r.d.convenience(O2), { ok: true });
  assert.deepEqual(r.sent.map(([oid, sig, a]) => [oid, sig, a.length]), [[31n, "SourceControl::ConvenienceSwitch(Base.ResultCallback)", 0],
    [21n, "Endpoint::ConvenienceSwitch(Base.ResultCallback)", 0]]);
  assert.deepEqual(await rig({ refuses: true }).d.convenience(O1, "k1"), { official: "Your server refused it (NotSupported)." });
});

test("an output's Endpoint: by its id as hex; of two with that id (one remade), the one the Transport lists", () => {
  const w = world();
  assert.equal(/** @type {any} */ (endpointOf(w.graph, O1.toUpperCase())).endpoint, w.e1);
  w.add(obj(22n, "Endpoint", { [f("System.Sooid", "Endpoint::EndpointId")]: Buffer.from(O1, "hex") }));
  assert.equal(/** @type {any} */ (endpointOf(w.graph, O1)).endpoint, w.e1);
  w.graph.get(51n).fields.$items.push({ $ref: 22n });
  assert.match(/** @type {any} */ (endpointOf(w.graph, O1)).official, /couldn't tell/);
});

test("a control waiting for its turn past its limit goes to the official API, and is not sent when its turn comes", async () => {
  const w = world();
  const sent = [];
  let release;
  const held = new Promise((r) => { release = r; });
  const d = createDevices({ link: { session: () => ({ graph: w.graph, g: { uncertain: () => "", callNoReply: (...a) => { sent.push(a); return true; } } }) },
    inTurn: (fn) => held.then(fn), on: () => true, zone: () => null, turnMs: 10, log: () => {} });
  assert.match((await d.pauseAll()).official, /busy reading your server/);
  release();
  await held;
  await new Promise((r) => { setImmediate(r); });
  assert.equal(sent.length, 0);
});
