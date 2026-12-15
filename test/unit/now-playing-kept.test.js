"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t28 (dev/design/native-remote.md §18.3, §19.26): what plays, said from your server alone. The library read
// lets each album go once read, and the server sends an album once a connection (v1.9.28), so a library album playing
// is named by its track and never pushed again. Without the official feed (Rouen not enabled in Extensions, Rouen Lite)
// every zone then read as nothing playing: the mini bar said "Nothing playing" and a tap on it opened nothing (the
// owner, 2026-12-15, on every screen and on Rouen Lite). The album is said as the library read kept it for the
// connection (stage1.js knownOn). The objects are built here (a fake graph): not evidence of what a server sends.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { zonesOf } = require("../../lib/roon-direct/zone-feed");
const { queueItemOf } = require("../../lib/roon-direct/queue-rows");
const { createQueueRead } = require("../../lib/roon-direct/queue-read");
const { createZoneLive } = require("../../lib/zone-live");

const API = "Sooloos.Broker.Api.";
const ZID = "16aa01", EID = "17bb02";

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

/**
 * A server with one zone, WPP, playing a track of a library album (oid 40) the library read was sent and let go: the
 * track names it and it is not in the graph. `held`: it is in the graph after all (a streaming album, never let go).
 */
function server(o = {}) {
  const g = fakeGraph();
  g.put(1, "Transport", { Zones: [ref(10)] });
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "WPP", Endpoints: [ref(20)], State: o.paused ? 2 : 0, SeekPosition: 12,
    NowPlaying: ref(30), Queue: ref(60) });
  g.put(20, "Endpoint", { EndpointId: Buffer.from(EID, "hex"), Zone: ref(10), IsAvailable: true, Name: "WPP" });
  g.put(30, "TransportItem", { TransportItemId: 5, Tracks: [ref(31)] });
  g.put(31, "TransportTrack", { Track: ref(32) });
  g.put(32, "TrackLite", { Title: "Just Found Heaven", LengthSeconds: 253, Album: ref(40), Credits: [credit(3, 50), credit(1, 51)] });
  if (o.held) g.put(40, "AlbumLite", { Title: "Cage To Rattle", Image: ref(45), Genres: ["Rock"] });
  g.put(45, "Image", { Url: "broker:///image/cagekey.__ROON_IMAGE_SIZE__.jpg" });
  g.put(50, "PerformerLite", { Name: "Daughtry" });
  g.put(51, "PerformerLite", { Name: "Chris Daughtry" });
  g.put(60, "Queue", { Count: 10, CurrentItemIndex: 0, LengthSecondsRemaining: 2297 });
  return g;
}
/** What the library read kept of album 40 on this connection (albums.js RoonAlbum). */
const kept = (genres = ["Rock"]) => new Map([["40", { oid: "40", title: "Cage To Rattle", artist: "Daughtry", imageKey: "cagekey", genres }]]);

test("THE bug: a library album playing, let go by the library read, is what plays, said as the read kept it", () => {
  // As it was: nothing could be said from the server's own objects (and, alone, nothing stood for it).
  assert.equal(zonesOf(server()).zones.get(ZID).nowPlaying, "unread");
  const z = zonesOf(server(), kept()).zones.get(ZID);
  assert.equal(z.nowPlaying, "native");
  assert.deepEqual(z.zone.now_playing, { seek_position: 12, length: 253,
    one_line: { line1: "Just Found Heaven - Daughtry" },
    two_line: { line1: "Just Found Heaven", line2: "Daughtry" },
    three_line: { line1: "Just Found Heaven", line2: "Daughtry", line3: "Cage To Rattle" },
    image_key: "cagekey" });
});

test("an album held in the graph is read from the graph, not from what was kept", () => {
  const z = zonesOf(server({ held: true }), new Map([["40", { title: "Something Else", imageKey: "other", genres: [] }]])).zones.get(ZID);
  assert.equal(z.zone.now_playing.three_line.line3, "Cage To Rattle");
  assert.equal(z.zone.now_playing.image_key, "cagekey");
});

test("the kept genres decide the composers, as the album's own would (Zone.cs)", () => {
  const z = zonesOf(server(), kept(["Classical"])).zones.get(ZID);
  assert.equal(z.zone.now_playing.three_line.line2, "Daughtry / Chris Daughtry");
  // Genres that didn't come with the album: no composers, rather than nothing playing.
  const none = zonesOf(server(), new Map([["40", { title: "Cage To Rattle", imageKey: null, genres: null }]])).zones.get(ZID);
  assert.equal(none.nowPlaying, "native");
  assert.equal(none.zone.now_playing.three_line.line2, "Daughtry");
  assert.equal("image_key" in none.zone.now_playing, false);
});

test("an album neither held nor kept is still not whole, and says why", () => {
  const z = zonesOf(server(), new Map()).zones.get(ZID);
  assert.equal(z.nowPlaying, "unread");
  assert.match(String(z.why), /album named, never pushed/);
});

test("alone (no official feed): the zone's now playing is there for the mini bar and its tap", () => {
  const lines = [];
  const live = createZoneLive({ debounceMs: 0, log: (l) => lines.push(l) });
  live.attach(server(), () => kept());
  assert.equal(live.map[ZID].now_playing.three_line.line3, "Cage To Rattle");
  assert.equal(live.map[ZID].state, "playing");
  assert.deepEqual(lines, []);
});

test("alone, what can't be said is logged once a zone and reason, and said as nothing playing", async () => {
  const lines = [];
  const live = createZoneLive({ debounceMs: 0, keptRetryMs: 100000, log: (l) => lines.push(l) });
  const g = server();
  live.attach(g, () => new Map());
  assert.equal(live.map[ZID].now_playing, undefined);
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "WPP", Endpoints: [ref(20)], State: 0, SeekPosition: 13, NowPlaying: ref(30), Queue: ref(60) });
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^WPP: what plays can't be read from your server \(its album named, never pushed/);
  live.detach();
});

test("read before the library read kept anything, a paused zone is read again until it is kept", async () => {
  let keptNow = null;
  const live = createZoneLive({ debounceMs: 0, keptRetryMs: 10 });
  live.attach(server({ paused: true }), () => keptNow);
  assert.equal(live.map[ZID].now_playing, undefined);
  keptNow = kept();   // the library read finished; a paused zone pushes nothing
  await new Promise((r) => { setTimeout(r, 60); });
  assert.equal(live.map[ZID].now_playing.three_line.line1, "Just Found Heaven");
  assert.equal(live.map[ZID].state, "paused");
  live.detach();
});

test("the queue's rows: a library album let go is said as kept, and the read passes what its session kept", async () => {
  assert.equal(queueItemOf(server(), "30").whole, false);
  const item = queueItemOf(server(), "30", kept());
  assert.equal(item.whole, true);
  assert.deepEqual(item.item.three_line, { line1: "Just Found Heaven", line2: "Daughtry", line3: "Cage To Rattle" });
  assert.equal(item.item.image_key, "cagekey");
  const g = server();
  const session = { graph: g, g: {} };
  const asked = [];
  const q = createQueueRead({ link: { session: () => session }, inTurn: (fn) => fn(), on: () => true, log: () => {},
    zones: () => [{ zone_id: ZID }], read: async () => ({ count: 1, current: 0, remaining: null, oids: ["30"] }), itemMs: 60,
    known: (s) => { asked.push(s); return kept(); } });
  const got = await q.items(ZID, 10);
  assert.deepEqual(got.items.map((x) => x.three_line.line3), ["Cage To Rattle"]);
  assert.equal(asked[0], session);
});

test("wired: native mode gives the zones and the queue what the library read kept for their connection", () => {
  const root = path.join(__dirname, "..", "..");
  const index = fs.readFileSync(path.join(root, "index.js"), "utf8");
  assert.equal((index.match(/zoneLive\.attach\(s\.graph, \(\) => roonDirect\.keptOn\(s\)\)/g) || []).length, 2, "both attaches pass the kept albums");
  assert.equal((index.match(/zoneLive\.attach\(/g) || []).length, 2, "no attach without them");
  const services = fs.readFileSync(path.join(root, "lib/roon-direct/services.js"), "utf8");
  assert.match(services, /createQueueRead\(\{[^\n]*\bknown \}\)/);
  const { createStage1 } = require("../../lib/roon-direct/stage1");
  assert.equal(typeof createStage1, "function");
  // What the session was sent, whether or not its read ended whole (a failed read lets go what it saw too).
  assert.match(fs.readFileSync(path.join(root, "lib/roon-direct/stage1.js"), "utf8"), /keptOn: \(\/\*\* @type \{any\} \*\/ s\) => \(sentOn === s \? sent : null\)/);
});

test("the album sent again in part after the read let it go (a heart, a rename): what it lacks is the kept one's", () => {
  const g = server();
  // As objects.js holds a push of one member for an object it no longer had: loaded, with only that member.
  g.put(40, "AlbumLite", { IsFavorite: Buffer.from([1]) });
  const z = zonesOf(g, kept()).zones.get(ZID);
  assert.equal(z.nowPlaying, "native");
  assert.equal(z.zone.now_playing.three_line.line3, "Cage To Rattle");
  assert.equal(z.zone.now_playing.image_key, "cagekey");
  // Without anything kept, a part with no title is still not a whole album.
  assert.equal(zonesOf(g).zones.get(ZID).nowPlaying, "unread");
  // A rename: the new title, the rest as kept.
  g.put(40, "AlbumLite", { Title: "Cage To Rattle (Deluxe)" });
  const r = zonesOf(g, kept(["Classical"])).zones.get(ZID);
  assert.equal(r.zone.now_playing.three_line.line3, "Cage To Rattle (Deluxe)");
  assert.equal(r.zone.now_playing.three_line.line2, "Daughtry / Chris Daughtry");
  assert.equal(r.kept, true);
});

test("paired: the official now playing stands for one said from what was kept, as it always did", () => {
  const live = createZoneLive({ debounceMs: 0 });
  const officialNp = { one_line: { line1: "Just Found Heaven - Daughtry" }, three_line: { line1: "Just Found Heaven", line2: "Daughtry / Composer", line3: "Cage To Rattle" },
    image_key: "officialkey", artist_image_keys: ["a1"] };
  live.official("Subscribed", { zones: [{ zone_id: ZID, display_name: "WPP", state: "playing", outputs: [{ output_id: EID }], now_playing: officialNp }] });
  live.attach(server(), () => kept());
  assert.deepEqual(live.map[ZID].now_playing, officialNp);
  // An album held whole (a streaming album): the server's own, as before.
  const held = createZoneLive({ debounceMs: 0 });
  held.official("Subscribed", { zones: [{ zone_id: ZID, display_name: "WPP", state: "playing", outputs: [{ output_id: EID }], now_playing: officialNp }] });
  held.attach(server({ held: true }), () => kept());
  assert.equal(held.map[ZID].now_playing.three_line.line2, "Daughtry");
  live.detach(); held.detach();
});

test("read again only while the album may yet be kept, and not for ever", async () => {
  // A channel (Mode 1) can't be said whatever is kept: never read again for it.
  const g = server();
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "WPP", Endpoints: [ref(20)], State: 0, Mode: 1, NowPlaying: ref(30), Queue: ref(60) });
  const radio = createZoneLive({ debounceMs: 0, keptRetryMs: 5 });
  radio.attach(g, () => null);
  await new Promise((r) => { setTimeout(r, 40); });
  assert.equal(radio.status().reads, 1);
  radio.detach();
  // Its album not kept, nothing ever kept (no library read on this connection): at most KEPT_RETRIES more reads.
  const never = createZoneLive({ debounceMs: 0, keptRetryMs: 1 });
  never.attach(server(), () => null);
  await new Promise((r) => { setTimeout(r, 400); });
  assert.equal(never.status().reads, 61);
  // A new connection: the count starts again.
  never.attach(server(), () => null);
  await new Promise((r) => { setTimeout(r, 400); });
  assert.equal(never.status().reads, 122);
  never.detach();
  // The official now playing standing for it: no reason to read again.
  const paired = createZoneLive({ debounceMs: 0, keptRetryMs: 5 });
  paired.official("Subscribed", { zones: [{ zone_id: ZID, display_name: "WPP", state: "playing", outputs: [], now_playing: { three_line: { line1: "x", line3: "y" } } }] });
  paired.attach(server(), () => null);
  await new Promise((r) => { setTimeout(r, 40); });
  assert.equal(paired.status().reads, 1);
  paired.detach();
});

test("the log follows the official feed too: covered by it, nothing said; it gone, said at once", () => {
  const lines = [];
  const live = createZoneLive({ debounceMs: 0, keptRetryMs: 100000, log: (l) => lines.push(l) });
  live.official("Subscribed", { zones: [{ zone_id: ZID, display_name: "WPP", state: "playing", outputs: [], now_playing: { three_line: { line1: "x", line3: "y" } } }] });
  live.attach(server(), () => new Map());
  assert.deepEqual(lines, []);
  live.officialGone();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^WPP: what plays can't be read from your server/);
  live.detach();
});
