"use strict";
// ---------------------------------------------------------------------------
// The library read while the library changes (2.0.10-t30, dev/design/roon-native.md §10.2). The owner, 2026-12-15,
// importing from an SSD: 13,822 albums at 01:28, 16,346 at 01:44. The check after the update to t28 came short ("11700
// of 13822 albums arrived with their details"), and so did the try at the restart ("2300 of 16346"): native mode was
// suspended until 04:00, and without the extension every screen said to enable it. Albums added ahead of the read's
// place move every later row on, so a page repeats the last albums of the one before and never brings as many new ones
// as it holds. Against the fake Core over real TCP; the fake is not evidence of a real Core (§6), the owner's run is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { startFakeCore } = require("../lib/fake-roon-core");
const { readAlbums, readAlbumsOn } = require("../../lib/roon-direct/albums");
const { dotnetGuidBytes, brokerIdCandidates } = require("../../lib/roon-direct/brokerid");
const { connectFirst, readRoot } = require("../../lib/roon-direct/session");
const { guarded } = require("../../lib/roon-direct/methods");
const { CORE_ID, fast, assertTidy } = require("../lib/roon-direct-fixtures");

const many = (n) => Array.from({ length: n }, (_, i) => ({ title: `Album ${i}`, artist: `Artist ${i % 7}`, source: "local", tracks: 1 }));

async function read(t, albums, faults) {
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, faults });
  t.after(() => core.close());
  const out = await readAlbums(Object.assign({ host: "127.0.0.1", port: core.port, coreId: CORE_ID }, fast));
  await core.idle();
  return { core, out };
}

/** A read on a session kept open, as stage 1's: what it leaves on the connection's graph can be seen. */
async function readOn(t, albums, faults) {
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, faults });
  t.after(() => core.close());
  const first = await connectFirst({ host: "127.0.0.1", port: core.port, timeoutMs: fast.timeoutMs, candidates: brokerIdCandidates({ coreId: CORE_ID }) });
  const session = first.session;
  t.after(() => session.close());
  const g = guarded(session.remoting);
  const root = await readRoot(g, session.graph, fast.settleMs);
  const out = await readAlbumsOn({ g, graph: session.graph, root }, fast);
  return { core, out, graph: session.graph };   // kept open, as stage 1's: closed after the test
}

test("THE one for the owner: albums added ahead of the read — read, not failed, and said to have changed", async (t) => {
  const { core, out } = await read(t, many(350), { importing: { page: 2, insert: 30 } });
  assert.equal(out.ok, true, "THE one: " + out.why);
  assert.deepEqual(out.changed, { from: 350, to: 380, read: 350, repeats: 30 });
  assert.equal(new Set(out.albums.map((a) => a.title)).size, 350, "an album read twice");
  assert.ok(out.albums.every((a) => /^Album /.test(a.title)), "the albums added after the read began are the next read's");
  assertTidy(core.rec, out);
  assert.equal(core.rec.albumQueries.length, 2, "the library counted again, once");
});

test("an import that goes on, page after page: still read", async (t) => {
  const { core, out } = await read(t, many(650), { importing: { page: 1, insert: 7, times: 5 } });
  assert.equal(out.ok, true, out.why);
  assert.equal(out.changed.to, 685);
  assert.equal(out.changed.repeats, 35);
  assertTidy(core.rec, out);
});

test("albums added behind the read: more arrive than the count said — the library grew, not a list gone wrong", async (t) => {
  const { core, out } = await read(t, many(150), { importing: { page: 1, insert: 10, behind: true } });
  assert.equal(out.ok, true, "THE one: " + out.why);
  assert.deepEqual(out.changed, { from: 150, to: 160, read: 160, repeats: 0 });
  assertTidy(core.rec, out);
});

test("albums renamed as it is read (sorted elsewhere, the count unchanged): fewer than the count, used, said to have changed", async (t) => {
  const { core, out } = await read(t, many(150), { importing: { page: 1, insert: 10, remove: 10 } });
  assert.equal(out.ok, true, "THE one: rows sent twice say it moved, where the count cannot: " + out.why);
  assert.deepEqual(out.changed, { from: 150, to: 150, read: 140, repeats: 10 });
  assertTidy(core.rec, out);
});

test("the rows a moved page sends again, and their albums, are let go as the first were: nothing stays on the connection", async (t) => {
  const { out, graph } = await readOn(t, many(350), { importing: { page: 1, insert: 30, times: 2 } });
  assert.equal(out.ok, true, out.why);
  assert.equal(out.changed.repeats, 60);
  const left = [...graph.objects.values()].filter((x) => /VirtualQueryElement|(?:^|\.)AlbumLite$/.test(x.typeName || ""));
  assert.deepEqual(left.map((x) => x.typeName), [], "THE one: each repeat stayed on the connection");
  const queries = [...graph.objects.values()].filter((x) => /AlbumLiteQuery$/.test(x.typeName || ""));
  assert.equal(queries.length, 1, "the second count's query stayed (the read's own stays, as before 2.0.10-t30)");
});

test("a page refused past the end of a list that shrank as it was read: the change's, not the path's", async (t) => {
  const { core, out } = await read(t, many(201), { importing: { page: 0, insert: 0, remove: 101 }, refuseAlbumPages: "past" });
  assert.equal(out.ok, false);
  assert.deepEqual(out.changing, { from: 201, to: 100 }, "THE one: " + out.why);
  assertTidy(core.rec, out);
});

test("a page the Core refuses, the library as it was: the failure it always was", async (t) => {
  const { out } = await read(t, many(150), { refuseAlbumPages: true });
  assert.equal(out.changing, undefined);
  assert.match(out.why, /^The Core refused page 0/);
});

test("a page that comes short while the library changes: not the path failing — said as a change, to be read again", async (t) => {
  const { core, out } = await read(t, many(250), { importing: { page: 0, insert: 10 }, shortAlbumPages: true });
  assert.equal(out.ok, false);
  assert.deepEqual(out.changing, { from: 250, to: 260 });
  assert.match(out.why, /^Your library changed while it was read \(250 albums when it began, 260 now\)/);
  assert.equal("albums" in out, false, "a read that came short is never the library");
  assertTidy(core.rec, out);
});

test("a page that comes short, the library as it was: the failure it always was", async (t) => {
  const { core, out } = await read(t, many(250), { shortAlbumPages: true });
  assert.equal(out.ok, false);
  assert.equal(out.changing, undefined);
  assert.match(out.why, /^The album list came short: \d+ of 250 albums arrived/);
  assertTidy(core.rec, out);
});

test("a page that comes short and a second count that doesn't come: the failure it always was, no change said", async (t) => {
  const { core, out } = await read(t, many(250), { shortAlbumPages: true, refuseAlbumQuery: "again" });
  assert.equal(out.ok, false);
  assert.equal(out.changing, undefined, "THE one: a count that didn't come taken for a change");
  assert.match(out.why, /^The album list came short: \d+ of 250 albums arrived/);
  assert.equal(core.rec.albumQueries.length, 2, "counted again, and refused");
  assertTidy(core.rec, out);
});

test("a library as it was, read whole: counted once, nothing said of a change", async (t) => {
  const { core, out } = await read(t, many(250));
  assert.equal(out.ok, true, out.why);
  assert.equal(out.changed, undefined);
  assert.deepEqual(core.rec.albumQueries, ["all"], "counted again with nothing to say it changed");
  assertTidy(core.rec, out);
});
