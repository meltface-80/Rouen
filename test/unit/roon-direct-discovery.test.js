"use strict";
// 2.0.10-t22 (dev/design/native-remote.md §19.21): Rouen finds the Roon server itself, by SOOD.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createDiscovery, queryOf, parse, broadcastOf, CORE_SERVICE, PORT, MULTICAST } = require("../../lib/roon-direct/discovery");

/** An answer as a Core sends it (type R). */
function answer(props) {
  const b = queryOf(props);
  b.write("R", 5);
  return b;
}

const CORE = { service_id: CORE_SERVICE, unique_id: "a1b2c3d4-0000-4000-8000-00000000abcd", display_version: "2.0 (build 1500)", name: "Music Server", http_port: "9330" };

function rig(o = {}) {
  const sockets = [];
  const dgram = { createSocket: () => {
    const s = Object.assign(new EventEmitter(), { sent: [], closed: false,
      bind: (_opts, cb) => { s.bound = true; cb(); }, setBroadcast: (v) => { s.broadcast = v; }, setMulticastTTL: (n) => { s.ttl = n; },
      send: (buf, off, len, port, addr, cb) => { s.sent.push({ buf: buf.subarray(off, off + len), port, addr }); cb(null); },
      close: () => { s.closed = true; } });
    sockets.push(s);
    return s;
  } };
  const os = { networkInterfaces: () => o.ifaces || ({ lo: [{ family: "IPv4", address: "127.0.0.1", netmask: "255.0.0.0" }],
    eth0: [{ family: "IPv4", address: "192.168.1.20", netmask: "255.255.255.0" }, { family: "IPv6", address: "fe80::1", netmask: "ffff::" }] }) };
  let t = 1000;
  const ticks = [];
  const lines = [], found = [];
  const d = createDiscovery({ dgram, os, direct: o.direct || null, paired: () => o.paired || null, last: () => (o.last !== undefined ? o.last : { coreId: CORE.unique_id }), log: (l) => lines.push(l),
    onFound: (c) => found.push(c), now: () => t, every: (fn, ms) => { ticks.push({ fn, ms }); return ticks.length; }, stopEvery: () => { ticks.length = 0; } });
  return { d, sockets, lines, found, ticks, at: (ms) => { t = ms; }, tick: () => ticks.forEach((x) => x.fn()) };
}


test("2.0.10-t22 (§19.21): SOOD's query, written as node-roon-api writes it, read back; anything else not SOOD", () => {
  const q = queryOf({ query_service_id: CORE_SERVICE, _tid: "t1" });
  assert.equal(q.toString("latin1", 0, 6), "SOOD\u0002Q");
  assert.equal(q[6], "query_service_id".length);
  assert.equal(q.readUInt16BE(6 + 1 + 16), 36);
  const back = parse(q, { address: "10.0.0.2", port: 5000 });
  assert.deepEqual(back, { type: "Q", from: { ip: "10.0.0.2", port: 5000 }, props: { query_service_id: CORE_SERVICE, _tid: "t1" } });
  const replyTo = parse(answer({ _replyaddr: "10.0.0.9", _replyport: "9003", unique_id: "x" }), { address: "10.0.0.2", port: 5000 });
  assert.deepEqual([replyTo.from, replyTo.props], [{ ip: "10.0.0.9", port: 9003 }, { unique_id: "x" }], "its reply address the answer's");
  const nul = Buffer.concat([Buffer.from("SOOD\u0002R"), Buffer.from([1]), Buffer.from("n"), Buffer.from([0xff, 0xff])]);
  assert.deepEqual(parse(nul, { address: "a", port: 1 }).props, { n: null });
  for (const bad of [Buffer.from("SOOX\u0002R"), Buffer.from("SOOD\u0001R"), Buffer.from("SOO"), Buffer.concat([Buffer.from("SOOD\u0002R"), Buffer.from([0])]),
    Buffer.concat([Buffer.from("SOOD\u0002R"), Buffer.from([5]), Buffer.from("ab")]), Buffer.concat([Buffer.from("SOOD\u0002R"), Buffer.from([1]), Buffer.from("n"), Buffer.from([0, 9]), Buffer.from("ab")])]) {
    assert.equal(parse(bad, { address: "a", port: 1 }), null, JSON.stringify(bad.toString("latin1")));
  }
  assert.equal(broadcastOf("192.168.1.20", "255.255.255.0"), "192.168.1.255");
  assert.equal(broadcastOf("10.1.2.3", "255.255.0.0"), "10.1.255.255");
});

test("2.0.10-t22: asks the multicast group, each interface's broadcast and ROON_CORE_IP, on port 9003, from a socket of its own", () => {
  const { d, sockets, ticks } = rig({ direct: "192.168.5.7" });
  d.start();
  d.start();
  assert.equal(sockets.length, 1, "one socket, started once");
  const s = sockets[0];
  assert.deepEqual([s.bound, s.broadcast, s.ttl], [true, true, 1]);
  assert.deepEqual(s.sent.map((x) => [x.addr, x.port]), [[MULTICAST, PORT], ["127.255.255.255", PORT], ["192.168.1.255", PORT], ["192.168.5.7", PORT]]);
  const q = parse(s.sent[0].buf, { address: "x", port: 1 });
  assert.deepEqual([q.type, q.props.query_service_id], ["Q", CORE_SERVICE]);
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].ms, 10000);
  assert.equal(d.core(), null, "nothing found yet");
});

test("2.0.10-t22: a Core's answer is the server found, its unique_id the core_id; said, with whether it is the pairing's", () => {
  const { d, sockets, lines, found } = rig({ paired: CORE.unique_id });
  d.start();
  const s = sockets[0];
  s.emit("message", answer({ ...CORE, service_id: "other" }), { address: "192.168.1.5", port: 9003 });
  s.emit("message", answer({ service_id: CORE_SERVICE }), { address: "192.168.1.5", port: 9003 });
  s.emit("message", queryOf({ ...CORE }), { address: "192.168.1.5", port: 9003 });
  s.emit("message", Buffer.from("junk"), { address: "192.168.1.5", port: 9003 });
  assert.equal(d.core(), null, "another service, no id, a query, junk: none");
  s.emit("message", answer({ ...CORE, _replyaddr: "10.9.9.9" }), { address: "192.168.1.5", port: 9003 });
  assert.deepEqual(d.core(), { host: "192.168.1.5", coreId: CORE.unique_id, coreVersion: null, name: "Music Server" }, "the address it came from, never one it names; never SOOD's version");
  assert.deepEqual(found, [{ host: "192.168.1.5", coreId: CORE.unique_id }]);
  assert.equal(lines.at(-1), `found Roon server "Music Server" at 192.168.1.5 (2.0 (build 1500)); its id is the pairing's`);
  s.emit("message", answer(CORE), { address: "192.168.1.5", port: 9003 });
  assert.deepEqual([found.length, lines.length], [1, 1], "the same again: nothing said");
  const other = rig({ paired: "zzz" });
  other.d.start();
  other.sockets[0].emit("message", answer(CORE), { address: "192.168.1.5", port: 9003 });
  assert.match(other.lines[0], /its id is not the pairing's; not used/);
  assert.equal(other.d.core(), null, "paired with another: not used");
  const none = rig();
  none.d.start();
  none.sockets[0].emit("message", answer(CORE), { address: "192.168.1.5", port: 9003 });
  assert.equal(none.lines[0], `found Roon server "Music Server" at 192.168.1.5 (2.0 (build 1500))`, "not paired: nothing to compare");
});

test("2.0.10-t22: another address of a server still answering is not a move; silent two rounds, or ROON_CORE_IP's, it is", () => {
  const { d, sockets, lines, found, at } = rig({ direct: "192.168.1.7" });
  d.start();
  const s = sockets[0];
  s.emit("message", answer(CORE), { address: "192.168.1.5", port: 9003 });
  at(30000);
  s.emit("message", answer(CORE), { address: "192.168.1.6", port: 9003 });
  assert.deepEqual([d.core().host, found.length], ["192.168.1.5", 1], "its second interface, the first still heard");
  at(40000);
  s.emit("message", answer(CORE), { address: "192.168.1.5", port: 9003 });
  at(170000);
  s.emit("message", answer(CORE), { address: "192.168.1.6", port: 9003 });
  assert.deepEqual([d.core().host, found.length], ["192.168.1.5", 1], "heard 130 s ago: not two whole rounds silent");
  at(170001);
  s.emit("message", answer(CORE), { address: "192.168.1.6", port: 9003 });
  assert.equal(d.core().host, "192.168.1.6", "silent two rounds: moved");
  assert.deepEqual([found.length, lines.at(-1)], [2, `Roon server "Music Server" moved from 192.168.1.5 to 192.168.1.6`]);
  s.emit("message", answer(CORE), { address: "192.168.1.7", port: 9003 });
  assert.deepEqual([d.core().host, found.length], ["192.168.1.7", 3], "ROON_CORE_IP's address: at once");
});

test("2.0.10-t22: the server Rouen is tied to when there is one, else the first found; a server here reached on the loopback", () => {
  const two = { ...CORE, unique_id: "ffff0000-0000-4000-8000-000000000000", name: "Other" };
  const tied = rig({ last: { coreId: CORE.unique_id, coreVersion: "2.0 (build 1500) production" } });
  tied.d.start();
  tied.sockets[0].emit("message", answer(two), { address: "192.168.1.9", port: 9003 });
  assert.equal(tied.d.core(), null, "another server answering first: not used");
  assert.deepEqual(tied.found, []);
  assert.match(tied.lines[0], /"Other" at 192.168.1.9 .*; not used: Rouen keeps to the server it is paired with, or last read$/);
  tied.sockets[0].emit("message", answer(CORE), { address: "192.168.1.20", port: 9003 });
  assert.deepEqual([tied.d.core().coreId, tied.d.core().host, tied.found.length], [CORE.unique_id, "127.0.0.1", 1]);
  assert.equal(tied.d.core().coreVersion, "2.0 (build 1500) production", "its version as the pairing last gave it");
  tied.at(200000);
  tied.sockets[0].emit("message", answer({ ...two, name: "Renamed" }), { address: "192.168.1.10", port: 9003 });
  assert.deepEqual([tied.lines.at(-1), tied.found.length], [`Roon server "Renamed" moved from 192.168.1.9 to 192.168.1.10 (not used)`, 1], "one not used moving: said so, nothing asked");
  const fresh = rig({ last: {} });
  fresh.d.start();
  fresh.sockets[0].emit("message", answer(CORE), { address: "192.168.1.5", port: 9003 });
  fresh.sockets[0].emit("message", answer(two), { address: "192.168.1.9", port: 9003 });
  assert.deepEqual([fresh.d.core(), fresh.found.length], [{ host: "192.168.1.5", coreId: CORE.unique_id, coreVersion: null, name: "Music Server" }, 1], "never tied: the first found, as Roon's own apps");
  assert.match(fresh.lines[1], /"Other" .*; not used/);
  fresh.at(200000);   // the first silent over two rounds; the other still answering
  fresh.sockets[0].emit("message", answer(two), { address: "192.168.1.9", port: 9003 });
  assert.equal(fresh.d.core().coreId, two.unique_id, "never tied: the first gone silent is not kept to");
  const newly = rig({ last: { coreId: CORE.unique_id }, paired: two.unique_id });
  newly.d.start();
  newly.sockets[0].emit("message", answer(CORE), { address: "192.168.1.5", port: 9003 });
  newly.sockets[0].emit("message", answer(two), { address: "192.168.1.9", port: 9003 });
  assert.equal(newly.d.core().coreId, two.unique_id, "paired: the pairing's, over the one last read");
});

test("2.0.10-t22: once per server while Rouen runs, whether its server is one found (the proof, as the pairing comes after the first answer)", () => {
  const o = { paired: null };
  const r = rig(o);
  r.d.start();
  r.d.compare();
  assert.equal(r.lines.length, 0, "not paired: nothing");
  r.sockets[0].emit("message", answer({ ...CORE, name: "Old Name" }), { address: "192.168.1.5", port: 9003 });
  r.sockets[0].emit("message", answer(CORE), { address: "192.168.1.5", port: 9003 });
  o.paired = CORE.unique_id;
  r.d.compare();
  r.d.compare();
  assert.deepEqual(r.lines.slice(1), [`the pairing's server is "Music Server" found at 192.168.1.5: its id is the pairing's`]);
  o.paired = "zzz";
  r.d.compare();
  assert.equal(r.lines.at(-1), "the pairing's server is not among those found (1)");
});

test("2.0.10-t22: interfaces that can't be listed, or a send that throws: still asks, never throws from its timer", () => {
  const sent = [], said = [];
  let throws = false, made = 0, tick = () => {};
  const broken = createDiscovery({ dgram: { createSocket: () => (made++, Object.assign(new EventEmitter(), { bind: (_o, cb) => cb(), setBroadcast() {}, setMulticastTTL() {},
    send: (_b, _o, _l, _p, addr) => { if (throws) throw new Error("ERR_SOCKET_DGRAM_NOT_RUNNING"); sent.push(addr); }, close() {} })) },
  os: { networkInterfaces: () => { throw new Error("EACCES"); } }, direct: "10.0.0.5", log: (l) => said.push(l), every: (fn) => { tick = fn; return 1; }, stopEvery: () => {} });
  broken.start();
  assert.deepEqual(sent, [MULTICAST, "10.0.0.5"], "the group and ROON_CORE_IP still asked");
  throws = true;
  broken.stop();
  assert.doesNotThrow(() => broken.start());
  assert.deepEqual(said, ["the socket failed: ERR_SOCKET_DGRAM_NOT_RUNNING (opened again at the next query)"]);
  throws = false;
  tick();
  assert.deepEqual([made, sent.slice(2)], [3, [MULTICAST, "10.0.0.5"]], "a socket that threw is dropped: the next query opens another");
});

test("2.0.10-t22: every 10 s until found, then every minute; a failed socket said, opened again at the next query; stop closes it", () => {
  const { d, sockets, lines, tick, at } = rig();
  d.start();
  const s = sockets[0];
  tick();
  assert.equal(s.sent.length, 6, "not found: every tick");
  s.emit("message", answer(CORE), { address: "192.168.1.5", port: 9003 });
  at(20000);
  tick();
  assert.equal(s.sent.length, 6, "found: not before a minute");
  at(61000);
  tick();
  assert.equal(s.sent.length, 9);
  s.emit("error", new Error("EADDRNOTAVAIL"));
  s.emit("error", new Error("EADDRNOTAVAIL"));
  assert.equal(s.closed, true);
  assert.deepEqual(lines.filter((l) => /socket failed/.test(l)), ["the socket failed: EADDRNOTAVAIL (opened again at the next query)"]);
  at(200000);
  tick();
  assert.equal(sockets.length, 2, "the next query opens another");
  assert.equal(sockets[1].sent.length, 3);
  sockets[1].emit("error", new Error("ENETDOWN"));
  assert.equal(lines.filter((l) => /socket failed/.test(l)).length, 2, "said again once a socket opened since");
  d.stop();
  tick();
  assert.equal(sockets.length, 2, "stopped: no more ticks");
});

test("2.0.10-t22: a socket that can't broadcast: said, the group and ROON_CORE_IP still asked", () => {
  const lines2 = [], sent = [];
  const nb = createDiscovery({ dgram: { createSocket: () => Object.assign(new EventEmitter(), { bind: (_o, cb) => cb(),
    setBroadcast() { throw new Error("EACCES"); }, setMulticastTTL() { throw new Error("EINVAL"); },
    send: (_b, _o, _l, _p, addr) => { sent.push(addr); }, close() {} }) },
  os: { networkInterfaces: () => ({ eth0: [{ family: "IPv4", address: "192.168.1.20", netmask: "255.255.255.0" }] }) }, direct: "10.0.0.5",
  log: (l) => lines2.push(l), every: () => 1, stopEvery: () => {} });
  nb.start();
  assert.deepEqual(sent, [MULTICAST, "10.0.0.5"]);
  assert.deepEqual(lines2, ["the socket can't broadcast: EACCES (the multicast group and ROON_CORE_IP are still asked)"]);
});
