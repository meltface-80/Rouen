"use strict";
// kept.js (moved out of stage1.js in 2.0.10-t32): what the server has sent a session of each library album, kept for
// the session still open only, as copies, started afresh on another session, and told each time it grows (onKept:
// zone-live.js keptMore, dev/design/native-remote.md §19.26). Each test was broken on purpose once and failed.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createKept } = require("../../lib/roon-direct/kept");

const BLUE = { oid: "7", title: "Blue", artist: "Joni" };
const HEJIRA = { oid: "8", title: "Hejira", artist: "Joni" };

function rig() {
  const w = { s: null, told: 0 };
  w.k = createKept({ link: { session: () => w.s }, onKept: () => { w.told++; } });
  return w;
}

test("kept for the session it was sent on, added to by each read there, and told each time", () => {
  const w = rig();
  const one = { gen: 1 };
  w.s = one;
  assert.equal(w.k.on(one), null, "nothing yet");
  w.k.keep(one, [BLUE]);
  w.k.keep(one, [HEJIRA]);
  assert.deepEqual([...w.k.on(one).keys()], ["7", "8"]);
  assert.equal(w.told, 2);
  w.k.keep(one, []);   // a page that let nothing go (2.0.10-t33)
  assert.equal(w.told, 2, "nothing kept tells no one");
  assert.equal(w.k.on({ gen: 2 }), null, "another session's: none");
});

test("copies: what Rouen writes into its own albums never passes for the server's word", () => {
  const w = rig();
  const one = { gen: 1 };
  w.s = one;
  const a = Object.assign({}, BLUE);
  w.k.keep(one, [a]);
  a.favorite = true;
  assert.equal(w.k.on(one).get("7").favorite, undefined);
});

test("another session starts afresh; one closed under its read keeps nothing and tells nothing", () => {
  const w = rig();
  const one = { gen: 1 }, two = { gen: 2 };
  w.s = one;
  w.k.keep(one, [BLUE]);
  w.s = two;
  w.k.keep(one, [HEJIRA]);
  assert.equal(w.told, 1, "closed under its read");
  assert.deepEqual([...w.k.on(one).keys()], ["7"]);
  w.k.keep(two, [HEJIRA]);
  assert.equal(w.k.on(one), null);
  assert.deepEqual([...w.k.on(two).keys()], ["8"], "afresh: nothing of the last session's");
  w.k.keep(null, [BLUE]);
  assert.equal(w.told, 2, "no session: nothing");
});

test("no connection (link none): nothing is kept, for no session", () => {
  let told = 0;
  const k = createKept({ link: null, onKept: () => { told++; } });
  k.keep(null, [BLUE]);
  assert.equal(told, 0);
  assert.equal(k.on(null), null);
});

test("cleared: nothing kept for any session", () => {
  const w = rig();
  const one = { gen: 1 };
  w.s = one;
  w.k.keep(one, [BLUE]);
  w.k.clear();
  assert.equal(w.k.on(one), null);
  assert.equal(w.k.on(null), null, "no session: none");
  w.k.keep(one, [HEJIRA]);
  assert.deepEqual([...w.k.on(one).keys()], ["8"]);
});
