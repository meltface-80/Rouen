"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t37 (dev/design/native-remote.md §19.29): the library read gives way between pages. A read took the
// connection's one turn for the whole of it — a minute and a half on the owner's 12,968 albums — and a play, a control,
// a page or a heart waited 4 s for it and gave up ("Your server was busy (a library read)"). Each step of the read now
// takes a turn of its own. The Core is the fake one (test/lib/fake-roon-core.js): not evidence of a real server.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { startFakeCore } = require("../lib/fake-roon-core");
const { readAlbumsOn } = require("../../lib/roon-direct/albums");
const { pageThrough } = require("../../lib/roon-direct/paging");
const { dotnetGuidBytes, brokerIdCandidates } = require("../../lib/roon-direct/brokerid");
const { connectFirst, readRoot } = require("../../lib/roon-direct/session");
const { guarded } = require("../../lib/roon-direct/methods");
const { CORE_ID, LIBRARY, fast } = require("../lib/roon-direct-fixtures");
const { until, rig } = require("../lib/roon-direct-hearts-rig");

/** 250 more albums, so a read is three pages (100 a page). @param {any[]} albums */
const more = (albums) => { for (let i = 0; i < 250; i++) albums.push({ title: `Filler ${i}`, artist: `Artist ${i % 7}`, source: "local", tracks: 1 }); };

/**
 * The hearts rig with 253 albums, the first read done; then each RetainPage answered `ms` late, the connection dropped
 * and a second read begun on the next one, waited for until its second page is asked for (its first read and let go).
 * `from`: what the fake had recorded of pages when the first connection was dropped. Only the second's are counted: the
 * first read's last ReleasePage, sent as it ended, can still be on its way when the drop cuts it off, never recorded.
 */
async function midRead(t, faults, ms) {
  const w = await rig(t, faults, undefined, more);
  const from = { retained: w.core.rec.retained.length, released: w.core.rec.released.length };
  w.faults.slowRetainMs = ms;
  w.core.drop();
  assert.ok(await until(() => w.core.rec.retained.length - from.retained >= 2 && w.reads() === 1), "the second read never got to its second page");
  return Object.assign(w, { from });
}

test("THE one: a heart asked for while the library is read is answered before the read ends, not after it", async (t) => {
  const w = await midRead(t, {}, 300);
  // The second read's pages asked for and let go by the time the heart reached the fake (one socket: in the order sent).
  const rec = w.core.rec, at = [];
  const push = rec.hearts.push.bind(rec.hearts);
  rec.hearts.push = (...x) => { at.push([rec.retained.length - w.from.retained, rec.released.length - w.from.released]); return push(...x); };
  const r = await w.marks.setAlbum("Blue", "Joni Mitchell", true);
  assert.deepEqual(r, { ok: true, favorite: true });
  assert.equal(w.reads(), 1, "THE one: the heart waited for the whole read (a play or a page waited 4 s and gave up)");
  assert.equal(at.length, 1);
  assert.equal(at[0][0], at[0][1], "sent while a page of the read was held: two at once on the connection (v1.9.27: their watches blind each other)");
  assert.deepEqual(w.core.rec.hearts.slice(-1), [{ albums: ["7000000000001"], state: 1 }]);
  assert.ok(await until(() => w.reads() === 2), "the second read never ended");
  assert.equal(w.s1.albums().length, LIBRARY.length + 1 + 250, "the read was not whole");
});

test("a heart answered between two pages, after its album's page: not judged by that read, nor lost from its list", async (t) => {
  // Blue is on the first page, read before the heart; the fake pushes no update of it (albumHeartPushed off).
  const w = await midRead(t, {}, 300);
  assert.equal((await w.marks.setAlbum("Blue", "Joni Mitchell", true)).ok, true);
  assert.ok(await until(() => w.reads() === 2));
  assert.equal(w.marks.status().album.on, true, "THE one: a read that began before the heart dropped album hearts back");
  assert.equal(w.marks.albumState("Blue", "Joni Mitchell").favorite, true, "the read's list put the heart back off");
  assert.equal(w.marks.status().awaiting, 1, "judged by a read that began before it");
  // The next read began after it: it judges it, and the fake kept it.
  w.faults.slowRetainMs = 0;
  w.core.drop();
  assert.ok(await until(() => w.reads() === 3));
  assert.deepEqual([w.marks.status().albumConfirmed, w.marks.status().awaiting, w.marks.status().album.on], [1, 0, true]);
});

test("one the server said yes to but never kept is still found out, by the next read", async (t) => {
  const w = await midRead(t, { heartsIgnored: true }, 300);
  assert.equal((await w.marks.setAlbum("Blue", "Joni Mitchell", true)).ok, true);
  assert.ok(await until(() => w.reads() === 2));
  assert.equal(w.marks.status().album.on, true, "judged by a read that began before it");
  w.faults.slowRetainMs = 0;
  w.core.drop();
  assert.ok(await until(() => w.reads() === 3));
  const st = w.marks.albumState("Blue", "Joni Mitchell");
  assert.equal(st.available, false);
  assert.match(st.why, /next read of the library didn't show it/);
});

test("a heart still unanswered as a read ends waits for it: refused, it is not laid on the read's list", async (t) => {
  /** @type {Promise<any> | null} */
  let heart = null;
  // As the second read returns, before stage 1 takes its list: a heart asked for, sent, not yet answered.
  const w = await rig(t, { refuseHearts: true }, async (n, core, s1) => { if (n === 2) heart = s1.marks.setAlbum("Blue", "Joni Mitchell", true); });
  w.core.drop();
  assert.ok(await until(() => w.reads() === 2 && heart !== null));
  assert.equal((await heart).status, 409);
  await w.s1.settled();
  const blue = w.s1.albums().find((a) => a.title === "Blue");
  assert.equal(blue.favorite, false, "THE one: a heart the server refused shown as set, laid on the list while it was unanswered");
});

/** A read against the fake Core on a session of its own, given the turns. */
async function readOn(t, n, o, faults, onSession) {
  const albums = Array.from({ length: n }, (_, i) => ({ title: `Album ${i}`, artist: `Artist ${i % 7}`, source: "local", tracks: 1 }));
  const core = await startFakeCore({ brokerId: dotnetGuidBytes(CORE_ID), albums, faults });
  t.after(() => core.close());
  const first = await connectFirst({ host: "127.0.0.1", port: core.port, timeoutMs: fast.timeoutMs, candidates: brokerIdCandidates({ coreId: CORE_ID }) });
  t.after(() => first.session.close());
  if (onSession) onSession(first.session);
  const g = guarded(first.session.remoting);
  const root = await readRoot(g, first.session.graph, fast.settleMs);
  return readAlbumsOn({ g, graph: first.session.graph, root }, Object.assign({}, fast, o));
}

/** Turns that count themselves, and how many were ever inside at once. */
function counted() {
  const c = { turns: 0, inside: 0, most: 0, turn: async (/** @type {() => Promise<any>} */ fn) => {
    c.turns++; c.inside++; c.most = Math.max(c.most, c.inside);
    try { return await fn(); } finally { c.inside--; }
  } };
  return c;
}

test("the read takes a turn to open and count its query, and one for each page, and is whole", async (t) => {
  const c = counted();
  const out = await readOn(t, 250, { turn: c.turn });
  assert.equal(out.ok, true, out.why);
  assert.equal(out.albums.length, 250);
  assert.equal(c.turns, 4, "the query and three pages, each its own turn");
  assert.equal(c.most, 1);
});

test("a read that comes short counts the library again in a turn of its own (§10.2)", async (t) => {
  const c = counted();
  const out = await readOn(t, 250, { turn: c.turn }, { shortAlbumPages: true });
  assert.equal(out.ok, false);
  assert.equal(c.turns, 3, "the query, the page that came short, and the recount");
});

test("a call gone unanswered between two pages: no page is asked for after it, and nothing counted again", async (t) => {
  /** @type {any} */
  let session = null;
  const c = counted();
  // After the query's turn and the first page's, a call between pages went unanswered (remoting.js marks it).
  const turn = (fn) => { if (c.turns === 2) session.remoting.uncertain = "the Core did not answer call 9 within 10 ms"; return c.turn(fn); };
  const out = await readOn(t, 250, { turn }, undefined, (s) => { session = s; });
  assert.equal(out.ok, false);
  assert.match(out.why, /^The read stopped: a call went unanswered between its pages \(the Core did not answer call 9 within 10 ms\)\. 100 of 250 albums were read\.$/);
  assert.equal(c.turns, 3, "a page asked for, or the library counted again, on a connection no longer trusted");
});

test("what is pushed between two pages (another call's, passed on to the read's watch) is not taken as a row", async () => {
  /** A graph and a server of three pages of rows, each row an object of its own. */
  const base = (/** @type {any} */ _o) => {};
  const graph = { onObject: base };
  let page = 0;
  const g = {
    async call() { const p = page++; for (let i = 0; i < 2; i++) graph.onObject({ oid: BigInt(100 + p * 2 + i), key: `row ${p * 2 + i}` }); return { success: true }; },
    callNoReply: () => true,
  };
  const lifetime = { pagesRetained: 0, pagesReleased: 0, unsent: 0 };
  // Between pages, a call in a turn of its own sees an object and passes it on, as album-tracks.js does.
  const turn = async (fn) => { const r = await fn(); graph.onObject({ oid: 999n, key: "another call's" }); return r; };
  const out = await pageThrough(g, graph, 1n, 6, { pageSize: 2, timeoutMs: 500, lifetime, retain: "R", release: "L", rows: true,
    take: (o) => o.key, turn });
  assert.deepEqual([...out.seen], ["row 0", "row 1", "row 2", "row 3", "row 4", "row 5"], "THE one: another call's object taken as the read's");
  assert.equal(out.repeats, 0);
  assert.equal(out.pages, 3);
  assert.equal(graph.onObject, base, "the watch found was not put back");
});

test("given why not, no page is asked for after it", async () => {
  const graph = { onObject: (/** @type {any} */ _o) => {} };
  let asked = 0;
  const g = { async call() { asked++; graph.onObject({ oid: BigInt(asked), key: `row ${asked}` }); return { success: true }; }, callNoReply: () => true };
  const out = await pageThrough(g, graph, 1n, 3, { pageSize: 1, timeoutMs: 500, lifetime: { pagesRetained: 0, pagesReleased: 0, unsent: 0 },
    retain: "R", release: "L", rows: true, take: (o) => o.key, cut: () => (asked >= 1 ? "the connection is being checked" : null) });
  assert.equal(asked, 1);
  assert.deepEqual([out.pages, out.cut, [...out.seen]], [1, "the connection is being checked", ["row 1"]]);
});
