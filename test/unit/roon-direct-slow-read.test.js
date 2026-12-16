// @ts-check
"use strict";
// A slow answer to a plain read doesn't take the connection down (2.1.2-t8, roon-native.md §3 "A slow answer"): the
// owner's log of 2026-12-16 — a version's tracks answered after 10 s, the whole connection was distrusted, every album
// page refused "being checked" for a minute, then the connection replaced and the library read again.

const test = require("node:test");
const assert = require("node:assert/strict");
const { RemotingClient } = require("../../lib/roon-direct/remoting");
const { guarded, SIG, PLAIN, QUIET } = require("../../lib/roon-direct/methods");
const { encodeResponse } = require("../../lib/roon-direct/frame");
const { BinaryWriter } = require("../../lib/roon-direct/wire");

function transport() {
  /** @type {Buffer[]} */
  const sent = [];
  /** @type {(b: Buffer) => void} */
  let on = () => {};
  return { sent, send: (/** @type {Buffer} */ b) => { sent.push(b); }, onData: (/** @type {any} */ fn) => { on = fn; },
    deliver: (/** @type {Buffer} */ b) => on(b), close() {} };
}
const success = (/** @type {number} */ rid) => encodeResponse(rid, new BinaryWriter().string("Success").toBuffer());
const wait = (/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); });

test("THE ONE: a version's tracks answered late leave the connection trusted; a query answered late still doesn't", async () => {
  const t = transport();
  const rc = new RemotingClient(/** @type {any} */ (t), { timeoutMs: 30, maxInFlight: 4 });
  const g = guarded(rc);
  const slow = await g.call(1n, SIG.albumTrackLitesIncludingHidden, Buffer.alloc(0)).catch((e) => e);
  assert.match(slow.message, /did not answer call \d+ within 30 ms/, "the caller is still told");
  assert.equal(g.uncertain(), "", "a plain read unanswered made the connection uncertain");
  const query = await g.call(1n, SIG.trackQuery, Buffer.alloc(0)).catch((e) => e);
  assert.match(query.message, /within 30 ms/);
  assert.match(g.uncertain(), /did not answer call/, "a query may have opened something on the server: still uncertain");
});

test("the plain reads: reads that change nothing and open nothing; no query, page, write or play among them", () => {
  assert.deepEqual([...PLAIN].map((s) => s.split("(")[0].replace("Sooloos.Broker.Api.", "")).sort(), [
    "AudioDeviceCommonConfig::GetConfigInfo", "AudioDeviceCommonConfig::GetDspConfig", "Library::GetAlbum",
    "Library::GetAlbumTrackLites", "Library::GetAlbumTrackLitesIncludingHidden", "Library::GetAllTagLites",
    "Library::GetListenLater", "Library::GetMultiAlbumEditInfo", "Library::GetPerformer", "Library::GetToplevelGenres",
    "Library::GetTrackEditInfo", "Queue::GetItems"]);
  for (const s of PLAIN) assert.ok(!/Query|Page|Dispose|Search|Set|Play|Insert|Move|Remove|Create|Edit\(|Delete|Favorite/.test(s.split("(")[0]), s);
  for (const s of QUIET) assert.ok(!PLAIN.has(s), "QUIET's keep their own list");
});

test("a read answered late gives its place back at its limit, as before: the next page is sent, not refused", async () => {
  const t = transport();
  const rc = new RemotingClient(/** @type {any} */ (t), { timeoutMs: 20, maxInFlight: 2, lateMs: 5000 });
  const g = guarded(rc);
  const a = await g.call(1n, SIG.getAlbum, Buffer.alloc(0)).catch((e) => e);
  const b = await g.call(1n, SIG.getAlbum, Buffer.alloc(0)).catch((e) => e);
  assert.match(a.message, /call 1 within/);
  assert.match(b.message, /call 2 within/);
  const c = g.call(1n, SIG.getAlbum, Buffer.alloc(0));
  t.deliver(success(3));
  assert.equal((await c).success, true, "two late answers still out refused the next read");
  t.deliver(success(1));
  assert.equal(rc.late.size, 1, "a late answer that came still counted as out");
  assert.equal(g.uncertain(), "");
  rc.failPending("done");
});

test("a read never answered at all: after lateMs the connection is distrusted as before, and the link replaces it", async () => {
  const t = transport();
  const rc = new RemotingClient(/** @type {any} */ (t), { timeoutMs: 20, lateMs: 60 });
  const g = guarded(rc);
  await g.call(1n, SIG.queueItems, Buffer.alloc(0)).catch(() => null);
  assert.equal(g.uncertain(), "");
  await wait(120);
  assert.match(g.uncertain(), /did not answer call 1 within 20 ms, nor in the 60 ms after/);
  rc.failPending("done");
});

test("a late answer that comes is dropped: nothing waits on it, and nothing is resolved twice", async () => {
  const t = transport();
  const rc = new RemotingClient(/** @type {any} */ (t), { timeoutMs: 20, lateMs: 5000 });
  const got = await rc.call(1n, "X::A()", Buffer.alloc(0), { late: true }).catch((e) => e);
  assert.match(got.message, /within 20 ms/);
  t.deliver(success(1));
  await wait(10);
  assert.equal(rc.uncertain, "");
  assert.equal(rc.late.size, 0, "its place given back");
  rc.failPending("done");
  assert.equal(rc.late.size, 0);
});

test("a connection that ends lets its late reads go: no timer left behind to mark it uncertain afterwards", async () => {
  const t = transport();
  const rc = new RemotingClient(/** @type {any} */ (t), { timeoutMs: 20, lateMs: 40 });
  await rc.call(1n, "X::A()", Buffer.alloc(0), { late: true }).catch(() => null);
  assert.equal(rc.late.size, 1);
  rc.failPending("link down");
  assert.equal(rc.late.size, 0, "the ended connection still counted a late read");
  await wait(80);
  assert.equal(rc.uncertain, "", "a late read's timer outlived its connection");
});

test("the review's and the services' quiet calls keep their rule: never uncertain, however late, and nothing kept for them", async () => {
  const t = transport();
  const rc = new RemotingClient(/** @type {any} */ (t), { timeoutMs: 20, lateMs: 40 });
  const g = guarded(rc);
  await g.call(1n, SIG.localizedEntityText, Buffer.alloc(0), { quiet: true }).catch(() => null);
  assert.equal(rc.late.size, 0, "a quiet call counted as a late plain read");
  await wait(80);
  assert.equal(g.uncertain(), "", "a review Roon's cloud never answered took the connection down");
  rc.failPending("done");
});

test("a plain read asked not late (a streaming album's GetAlbum) keeps the old rule: uncertain at its limit", async () => {
  const t = transport();
  const rc = new RemotingClient(/** @type {any} */ (t), { timeoutMs: 20, lateMs: 5000 });
  const g = guarded(rc);
  await g.call(1n, SIG.getAlbum, Buffer.alloc(0), { late: false }).catch(() => null);
  assert.match(g.uncertain(), /did not answer call 1 within 20 ms$/);
  assert.equal(rc.late.size, 0);
  rc.failPending("done");
});
