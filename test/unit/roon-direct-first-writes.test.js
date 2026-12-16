// @ts-check
"use strict";
/*
 * 2.1.1-t10 (gap 5 of the risk analysis of Rouen's writes; dev/design/roon-native.md §3): the first write of each kind
 * after an update is read back before a second is sent, and a kind read back otherwise stays off until the next update,
 * kept across restarts.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFirstWrites, kept, CHECK_MS, PENDING } = require("../../lib/roon-direct/first-writes");

/** A settings store as stage1's (settings.json's roonDirect.firstWrites), JSON on the way through as on disk. */
function rig(since = "2.1.1-t10|2.75|core", turnMs = undefined) {
  const disk = { v: /** @type {any} */ (null) };
  const at = { t: 1000, since: /** @type {string | null} */ (since) };
  const lines = /** @type {string[]} */ ([]);
  const make = () => createFirstWrites({ store: { load: () => disk.v, save: (v) => { disk.v = JSON.parse(JSON.stringify(v)); } },
    since: () => at.since, now: () => at.t, log: (l) => lines.push(l), turnMs });
  return { disk, at, lines, make, fw: make() };
}

test("THE one: the first write of a kind is read back before a second goes, then the kind goes as before", () => {
  const { fw } = rig();
  assert.deepEqual(fw.gate("albumHearts"), { go: true, first: true });
  const second = fw.gate("albumHearts");
  assert.equal(second.go, false, "a second waits for the first's read-back");
  assert.equal(/** @type {any} */ (second).status, 503);
  assert.match(/** @type {any} */ (second).why, /reading back its first album hearts change/);
  assert.deepEqual(fw.gate("repeat"), { go: true, first: true }, "each kind on its own");
  fw.shown("albumHearts");
  assert.deepEqual(fw.gate("albumHearts"), { go: true, first: false });
  assert.deepEqual(fw.gate("albumHearts"), { go: true, first: false });
});

test("THE one: read back otherwise, the kind is off with why, across a restart, until Rouen or the server updates", () => {
  const r = rig();
  assert.equal(r.fw.gate("later").go, true);
  r.fw.otherwise("later", "Listen later didn't read back as sent.");
  assert.deepEqual(r.fw.gate("later"), { go: false, why: "Listen later didn't read back as sent.", status: 409 });
  const again = r.make();   // a restart: what was kept is read from settings
  assert.deepEqual(again.gate("later"), { go: false, why: "Listen later didn't read back as sent.", status: 409 });
  assert.deepEqual(again.gate("repeat"), { go: true, first: true }, "the other kinds go on");
  r.at.since = "2.1.1-t10|2.76|core";   // the server updated
  assert.deepEqual(again.gate("later"), { go: true, first: true }, "an update: read back on its first write again");
  assert.equal(r.disk.v.since, "2.1.1-t10|2.76|core");
  assert.deepEqual(r.disk.v.off, {});
  assert.ok(r.lines.some((l) => /an update \(2\.1\.1-t10\|2\.76\|core\)/.test(l)));
});

test("checked is kept across a restart, and started again by an update of Rouen", () => {
  const r = rig();
  r.fw.gate("queueMoves");
  r.fw.shown("queueMoves");
  assert.deepEqual(r.make().gate("queueMoves"), { go: true, first: false });
  r.at.since = "2.1.1-t11|2.75|core";
  assert.deepEqual(r.make().gate("queueMoves"), { go: true, first: true });
});

test("nothing goes while the check after an update is pending", () => {
  const r = rig(null);
  assert.deepEqual(r.fw.gate("repeat"), { go: false, why: PENDING, status: 503 });
  assert.equal(r.disk.v, null, "nothing kept for versions not yet checked");
});

test("not read back: not checked, and the next write is the first again; a first that never answers is let go after a while", () => {
  const r = rig();
  r.fw.gate("trackHearts");
  r.fw.unknown("trackHearts");
  assert.deepEqual(r.fw.gate("trackHearts"), { go: true, first: true });
  assert.equal(r.fw.gate("trackHearts").go, false);
  r.at.t += CHECK_MS;
  assert.deepEqual(r.fw.gate("trackHearts"), { go: true, first: true }, "lost: the next write is the first");
});

test("a late read-back counts only while the kind is unchecked", () => {
  const r = rig();
  r.fw.gate("albumHearts"); r.fw.unknown("albumHearts");
  r.fw.late("albumHearts", false, "the next read showed otherwise");
  assert.deepEqual(r.fw.gate("albumHearts"), { go: false, why: "the next read showed otherwise", status: 409 });
  const s = rig();
  s.fw.gate("albumHearts"); s.fw.shown("albumHearts");
  s.fw.late("albumHearts", false, "a change made elsewhere since");
  assert.deepEqual(s.fw.gate("albumHearts"), { go: true, first: false }, "checked already: a later difference is not this write's");
  const t = rig();
  t.fw.late("albumHearts", true, "");
  assert.deepEqual(t.fw.gate("albumHearts"), { go: true, first: false });
});

test("status: each kind for the Native mode board", () => {
  const r = rig();
  r.fw.gate("albumHearts"); r.fw.shown("albumHearts");
  r.fw.gate("repeat"); r.fw.otherwise("repeat", "why");
  r.fw.gate("later");
  assert.deepEqual(r.fw.status(), { since: "2.1.1-t10|2.75|core", kinds: [
    { kind: "albumHearts", name: "album hearts", state: "checked" },
    { kind: "trackHearts", name: "track hearts", state: "unused" },
    { kind: "later", name: "Listen later", state: "checking" },
    { kind: "queueMoves", name: "queue moves", state: "unused" },
    { kind: "repeat", name: "repeat", state: "off", why: "why" },
    // 2.1.1-t22: where a play or a playlist change puts its tracks (first-places.js).
    { kind: "playNext", name: "Add Next plays", state: "unused" },
    { kind: "playQueue", name: "Queue plays", state: "unused" },
    { kind: "playlistAdds", name: "playlist adds", state: "unused" },
    { kind: "playlistMoves", name: "playlist moves", state: "unused" }] });
});

test("heldWhy: what gate() would refuse at once (off, or the check pending), asked without starting a check", () => {
  assert.equal(rig(null).fw.heldWhy("playlistAdds"), PENDING, "pending");
  const r = rig();
  assert.equal(r.fw.heldWhy("playlistAdds"), null);
  assert.deepEqual(r.fw.gate("playlistAdds"), { go: true, first: true }, "heldWhy started a check: this would be refused as checking");
  r.fw.otherwise("playlistAdds", "put elsewhere");
  assert.equal(r.fw.heldWhy("playlistAdds"), "put elsewhere");
  assert.equal(r.fw.heldWhy("playlistMoves"), null, "one kind's");
});

test("2.1.1-t22's kinds are kept across a restart, as every kind is", () => {
  assert.deepEqual(kept({ since: "x", checked: { playNext: 1, playlistAdds: 2 }, off: { playQueue: { why: "w", at: 3 }, playlistMoves: { why: "m" } } }),
    { since: "x", checked: { playNext: 1, playlistAdds: 2 }, off: { playQueue: { why: "w", at: 3 }, playlistMoves: { why: "m", at: 0 } } });
});

test("what settings.json holds is read safely", () => {
  assert.equal(kept(null), null);
  assert.equal(kept({ since: 3 }), null);
  assert.deepEqual(kept({ since: "x", checked: { repeat: 5, bogus: 1, later: "no" }, off: { later: { why: "w" }, queueMoves: { why: 4 } } }),
    { since: "x", checked: { repeat: 5 }, off: { later: { why: "w", at: 0 } } });
});

test("an update is what the check after one finds: the server's version unknown on either side is none (the review)", () => {
  // stage1.js rewrites the server's version on every read, and a server found by SOOD reads with none (native-remote.md
  // §19.21); its paired() counts an update only when both versions are known and differ. Off stays off across that.
  const r = rig("2.1.1-t13|2.75|core");
  r.fw.gate("trackHearts"); r.fw.otherwise("trackHearts", "pushed otherwise");
  r.at.since = "2.1.1-t13||core";
  assert.deepEqual(r.fw.gate("trackHearts"), { go: false, why: "pushed otherwise", status: 409 }, "read with no version: no update");
  r.at.since = "2.1.1-t13|2.75|core";
  assert.deepEqual(r.fw.gate("trackHearts"), { go: false, why: "pushed otherwise", status: 409 }, "the version again: no update");
  const u = rig("2.1.1-t13||core");
  u.fw.gate("repeat"); u.fw.otherwise("repeat", "another mode");
  u.at.since = "2.1.1-t13|2.75|core";
  assert.deepEqual(u.fw.gate("repeat"), { go: false, why: "another mode", status: 409 }, "the version filled in: no update");
  assert.equal(u.disk.v.since, "2.1.1-t13|2.75|core", "and kept, so its next change is seen");
  u.at.since = "2.1.1-t13|2.76|core";
  assert.deepEqual(u.fw.gate("repeat"), { go: true, first: true }, "a version that differs: an update");
  u.at.since = "2.1.1-t13|2.76|other";
  u.fw.gate("later"); u.fw.otherwise("later", "w");
  u.at.since = "2.1.1-t13||core";
  assert.deepEqual(u.fw.gate("later"), { go: true, first: true }, "another server is one, whatever its version");
});

test("a second write of a kind waits for the first's read-back, then goes; off and pending are said at once (the review)", async () => {
  const { fw } = rig();
  assert.deepEqual(await fw.turn("later"), { go: true, first: true });
  /** @type {any} */
  let got = null;
  const second = fw.turn("later").then((g) => { got = g; });
  await new Promise((r) => { setTimeout(r, 20); });
  assert.equal(got, null, "it waits while the first is read back");
  fw.shown("later");
  await second;
  assert.deepEqual(got, { go: true, first: false }, "then goes as a checked kind's");
  // Not read back: the one waiting is the first again; two waiting, one goes and the other waits for it.
  assert.deepEqual(await fw.turn("repeat"), { go: true, first: true });
  /** @type {any[]} */
  const order = [];
  const a = fw.turn("repeat").then((g) => { order.push(g); return g; }), b = fw.turn("repeat").then((g) => { order.push(g); return g; });
  fw.unknown("repeat");
  await new Promise((r) => { setTimeout(r, 20); });
  assert.deepEqual(order, [{ go: true, first: true }], "one goes as the first, the other still waits");
  fw.otherwise("repeat", "another mode");
  await Promise.all([a, b]);
  assert.deepEqual(order[1], { go: false, why: "another mode", status: 409 }, "and hears the verdict");
  assert.deepEqual(await fw.turn("repeat"), { go: false, why: "another mode", status: 409 }, "off: said at once");
  assert.deepEqual(await rig(null).fw.turn("later"), { go: false, why: PENDING, status: 503 }, "pending: said at once");
});

test("a write waits for its kind's first a while, then is told it is still being read back", async () => {
  const { fw } = rig(undefined, 30);
  fw.gate("queueMoves");
  const g = await fw.turn("queueMoves");
  assert.equal(g.go, false);
  assert.equal(/** @type {any} */ (g).status, 503);
  assert.match(/** @type {any} */ (g).why, /reading back its first queue moves change/);
});
