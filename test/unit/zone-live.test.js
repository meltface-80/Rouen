"use strict";
// ---------------------------------------------------------------------------
// Your zones as your Roon server itself holds them (dev/design/native-remote.md §18.3, 2.0.9): lib/roon-direct/zone-feed.js
// says the server's Zone and Endpoint objects in the official zone shape, as the server's own TransportService_3.ZoneToJson
// does, and its now playing as Zone.cs composes it; lib/zone-live.js keeps one map of both feeds, the server's own first.
// The objects are built here (a fake graph): not evidence of what a server sends.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { zonesOf } = require("../../lib/roon-direct/zone-feed");
const { createZoneLive } = require("../../lib/zone-live");

const API = "Sooloos.Broker.Api.";

/** A graph as the native connection's: objects by oid, their members by full name, and its watchers. */
function fakeGraph() {
  const objects = new Map();
  const g = {
    objects, watchers: new Set(),
    get: (oid) => objects.get(String(oid)),
    ofType: (t) => [...objects.values()].filter((o) => o.typeName.endsWith("." + t)),
    put(oid, type, members, loaded = true) {
      const fields = {};
      for (const [k, v] of Object.entries(members)) fields[`x ${API}${type}::${k}`] = v;
      const o = { oid: BigInt(oid), typeName: API + type, fields, loaded };
      objects.set(String(oid), o);
      for (const w of g.watchers) w(o, fields, 3);
      return o;
    },
  };
  return g;
}
const ref = (n) => ({ $ref: BigInt(n) });
const credit = (type, performer) => ({ $type: API + "Credit", [`x ${API}Credit::Type`]: type, [`x ${API}Credit::Performer`]: ref(performer) });
const ZID = "16aa01", EID = "17bb02", EID2 = "17bb03";

/** A server with one zone, Stereo Fives, playing a track whose every object was pushed. */
function server(o = {}) {
  const g = fakeGraph();
  g.put(1, "Transport", { Zones: [ref(10)] });
  g.put(10, "Zone", Object.assign({ ZoneId: Buffer.from(ZID, "hex"), Endpoints: [ref(20)], State: 0, SeekPosition: 42,
    NowPlaying: ref(30), Queue: ref(60), IsNextAllowed: true, IsPauseAllowed: true, IsSeekAllowed: true, AutoSwim: true, Loop: 1 }, o.zone || {}));
  g.put(20, "Endpoint", Object.assign({ EndpointId: Buffer.from(EID, "hex"), Zone: ref(10), IsAvailable: true, Name: "Stereo Fives",
    VolumeControlType: 3, MinVolumeDouble: 0, MaxVolumeDouble: 100, VolumeDouble: 40, VolumeStepDouble: 1, LinkCandidates: [ref(21)] }, o.endpoint || {}));
  g.put(21, "Endpoint", { EndpointId: Buffer.from(EID2, "hex"), Name: "TV Speaker", IsAvailable: true });
  g.put(30, "TransportItem", { TransportItemId: 5, Tracks: [ref(31)] });
  g.put(31, "TransportTrack", { Track: ref(32) });
  if (!o.noTrack) {
    g.put(32, "TrackLite", { Title: "Sloe Gin", LengthSeconds: 487, Album: ref(40),
      Credits: o.credits || [credit(3, 50), credit(4, 51), credit(1, 52), credit(3, 50)] });
  }
  if (!o.noAlbum) g.put(40, "AlbumLite", Object.assign({ Title: "Sloe Gin", Image: ref(45), Genres: o.genres || ["Blues"] }));
  g.put(45, "Image", { Url: "broker:///image/tzqgaaaa.__ROON_IMAGE_SIZE__.jpg" });
  g.put(50, "PerformerLite", { Name: "Joe Bonamassa" });
  g.put(51, "PerformerLite", { Name: "Kevin Shirley" });
  g.put(52, "PerformerLite", { Name: "Tim Curry" });
  g.put(60, "Queue", { Count: 8000, CurrentItemIndex: 7980, LengthSecondsRemaining: 6396 });
  return g;
}

test("THE one: a zone said in the official shape, from the server's own objects, as the server's ZoneToJson says it", () => {
  const { listed, zones } = zonesOf(server());
  assert.equal(listed, true);
  const z = zones.get(ZID);
  assert.equal(z.nowPlaying, "native");
  assert.deepEqual(z.zone, {
    zone_id: ZID, display_name: "Stereo Fives",
    outputs: [{ output_id: EID, zone_id: ZID, can_group_with_output_ids: [EID2], display_name: "Stereo Fives",
      volume: { type: "number", min: 0, max: 100, value: 40, step: 1, is_muted: false } }],
    state: "playing", is_next_allowed: true, is_previous_allowed: false, is_pause_allowed: true, is_play_allowed: false,
    is_seek_allowed: true, queue_items_remaining: 20, settings: { loop: "loop", shuffle: false, auto_radio: true },
    queue_time_remaining: 6354,
    now_playing: { seek_position: 42, length: 487,
      one_line: { line1: "Sloe Gin - Joe Bonamassa" },
      two_line: { line1: "Sloe Gin", line2: "Joe Bonamassa" },
      three_line: { line1: "Sloe Gin", line2: "Joe Bonamassa", line3: "Sloe Gin" },
      image_key: "tzqgaaaa" },
  });
});

test("the artists line: main performers, conductors and ensembles once each; composers too where the album is Jazz, Classical or vocal", () => {
  const credits = [credit(2, 51), credit(3, 50), credit(5, 52), credit(1, 51), credit(1, 50)];
  const np = (genres) => zonesOf(server({ credits, genres })).zones.get(ZID).zone.now_playing.three_line.line2;
  assert.equal(np(["Rock"]), "Kevin Shirley / Joe Bonamassa / Tim Curry");
  assert.equal(np(["Classical"]), "Kevin Shirley / Joe Bonamassa / Tim Curry", "a composer already named isn't named twice");
  const withComposer = [credit(3, 50), credit(1, 52)];
  assert.equal(zonesOf(server({ credits: withComposer, genres: ["Jazz"] })).zones.get(ZID).zone.now_playing.two_line.line2, "Joe Bonamassa / Tim Curry");
  assert.equal(zonesOf(server({ credits: withComposer, genres: ["Vocal"] })).zones.get(ZID).zone.now_playing.two_line.line2, "Joe Bonamassa",
    "the server's own word is \"vocal\", lower case");
});

test("state, the allowed flags, volume kinds and the display name as the server turns each", () => {
  const paused = zonesOf(server({ zone: { State: 2, Mode: 1, IsPauseAllowed: undefined } })).zones.get(ZID);
  assert.equal(paused.zone.state, "paused");
  assert.equal(paused.zone.is_pause_allowed, false, "a channel paused: no pause");
  assert.equal(zonesOf(server({ zone: { State: 1, Mode: 1, IsPauseAllowed: undefined } })).zones.get(ZID).zone.is_pause_allowed, true, "a channel loading can pause");
  assert.equal(zonesOf(server({ zone: { State: undefined } })).zones.get(ZID).zone.state, "playing", "left out: Playing, 0");
  const db = zonesOf(server({ endpoint: { VolumeControlType: 1, IsMuted: true } })).zones.get(ZID).zone.outputs[0].volume;
  assert.deepEqual([db.type, db.is_muted], ["db", true]);
  assert.deepEqual(zonesOf(server({ endpoint: { VolumeControlType: 5 } })).zones.get(ZID).zone.outputs[0].volume, { type: "incremental" });
  assert.equal(zonesOf(server({ endpoint: { VolumeControlType: 4 } })).zones.get(ZID).zone.outputs[0].volume, undefined, "fixed: no volume");
  assert.equal(zonesOf(server({ endpoint: { VolumeControlType: undefined } })).zones.get(ZID).zone.outputs[0].volume, undefined, "none");
  const g = server({ zone: { Name: "Lounge", Endpoints: [ref(20), ref(21)] } });
  assert.equal(zonesOf(g).zones.get(ZID).zone.display_name, "Lounge + 1");
  const off = server({ zone: { Endpoints: [ref(20), ref(21)] }, endpoint: { IsAvailable: undefined } });
  const zo = zonesOf(off).zones.get(ZID).zone;
  assert.deepEqual([zo.display_name, zo.outputs.length], ["TV Speaker", 1], "an output not available is left out, as the server does");
});

test("what plays can't be said whole: the official feed's, said so; nothing playing is nothing", () => {
  assert.equal(zonesOf(server({ noAlbum: true })).zones.get(ZID).nowPlaying, "unread");
  assert.equal(zonesOf(server({ noTrack: true })).zones.get(ZID).nowPlaying, "unread");
  assert.equal(zonesOf(server({ zone: { Mode: 1 } })).zones.get(ZID).nowPlaying, "unread", "a channel");
  const none = zonesOf(server({ zone: { NowPlaying: undefined } })).zones.get(ZID);
  assert.equal(none.nowPlaying, "none");
  assert.equal(none.zone.now_playing, undefined);
});

test("the zones there are: the Transport's own list, not every Zone the graph still holds; unlisted, every Zone", () => {
  const g = server();
  g.put(11, "Zone", { ZoneId: Buffer.from("deadbe", "hex") });   // a zone remade away, never forgotten by the graph
  assert.deepEqual([...zonesOf(g).zones.keys()], [ZID]);
  g.put(1, "Transport", {});
  const all = zonesOf(g);
  assert.equal(all.listed, false);
  assert.deepEqual([...all.zones.keys()].sort(), [ZID, "deadbe"]);
});

/** The official zone of the same, as the official API sends it (its own image key, its own lines). */
const officialZone = (o = {}) => Object.assign({ zone_id: ZID, display_name: "Stereo Fives", state: "playing", svg_icon: "<svg/>",
  outputs: [{ output_id: EID, display_name: "Stereo Fives", source_controls: [{ control_key: "1", status: "selected" }], volume: { value: 39 } }],
  now_playing: { seek_position: 41, one_line: { line1: "Official" }, three_line: { line1: "Official" }, image_key: "officialkey", artist_image_keys: ["a"] } }, o);

/** A live map over hooks that record what they were told. */
function live() {
  const told = [];
  const l = createZoneLive({ debounceMs: 0, hooks: {
    reset: () => told.push(["reset"]), added: (z) => told.push(["added", z.zone_id]),
    changed: (z) => told.push(["changed", z.zone_id]), removed: (id) => told.push(["removed", id]) } });
  return { l, told };
}

test("the map: the official feed alone without the native connection, exactly as before", () => {
  const { l, told } = live();
  const z = officialZone();
  l.official("Subscribed", { zones: [z] });
  assert.equal(l.map[ZID], z, "the SDK's own object, whose position it moves in place");
  l.official("Changed", { zones_changed: [officialZone({ state: "paused" })] });
  assert.equal(l.map[ZID].state, "paused");
  l.official("Changed", { zones_removed: [ZID] });
  assert.equal(l.map[ZID], undefined);
  assert.deepEqual(told, [["reset"], ["added", ZID], ["changed", ZID], ["removed", ZID]]);
});

test("THE merge: the server's own fields and now playing first; the official zone's only for what the server's can't say", async () => {
  const { l } = live();
  l.official("Subscribed", { zones: [officialZone()] });
  const g = server();
  l.attach(g);
  const z = l.map[ZID];
  assert.equal(z.now_playing.image_key, "tzqgaaaa", "the server's own cover key, not the official one");
  assert.equal(z.now_playing.one_line.line1, "Sloe Gin - Joe Bonamassa");
  assert.equal(z.now_playing.seek_position, 42);
  assert.equal(z.outputs[0].volume.value, 40, "the server's own volume");
  assert.deepEqual(z.outputs[0].source_controls, [{ control_key: "1", status: "selected" }], "the official output's source controls kept");
  assert.equal(z.svg_icon, "<svg/>", "the official zone's icon kept");
  // a push that moves the zone: read again
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Endpoints: [ref(20)], State: 2, NowPlaying: ref(30), Queue: ref(60) });
  await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(l.map[ZID].state, "paused");
  // its album named but not pushed: the official now playing, whole, not a mix of the two
  g.put(40, "AlbumLite", {}, false);
  await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(l.map[ZID].now_playing.one_line.line1, "Official");
  assert.equal(l.map[ZID].now_playing.image_key, "officialkey");
  // the connection gone: the official zone alone again
  l.detach();
  assert.equal(l.map[ZID].state, "playing");
  assert.equal(l.map[ZID].outputs[0].volume.value, 39);
});

test("the hooks: told a change, not the position moving each second; the server's own zone added once; gone when both drop it", async () => {
  const { l, told } = live();
  l.official("Subscribed", { zones: [] });
  const g = server();
  l.attach(g);
  assert.deepEqual(told, [["reset"], ["added", ZID]], "a zone only the server listed is a zone");
  told.length = 0;
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Endpoints: [ref(20)], State: 0, SeekPosition: 43, NowPlaying: ref(30), Queue: ref(60),
    IsNextAllowed: true, IsPauseAllowed: true, IsSeekAllowed: true, AutoSwim: true, Loop: 1 });
  await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(l.map[ZID].now_playing.seek_position, 43, "the position moved in the map");
  assert.deepEqual(told, [], "and no hook told of it");
  g.put(32, "TrackLite", { Title: "Next", LengthSeconds: 200, Album: ref(40), Credits: [credit(3, 50)] });
  await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual(told, [["changed", ZID]], "its track pushed again: heard, though not a Zone (the last read named it)");
  told.length = 0;
  g.put(1, "Transport", { Zones: [] });
  await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual(told, [["removed", ZID]]);
  assert.equal(l.map[ZID], undefined);
});

test("the library's pages pushed by thousands don't read the zones again; a zone's push does", async () => {
  const { l } = live();
  l.official("Subscribed", { zones: [officialZone()] });
  const g = server();
  l.attach(g);
  const before = l.status().reads;
  for (let i = 0; i < 50; i++) g.put(1000 + i, "AlbumLite", { Title: "x" + i });
  await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(l.status().reads, before, "an album page: not read");
  g.put(20, "Endpoint", { EndpointId: Buffer.from(EID, "hex"), Zone: ref(10), IsAvailable: true, Name: "Stereo Fives", VolumeControlType: 3, VolumeDouble: 12 });
  await new Promise((r) => { setTimeout(r, 5); });
  assert.equal(l.status().reads, before + 1);
  assert.equal(l.map[ZID].outputs[0].volume.value, 12);
});

test("a zone gone is told while still in the map, so what it was (its outputs) can be let go", () => {
  const seen = [];
  const l = createZoneLive({ debounceMs: 0, hooks: { removed: (id) => seen.push(l.map[id] && l.map[id].outputs.length) } });
  l.official("Subscribed", { zones: [officialZone()] });
  l.official("Changed", { zones_removed: [ZID] });
  assert.deepEqual(seen, [1]);
  assert.equal(l.map[ZID], undefined);
});
