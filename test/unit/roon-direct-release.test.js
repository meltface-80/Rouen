"use strict";
// ---------------------------------------------------------------------------
// 2.0.9 (lib/roon-direct/release.js, roon-native.md §12): telling the server what Rouen is done with, as Roon's own
// client does — GCOBJS, cmd 4, [count] [object id] × count, no request id.
//
// The fault (the owner's objects view, 2026-12-12): 182,962 objects held, 152,982 of them tag lists
// (DataList<TagLite>) that nothing in Rouen reads, the connection under 25,000 of room within minutes of a reconnect,
// and reviews and playlists refused. Rouen never told the server it was done with anything, so its copy, and the
// server's, only grew. The frames here are built: not evidence of what a server sends.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph, P } = require("../../lib/roon-direct/objects");
const { BinaryWriter, BinaryReader } = require("../../lib/roon-direct/wire");
const { FrameParser } = require("../../lib/roon-direct/frame");
const { startReleases, gcObjsFrame } = require("../../lib/roon-direct/release");
const { startFakeCore } = require("../lib/fake-roon-core");
const { connectFirst, readRoot } = require("../../lib/roon-direct/session");
const { readAlbumsOn } = require("../../lib/roon-direct/albums");
const { guarded } = require("../../lib/roon-direct/methods");
const { brokerIdCandidates, dotnetGuidBytes } = require("../../lib/roon-direct/brokerid");
const { CORE_ID, fast } = require("../lib/roon-direct-fixtures");

const API = "Sooloos.Broker.Api.";
const TAGS = 1, GENRES = 2, ALBUM = 3;

function graph(max) {
  const g = new ObjectGraph(max);
  g.types.set(TAGS, { id: TAGS, name: `${API}DataList<${API}TagLite>`, members: [] });
  g.types.set(GENRES, { id: GENRES, name: `${API}DataList<${API}GenreLite>`, members: [] });
  g.types.set(ALBUM, { id: ALBUM, name: API + "AlbumLite", members: [{ name: `string ${API}AlbumLite::Title`, propType: P.String }] });
  return g;
}
/** An empty list pushed (PUSHOBJ), as the server sends a tag list. */
const list = (oid, t) => ({ cmd: 3, isResponse: false, body: new BinaryWriter().long(BigInt(oid)).flexInt(t).integer(0).toBuffer() });
const album = (oid) => ({ cmd: 3, isResponse: false, body: new BinaryWriter().long(BigInt(oid)).flexInt(ALBUM).flexInt(1).string("A").flexInt(0).toBuffer() });

/** What a fake transport was sent, read back as GCOBJS frames: each frame's ids. */
function rig(g, o = {}) {
  const sent = [];
  const remoting = { transport: { send: (b) => sent.push(b) }, closedReason: null };
  let clock = 1000;
  const rel = startReleases(remoting, g, Object.assign({ timers: false, graceMs: 30000, now: () => clock }, o));
  const frames = () => new FrameParser().push(Buffer.concat(sent)).map((f) => {
    assert.equal(f.cmd, 4, "GCOBJS is command 4");
    assert.equal(f.rid, null, "sent with no request id: the server answers none");
    const r = new BinaryReader(f.body), n = r.flexInt(), ids = [];
    for (let i = 0; i < n; i++) ids.push(r.long());
    assert.equal(r.remaining, 0, "nothing after the ids");
    return ids;
  });
  return { remoting, rel, frames, sent, tick: (ms) => { clock += ms; } };
}

test("the frame is Roon's own: [0x04] [length] [count] [object id] × count, no request id", () => {
  // Written out by hand (the review): 7-bit groups, most significant first, the high bit on all but the last —
  // 300 is 82 2c, 141,300,471 (an id from the owner's server) c3 b0 a5 77.
  assert.deepEqual([...gcObjsFrame([5n, 300n, 141300471n])], [0x04, 0x08, 0x03, 0x05, 0x82, 0x2c, 0xc3, 0xb0, 0xa5, 0x77]);
});

test("THE one: every tag list the server sends goes back to it once its time is up — the connection no longer fills", () => {
  const g = graph(1000);
  const w = rig(g);
  for (let i = 0; i < 900; i++) g.ingest(list(10000 + i, TAGS));   // a library read's fresh tag lists
  assert.equal(g.objects.size, 900);
  w.rel.flush();
  assert.equal(w.sent.length, 0, "released within its grace: a call that returned it may not have read it yet");
  w.tick(30000);
  w.rel.flush();
  assert.equal(g.objects.size, 0, "THE one: the tag lists were kept");
  assert.deepEqual(w.frames().flat().length, 900, "THE one: the server was not told");
  assert.deepEqual(w.rel.stats, { released: 900, messages: 1 }, "the objects view counts what went");
  // The next read's lists, as many again: room for them all, where before the graph hit its cap.
  for (let i = 0; i < 900; i++) g.ingest(list(20000 + i, TAGS));
  assert.equal(g.overflowed, false);
});

test("only tag lists go by themselves: other lists and albums stay", () => {
  const g = graph();
  const w = rig(g);
  g.ingest(list(1, GENRES)); g.ingest(album(2)); g.ingest(list(3, TAGS));
  w.tick(60000);
  w.rel.flush();
  assert.deepEqual(w.frames(), [[3n]]);
  assert.ok(g.get(1n) && g.get(2n), "a genres' list or an album released: an album's id is named in later calls");
});

test("a tag list sent again starts its time again; one released is sent once", () => {
  const g = graph();
  const w = rig(g);
  g.ingest(list(7, TAGS));
  w.tick(20000);
  g.ingest(list(7, TAGS));   // pushed again
  w.tick(20000);
  w.rel.flush();
  assert.equal(w.sent.length, 0, "released 20 s after it was sent again");
  w.tick(10000);
  w.rel.flush();
  w.rel.flush();
  assert.deepEqual(w.frames(), [[7n]], "released twice");
});

test("one sent again goes to the back: it does not hold back the lists that came after it", () => {
  const g = graph();
  const w = rig(g);
  g.ingest(list(1, TAGS));
  w.tick(10000);
  g.ingest(list(2, TAGS));
  w.tick(10000);
  g.ingest(list(1, TAGS));   // 1 again, after 2
  w.tick(20000);
  w.rel.flush();
  assert.deepEqual(w.frames(), [[2n]], "2's time is up, 1's started again 20 s ago");
});

test("graph.release: only what this side holds, dropped here at once and told at the next flush, in batches", () => {
  const g = graph();
  const w = rig(g);
  for (let i = 1; i <= 5000; i++) g.ingest(album(i));
  for (let i = 1; i <= 5000; i++) assert.equal(g.release(BigInt(i)), true);
  assert.equal(g.release(1n), false, "released twice");
  assert.equal(g.release(99999n), false, "never held: nothing to tell the server");
  assert.equal(g.objects.size, 0);
  w.rel.flush();
  const frames = w.frames();
  assert.deepEqual(frames.map((f) => f.length), [4096, 904]);
  assert.equal(new Set(frames.flat()).size, 5000);
  w.rel.flush();
  assert.equal(w.frames().length, 2, "sent again");
});

test("closed: nothing sent; stopped: no longer watching, and nothing kept to tell", () => {
  const g = graph();
  const w = rig(g);
  g.ingest(list(1, TAGS));
  w.tick(60000);
  w.remoting.closedReason = "the connection closed";
  w.rel.flush();
  assert.equal(w.sent.length, 0);
  g.ingest(album(4));
  g.release(4n);   // queued for a flush that will not come
  w.rel.stop();
  g.ingest(list(2, TAGS));
  assert.equal(w.rel.waiting(), 0);
  g.ingest(album(3));
  assert.equal(g.release(3n), true, "dropped here");
  assert.deepEqual(g.takeReleased(), [], "kept to tell a connection that is gone (the review)");
});

test("the review: an object sent again before its release went is held again, and not released", () => {
  const g = graph();
  const w = rig(g);
  g.ingest(album(4));
  g.release(4n);
  g.ingest(album(4));   // the server sends it again, before the next flush
  w.rel.flush();
  assert.equal(w.sent.length, 0, "THE one: the server told to drop what this side holds again");
  assert.ok(g.get(4n));
});

test("the review: a tag list that first comes as a stub or an update goes too", () => {
  const g = graph();
  const w = rig(g);
  g.ingest({ cmd: 4, isResponse: false, body: new BinaryWriter().long(8n).flexInt(TAGS).toBuffer() });
  g.ingest(Object.assign(list(9, TAGS), { cmd: 5 }));
  w.tick(30000);
  w.rel.flush();
  assert.deepEqual(w.frames().flat().sort(), [8n, 9n]);
});

// The library read hands its albums' own lists over to be released (albums.js), on a real connection to the fake
// server: each one in the GCOBJS the session sends, the albums never.
test("a library read's per-album lists go back to the server; its albums do not", async (t) => {
  // Each with its AlbumFormat and genres' list too (the review): both go back as its own lists do.
  const albums = Array.from({ length: 120 }, (_, i) => ({ title: `Album ${i}`, artist: "Artist", source: "local", tracks: 1,
    format: { file: 1, rate: 44100, bits: 16, channels: 2 }, genres: [i % 2 ? "Rock" : "Jazz"] }));
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, faults: { ownLists: true } });
  t.after(() => core.close());
  const first = await connectFirst({ host: "127.0.0.1", port: core.port, timeoutMs: fast.timeoutMs, candidates: brokerIdCandidates({ coreId: CORE_ID }) });
  const s = /** @type {any} */ (first.session);
  t.after(() => s.close());
  const g = guarded(s.remoting);
  const root = await readRoot(g, s.graph, fast.settleMs);
  const out = await readAlbumsOn({ g, graph: s.graph, root }, fast);
  assert.equal(out.ok, true, out.why);
  const sent = [];
  const send = s.remoting.transport.send.bind(s.remoting.transport);
  s.remoting.transport.send = (b) => { sent.push(b); return send(b); };
  s.releases.flush();
  const ids = new FrameParser().push(Buffer.concat(sent)).filter((f) => f.cmd === 4).flatMap((f) => {
    const r = new BinaryReader(f.body), n = r.flexInt(), out = [];
    for (let i = 0; i < n; i++) out.push(String(r.long()));
    return out;
  });
  assert.deepEqual([out.albums[0].format.rate, out.albums[0].genres, out.albums[119].genres], [44100, ["Jazz"], ["Rock"]], "read before released");
  assert.equal(ids.length, 600, "THE one: each album's own three lists, its AlbumFormat and its genres' list were not released to the server");
  assert.equal(new Set(ids).size, 600, "an id released twice");
  const albumIds = new Set(out.albums.map((a) => a.oid));
  assert.equal(ids.filter((id) => albumIds.has(id)).length, 0, "an album released: its id is named in later calls");
});
