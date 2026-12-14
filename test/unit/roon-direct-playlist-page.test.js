"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t12 (lib/roon-direct/playlist-page.js, dev/design/native-remote.md §19.11): the playlist list and a playlist's
// page from the server itself. The list in AllPlaylists' order with its places as offsets, "N Tracks", no picture; a
// page read whole, a page of 100 at a time, each in a turn of its own, or not at all; the last page kept per connection.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPlaylistPage, nTracks, MAX_PAGES, PAGE_ROOM } = require("../../lib/roon-direct/playlist-page");

const ME = Buffer.from("0a0b", "hex");
const row = (i) => ({ track: String(5000 + i), title: "T" + i, subtitle: "A" + i, image: i % 2 ? "img" + i : null });

/**
 * A fake session and a fake page reader: o.count rows, served 100 a page; o.lists the playlists [name, tracks].
 */
function rig(o = {}) {
  const count = o.count ?? 3;
  const s = { root: { profiles: [], profileId: ME }, graph: { maxObjects: 200000, objects: { size: o.size || 1000 } },
    g: { uncertain: () => o.uncertain || "" } };
  let session = s;
  const lists = o.lists || [["Sunday", 3], ["Road trip", 1]];
  const pages = [], turns = [];
  const playlists = { read: async () => (o.notRead ? { notSent: "" }
    : { list: lists.map(([name, tracks], at) => ({ oid: BigInt(900 + at), name, tracks, at })).filter((x) => !(o.noId && x.at === 0)).reverse(),
      total: lists.length }) };
  const page = async (sess, a, oid) => {
    pages.push({ page: a.page, want: a.want, oid, rowOf: typeof a.rowOf, pid: a.pid });
    if (o.grow) s.graph.objects.size += o.grow;
    if (o.pageAnswer) return o.pageAnswer(a.page);
    const n = Math.max(0, Math.min(count - a.page * 100, 100));
    const rows = Array.from({ length: n }, (_, i) => row(a.page * 100 + i));
    if (o.missing && a.page === 0) rows[0] = null;
    return { count: o.noCount ? null : count, countSent: !o.noCount, complete: !o.late, arrived: n, items: rows.map(() => ({})), ids: [], pushed: {}, rows };
  };
  let chain = Promise.resolve();
  const inTurn = (fn) => { turns.push(1); const t = (o.held ? new Promise(() => {}) : chain).then(fn); chain = t.catch(() => {}); return t; };
  const lines = [];
  const p = createPlaylistPage({ link: { session: () => session }, inTurn, off: () => o.off || null, playlists,
    profile: () => null, known: () => null, log: (l) => lines.push(l), page, waitMs: o.waitMs ?? 1000 });
  return { p, pages, turns, lines, s, swap: (x) => { session = x; } };
}

test("the list: AllPlaylists' order, each its place as offset, its name, \"N Tracks\", no picture", async () => {
  const { p } = rig({ lists: [["Sunday", 3], ["Road trip", 1], ["Empty", 0]] });
  assert.deepEqual(await p.list(), { playlists: [
    { offset: 0, title: "Sunday", subtitle: "3 Tracks", image_key: null },
    { offset: 1, title: "Road trip", subtitle: "1 Track", image_key: null },
    { offset: 2, title: "Empty", subtitle: "0 Tracks", image_key: null }], total: 3 });
  assert.deepEqual([nTracks(1), nTracks(2), nTracks(null)], ["1 Track", "2 Tracks", "0 Tracks"]);
});

test("the list not sent: off, no connection checked, not read, one with no id (its places would be wrong)", async () => {
  for (const [o, why] of [[{ off: "Native mode is off." }, /off/], [{ uncertain: "x" }, /being checked/], [{ notRead: true }, /didn't send its playlists/],
    [{ noId: true }, /without its id/]]) {
    const r = await rig(o).p.list();
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(r));
  }
});

test("a page: the playlist at (offset, title), its rows whole, a page of 100 per turn, kept for its tracks' play", async () => {
  const { p, pages, turns, lines, s } = rig({ count: 250, lists: [["Sunday", 250]] });
  const r = await p.page(0, "Sunday");
  assert.ok(!("notSent" in r), JSON.stringify(r).slice(0, 200));
  assert.deepEqual([r.name, r.subtitle, r.rows.length, r.session === s], ["Sunday", "250 Tracks", 250, true]);
  assert.deepEqual(r.rows[249], row(249));
  assert.deepEqual(pages.map((x) => [x.page, x.want, x.oid, x.rowOf, x.pid]), [[0, 100, 900n, "function", ME], [1, 100, 900n, "function", ME], [2, 100, 900n, "function", ME]]);
  assert.equal(turns.length, 4, "the find in one turn, each page in its own");
  assert.equal(p.kept(0, "Sunday"), r);
  assert.equal(p.kept(1, "Sunday"), null, "kept by its own identity");
  assert.deepEqual(lines, ['[playlist page] "Sunday": 250 tracks from your server']);
  const empty = rig({ count: 0, lists: [["Empty", 0]] });
  assert.deepEqual((await empty.p.page(0, "Empty")).rows, [], "an empty playlist is a page with no rows");
});

test("a page not read whole is not sent (the official way opens it); a page read on another connection is not kept for this one", async () => {
  for (const [o, why] of [
    [{ late: true }, /didn't all come/], [{ missing: true }, /didn't all come/], [{ noCount: true }, /how many tracks/],
    [{ size: 200000 - PAGE_ROOM + 1 }, /too little room/], [{ pageAnswer: () => ({ error: "Its items query timed out." }) }, /timed out/],
    [{ count: MAX_PAGES * 100 + 1, lists: [["Sunday", 1]] }, /longer than the 10000 tracks/], [{ off: "Native mode is off." }, /off/],
  ]) {
    const { p } = rig(o);
    const r = await p.page(0, "Sunday");
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(o).slice(0, 80) + " → " + JSON.stringify(r).slice(0, 200));
    assert.equal(p.kept(0, "Sunday"), null);
  }
  const { p, swap } = rig();
  await p.page(0, "Sunday");
  assert.ok(p.kept(0, "Sunday"));
  swap({ root: { profiles: [], profileId: ME }, graph: { maxObjects: 200000, objects: { size: 1 } }, g: { uncertain: () => "" } });
  assert.equal(p.kept(0, "Sunday"), null);
});

test("a connection that changes between pages ends the read", async () => {
  const other = { root: { profiles: [], profileId: ME }, graph: { maxObjects: 200000, objects: { size: 1 } }, g: { uncertain: () => "" } };
  let r0;
  const w = rig({ count: 150, lists: [["Sunday", 150]], pageAnswer: (n) => { if (n === 0) { w.swap(other); return r0; } return null; } });
  r0 = { count: 150, countSent: true, complete: true, arrived: 100, items: Array(100).fill({}), ids: [], pushed: {}, rows: Array.from({ length: 100 }, (_, i) => row(i)) };
  const r = await w.p.page(0, "Sunday");
  assert.ok("notSent" in r && /changed during the read/.test(r.notSent), JSON.stringify(r).slice(0, 200));
});

test("only the 20 latest pages are kept", async () => {
  const lists = Array.from({ length: 21 }, (_, i) => ["P" + i, 3]);
  const { p } = rig({ lists });
  for (let i = 0; i < 21; i++) await p.page(i, "P" + i);
  assert.equal(p.kept(0, "P0"), null);
  assert.ok(p.kept(1, "P1") && p.kept(20, "P20"));
  await p.page(1, "P1");
  await p.page(0, "P0");
  assert.ok(p.kept(1, "P1"), "read again: the latest, not the first to go");
  assert.equal(p.kept(2, "P2"), null);
});

test("the turn not free within the wait (a library read holds it): not sent, the official way answers", async () => {
  const { p } = rig({ held: true, waitMs: 30 });
  for (const r of [await p.list(), await p.page(0, "Sunday")]) assert.ok("notSent" in r && /busy/.test(r.notSent), JSON.stringify(r));
});

test("known after the first page: one too long or too big for the room left is refused then, not after the room it took", async () => {
  const long = rig({ count: MAX_PAGES * 100 + 1, lists: [["Sunday", 1]] });
  assert.match((await long.p.page(0, "Sunday")).notSent, /longer than/);
  assert.equal(long.pages.length, 1);
  const big = rig({ count: 300, size: 100000, grow: 20000, lists: [["Sunday", 300]] });
  assert.match((await big.p.page(0, "Sunday")).notSent, /too little room/);
  assert.equal(big.pages.length, 1, "two pages more at 20,000 objects each would leave under 70,000");
  const fits = rig({ count: 300, size: 100000, grow: 5000, lists: [["Sunday", 300]] });
  assert.equal((await fits.p.page(0, "Sunday")).rows.length, 300);
});

test("a page read again and not read whole: the one kept from before is forgotten", async () => {
  let late = false;
  const w = rig({ pageAnswer: (n) => ({ count: 3, countSent: true, complete: !late, arrived: 3, items: [{}, {}, {}], ids: [], pushed: {}, rows: [0, 1, 2].map((i) => row(n * 100 + i)) }) });
  await w.p.page(0, "Sunday");
  assert.ok(w.p.kept(0, "Sunday"));
  late = true;
  assert.ok("notSent" in await w.p.page(0, "Sunday"));
  assert.equal(w.p.kept(0, "Sunday"), null);
});

test("a TIDAL or Qobuz playlist's rows (§19.15): its object read whole on its own connection, as a library playlist's", async () => {
  const { p, pages, s, swap } = rig();
  const rows = await p.rowsOf(s, 777n);
  assert.deepEqual(rows, [row(0), row(1), row(2)].map((r) => ({ title: r.title, subtitle: r.subtitle, image: r.image, track: r.track })));
  assert.deepEqual(pages.map((x) => [x.oid, x.page, x.pid]), [[777n, 0, ME]]);
  assert.ok(/connection to your server changed/.test((await p.rowsOf({}, 777n)).notSent), "the list's connection, not the one up now");
  assert.ok(/off/.test((await rig({ off: "Native mode is off." }).p.rowsOf(s, 777n)).notSent));
  const nc = rig({ noCount: true });
  assert.deepEqual(await nc.p.rowsOf(nc.s, 1n), { notSent: "Your server didn't say how many tracks the playlist has.", server: true }, "the server's own: marked");
  s.root.profileId = null;
  assert.ok(/no profile/.test((await p.rowsOf(s, 777n)).notSent));
  swap(null);
  assert.ok(/isn't connected/.test((await p.rowsOf(s, 777n)).notSent));
});
