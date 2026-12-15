"use strict";
// ---------------------------------------------------------------------------
// N2b-2 (lib/roon-direct/adder.js, v1.9.41, native-remote.md §9.2): a TIDAL or
// Qobuz album added to the library by the server itself — Roon's own search,
// then Library::AddToLibrary — end to end over the link against the fake
// server (test/lib/fake-roon-add.js), which reads the add strictly and never
// answers it. The fake is not evidence that the real server takes this form:
// the album showing in the owner's library is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createStage1 } = require("../../lib/roon-direct/stage1");
const { createLink } = require("../../lib/roon-direct/link");
const { readAlbumsOn } = require("../../lib/roon-direct/albums");
const { startFakeCore } = require("../lib/fake-roon-core");
const { dotnetGuidBytes } = require("../../lib/roon-direct/brokerid");
const { CORE_ID, LIBRARY } = require("../lib/roon-direct-fixtures");
const { ALLOWED, SIG } = require("../../lib/roon-direct/methods");

const keyOf = (title, artist) => (title ? `${title.toLowerCase()}||${artist.toLowerCase()}` : null);
const until = async (fn) => { for (let i = 0; i < 250 && !fn(); i++) await new Promise((r) => { setTimeout(r, 20); }); return fn(); };
const CATALOG = [
  { title: "Selected Ambient Works 85-92", artist: "Aphex Twin", source: "tidal" },
  { title: "Homogenic", artist: "Björk", source: "qobuz" },
  { title: "Kid A", artist: "Radiohead", source: "tidal", noAlbumId: true },
  { title: "Selected Ambient Works 85-92", artist: "Aphex Twin", source: "qobuz" },   // on both services: the one asked for is added
  { title: "Kid A", artist: "Radiohead", source: "qobuz" },        // on Qobuz with an id, on TIDAL without one: not passed over (the review)
  { title: "Nameless", artist: "Nobody", source: "tidal", noSource: true },   // its source not given
  { title: "Satyricon", artist: "Satyricon", source: "qobuz" },              // 2.0.11-t1: the album of the bare title…
  { title: "Satyricon (Deluxe)", artist: "Satyricon", source: "qobuz" },     // …and its edition, the one a Smart Pick names
];

async function rig(t, faults, o = {}) {
  const albums = LIBRARY.map((a) => Object.assign({}, a));
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, catalog: CATALOG, faults: Object.assign({ sentOnce: true }, faults) });
  let s1 = null;
  const reads = [], logs = [];
  let clock = 1000;
  const link = createLink({ core: () => ({ host: "127.0.0.1", coreId: CORE_ID }), port: core.port, timeoutMs: 1500,
    settleMs: 800, retryFirstMs: 100, onUp: () => s1.linkUp() });
  s1 = createStage1({
    settings: { load: () => null, save() {} }, cache: { read: () => null, write() {}, remove() {} },
    core: () => ({ host: "127.0.0.1", coreId: CORE_ID, coreVersion: "2.0" }), rouenVersion: "1.9.41",
    records: () => [], keyOf, link, minGapMs: 0, now: () => clock, log: (l) => logs.push(l),
    // The library Rouen plays from, as the official API would come to list it: here, the fake's own.
    inLibrary: (title, artist) => { const i = albums.findIndex((a) => keyOf(a.title, a.artist) === keyOf(title, artist)); return i < 0 ? null : i; },
    read: async (s, ro) => { const r = await readAlbumsOn(s, Object.assign({ timeoutMs: 1000 }, ro)); reads.push(r.ok); return r; },
  });
  t.after(async () => { s1.turnOff(); await core.close(); });
  // Off: native mode is always on since 2.0.6-t21 (roon-native.md §11); off is the one-time choice's No.
  if (o.off) { s1.turnOff(); return { core, s1, albums }; }
  s1.turnOn();
  assert.ok(await until(() => reads.length === 1 && s1.albums()), "the library was never read");
  return { core, s1, albums, link, logs, tick: (ms) => { clock += ms; } };
}

test("THE one for N2b-2: an album on TIDAL, not in the library, is searched for and added by its AlbumId — believed once it is in the library", async (t) => {
  const w = await rig(t);
  const added = await w.s1.adder.add({ title: "Selected Ambient Works 85-92", artist: "Aphex Twin", service: "tidal" });
  assert.deepEqual(added, { state: "waiting", via: "roon", from: "tidal" });
  // Searched first, as the profile chosen; then the add, by the album's AlbumId, for the Profile object.
  assert.deepEqual(w.core.rec.searches.map((x) => x.terms), ["Selected Ambient Works 85-92 Aphex Twin"]);
  assert.ok(await until(() => w.core.rec.adds.length === 1), "the add never reached the server");
  assert.deepEqual(w.core.rec.adds, [{ profile: "2", albums: ["8000000000000"] }]);
  for (const sig of w.core.rec.signatures) assert.ok(ALLOWED.has(sig), "called off the allowlist: " + sig);
  assert.equal(w.core.rec.signatures.filter((s) => s === SIG.addToLibrary).length, 1, "added more than once");
  assert.deepEqual(w.core.rec.hearts, [], "a heart was written");
  // In the library now (the fake adds it): believed, and said where.
  assert.ok(await until(() => w.s1.adder.state("Selected Ambient Works 85-92", "Aphex Twin").state === "in-library"));
});

test("2.0.11-t1: a title that carries its edition is searched for again without it, as Roon's search finds it, and the album of the whole title added", async (t) => {
  // The owner's server finds nothing for "Satyricon (Deluxe) Satyricon" (as for "Pink Flag (2006 Remastered Version) Wire", 2.0.8-t11).
  const w = await rig(t, { editionBlind: true });
  assert.deepEqual(await w.s1.adder.add({ title: "Satyricon (Deluxe)", artist: "Satyricon", service: "qobuz" }), { state: "waiting", via: "roon", from: "qobuz" });
  assert.deepEqual(w.core.rec.searches.map((x) => x.terms), ["Satyricon (Deluxe) Satyricon", "Satyricon Satyricon"]);
  assert.ok(await until(() => w.core.rec.adds.length === 1), "the add never reached the server");
  // The Deluxe, not the album of the bare title the second search found beside it.
  assert.deepEqual(w.core.rec.adds, [{ profile: "2", albums: ["8000000000007"] }]);
  // Found by neither: said as before, after both searches; a title with no edition is searched once.
  assert.equal((await w.s1.adder.add({ title: "Nothing Like It (Deluxe)", artist: "Nobody", service: "qobuz" })).notSent,
    "Your server's search didn't find this album on TIDAL or Qobuz.");
  assert.deepEqual(w.core.rec.searches.slice(2).map((x) => x.terms), ["Nothing Like It (Deluxe) Nobody", "Nothing Like It Nobody"]);
  await w.s1.adder.add({ title: "Homogenic", artist: "Björk", service: "qobuz" });
  await w.s1.adder.add({ title: "Nothing Like It", artist: "Nobody", service: "qobuz" });   // found by neither, and no edition to drop
  assert.deepEqual(w.core.rec.searches.slice(4).map((x) => x.terms), ["Homogenic Björk", "Nothing Like It Nobody"]);
  // A title Roon writes otherwise: not added, and the log names what the search gave (the review), for the next report.
  assert.ok((await w.s1.adder.add({ title: "Satyricon (Live)", artist: "Satyricon", service: "qobuz" })).notSent);
  assert.deepEqual(w.logs.filter((l) => l.startsWith("not added")), [
    `not added "Nothing Like It (Deluxe)" (qobuz): Your server's search didn't find this album on TIDAL or Qobuz. Its search gave nothing.`,
    `not added "Nothing Like It" (qobuz): Your server's search didn't find this album on TIDAL or Qobuz. Its search gave nothing.`,
    `not added "Satyricon (Live)" (qobuz): Your server's search didn't find this album on TIDAL or Qobuz. Its search gave "Satyricon (Deluxe)" (Satyricon), "Satyricon" (Satyricon).`]);
});

test("2.0.11-t1: the second search is asked only while the graph has room for it (§9.1) — else why not, not \"not found\"", async (t) => {
  const w = await rig(t, { editionBlind: true });
  const s = w.link.session();
  const call = s.g.call.bind(s.g);
  // The first search leaves the graph short of room: nothing more may be asked on this connection.
  s.g.call = async (oid, sig, args) => { const r = await call(oid, sig, args); if (sig === SIG.unifiedSearch) s.graph.maxObjects = s.graph.objects.size + 10; return r; };
  assert.match((await w.s1.adder.add({ title: "Satyricon (Deluxe)", artist: "Satyricon", service: "qobuz" })).notSent, /objects of room left/);
  assert.deepEqual(w.core.rec.searches.map((x) => x.terms), ["Satyricon (Deluxe) Satyricon"]);
  assert.deepEqual(w.core.rec.adds, []);
});

test("2.0.11-t1: a title with its edition that the search finds whole is searched for once", async (t) => {
  const w = await rig(t);
  assert.deepEqual(await w.s1.adder.add({ title: "Satyricon (Deluxe)", artist: "Satyricon", service: "qobuz" }), { state: "waiting", via: "roon", from: "qobuz" });
  assert.deepEqual(w.core.rec.searches.map((x) => x.terms), ["Satyricon (Deluxe) Satyricon"]);
});

test("an album on both services: the copy on the service asked for is the one added", async (t) => {
  const w = await rig(t);
  assert.deepEqual(await w.s1.adder.add({ title: "Selected Ambient Works 85-92", artist: "Aphex Twin", service: "qobuz" }), { state: "waiting", via: "roon", from: "qobuz" });
  assert.ok(await until(() => w.core.rec.adds.length === 1));
  assert.deepEqual(w.core.rec.adds, [{ profile: "2", albums: ["8000000000003"] }], "the TIDAL copy added for a Qobuz page");
});

test("nothing is sent for an album already in the library, or one the search can't name on either service — said where it found it", async (t) => {
  const w = await rig(t);
  assert.deepEqual(await w.s1.adder.add({ title: "Mezzanine", artist: "Massive Attack", service: "tidal" }), { state: "in-library" });
  // A TIDAL copy without an id is not passed over for Qobuz's (the review): as before, today's way takes it.
  const noId = await w.s1.adder.add({ title: "Kid A", artist: "Radiohead", service: "tidal" });
  assert.equal(noId.notSent, "Your server's search found this album on TIDAL, without the id an add names it by.");
  const unnamed = await w.s1.adder.add({ title: "Nameless", artist: "Nobody", service: "qobuz" });
  assert.equal(unnamed.notSent, "Your server's search found this album only from a source your server didn't name, not on TIDAL or Qobuz.");
  const none = await w.s1.adder.add({ title: "Nothing Like It", artist: "Nobody", service: "qobuz" });
  assert.equal(none.notSent, "Your server's search didn't find this album on TIDAL or Qobuz.");
  await new Promise((r) => { setTimeout(r, 200); });
  assert.deepEqual(w.core.rec.adds, [], "something was added");
});

test("asked from TIDAL, an album Roon's search has only on Qobuz: the Qobuz copy is added, and said (the owner, 2026-10-21)", async (t) => {
  const w = await rig(t);
  // The owner's report (v1.9.43): "Hippies, Thugs and Heroes" on a TIDAL page, found by Roon's search on Qobuz alone.
  assert.deepEqual(await w.s1.adder.add({ title: "Homogenic", artist: "Björk", service: "tidal" }), { state: "waiting", via: "roon", from: "qobuz" });
  assert.ok(await until(() => w.core.rec.adds.length === 1), "the Qobuz copy was not added");
  assert.deepEqual(w.core.rec.adds, [{ profile: "2", albums: ["8000000000001"] }]);
  // Both copies there: the one asked for, still.
  assert.deepEqual(await w.s1.adder.add({ title: "Selected Ambient Works 85-92", artist: "Aphex Twin", service: "tidal" }), { state: "waiting", via: "roon", from: "tidal" });
  assert.ok(await until(() => w.core.rec.adds.length === 2));
  assert.deepEqual(w.core.rec.adds[1].albums, ["8000000000000"], "the other service's copy taken when the one asked for was there");
});

test("an add the server does not bear out is 'not taken' after three minutes, and can be sent again", async (t) => {
  const w = await rig(t, { addIgnored: true });
  // The adder's clock is the stage's, which the test moves.
  assert.deepEqual(await w.s1.adder.add({ title: "Selected Ambient Works 85-92", artist: "Aphex Twin", service: "tidal" }), { state: "waiting", via: "roon", from: "tidal" });
  assert.ok(await until(() => w.core.rec.adds.length === 1));
  const st = w.s1.adder.state("Selected Ambient Works 85-92", "Aphex Twin");
  assert.equal(st.state, "waiting");
  w.tick(3 * 60 * 1000 - 1);
  assert.equal(w.s1.adder.state("Selected Ambient Works 85-92", "Aphex Twin").state, "waiting", "not taken before its three minutes");
  w.tick(2);
  assert.deepEqual(w.s1.adder.state("Selected Ambient Works 85-92", "Aphex Twin"), { state: "not-taken" });
  assert.deepEqual(await w.s1.adder.add({ title: "Selected Ambient Works 85-92", artist: "Aphex Twin", service: "tidal" }), { state: "waiting", via: "roon", from: "tidal" });
  assert.ok(await until(() => w.core.rec.adds.length === 2), "a second add was not sent");
});

test("native mode off: nothing searched, nothing sent, and nothing to explain — today's way takes over", async (t) => {
  const w = await rig(t, {}, { off: true });
  const out = await w.s1.adder.add({ title: "Selected Ambient Works 85-92", artist: "Aphex Twin", service: "tidal" });
  assert.deepEqual(out, { off: true });
  assert.deepEqual(w.core.rec.searches, []);
  assert.deepEqual(w.core.rec.adds, []);
  assert.deepEqual(w.s1.adder.state("Selected Ambient Works 85-92", "Aphex Twin"), { state: "none" });
});

// ---- the review (v1.9.41): what can go wrong between the search and the add, against a stub session ----------
const { createAdder } = require("../../lib/roon-direct/adder");
const { NOBODY, WHY_NOBODY } = require("../../lib/roon-direct/session");

function stubbed(o = {}) {
  const sent = [];
  const profile = (id, name) => ({ oid: id === "cafebabe" ? 2n : 12n, typeName: "Sooloos.Broker.Api.Profile",
    fields: { "System.Sooid Sooloos.Broker.Api.Profile::ProfileId": Buffer.from(id, "hex"), "string Sooloos.Broker.Api.Profile::Name": name } });
  const session = { g: { uncertain: () => "", defineType: () => 1, callNoReply: (oid, sig, args) => { sent.push(sig); return o.closed ? false : true; } },
    graph: { ofType: () => [{ oid: 9n }] },
    root: { library: { oid: 3n }, profileId: null, profiles: o.twoProfiles ? [profile("cafebabe", "Owner"), profile("deadbeef", "Guest")] : [profile("cafebabe", "Owner")] } };
  const hit = { title: "Syro", artist: "Aphex Twin", contentSource: 128, albumId: "8000000000009", inLibrary: false };
  const adder = createAdder({ link: { session: () => session }, inTurn: (fn) => (o.throwsIn ? Promise.reject(new Error("the turn failed")) : fn()), on: () => true, keyOf, profile: () => o.chosen || null,
    inLibrary: () => null, now: () => 0,
    finder: { searchIn: async () => {
      if (o.unanswered) throw new Error("no answer in 15000 ms");
      if (o.none) return { finding: { verdict: "not-found" }, hits: [], same: [], pick: null };
      return { finding: { verdict: "found" }, hits: [hit], same: [hit], pick: { hit, from: "tidal" } };
    } } });
  return { adder, sent };
}
const SYRO = { title: "Syro", artist: "Aphex Twin", service: "tidal" };

test("the review: an add that never left Rouen, a search not answered, Rouen's first profile not paired, or a device with no Roon profile is not sent — each said, for today's way", async () => {
  const closed = stubbed({ closed: true });
  assert.match((await closed.adder.add(SYRO)).notSent, /closed before the add could be sent/);
  assert.deepEqual(closed.adder.state("Syro", "Aphex Twin"), { state: "none" }, "an add that never left counted as sent");
  const unanswered = stubbed({ unanswered: true });
  assert.match((await unanswered.adder.add(SYRO)).notSent, /search didn't answer: no answer in 15000 ms/);
  assert.deepEqual(unanswered.sent, []);
  const two = stubbed({ twoProfiles: true });
  assert.match((await two.adder.add(SYRO)).notSent, /^Pair Rouen's first profile/);
  assert.deepEqual(two.sent, [], "added for whichever profile came first");
  // §13.2: a device on Guest, or on a profile paired with none, adds for no one, on a server of one Roon profile too.
  const nobody = stubbed({ chosen: NOBODY });
  assert.equal((await nobody.adder.add(SYRO)).notSent, WHY_NOBODY);
  assert.deepEqual(nobody.sent, [], "added for the server's first profile");
  const chosen = stubbed({ twoProfiles: true, chosen: "deadbeef" });
  assert.deepEqual(await chosen.adder.add(SYRO), { state: "waiting", via: "roon", from: "tidal" });
  assert.deepEqual(chosen.sent, [SIG.addToLibrary]);
  // Made another way since (a service favourite): its old add no longer followed.
  chosen.adder.forget("Syro", "Aphex Twin");
  assert.deepEqual(chosen.adder.state("Syro", "Aphex Twin"), { state: "none" });
});

// v1.9.63 (native-remote.md §13): the status board's Add to library row — the last add, taken or why not. An album the
// services don't have is not a fault; one not sent is.
test("THE one for v1.9.63: the last add, for the board — taken; not found (no fault); not sent (a fault)", async () => {
  const w = stubbed();
  assert.equal(w.adder.lastAdd(), null, "an add before any was asked");
  await w.adder.add(SYRO);
  assert.deepEqual(w.adder.lastAdd(), { ok: true, why: null, at: 0, title: "Syro" });
  const none = stubbed({ none: true });
  await none.adder.add(SYRO);
  assert.deepEqual(none.adder.lastAdd(), { ok: true, why: "Your server's search didn't find this album on TIDAL or Qobuz.", at: 0, title: "Syro" });
  const closed = stubbed({ closed: true });
  await closed.adder.add(SYRO);
  assert.equal(closed.adder.lastAdd().ok, false, "an add that never left counted as taken");
  assert.match(closed.adder.lastAdd().why, /closed before the add could be sent/);
  // An add that throws (the second review): the board doesn't keep the last one's green.
  const thrown = stubbed({ throwsIn: true });
  await assert.rejects(thrown.adder.add(SYRO));
  assert.deepEqual([thrown.adder.lastAdd().ok, thrown.adder.lastAdd().why], [false, "the turn failed"]);
});
