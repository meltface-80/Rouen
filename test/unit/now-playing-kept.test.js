"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t28 (dev/design/native-remote.md §18.3, §19.26): what plays, said from your server alone. The library read
// lets each album go once read, and the server sends an album once a connection (v1.9.28), so a library album playing
// is named by its track and never pushed again. Without the official feed (Rouen not enabled in Extensions, Rouen Lite)
// every zone then read as nothing playing: the mini bar said "Nothing playing" and a tap on it opened nothing (the
// owner, 2026-12-15, on every screen and on Rouen Lite). The album is said as the library read kept it for the
// connection (stage1.js keptOn). The objects are built here (a fake graph): not evidence of what a server sends.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { zonesOf } = require("../../lib/roon-direct/zone-feed");
const { queueItemOf } = require("../../lib/roon-direct/queue-rows");
const { createQueueRead } = require("../../lib/roon-direct/queue-read");
const { createStage1 } = require("../../lib/roon-direct/stage1");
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
  const live = createZoneLive({ debounceMs: 0, log: (l) => lines.push(l) });
  const g = server();
  live.attach(g, () => new Map());
  assert.equal(live.map[ZID].now_playing, undefined);
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "WPP", Endpoints: [ref(20)], State: 0, SeekPosition: 13, NowPlaying: ref(30), Queue: ref(60) });
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^WPP: what plays can't be read from your server \(its album named, never pushed/);
  live.detach();
});

test("THE one (#89): a paused zone read before the library read ended is said once the read keeps it, however long it took", async () => {
  let keptNow = null;
  const live = createZoneLive({ debounceMs: 0 });
  live.attach(server({ paused: true }), () => keptNow);
  assert.equal(live.map[ZID].now_playing, undefined);
  await new Promise((r) => { setTimeout(r, 30); });   // a read of thousands of albums: minutes, not a poll's five
  keptNow = new Map();   // a read that failed before it reached the album: kept, but not it
  live.keptMore();
  await new Promise((r) => { setTimeout(r, 10); });
  assert.equal(live.map[ZID].now_playing, undefined);
  keptNow = kept();   // the next read, whole; a paused zone pushes nothing
  live.keptMore();
  await new Promise((r) => { setTimeout(r, 10); });
  assert.equal(live.map[ZID].now_playing.three_line.line1, "Just Found Heaven", "THE one: Nothing playing after a read longer than the poll");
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
  assert.equal(typeof createStage1, "function");
  // What the session was sent, whether or not its read ended whole (a failed read lets go what it saw too).
  const stage1 = fs.readFileSync(path.join(root, "lib/roon-direct/stage1.js"), "utf8");
  assert.match(stage1, /const kept = createKept\(\{ link, onKept: deps\.onKept \}\);/);
  assert.match(stage1, /const keptOn = kept\.on;/);
  assert.match(stage1, /known: knownOn, kept: keptOn,/);
  // Each time the library read keeps more, the zones are read again (#89: not a poll that gives up).
  assert.match(index, /\bonKept: \(\) => zoneLive\.keptMore\(\),/);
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

test("read again only when the library read keeps more, and only while a zone waits for it", async () => {
  const wait = () => new Promise((r) => { setTimeout(r, 20); });
  // Nothing kept, nothing pushed: no poll; read again when more is kept.
  const pending = createZoneLive({ debounceMs: 0 });
  pending.attach(server(), () => null);
  await wait();
  assert.equal(pending.status().reads, 1, "no poll");
  pending.keptMore();
  pending.keptMore();
  await wait();
  assert.equal(pending.status().reads, 2, "one read for what was kept meanwhile");
  pending.detach();
  pending.keptMore();
  await wait();
  assert.equal(pending.status().reads, 2, "detached: nothing to read");
  // A channel (Mode 1) can't be said whatever is kept: never read again for it.
  const g = server();
  g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "WPP", Endpoints: [ref(20)], State: 0, Mode: 1, NowPlaying: ref(30), Queue: ref(60) });
  const radio = createZoneLive({ debounceMs: 0 });
  radio.attach(g, () => null);
  radio.keptMore();
  await wait();
  assert.equal(radio.status().reads, 1);
  radio.detach();
  // Said already: no reason to read again.
  const said = createZoneLive({ debounceMs: 0 });
  said.attach(server(), () => kept());
  said.keptMore();
  await wait();
  assert.equal(said.status().reads, 1);
  said.detach();
  // The official now playing standing for it: no reason to read again.
  const paired = createZoneLive({ debounceMs: 0 });
  paired.official("Subscribed", { zones: [{ zone_id: ZID, display_name: "WPP", state: "playing", outputs: [], now_playing: { three_line: { line1: "x", line3: "y" } } }] });
  paired.attach(server(), () => null);
  paired.keptMore();
  await wait();
  assert.equal(paired.status().reads, 1);
  paired.detach();
});

test("the library read tells what it kept, failed or whole, for the session still open; the queue is given it (§19.26)", async () => {
  const BLUE = { oid: "7", title: "Blue", artist: "Joni", contentSource: 1, imageKey: null };
  const HEJIRA = { oid: "8", title: "Hejira", artist: "Joni", contentSource: 1, imageKey: null };
  const results = [{ ok: false, why: "a page came short", ms: 5, seen: [BLUE] }, { ok: true, albums: [HEJIRA], count: 1, pages: 1, ms: 5 }];
  const w = { saved: undefined, reads: 0, s: null, told: 0 };
  const stage = createStage1({
    settings: { load: () => w.saved, save: (v) => { w.saved = JSON.parse(JSON.stringify(v)); } },
    cache: { read: () => null, write() {}, remove() {} }, core: () => ({ host: "10.0.0.2", coreId: "core-1", coreVersion: "2.0" }),
    rouenVersion: "2.0.10-t32", records: () => [], keyOf: (t, a) => (t ? t + "||" + a : null), minGapMs: 0, view: () => null, log() {},
    link: { start() {}, stop() {}, refresh() {}, cycle() {}, session: () => w.s, status: () => ({ up: !!w.s }) },
    read: async () => { const r = results[Math.min(w.reads++, results.length - 1)]; if (w.close) w.s = { gen: 9 }; return r; },
    onKept: () => { w.told++; },
  });
  stage.paired();
  const one = { gen: 1 };
  w.s = one; stage.linkUp(); await stage.settled();
  assert.equal(w.told, 1, "a failed read: what it saw is kept, and told");
  assert.equal(stage.keptOn(one).get("7").title, "Blue");
  assert.equal(stage.knownOn(one), null, "not read whole: known has none of it, kept has (the queue's rows need kept)");
  stage.linkUp(); await stage.settled();   // read again on the same session, whole
  assert.equal(w.told, 2, "a whole read: told");
  assert.deepEqual([...stage.keptOn(one).keys()], ["8"], "a whole read keeps afresh what it was sent");
  assert.equal(stage.knownOn(one), stage.keptOn(one));
  assert.equal(stage.keptOn({ gen: 2 }), null, "another session's: none");
  w.close = true;
  w.s = { gen: 3 }; stage.linkUp(); await stage.settled();
  assert.equal(w.told, 2, "its session closed under it: nothing kept, nothing told");
  const services = fs.readFileSync(path.join(__dirname, "..", "..", "lib/roon-direct/services.js"), "utf8");
  assert.match(services, /createQueueRead\(\{[^\n]*\bknown: c\.kept \}\)/, "the queue's rows as now playing's: what the session kept");
});

test("the log follows the official feed too: covered by it, nothing said; it gone, said at once", () => {
  const lines = [];
  const live = createZoneLive({ debounceMs: 0, log: (l) => lines.push(l) });
  live.official("Subscribed", { zones: [{ zone_id: ZID, display_name: "WPP", state: "playing", outputs: [], now_playing: { three_line: { line1: "x", line3: "y" } } }] });
  live.attach(server(), () => new Map());
  assert.deepEqual(lines, []);
  live.officialGone();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^WPP: what plays can't be read from your server/);
  live.detach();
});
