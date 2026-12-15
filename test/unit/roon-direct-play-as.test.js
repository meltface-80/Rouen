"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t35 (dev/design/profiles.md §13.2, the owner, 2026-12-15, on issue #650: "plays should go as the linked Roon
// profile"): a play sent natively names the Roon profile paired with the playing device's Rouen profile; Guest, one
// paired with none and a pairing the server no longer has play as the household's. Stage 1's playAs, and the plays
// through stage 1 to the fake server (fake-roon-transport.js records whose each play is). The fakes are not evidence
// that the real server keeps a play in that profile's history: the owner's server is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createStage1 } = require("../../lib/roon-direct/stage1");
const { createLink } = require("../../lib/roon-direct/link");
const { readAlbumsOn } = require("../../lib/roon-direct/albums");
const { NOBODY, setHousehold, setZonePlayer } = require("../../lib/roon-direct/session");
const { startFakeCore } = require("../lib/fake-roon-core");
const { dotnetGuidBytes } = require("../../lib/roon-direct/brokerid");
const { CORE_ID, LIBRARY } = require("../lib/roon-direct-fixtures");
const { rig: heartsRig } = require("../lib/roon-direct-hearts-rig");
const { createProfiles } = require("../../lib/profiles");
const { Database, PLAYS } = require("../lib/profiles-world");

const keyOf = (title, artist) => (title ? `${title.toLowerCase()}||${artist.toLowerCase()}` : null);
const until = async (fn) => { for (let i = 0; i < 250 && !fn(); i++) await new Promise((r) => { setTimeout(r, 20); }); return fn(); };
const PLAYLISTS = [{ name: "Morning", tracks: 3, items: 3 }, { name: "r&b random", tracks: 194, items: 194, smart: true }];

/**
 * Stage 1 on the fake server of two Roon profiles (cafebabe the household's, deadbeef another), its playlists, and the
 * official API's zone; `acting()` is the device's Roon profile, as lib/profiles gives it in a play route.
 */
async function rig(t, acting) {
  setHousehold(() => "cafebabe");
  t.after(() => setHousehold(() => null));
  const zone = { zone_id: "1601aabbcc", display_name: "Living Room", state: "stopped", outputs: [{ display_name: "Living Room" }], now_playing: null };
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums: LIBRARY.map((a) => Object.assign({}, a)),
    playlists: PLAYLISTS.map((p) => Object.assign({}, p)), faults: { sentOnce: true, twoProfiles: true },
    onPlay: () => { zone.state = "playing"; zone.now_playing = { one_line: { line1: "Track " + core.rec.plays.length } }; } });
  let s1 = null;
  let reads = 0;
  const link = createLink({ core: () => ({ host: "127.0.0.1", coreId: CORE_ID }), port: core.port, timeoutMs: 1500,
    settleMs: 800, retryFirstMs: 100, onUp: () => s1.linkUp() });
  s1 = createStage1({
    settings: { load: () => null, save() {} }, cache: { read: () => null, write() {}, remove() {} },
    core: () => ({ host: "127.0.0.1", coreId: CORE_ID, coreVersion: "2.0" }), rouenVersion: "2.0.10",
    records: () => [], keyOf, link, minGapMs: 0, zone: (id) => (id === zone.zone_id ? zone : null), requestProfile: acting,
    read: async (s, ro) => { const r = await readAlbumsOn(s, Object.assign({ timeoutMs: 1000 }, ro)); reads++; return r; },
  });
  t.after(async () => { s1.turnOff(); await core.close(); });
  s1.turnOn();
  assert.ok(await until(() => reads >= 1 && s1.albums()), "the library was never read");
  return { core, s1 };
}

test("playAs: the device's Roon profile; Guest, one paired with none and a pairing gone, the household's — hearts still no one's", async (t) => {
  let acting = /** @type {string | null} */ ("deadbeef");
  const w = await heartsRig(t, { twoProfiles: true, household: "cafebabe" }, undefined, undefined, { requestProfile: () => acting });
  assert.equal(w.s1.playAs(), "deadbeef", "THE one for issue #650: the device's own");
  acting = NOBODY;
  assert.equal(w.s1.playAs(), "cafebabe", "Guest, or paired with none: the household's, never refused");
  assert.equal(w.s1.actingFor(), NOBODY, "its hearts, adds and Listen later still act for no one");
  acting = "0badf00d";
  assert.equal(w.s1.playAs(), "cafebabe", "a pairing the server no longer has");
  acting = null;
  assert.equal(w.s1.playAs(), "cafebabe", "outside a device's routes");
  // The review's: none asking (Rouen's radio topping a zone up), the zone's player's (lib/profiles: whose its plays are).
  setZonePlayer((z) => (z === "zA" ? "deadbeef" : z === "zB" ? NOBODY : z === "zC" ? "0badf00d" : null));
  t.after(() => setZonePlayer(() => null));
  assert.equal(w.s1.playAs("zA"), "deadbeef", "THE one: radio's top-up as the household's");
  assert.equal(w.s1.playAs("zB"), "cafebabe", "a zone whose player has none of its own");
  assert.equal(w.s1.playAs("zC"), "cafebabe", "a zone's player paired with one the server no longer has");
  assert.equal(w.s1.playAs("zD"), "cafebabe", "no player known");
  acting = NOBODY;
  assert.equal(w.s1.playAs("zA"), "cafebabe", "a device asking: its own, not the zone's (Guest's plays the household's)");
});

test("THE one for issue #650: a playlist and a smart playlist played through stage 1 name the device's Roon profile", async (t) => {
  let acting = /** @type {string | null} */ ("deadbeef");
  const w = await rig(t, () => acting);
  assert.deepEqual(await w.s1.play.playlist(0, "Morning", "1601aabbcc", "play_now"), { ok: true, invoked: "Play Now" });
  const listed = await w.s1.smart.list();
  assert.equal(listed.playlists.length, 1, "the household's smart playlists listed");
  const answer = await w.s1.smart.play(listed.playlists[0].id, "1601aabbcc", false);
  assert.ok(answer.ok, JSON.stringify(answer));
  assert.deepEqual(w.core.rec.plays.map((p) => p.playlist), ["Morning", "r&b random"]);
  assert.deepEqual(w.core.rec.playedAs, ["deadbeef", "deadbeef"], "the household's profile named, not the device's");
  acting = NOBODY;
  assert.deepEqual(await w.s1.play.playlist(0, "Morning", "1601aabbcc", "shuffle"), { ok: true, invoked: "Shuffle" });
  assert.deepEqual(w.core.rec.playedAs.slice(2), ["cafebabe"], "Guest's play: the household's");
  // None asking, as Rouen's radio tops a zone up: the zone's player's, asked by the zone played on.
  acting = null;
  setZonePlayer((z) => (z === "1601aabbcc" ? "deadbeef" : null));
  t.after(() => setZonePlayer(() => null));
  assert.deepEqual(await w.s1.play.playlist(0, "Morning", "1601aabbcc", "play_now"), { ok: true, invoked: "Play Now" });
  const again = await w.s1.smart.play(listed.playlists[0].id, "1601aabbcc", true);
  assert.ok(again.ok, JSON.stringify(again));
  assert.deepEqual(w.core.rec.playedAs.slice(3), ["deadbeef", "deadbeef"], "THE one for the review: a top-up named the household's");
});

test("the request's way: a play route from Sam's device, through lib/profiles' middleware and the turns, names Sam's Roon profile", { skip: !Database }, async (t) => {
  const db = new Database(":memory:");
  db.exec(PLAYS);
  const p = createProfiles({ db: () => db, accountName: () => "Alex", zone: () => null, changed() {} });
  t.after(() => { setHousehold(() => null); setZonePlayer(() => null); });
  p.migrate(db);
  const sam = p.store.add("Sam").id;
  p.store.setRoon(sam, "deadbeef");
  p.store.setRoon(p.store.first().id, "cafebabe");
  // Stage 1 asks lib/profiles, as index.js wires it (requestProfile: roonOfRequest).
  const w = await rig(t, () => p.roonOfRequest());
  /** POST /api/playlist/play from a device: the route's play started inside the middleware's next. @param {string} cookie */
  const post = (cookie) => new Promise((resolve, reject) => {
    p.middleware({ headers: { cookie }, path: "/api/playlist/play", method: "POST" }, {}, () => {
      w.s1.play.playlist(0, "Morning", "1601aabbcc", "play_now").then(resolve, reject);
    });
  });
  // Two at once, so the second waits a turn behind the first: each still its own device's.
  const [a, b] = await Promise.all([post("rouen_profile=" + sam), post("rouen_profile=guest")]);
  assert.deepEqual([a, b], [{ ok: true, invoked: "Play Now" }, { ok: true, invoked: "Play Now" }]);
  assert.deepEqual(w.core.rec.playedAs, ["deadbeef", "cafebabe"], "THE one for issue #650, end to end: Sam's play named the household's");
});
