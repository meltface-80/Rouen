"use strict";
// ---------------------------------------------------------------------------
// Hearts, the first of each kind since an update read back (lib/roon-direct/marks.js, first-writes.js,
// dev/design/roon-native.md §3, 2.1.1-t10), end to end over the link against the fake Core: an album heart judged by
// the next library read (the server does not push the album back), a track heart by the push that follows it, and a
// kind read back otherwise kept off until Rouen or the server updates again, a restart included. The fake reads the
// bytes strictly (test/lib/fake-roon-hearts.js) but is not evidence that a real Core behaves this way.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { until, tidy, BLUE, rig } = require("../lib/roon-direct-hearts-rig");
const { CORE_ID } = require("../lib/roon-direct-fixtures");

const stateOf = (w, kind) => w.s1.firstWrites.status().kinds.find((k) => k.kind === kind);

test("THE one: the first album heart since an update is answered at once, and checked by the next read", async (t) => {
  const w = await rig(t);
  assert.equal(stateOf(w, "albumHearts").state, "unused");
  const t0 = Date.now();
  assert.deepEqual(await w.marks.setAlbum("Blue", "Joni Mitchell", true), { ok: true, favorite: true });
  assert.ok(Date.now() - t0 < 2000, "the first album heart waited for a push the server does not send");
  assert.equal(stateOf(w, "albumHearts").state, "unused", "not read back until a read shows it");
  // A second, before any read: sent too (each judged by that read), not refused as "being read back".
  assert.equal((await w.marks.setAlbum("Kind of Blue", "Miles Davis", true)).ok, true);
  await tidy(w.core.rec);
  w.core.drop();
  assert.ok(await until(() => w.reads() === 2));
  assert.equal(stateOf(w, "albumHearts").state, "checked");
  assert.equal(w.s1.firstWrites.status().since, `1.9.27|2.0|${CORE_ID}`);
});

test("an album heart the server says yes to and the next read shows otherwise: album hearts off, with why, until an update", async (t) => {
  const w = await rig(t, { heartsIgnored: true });
  assert.equal((await w.marks.setAlbum("Blue", "Joni Mitchell", true)).ok, true);
  w.core.drop();
  assert.ok(await until(() => w.reads() === 2));
  const off = stateOf(w, "albumHearts");
  assert.equal(off.state, "off");
  assert.match(off.why, /didn't show "Blue" as a favourite after Rouen's first album heart since the last update/);
  // A new connection tries a fallback again; this stays off.
  w.core.drop();
  assert.ok(await until(() => w.reads() === 3));
  // The album's heart still shown as your server has it, a tap on it saying why; its tracks' hearts go on, each kind
  // checked on its own (the review: album hearts off hid track hearts read back as sent).
  const st = w.marks.albumState("Blue", "Joni Mitchell");
  assert.deepEqual([st.available, st.favorite, st.albumWhy, st.tracks], [true, false, off.why, true]);
  const sent = w.core.rec.hearts.length;
  assert.deepEqual(await w.marks.setAlbum("Blue", "Joni Mitchell", true), { error: off.why, status: 409 });
  assert.equal(w.core.rec.hearts.length, sent, "a heart sent while album hearts are off");
  assert.equal(stateOf(w, "trackHearts").state, "unused", "one kind off turned another off");
});

test("a push showing the heart before its answer reads the first back there and then", async (t) => {
  const w = await rig(t, { albumHeartPushed: "first" });
  assert.equal((await w.marks.setAlbum("Blue", "Joni Mitchell", true)).ok, true);
  assert.ok(await until(() => stateOf(w, "albumHearts").state === "checked"), "the server's push of it did not check album hearts");
});

test("the first track heart: checked by the push that follows; pushed otherwise, off with the track named", async (t) => {
  const w = await rig(t);
  assert.equal((await w.marks.setTracks("Blue", "Joni Mitchell", BLUE, [0], true)).ok, true);
  assert.equal(stateOf(w, "trackHearts").state, "checked");
  await tidy(w.core.rec);
  const o = await rig(t, { trackHeartOtherwise: true });
  const r = await o.marks.setTracks("Blue", "Joni Mitchell", BLUE, [1, 2], true);
  const off = stateOf(o, "trackHearts");
  assert.deepEqual(r, { error: off.why, status: 409 }, "said as this connection's fallback, not as off until an update");
  assert.equal(off.state, "off");
  assert.match(off.why, /didn't show "Blue 2" as a favourite after Rouen's first track heart since the last update.*"Blue 2" on "Blue"/);
  assert.equal(o.core.rec.hearts.length, 1, "a second track heart sent after the first read back otherwise");
  const st = o.marks.albumState("Blue", "Joni Mitchell");
  assert.deepEqual([st.available, st.tracks, st.tracksWhy], [true, false, off.why]);
  assert.deepEqual(await o.marks.setTracks("Blue", "Joni Mitchell", BLUE, [3], true), { error: off.why, status: 409 });
});

test("a track heart never pushed back is not read back: not off, and the next is the first again", async (t) => {
  const w = await rig(t, { noTrackHeartUpdate: true });
  assert.equal((await w.marks.setTracks("Blue", "Joni Mitchell", BLUE, [1], true)).status, 409);
  assert.equal(stateOf(w, "trackHearts").state, "unused");
});

test("kept across a restart: off since a read-back stays off for the same versions, and an update starts again", async (t) => {
  const why = "Your server didn't show \"Blue\" as a favourite after Rouen's first album heart since the last update.";
  const saved = { rouenVersion: "1.9.27", coreVersion: "2.0", coreId: CORE_ID,
    firstWrites: { since: `1.9.27|2.0|${CORE_ID}`, checked: { trackHearts: 1 }, off: { albumHearts: { why, at: 1 } } } };
  const w = await rig(t, { saved });
  assert.equal(stateOf(w, "albumHearts").state, "off");
  assert.deepEqual(await w.marks.setAlbum("Blue", "Joni Mitchell", true), { error: why, status: 409 });
  assert.equal(w.core.rec.hearts.length, 0);
  assert.equal(stateOf(w, "trackHearts").state, "checked");
  // Native mode stopped and started again (a suspension, §11.2, goes the same way): still off for the same versions.
  const reads = w.reads();
  w.s1.turnOff();
  w.s1.turnOn();
  assert.ok(await until(() => w.reads() > reads));
  assert.equal(stateOf(w, "albumHearts").state, "off", "forgotten when native mode stopped");
  // Kept for an older Rouen: this one is an update, so each kind is read back again.
  const u = await rig(t, { saved: Object.assign({}, saved, { rouenVersion: "1.9.26",
    firstWrites: Object.assign({}, saved.firstWrites, { since: `1.9.26|2.0|${CORE_ID}` }) }) });
  assert.deepEqual([stateOf(u, "albumHearts").state, stateOf(u, "trackHearts").state], ["unused", "unused"]);
  assert.equal((await u.marks.setAlbum("Blue", "Joni Mitchell", true)).ok, true);
});

test("the review: the track pushed for something else first, and the heart's own push after the usual wait: waited for, not off", async (t) => {
  // A field left out reads as not a favourite (a sparse struct leaves its default out), so the first push said otherwise;
  // the one that shows the heart came 6.5 s on, past the 5 s a track heart waits for.
  const w = await rig(t, { trackHeartLate: 6500, sparseFavorites: true });
  const r = await w.marks.setTracks("Blue", "Joni Mitchell", BLUE, [0], true);
  assert.deepEqual(r, { ok: true, count: 1, favorite: true });
  assert.equal(stateOf(w, "trackHearts").state, "checked");
});
