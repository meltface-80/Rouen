"use strict";
// ---------------------------------------------------------------------------
// N2c-2 (lib/roon-direct/later.js, v1.9.45, native-remote.md §10.4): Roon's
// own Listen Later in place of Rouen's — read, an album put on it and taken
// off it by Library::SetListenLaterState, each believed once GetListenLater
// shows it — end to end over the link against the fake server
// (test/lib/fake-roon-later.js), which reads the call strictly. The fake is
// not evidence that the real server takes this form: the owner's Roon app
// showing the album is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createStage1 } = require("../../lib/roon-direct/stage1");
const { createLink } = require("../../lib/roon-direct/link");
const { readAlbumsOn } = require("../../lib/roon-direct/albums");
const { createLater, entriesOf } = require("../../lib/roon-direct/later");
const { setHousehold, NOBODY, WHY_NOBODY } = require("../../lib/roon-direct/session");
const { startFakeCore } = require("../lib/fake-roon-core");
const { dotnetGuidBytes } = require("../../lib/roon-direct/brokerid");
const { CORE_ID, LIBRARY, assertTidy } = require("../lib/roon-direct-fixtures");
const { loadIndexFunctions } = require("../lib/extract");
// Rouen's own album key, as index.js gives native mode (stage1's keyOf is albumKeys' first; albumKey is the same for these).
const { albumKey } = loadIndexFunctions(["albumKey", "normalize", "canonText", "canonArtist"], {});

const keyOf = (title, artist) => (title ? `${title.toLowerCase()}||${artist.toLowerCase()}` : null);
const until = async (fn) => { for (let i = 0; i < 250 && !fn(); i++) await new Promise((r) => { setTimeout(r, 20); }); return fn(); };
const CATALOG = [
  { title: "Selected Ambient Works 85-92", artist: "Aphex Twin", source: "tidal" },
  { title: "Homogenic", artist: "Björk", source: "qobuz" },
  { title: "Kid A", artist: "Radiohead", source: "tidal", noAlbumId: true },
  { title: "+", artist: "Ed Sheeran", source: "tidal" },   // v1.9.49: a title Rouen's key can't name
  { title: "Satyricon (Deluxe)", artist: "Satyricon", source: "qobuz" },   // 2.0.11-t1: a title that carries its edition
];
const LIB_ID = (i) => String(7000000000000n + BigInt(i));
const CAT_ID = (j) => String(8000000000000n + BigInt(j));

async function rig(t, faults, o = {}) {
  const albums = LIBRARY.map((a) => Object.assign({}, a));
  const listenLater = (o.later || [{ catalog: 0 }, { library: 2 }]).map((x) => Object.assign({}, x));
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, catalog: CATALOG, listenLater,
    faults: Object.assign({ sentOnce: true }, faults) });
  // The household's Roon profile (profiles.md §13.2): Rouen's first profile's pairing.
  if (o.profile) { setHousehold(() => /** @type {string} */ (o.profile)); t.after(() => setHousehold(() => null)); }
  let s1 = null;
  const reads = [];
  let changes = 0;
  const link = createLink({ core: () => ({ host: "127.0.0.1", coreId: CORE_ID }), port: core.port, timeoutMs: 1500,
    settleMs: 800, retryFirstMs: 100, onUp: () => s1.linkUp() });
  s1 = createStage1({
    settings: { load: () => null, save() {} }, cache: { read: () => null, write() {}, remove() {} },
    core: () => ({ host: "127.0.0.1", coreId: CORE_ID, coreVersion: "2.0" }), rouenVersion: "1.9.45",
    records: () => [], keyOf: o.keyOf || keyOf, link, minGapMs: 0, onLaterChange: () => { changes++; },
    read: async (s, ro) => { const r = await readAlbumsOn(s, Object.assign({ timeoutMs: 1000 }, ro)); reads.push(r.ok); return r; },
    requestProfile: o.requestProfile,
  });
  t.after(async () => { s1.turnOff(); await core.close(); });
  // Off: native mode is always on since 2.0.6-t21 (roon-native.md §11); off is the one-time choice's No.
  if (o.off) { s1.turnOff(); return { core, s1, link, listenLater }; }
  s1.turnOn();
  assert.ok(await until(() => reads.length >= 1 && s1.albums()), "the library was never read");
  // later.js with short waits, on the same connection (a test sends nothing else at the same time).
  const quick = createLater({ reader: s1.later, link, inTurn: (fn) => fn(), on: () => true, profile: o.requestProfile ? () => s1.actingFor() : () => null, chosen: () => (o.profile || null), albums: () => s1.albums(),
    finder: s1.finder, keyOf: o.keyOf || keyOf, confirmMs: 300, pollMs: 50, first: o.first ? s1.firstWrites : undefined });
  return { core, s1, link, listenLater, quick, changes: () => changes };
}

test("THE one for N2c-2: Roon's list read; a library album and a catalogue album put on it, one taken off — each believed once the list shows it", async (t) => {
  const w = await rig(t);
  const l = w.s1.listenLater;
  const first = await l.list();
  assert.deepEqual(first.entries.map((e) => [e.title, e.artist, e.service, e.inLibrary, e.albumId]), [
    ["Mezzanine", "Massive Attack", "tidal", true, LIB_ID(2)],
    ["Selected Ambient Works 85-92", "Aphex Twin", "tidal", false, CAT_ID(0)],
  ], "newest first: the library album was put aside after the TIDAL one");
  assert.equal(l.has({ title: "selected ambient works 85-92", artist: "aphex twin" }), true);
  assert.equal(l.has({ title: "Dummy", artist: "Portishead" }), false);

  // A library album: named by the AlbumId the library read keeps, no search.
  assert.deepEqual(await l.set({ title: "Dummy", artist: "Portishead" }, true), { ok: true, on: true, albumId: LIB_ID(3) });
  // A catalogue album: found by your server's search (the copy on the service asked, else the other's).
  assert.deepEqual(await l.set({ title: "Homogenic", artist: "Björk", service: "tidal" }, true), { ok: true, on: true, albumId: CAT_ID(1) });
  // Taken off: by the id Roon's list gave it.
  assert.deepEqual(await l.set({ title: "Mezzanine", artist: "Massive Attack" }, false), { ok: true, on: false, albumId: LIB_ID(2) });
  assert.deepEqual(w.core.rec.laterSets, [
    { profile: "cafebabe", albums: [LIB_ID(3)], state: 1 },
    { profile: "cafebabe", albums: [CAT_ID(1)], state: 1 },
    { profile: "cafebabe", albums: [LIB_ID(2)], state: 0 },
  ]);
  assert.deepEqual(w.core.rec.searches.map((x) => x.terms), ["Homogenic Björk"], "a library album was searched for");
  assert.deepEqual((await l.list(0)).entries.map((e) => e.title), ["Homogenic", "Dummy", "Selected Ambient Works 85-92"]);
  assert.ok(w.changes() >= 3, "every open screen told of each change");
  // Off a list that doesn't hold it: nothing sent.
  assert.deepEqual(await l.set({ title: "Blue", artist: "Joni Mitchell" }, false), { ok: true, on: false });
  assert.equal(w.core.rec.laterSets.length, 3);
  assertTidy(w.core.rec);
});

test("not sent — said, for today's way: not found, no id, refused, several profiles and Rouen's first paired with none, a device with none; native mode off: nothing to say", async (t) => {
  const w = await rig(t);
  assert.match((await w.s1.listenLater.set({ title: "Nothing Like It", artist: "Nobody" }, true)).notSent, /didn't find this album on TIDAL or Qobuz/);
  assert.match((await w.s1.listenLater.set({ title: "Kid A", artist: "Radiohead", service: "tidal" }, true)).notSent, /not with the id/);
  assert.deepEqual(w.core.rec.laterSets, []);
  const refused = await rig(t, { refuseLaterSet: true });
  assert.match((await refused.s1.listenLater.set({ title: "Dummy", artist: "Portishead" }, true)).notSent, /refused it \("Refused"\)/);
  const two = await rig(t, { twoProfiles: true });
  assert.match((await two.s1.listenLater.set({ title: "Dummy", artist: "Portishead" }, true)).notSent, /^Pair Rouen's first profile/);
  assert.deepEqual(two.core.rec.laterSets, []);
  // §13.2: a device with no Roon profile of its own (Guest, unpaired) puts nothing on anyone's list, on a server of one too.
  const none = await rig(t, {}, { requestProfile: () => NOBODY });
  assert.equal((await none.s1.listenLater.set({ title: "Dummy", artist: "Portishead" }, true)).notSent, WHY_NOBODY);
  assert.deepEqual(none.core.rec.laterSets, [], "put on the household's list for a device with none");
  const off = await rig(t, {}, { off: true });
  assert.deepEqual(await off.s1.listenLater.set({ title: "Dummy", artist: "Portishead" }, true), { off: true });
  assert.equal(off.s1.listenLater.has({ title: "Dummy", artist: "Portishead" }), null, "native mode off: Rouen's own list says");
});

test("sent and not shown: said, never believed", async (t) => {
  const w = await rig(t, { laterSetIgnored: true });
  assert.match((await w.quick.set({ title: "Dummy", artist: "Portishead" }, true)).notShown, /didn't show it on the list/);
  assert.match((await w.quick.set({ title: "Mezzanine", artist: "Massive Attack" }, false)).notShown, /didn't show it taken off/);
  assert.equal(w.core.rec.laterSets.length, 2);
});

test("Rouen's own list moved onto Roon's: already there and the ones it took handed back to leave Rouen's list; the rest stay, said", async (t) => {
  const w = await rig(t);
  const rows = [{ title: "Selected Ambient Works 85-92", artist: "Aphex Twin" }, { title: "Moon Safari", artist: "Air" },
    { title: "Homogenic", artist: "Björk", service: "qobuz" }, { title: "Nothing Like It", artist: "Nobody" }];
  const moved = [];
  assert.equal(w.quick.listedOn(), null, "nothing read yet: no connection to move on");
  assert.deepEqual(w.quick.move(rows, (x) => moved.push(x.title)), { running: true, total: 4 });
  assert.match(w.quick.move(rows, () => {}).error, /already being moved/);
  assert.ok(await until(() => !w.quick.moveProgress().running));
  assert.deepEqual(w.quick.moveProgress().done.map((d) => [d.title, d.result]), [
    ["Selected Ambient Works 85-92", "already"], ["Moon Safari", "moved"], ["Homogenic", "moved"], ["Nothing Like It", "failed"]]);
  assert.deepEqual(moved, ["Selected Ambient Works 85-92", "Moon Safari", "Homogenic"], "only what Roon's list shows leaves Rouen's");
  assert.match(w.quick.moveProgress().done[3].why, /didn't find this album/);
  assert.deepEqual(w.core.rec.laterSets.map((x) => x.albums), [[LIB_ID(6)], [CAT_ID(1)]]);
  assert.equal(typeof w.quick.listedOn(), "number", "read on this connection, named by its number");
});

test("sent for the move and not shown: stays on Rouen's list, said", async (t) => {
  const w = await rig(t, { laterSetIgnored: true });
  const moved = [];
  w.quick.move([{ title: "Moon Safari", artist: "Air" }], (x) => moved.push(x.title));
  assert.ok(await until(() => !w.quick.moveProgress().running));
  assert.deepEqual(w.quick.moveProgress().done.map((d) => [d.result, d.why]), [["not-shown", "Your server took it, but its Listen Later didn't show it."]]);
  assert.deepEqual(moved, []);
});

test("only albums still to listen to, newest first; one with no id is left out", () => {
  const a = (title, albumId) => ({ title, artist: "X", source: "TIDAL", inLibrary: false, albumId, imageKey: null });
  const out = entriesOf([
    { state: 1, at: "2026-10-21T00:00:00.001Z", album: a("Old", "1") },
    { state: 2, at: "2026-10-21T00:00:00.009Z", album: a("Played", "2") },
    { state: 1, at: "2026-10-21T00:00:00.005Z", album: a("New", "3") },
    { state: 1, at: null, album: a("No id", null) },
    { state: 1, at: null, track: "A track", album: null },
  ]);
  assert.deepEqual(out.map((e) => [e.title, e.service]), [["New", "tidal"], ["Old", "tidal"]]);
});

// The review (v1.9.45): a read that fails or answers oddly never leaves a change half-said, nor swaps the list shown.
test("a read that throws, or answers with no list: not read, never a rejection; this connection's last list kept meanwhile", async () => {
  let mode = "ok", clock = 0;
  const item = { state: 1, at: null, album: { title: "Dummy", artist: "Portishead", source: "TIDAL", inLibrary: true, albumId: "7", imageKey: null } };
  const reader = { async read() {
    if (mode === "throw") throw new Error("timed out");
    if (mode === "notList") return { read: true, complete: true, list: { notList: true, items: [] } };
    return { read: true, complete: true, list: { items: [item] } };
  } };
  const sent = [];
  // A session as later.js uses one; its call answers "Success", and the reads after it fail.
  const s = { g: { uncertain: () => false, defineType: () => 1, call: async (oid, sig) => { sent.push(sig); mode = "throw"; return { success: true }; } },
    root: { profiles: [], profileId: Buffer.from("cafebabe", "hex"), library: { oid: 1n } },
    graph: { ofType: () => [{ oid: 9n }], maxObjects: 1e6, objects: { size: 0 } } };
  const make = (sess) => createLater({ reader, link: { session: () => sess }, inTurn: (fn) => fn(), on: () => true, profile: () => null,
    albums: () => [{ title: "Blue", artist: "Joni Mitchell", albumId: "2" }], finder: /** @type {any} */ ({}), keyOf,
    now: () => clock++, confirmMs: 100, pollMs: 10 });   // each look at the clock a millisecond on
  const l = make(s);
  assert.deepEqual((await l.list()).entries.map((e) => e.title), ["Dummy"]);
  clock = 60000;
  mode = "notList";
  assert.deepEqual((await l.list()).entries.map((e) => e.title), ["Dummy"], "a list that isn't one taken as empty");
  mode = "throw";
  assert.deepEqual((await l.list()).entries.map((e) => e.title), ["Dummy"], "a failed read swapped this connection's list for nothing");
  // Sent, then the reads that would confirm it fail: said as not shown — never thrown, so never kept on Rouen's list too.
  mode = "ok";
  const out = await l.set({ title: "Blue", artist: "Joni Mitchell" }, true);
  assert.equal(sent.length, 1);
  assert.match(out.notShown, /didn't show it/);
  // Read on one connection: says nothing on another until read there.
  let now = s;
  const moved = createLater({ reader, link: { session: () => now }, inTurn: (fn) => fn(), on: () => true, profile: () => null, albums: () => null,
    finder: /** @type {any} */ ({}), keyOf });
  mode = "ok";
  await moved.list();
  assert.equal(moved.has({ title: "Dummy", artist: "Portishead" }), true);
  now = Object.assign({}, s);
  assert.equal(moved.has({ title: "Dummy", artist: "Portishead" }), null, "another connection's list said for this one");
});

// v1.9.49: Ed Sheeran's "+" — Rouen's own key can't name it. Not in the library: found by your server's search all the
// same (find.js judges it as written), put on Roon's list by its AlbumId, seen there, and taken off — with Rouen's real key.
test("an album whose title Rouen's key can't name: searched for, put on Roon's list, found there, taken off", async (t) => {
  assert.equal(albumKey("+", "Ed Sheeran"), null, "precondition");
  const w = await rig(t, {}, { keyOf: albumKey, later: [] });
  assert.deepEqual(await w.s1.listenLater.set({ title: "+", artist: "Ed Sheeran", service: "tidal" }, true), { ok: true, on: true, albumId: CAT_ID(3) });
  assert.deepEqual(w.core.rec.laterSets.map((x) => [x.albums, x.state]), [[[CAT_ID(3)], 1]]);
  assert.equal(w.s1.listenLater.has({ title: "+", artist: "ed sheeran" }), true, "case aside");
  assert.equal(w.s1.listenLater.has({ title: "×", artist: "Ed Sheeran" }), false, "another title Rouen's key can't name taken for it");
  assert.deepEqual(await w.s1.listenLater.set({ title: "+", artist: "Ed Sheeran" }, false), { ok: true, on: false, albumId: CAT_ID(3) });
  assert.deepEqual(w.core.rec.laterSets.map((x) => [x.albums, x.state]), [[[CAT_ID(3)], 1], [[CAT_ID(3)], 0]]);
});

test("2.0.11-t1: an album whose title carries its edition is searched for again without it, as Roon's search finds it, and put on Roon's list", async (t) => {
  // The owner's server finds nothing for a title with its edition (find.js searchOne; the add's test has the rest).
  const w = await rig(t, { editionBlind: true }, { later: [] });
  assert.deepEqual(await w.s1.listenLater.set({ title: "Satyricon (Deluxe)", artist: "Satyricon", service: "qobuz" }, true), { ok: true, on: true, albumId: CAT_ID(4) });
  assert.deepEqual(w.core.rec.searches.map((x) => x.terms), ["Satyricon (Deluxe) Satyricon", "Satyricon Satyricon"]);
  assert.deepEqual(w.core.rec.laterSets.map((x) => [x.albums, x.state]), [[[CAT_ID(4)], 1]]);
});

// 2.0.7-t4 (profiles.md §5): a device linked to another Roon profile reads that profile's Listen later, and each
// profile's list is kept apart, so one device's read never stands in for another's.
test("P2: each Roon profile's Listen later is read for it and kept apart", async (t) => {
  let acting = null;
  const w = await rig(t, { twoProfiles: true }, { profile: "cafebabe", requestProfile: () => acting });
  const asks = () => w.core.rec.laterAsks.map((a) => a.profile);
  assert.ok("entries" in await w.quick.list());
  const owner = asks().at(-1);
  acting = "deadbeef";
  assert.ok("entries" in await w.quick.list());
  assert.equal(asks().length, 2, "the chosen profile's list stood in for the linked device's");
  assert.notEqual(asks().at(-1), owner, "read for the chosen profile, not the device's");
  acting = null;
  assert.ok("entries" in await w.quick.list());
  acting = "deadbeef";
  assert.ok("entries" in await w.quick.list());
  assert.equal(asks().length, 2, "a profile's fresh list was read again: one cache for all");
});

test("P2, the review: a linked device's Listen later is read the first time the album view asks, not left to Rouen's own", async (t) => {
  // As the app runs it: the device's Roon profile carried by its request (lib/profiles/context.js), whatever runs after.
  const { asDevice, deviceRoon } = require("../../lib/profiles/context");
  const w = await rig(t, { twoProfiles: true }, { profile: "cafebabe", requestProfile: deviceRoon });
  const mezz = { title: "Mezzanine", artist: "Massive Attack" };
  const asks = () => w.core.rec.laterAsks.map((a) => a.profile);
  const before = asks().length;
  assert.equal(asDevice("deadbeef", () => w.quick.has(mezz)), null, "nothing read yet: nothing to say");
  assert.ok(await until(() => asks().length > before), "THE one: never read, so Rouen's own list answered for good");
  assert.ok(await until(() => asDevice("deadbeef", () => w.quick.has(mezz)) !== null));
  assert.deepEqual(asks().slice(before), ["12"], "read for another profile than the device's");
  w.quick.has(mezz);
  await new Promise((r) => { setTimeout(r, 100); });
  assert.deepEqual(asks().slice(before), ["12"], "the household's list read from the album view: the route's timer keeps it, as before");
});

test("§13.2, the review: a device with no Roon profile asks for no read of Roon's list — each would hold the reader every profile shares", async () => {
  let reads = 0;
  const reader = { async read() { reads++; return { read: true, complete: true, list: { items: [] } }; } };
  const later = createLater({ reader, link: { session: () => ({}) }, inTurn: (fn) => fn(), on: () => true, profile: () => NOBODY, chosen: () => null,
    albums: () => null, finder: /** @type {any} */ ({}), keyOf, confirmMs: 0, pollMs: 1 });
  assert.deepEqual(await later.list(), { notRead: WHY_NOBODY });
  assert.equal(later.entryOf({ title: "Dummy", artist: "Portishead" }), null);
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(reads, 0, "THE one: a read asked for a device with none");
});

// 2.1.1-t10 (gap 5, roon-native.md §3): the first change to Roon's Listen later since an update, read back before a second.
const laterState = (w) => w.s1.firstWrites.status().kinds.find((k) => k.kind === "later");

test("the first change since an update: shown, checked, and the next goes as before", async (t) => {
  const w = await rig(t, {}, { first: true });
  assert.equal(laterState(w).state, "unused");
  assert.deepEqual(await w.quick.set({ title: "Dummy", artist: "Portishead" }, true), { ok: true, on: true, albumId: LIB_ID(3) });
  assert.equal(laterState(w).state, "checked");
  assert.equal((await w.quick.set({ title: "Dummy", artist: "Portishead" }, false)).ok, true);
});

test("the first read and not shown: off until an update, said; the next is not sent, nor is a move's", async (t) => {
  const w = await rig(t, { laterSetIgnored: true }, { first: true });
  const r = await w.quick.set({ title: "Dummy", artist: "Portishead" }, true);
  assert.match(r.notShown, /didn't show "Dummy" on it after Rouen's first change to it since the last update, so Rouen keeps Listen later itself/);
  assert.deepEqual([laterState(w).state, laterState(w).why], ["off", r.notShown]);
  assert.deepEqual(await w.quick.set({ title: "Moon Safari", artist: "Air" }, true), { notSent: r.notShown });
  w.quick.move([{ title: "Moon Safari", artist: "Air" }], () => {});
  assert.ok(await until(() => !w.quick.moveProgress().running));
  assert.deepEqual(w.quick.moveProgress().done.map((d) => [d.result, d.why]), [["failed", r.notShown]]);
  assert.equal(w.core.rec.laterSets.length, 1, "sent while Listen later is off");
});

test("the review: a second change while the first is read back waits for it, then goes, or is refused once it is off; one never sent leaves the next as the first", async (t) => {
  // Two Smart Picks put aside at once (index.js runs their puts together): the second is sent once the first shows, not
  // kept on Rouen's own list, where it would not be shown while your server's list is.
  const s = await rig(t, {}, { first: true });
  const both = await Promise.all([s.quick.set({ title: "Dummy", artist: "Portishead" }, true), s.quick.set({ title: "Moon Safari", artist: "Air" }, true)]);
  assert.deepEqual(both.map((x) => "ok" in x && x.ok), [true, true], "both sent: " + JSON.stringify(both));
  assert.equal(s.core.rec.laterSets.length, 2);
  assert.equal(laterState(s).state, "checked");
  const w = await rig(t, { laterSetIgnored: true }, { first: true });
  const a = w.quick.set({ title: "Dummy", artist: "Portishead" }, true);
  assert.ok(await until(() => w.core.rec.laterSets.length === 1));
  const second = await w.quick.set({ title: "Moon Safari", artist: "Air" }, true);
  const first = await a;
  assert.ok("notShown" in first);
  assert.deepEqual(second, { notSent: first.notShown }, "the first read back otherwise: the second hears it is off");
  assert.equal(w.core.rec.laterSets.length, 1);
  const r = await rig(t, { refuseLaterSet: true }, { first: true });
  assert.ok("notSent" in (await r.quick.set({ title: "Dummy", artist: "Portishead" }, true)));
  assert.equal(laterState(r).state, "unused", "a refusal read as the server showing otherwise");
  assert.ok("notSent" in (await r.quick.set({ title: "Moon Safari", artist: "Air" }, true)));
  assert.equal(r.core.rec.laterSets.length, 2, "the next after one never sent was held back");
});

test("a move: the first since an update goes alone and is read back; read back otherwise, the rest stay on Rouen's list", async (t) => {
  const rows = [{ title: "Moon Safari", artist: "Air" }, { title: "Homogenic", artist: "Björk", service: "qobuz" }];
  const w = await rig(t, {}, { first: true });
  const moved = [];
  w.quick.move(rows, (x) => moved.push(x.title));
  assert.ok(await until(() => !w.quick.moveProgress().running));
  assert.deepEqual(moved, ["Moon Safari", "Homogenic"]);
  assert.equal(laterState(w).state, "checked");
  const o = await rig(t, { laterSetIgnored: true }, { first: true });
  o.quick.move(rows, () => {});
  assert.ok(await until(() => !o.quick.moveProgress().running));
  const done = o.quick.moveProgress().done;
  assert.deepEqual(done.map((d) => d.result), ["not-shown", "failed"]);
  assert.equal(done[1].why, laterState(o).why);
  assert.equal(o.core.rec.laterSets.length, 1, "the rest sent after the first was read back otherwise");
});

test("the review: Rouen's own list moving while a change's first is read back waits for it, its albums not marked failed", async (t) => {
  const w = await rig(t, {}, { first: true });
  // Another device's first change since the update, being read back while the move starts (held here until it is).
  assert.deepEqual(w.s1.firstWrites.gate("later"), { go: true, first: true });
  const moved = [];
  w.quick.move([{ title: "Moon Safari", artist: "Air" }, { title: "Homogenic", artist: "Björk", service: "qobuz" }], (x) => moved.push(x.title));
  await new Promise((r) => { setTimeout(r, 300); });
  assert.equal(w.quick.moveProgress().running, true, "it waits");
  assert.equal(w.core.rec.laterSets.length, 0, "nothing sent meanwhile");
  w.s1.firstWrites.shown("later");
  assert.ok(await until(() => !w.quick.moveProgress().running));
  assert.deepEqual(w.quick.moveProgress().done.map((d) => [d.title, d.result]), [["Moon Safari", "moved"], ["Homogenic", "moved"]]);
  assert.deepEqual(moved, ["Moon Safari", "Homogenic"]);
});
