"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t33 (dev/design/native-remote.md §19.26): what plays, through a library read on a new connection. The owner,
// 2026-12-15, on Rouen Lite without the extension: the library read, music left playing, the phone's home screen, and
// a few minutes later the mini bar said nothing playing and a tap on it opened nothing. Back from the background, Lite
// was on a new connection, whose library read began afresh. The server sends an album once a connection: the album
// playing came with its zone, the read's page found it held, read it and let it go — and what the read was sent was
// kept only once the read ended, minutes later. Until then the album was neither held nor kept: nothing playing. Each
// page's albums are kept as the page is read now (albums.js onRead, stage1.js), and the zones told (onKept).
// The objects are built here (a fake graph), and the Core is the fake one: neither is evidence of a real server.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { startFakeCore } = require("../lib/fake-roon-core");
const { readAlbumsOn } = require("../../lib/roon-direct/albums");
const { dotnetGuidBytes, brokerIdCandidates } = require("../../lib/roon-direct/brokerid");
const { connectFirst, readRoot } = require("../../lib/roon-direct/session");
const { guarded } = require("../../lib/roon-direct/methods");
const { CORE_ID, fast } = require("../lib/roon-direct-fixtures");
const { createStage1 } = require("../../lib/roon-direct/stage1");
const { createZoneLive } = require("../../lib/zone-live");

const API = "Sooloos.Broker.Api.";
const ZID = "16aa01", EID = "17bb02";
const ref = (n) => ({ $ref: BigInt(n) });

/** A graph as the native connection's, its zone playing a track of album 40, which came with the zone (held). */
function server() {
  const objects = new Map();
  const g = {
    objects, watchers: new Set(),
    get: (oid) => objects.get(String(oid)),
    ofType: (t) => [...objects.values()].filter((o) => o.typeName.endsWith("." + t)),
    put(oid, type, members) {
      const fields = {};
      for (const [k, v] of Object.entries(members)) fields[`x ${API}${type}::${k}`] = v;
      const o = { oid: BigInt(oid), typeName: API + type, fields, loaded: true };
      objects.set(String(oid), o);
      for (const w of g.watchers) w(o, fields, 3);
      return o;
    },
    /** The zone pushed again, as every second while it plays. @param {number} at */
    tick(at) {
      g.put(10, "Zone", { ZoneId: Buffer.from(ZID, "hex"), Name: "WPP", Endpoints: [ref(20)], State: 0, SeekPosition: at, NowPlaying: ref(30), Queue: ref(60) });
    },
  };
  g.put(1, "Transport", { Zones: [ref(10)] });
  g.tick(12);
  g.put(20, "Endpoint", { EndpointId: Buffer.from(EID, "hex"), Zone: ref(10), IsAvailable: true, Name: "WPP" });
  g.put(30, "TransportItem", { TransportItemId: 5, Tracks: [ref(31)] });
  g.put(31, "TransportTrack", { Track: ref(32) });
  g.put(32, "TrackLite", { Title: "Modul 60", LengthSeconds: 600, Album: ref(40), Credits: [{ $type: API + "Credit", [`x ${API}Credit::Type`]: 3, [`x ${API}Credit::Performer`]: ref(50) }] });
  g.put(40, "AlbumLite", { Title: "Awakening", Image: ref(45), Genres: ["Jazz"] });
  g.put(45, "Image", { Url: "broker:///image/awakekey.__ROON_IMAGE_SIZE__.jpg" });
  g.put(50, "PerformerLite", { Name: "Nik Bärtsch's Ronin" });
  g.put(60, "Queue", { Count: 3, CurrentItemIndex: 0, LengthSecondsRemaining: 1800 });
  return g;
}
/** Album 40 as the library read says it (albums.js RoonAlbum). */
const AWAKENING = { oid: "40", title: "Awakening", artist: "Nik Bärtsch's Ronin", contentSource: 1, imageKey: "awakekey", genres: ["Jazz"] };
const settle = () => new Promise((r) => { setTimeout(r, 20); });

/**
 * Stage 1 on one session, its library read the given one, the zones attached as index.js attaches them: what the
 * session kept, read again each time more is kept.
 */
function rig(read) {
  const g = server();
  const session = { graph: g };
  const live = createZoneLive({ debounceMs: 0 });
  const stage = createStage1({
    settings: { load: () => undefined, save() {} },
    cache: { read: () => null, write() {}, remove() {} }, core: () => ({ host: "10.0.0.2", coreId: "core-1", coreVersion: "2.0" }),
    rouenVersion: "2.0.10-t33", records: () => [], keyOf: (t, a) => (t ? t + "||" + a : null), minGapMs: 0, view: () => null, log() {},
    link: { start() {}, stop() {}, refresh() {}, cycle() {}, session: () => session, status: () => ({ up: true }) },
    read: (s, o) => read(g, o), onKept: () => live.keptMore(),
  });
  live.attach(g, () => stage.keptOn(session));
  return { g, live, stage };
}

test("THE bug: a page of the read lets the album playing go, and the mini bar still says it before the read ends", async (t) => {
  let end;
  const ended = new Promise((r) => { end = r; });
  const w = rig(async (g, o) => {
    // A page: album 40 read from the graph (it came with the zone) and let go, as albums.js lets every album go.
    g.objects.delete("40");
    if (o.onRead) o.onRead([AWAKENING]);
    await ended;   // the rest of a large library: minutes
    return { ok: true, albums: [AWAKENING], count: 1, pages: 1, ms: 5 };
  });
  t.after(() => { end(); w.live.detach(); });
  assert.equal(w.live.map[ZID].now_playing.three_line.line3, "Awakening", "said before the read began, from the graph");
  w.stage.paired();
  w.stage.linkUp();
  await settle();
  w.g.tick(13);   // the zone pushed again while the read goes on
  await settle();
  const np = w.live.map[ZID].now_playing;
  assert.ok(np, "THE one: the album the read let go was not kept until the read ended — nothing playing");
  assert.equal(np.three_line.line3, "Awakening");
  assert.equal(np.image_key, "awakekey");
  end();
  await w.stage.settled();
  assert.equal(w.live.map[ZID].now_playing.three_line.line3, "Awakening", "and once it ended");
});

test("a zone already waiting for its album is read again as soon as the page that has it is read", async (t) => {
  let end;
  const ended = new Promise((r) => { end = r; });
  let page;
  const paged = new Promise((r) => { page = r; });
  const w = rig(async (g, o) => {
    await paged;
    if (o.onRead) o.onRead([AWAKENING]);
    await ended;
    return { ok: true, albums: [AWAKENING], count: 1, pages: 1, ms: 5 };
  });
  t.after(() => { end(); page(); w.live.detach(); });
  w.g.objects.delete("40");   // named, not held: let go by an earlier read on this connection
  w.g.tick(14);
  await settle();
  assert.equal(w.live.map[ZID].now_playing, undefined, "waiting for its album");
  w.stage.paired();
  w.stage.linkUp();
  page();   // its page read: no push of the zone needed (a paused zone pushes nothing)
  await settle();
  assert.equal(w.live.map[ZID].now_playing && w.live.map[ZID].now_playing.three_line.line3, "Awakening");
});

/** A read on a session kept open, as stage 1's, against the fake Core. */
async function readOn(t, n, o, faults) {
  const albums = Array.from({ length: n }, (_, i) => ({ title: `Album ${i}`, artist: `Artist ${i % 7}`, source: "local", tracks: 1 }));
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, faults });
  t.after(() => core.close());
  const first = await connectFirst({ host: "127.0.0.1", port: core.port, timeoutMs: fast.timeoutMs, candidates: brokerIdCandidates({ coreId: CORE_ID }) });
  const session = first.session;
  t.after(() => session.close());
  const g = guarded(session.remoting);
  const root = await readRoot(g, session.graph, fast.settleMs);
  return readAlbumsOn({ g, graph: session.graph, root }, Object.assign({}, fast, o));
}

test("the read hands over each page's albums as the page is read, each once, all of them by the end", async (t) => {
  /** @type {string[][]} */
  const pages = [];
  let during = 0;
  const out = await readOn(t, 250, { onRead: (list) => { pages.push(list.map((a) => a.title)); during++; } });
  assert.equal(out.ok, true, out.why);
  assert.equal(during, 3, "one hand-over a page (100 a page): " + pages.map((p) => p.length).join(", "));
  assert.deepEqual(pages.map((p) => p.length), [100, 100, 50]);
  assert.deepEqual(pages.flat(), out.albums.map((a) => a.title), "the same albums, in the same order, as the read's own list");
});

test("a page that came short hands over nothing of it: nothing of it was read or let go", async (t) => {
  const pages = [];
  const out = await readOn(t, 250, { onRead: (list) => pages.push(list.length) }, { shortAlbumPages: true });
  assert.equal(out.ok, false);
  assert.deepEqual(pages, []);
});
