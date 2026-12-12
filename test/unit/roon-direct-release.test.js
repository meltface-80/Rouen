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
const { BinaryWriter, BinaryReader, writeFlexInt, writeFlexLong } = require("../../lib/roon-direct/wire");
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
  const body = [];
  writeFlexInt(body, 3);
  for (const oid of [5n, 300n, 141300471n]) writeFlexLong(body, oid);
  const want = [0x04];
  writeFlexInt(want, body.length);
  assert.deepEqual([...gcObjsFrame([5n, 300n, 141300471n])], want.concat(body));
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

test("closed: nothing sent; stopped: no longer watching", () => {
  const g = graph();
  const w = rig(g);
  g.ingest(list(1, TAGS));
  w.tick(60000);
  w.remoting.closedReason = "the connection closed";
  w.rel.flush();
  assert.equal(w.sent.length, 0);
  w.rel.stop();
  g.ingest(list(2, TAGS));
  assert.equal(w.rel.waiting(), 0);
});

// The library read hands its albums' own lists over to be released (albums.js), on a real connection to the fake
// server: each one in the GCOBJS the session sends, the albums never.
test("a library read's per-album lists go back to the server; its albums do not", async (t) => {
  const albums = Array.from({ length: 120 }, (_, i) => ({ title: `Album ${i}`, artist: "Artist", source: "local", tracks: 1 }));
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
  assert.equal(ids.length, 360, "THE one: the albums' own lists, three each, were not released to the server");
  const albumIds = new Set(out.albums.map((a) => a.oid));
  assert.equal(ids.filter((id) => albumIds.has(id)).length, 0, "an album released: its id is named in later calls");
});
