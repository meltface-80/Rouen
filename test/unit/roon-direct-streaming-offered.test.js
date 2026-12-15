"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t39 (lib/roon-direct/streaming-offered.js, lib/provider/public/streaming.js services(), native-remote.md
// §19.31): which of TIDAL and Qobuz your server offers, from the server itself, as its own browse root decides
// (Universe.cs: listed while IsLoggedIn, which each service's object says as LoginStatus LoginSucceeded, 4). Without
// the extension the app's menu asked every 30 s and was answered 503, its TIDAL and Qobuz entries never shown. The
// graphs and the fake server here are stand-ins written from the decompiled server: not evidence of what a server sends.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph, P } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { createStreamingOffered, LOGIN_SUCCEEDED } = require("../../lib/roon-direct/streaming-offered");
const { createStreaming } = require("../../lib/provider/public/streaming");
const { createStage1 } = require("../../lib/roon-direct/stage1");
const { createLink } = require("../../lib/roon-direct/link");
const { readAlbumsOn } = require("../../lib/roon-direct/albums");
const { startFakeCore } = require("../lib/fake-roon-core");
const { dotnetGuidBytes } = require("../../lib/roon-direct/brokerid");
const { CORE_ID, LIBRARY } = require("../lib/roon-direct-fixtures");

const API = "Sooloos.Broker.Api.";
const NAME = "owner@example.com";
const until = async (fn) => { for (let i = 0; i < 250 && !fn(); i++) await new Promise((r) => { setTimeout(r, 20); }); return fn(); };

/**
 * A server's graph as its type directory names them (TypeDirectory.cs: the Broker's members 21 Tidal and 22 Qobuz,
 * objects; each service's member 1 LoginStatus, an enum, and 2 Username), and its pushes, framed as the wire's.
 */
function server(o = {}) {
  const g = new ObjectGraph();
  const def = (id, name, members) => g.types.set(id, { id, name: API + name,
    members: members.map(([ty, n, pt]) => ({ name: `${ty} ${API}${name}::${n}`, propType: pt })) });
  def(1, "Broker", [...Array.from({ length: 20 }, (_, i) => ["string", "Other" + (i + 1), P.String]),
    [API + "Tidal", "Tidal", P.Object], [API + "Qobuz", "Qobuz", P.Object]]);
  for (const [id, n] of [[2, "Tidal"], [3, "Qobuz"]]) def(id, n, [[API + "LoginStatus", "LoginStatus", P.Enum], ["string", "Username", P.String]]);
  const push = (cmd, oid, t, put) => {
    const w = new BinaryWriter().long(oid).flexInt(t);
    put(w);
    assert.ok(g.ingest({ cmd, isResponse: false, body: w.flexInt(0).toBuffer() }));
  };
  /** A service's object as its adapter writes it: LoginStatus left out while NotSupported (0), then its Username. */
  const service = (name, status, cmd = 3) => push(cmd, name === "tidal" ? 30n : 31n, name === "tidal" ? 2 : 3,
    (w) => { if (status) w.flexInt(1).integer(status); w.flexInt(2).string(NAME); });
  /** The Broker naming each given service's object (its member 21 or 22); `none`: named as no object (0). */
  const broker = (names, none = [], cmd = 3) => push(cmd, 9n, 1, (w) => {
    for (const n of names) w.flexInt(n === "tidal" ? 21 : 22).long(n === "tidal" ? 30n : 31n);
    for (const n of none) w.flexInt(n === "tidal" ? 21 : 22).long(0n);
  });
  const s = { graph: g, g: { uncertain: () => o.uncertain || "" } };
  const offered = createStreamingOffered({ link: { session: () => (o.down ? null : s) }, off: () => o.off || null });
  return { g, push, service, broker, o, offered: () => offered.offered() };
}

/** The streaming routes over an official browse whose root lists both services; `paired`: the extension enabled. */
function routes(o = {}) {
  const asked = [];
  const s = createStreaming({
    browse: async () => { asked.push("browse"); return { action: "list" }; },
    load: async () => { asked.push("load"); return { items: [{ title: "TIDAL", hint: "list" }, { title: "Qobuz", hint: "list" }] }; },
    withBrowseSession: async (fn) => fn("key"), drillActionMenu: async () => [], matchAction: () => null, libraryRecord: () => null,
    defaultZone: () => null, hasCore: () => !!o.paired, native: o.native, log: o.log });
  return { s, asked };
}

test("THE one: alone, TIDAL signed in and Qobuz without an account — TIDAL offered (it was a 503 every 30 s)", async () => {
  const w = server();
  w.service("tidal", LOGIN_SUCCEEDED);
  w.service("qobuz", 2);   // NoAccountConfigured
  w.broker(["tidal", "qobuz"]);
  assert.deepEqual(w.offered(), { services: ["tidal"] });
  const alone = routes({ native: () => ({ offered: w.offered }) });
  assert.deepEqual(await alone.s.services(), { services: ["tidal"] });
  assert.deepEqual(alone.asked, [], "the official browse was asked");
  // Before 2.0.10-t39 nothing answered alone.
  await assert.rejects(routes({ native: () => ({}) }).s.services(), (e) => e.status === 503);
});

test("both signed in: both offered, TIDAL first as the root lists them, whatever came first", () => {
  const w = server();
  w.service("qobuz", LOGIN_SUCCEEDED);
  w.service("tidal", LOGIN_SUCCEEDED);
  w.broker(["qobuz", "tidal"]);
  assert.deepEqual(w.offered(), { services: ["tidal", "qobuz"] });
});

test("every LoginStatus but LoginSucceeded is not offered, NotSupported (left out) too", () => {
  assert.equal(LOGIN_SUCCEEDED, 4);
  for (const st of [0, 1, 2, 3, 5, 6, 7, 8]) {
    const w = server();
    w.service("tidal", st);
    w.service("qobuz", st);
    w.broker(["tidal", "qobuz"]);
    assert.deepEqual(w.offered(), { services: [] }, `LoginStatus ${st}`);
  }
});

test("a sign-in at the server shows the next time it is asked, and a suspension takes it away", () => {
  const w = server();
  w.service("tidal", 3);   // AttemptingLogin
  w.service("qobuz", 1);   // Disabled
  w.broker(["tidal", "qobuz"]);
  assert.deepEqual(w.offered(), { services: [] });
  w.service("tidal", LOGIN_SUCCEEDED, 5);   // UPDATEOBJ
  assert.deepEqual(w.offered(), { services: ["tidal"] });
  w.service("tidal", 7, 5);   // Suspended
  assert.deepEqual(w.offered(), { services: [] });
});

test("a Broker naming a service as none, or leaving it out, hasn't been sent whole: nothing is said (it always names both)", () => {
  const w = server();
  w.service("tidal", LOGIN_SUCCEEDED);
  w.service("qobuz", LOGIN_SUCCEEDED);
  w.broker([]);
  assert.deepEqual(w.offered(), { notSent: "Your server hasn't named its TIDAL service." });
  w.broker(["tidal"]);
  assert.deepEqual(w.offered(), { notSent: "Your server hasn't named its Qobuz service." });
  w.broker(["qobuz"]);   // an update: both named now
  assert.deepEqual(w.offered(), { services: ["tidal", "qobuz"] });
  const none = server();
  none.service("tidal", LOGIN_SUCCEEDED);
  none.service("qobuz", LOGIN_SUCCEEDED);
  none.broker(["qobuz"], ["tidal"]);
  assert.deepEqual(none.offered(), { notSent: "Your server hasn't named its TIDAL service." });
});

test("nothing is said until it can be: no Broker yet, a service not sent, native mode off, no connection, one being checked", () => {
  const w = server();
  assert.deepEqual(w.offered(), { notSent: "Your server hasn't sent its Broker." });
  w.broker(["tidal"], [], 4);   // PUSHSTUB: no members
  assert.deepEqual(w.offered(), { notSent: "Your server hasn't sent its Broker." });
  w.broker(["tidal", "qobuz"]);
  assert.deepEqual(w.offered(), { notSent: "Your server hasn't sent its TIDAL service." });
  w.service("tidal", LOGIN_SUCCEEDED);
  w.service("qobuz", LOGIN_SUCCEEDED, 4);
  assert.deepEqual(w.offered(), { notSent: "Your server hasn't sent its Qobuz service." });
  w.service("qobuz", LOGIN_SUCCEEDED);
  assert.deepEqual(w.offered(), { services: ["tidal", "qobuz"] });
  w.o.uncertain = "a call went unanswered";
  assert.deepEqual(w.offered(), { notSent: "The connection to your server is being checked." });
  w.o.down = true;
  assert.deepEqual(w.offered(), { notSent: "Rouen isn't connected to your server." });
  w.o.off = "Native mode is off.";
  assert.deepEqual(w.offered(), { notSent: "Native mode is off." });
  // A Broker member that isn't a reference is a form this doesn't read: said, never guessed.
  const odd = server();
  odd.g.objects.set("9", { oid: 9n, typeName: API + "Broker", loaded: true, fields: { [`x ${API}Broker::Tidal`]: { $type: "inline" } } });
  assert.deepEqual(odd.offered(), { notSent: "Your server sent its TIDAL service in a form Rouen doesn't read." });
});

test("a service's Username is never read, nor said", async () => {
  const w = server();
  w.service("tidal", LOGIN_SUCCEEDED);
  w.service("qobuz", 1);
  w.broker(["tidal", "qobuz"]);
  const read = [];
  for (const oid of ["30", "31"]) {
    const o = w.g.objects.get(oid);
    o.fields = new Proxy(o.fields, { get: (f, k) => { read.push(String(k)); return f[k]; } });
  }
  const lines = [];
  assert.deepEqual(await routes({ native: () => ({ offered: w.offered }), log: (l) => lines.push(l) }).s.services(), { services: ["tidal"] });
  assert.ok(read.some((k) => k.endsWith("::LoginStatus")), "LoginStatus wasn't read through the fields");
  assert.deepEqual(read.filter((k) => k.endsWith("::Username")), []);
  assert.ok(!lines.join("\n").includes(NAME));
});

test("the server's own first: paired, the official browse isn't asked; not said, the official browse's, or 503 alone as before", async () => {
  const w = server();
  w.service("tidal", LOGIN_SUCCEEDED);
  w.service("qobuz", 6);   // InvalidSubscription
  w.broker(["tidal", "qobuz"]);
  const native = () => ({ offered: w.offered });
  const paired = routes({ paired: true, native });
  assert.deepEqual(await paired.s.services(), { services: ["tidal"] });
  assert.deepEqual(paired.asked, []);
  // None offered: alone, that is the answer; with the extension, the official browse's (an empty answer hides nothing it lists).
  const none = server();
  none.service("tidal", 2);
  none.service("qobuz", 2);
  none.broker(["tidal", "qobuz"]);
  assert.deepEqual(await routes({ native: () => ({ offered: none.offered }) }).s.services(), { services: [] });
  const both = routes({ paired: true, native: () => ({ offered: none.offered }) });
  assert.deepEqual(await both.s.services(), { services: ["tidal", "qobuz"] });
  assert.deepEqual(both.asked, ["browse", "load"]);
  w.o.off = "Native mode is off.";
  const lines = [];
  const back = routes({ paired: true, native, log: (l) => lines.push(l) });
  assert.deepEqual(await back.s.services(), { services: ["tidal", "qobuz"] });
  assert.deepEqual(back.asked, ["browse", "load"]);
  await assert.rejects(routes({ native, log: (l) => lines.push(l) }).s.services(), (e) => e.status === 503 && /Not paired/.test(e.message));
  const half = server();
  half.service("tidal", LOGIN_SUCCEEDED);
  half.broker(["tidal"]);
  for (const next of [() => half.broker(["qobuz"]), () => half.service("qobuz", 2, 4)]) {   // not named; then named, not sent
    await assert.rejects(routes({ native: () => ({ offered: half.offered }), log: (l) => lines.push(l) }).s.services(), (e) => e.status === 503);
    next();
  }
  await assert.rejects(routes({ native: () => ({ offered: half.offered }), log: (l) => lines.push(l) }).s.services(), (e) => e.status === 503);   // a stub
  assert.deepEqual(lines, [], "a passing state was logged (it is asked every 30 s)");
  // What isn't a passing state is said, once while it lasts, and a throw is the official browse's too.
  for (const r of [{ notSent: "Your server sent its TIDAL service in a form Rouen doesn't read." }, new Error("boom")]) {
    const said = [];
    let answer = r;
    const odd = routes({ paired: true, native: () => ({ offered: () => { if (answer instanceof Error) throw answer; return answer; } }), log: (l) => said.push(l) });
    assert.deepEqual(await odd.s.services(), { services: ["tidal", "qobuz"] });
    assert.deepEqual(await odd.s.services(), { services: ["tidal", "qobuz"] });
    assert.equal(said.length, 1, "said on every ask");
    assert.match(said[0], /^\[streaming\] services from the official browse: (Your server sent its TIDAL|boom)/);
    answer = { services: ["tidal"] };
    await odd.s.services();
    answer = r;
    await odd.s.services();
    assert.equal(said.length, 2, "not said again once it came back after an answer");
  }
});

test("through the connection: the server's Broker and its services' objects, read off the wire, answer the route alone", async (t) => {
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums: LIBRARY.map((a) => Object.assign({}, a)),
    services: { tidal: 2, qobuz: LOGIN_SUCCEEDED }, faults: { sentOnce: true } });
  let s1 = null;
  const link = createLink({ core: () => ({ host: "127.0.0.1", coreId: CORE_ID }), port: core.port, timeoutMs: 1500,
    settleMs: 800, retryFirstMs: 100, onUp: () => s1.linkUp() });
  s1 = createStage1({
    settings: { load: () => null, save() {} }, cache: { read: () => null, write() {}, remove() {} },
    core: () => ({ host: "127.0.0.1", coreId: CORE_ID, coreVersion: "2.0" }), rouenVersion: "2.0.10",
    records: () => [], keyOf: (a, b) => `${a}||${b}`, link, minGapMs: 0,
    read: (s, ro) => readAlbumsOn(s, Object.assign({ timeoutMs: 1000 }, ro)),
  });
  t.after(async () => { s1.turnOff(); await core.close(); });
  s1.turnOn();
  const got = await until(() => { const r = s1.streamingLevels.offered(); return "services" in r ? r : null; });
  assert.deepEqual(got, { services: ["qobuz"] });
  // Each read off its own object, as the type directory names it.
  const s = link.session();
  const broker = s.graph.ofType("Broker")[0];
  for (const n of ["Tidal", "Qobuz"]) {
    const ref = Object.entries(broker.fields).find(([k]) => k.endsWith("::" + n))[1];
    assert.equal(s.graph.get(BigInt(ref.$ref)).typeName, API + n);
  }
  const alone = routes({ native: () => s1.streamingLevels });
  assert.deepEqual(await alone.s.services(), { services: ["qobuz"] });
  s1.turnOff();
  assert.deepEqual(s1.streamingLevels.offered(), { notSent: "Native mode is off." });
  await assert.rejects(alone.s.services(), (e) => e.status === 503);
});
