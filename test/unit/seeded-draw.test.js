"use strict";
// lib/seeded-draw.js: the random draws made from the album index (moved out of index.js in 2.1.1-t16). The seeded
// cases came with it from live.test.js unchanged; #693's are new: an album the library holds twice (its files and
// Qobuz, or two Qobuz copies) was drawn twice, side by side, because both records have the same rank.
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../../lib/seeded-draw");
const { loadIndexFunctions } = require("../lib/extract");

/** The album identity index.js passes (listenKey): here, title and artist. */
const key = (/** @type {any} */ al) => al.nTitle + "||" + al.nArtist;

function pool(n, len) {
  // Keys of one fixed length when `len` is given: the case seededRank handles
  // worst, because the seed then shifts every key by the same amount.
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = len ? ("t" + String(i).padStart(len - 1, "0")) : ("title " + i);
    out.push({ offset: i, title: t, subtitle: "x", nTitle: t, nArtist: "x", image_key: null });
  }
  return out;
}

/** Every album of `n` twice, as the library holds an album it has from its files and from Qobuz (#693). */
function twice(n) {
  const out = [];
  for (const al of pool(n)) for (const src of ["local", "qobuz"]) out.push({ ...al, offset: out.length, src });
  return out;
}

test("a seeded draw is the same draw every time it is read", async (t) => {
  const P = pool(200);

  await t.test("same pool and seed: the same albums in the same order", () => {
    const a = D.seededPick(P, 30, 12345, key).map(x => x.offset);
    const b = D.seededPick(P.slice(), 30, 12345, key).map(x => x.offset);
    assert.deepEqual(a, b);
    assert.equal(new Set(a).size, 30, "a draw held the same album twice");
  });

  await t.test("THE one: an album dropping out moves nothing but the ones after it", () => {
    // Played from "Not played in 6 months", it leaves the pool. The row the
    // user is looking at loses that tile and gains one at the end — it is not
    // a new draw.
    const drawn = D.seededPick(P, 30, 777, key);
    const gone = drawn[10];
    const again = D.seededPick(P.filter(x => x !== gone), 30, 777, key);
    assert.deepEqual(again.slice(0, 29).map(x => x.offset),
      drawn.filter(x => x !== gone).map(x => x.offset),
      "removing one album reshuffled the rest of the draw");
    assert.ok(!drawn.includes(again[29]), "the last place was not taken by the next album");
  });

  await t.test("another seed is another draw", () => {
    const a = D.seededPick(P, 30, 1, key).map(x => x.offset);
    const b = D.seededPick(P, 30, 2, key).map(x => x.offset);
    const shared = a.filter(x => b.includes(x)).length;
    assert.ok(shared < 20, "two seeds drew nearly the same albums (" + shared + " of 30)");
  });

  await t.test("seededMix exists because seededRank only ROTATES keys of one length", () => {
    // seededRank is (seed * 31^n + H(key)) mod 2^32: for keys of one length
    // the seed adds the same constant to all of them, and sorting values after
    // adding a constant mod 2^32 is a rotation of one fixed order. Replace
    // seededMix with seededRank and every "random" draw is a window onto the
    // same circle of albums.
    const P8 = pool(64, 8);
    const order = (fn, seed) => P8.slice().sort((x, y) => fn(x.nTitle + x.nArtist, seed) - fn(y.nTitle + y.nArtist, seed))
      .map(x => x.offset);
    const isRotation = (a, b) => (b.concat(b)).join(",").includes(a.join(","));
    assert.equal(isRotation(order(D.seededRank, 11), order(D.seededRank, 99)), true,
      "seededRank no longer rotates — this test's premise changed, re-read seededMix");
    assert.equal(isRotation(order(D.seededMix, 11), order(D.seededMix, 99)), false,
      "seededMix still only rotates keys of one length: a new seed is not a new shuffle");
    // And the draw itself is built on the mix, not on the rank beneath it.
    const drawOrder = (seed) => D.seededPick(P8, P8.length, seed, key).map(x => x.offset);
    assert.equal(isRotation(drawOrder(11), drawOrder(99)), false,
      "seededPick orders by something that only rotates between seeds");
  });

  await t.test("draw: seeded is the seeded draw, unseeded is any `want` distinct albums", () => {
    assert.deepEqual(D.draw(P, 12, 4242, key).map(x => x.offset), D.seededPick(P, 12, 4242, key).map(x => x.offset));
    for (const none of [null, undefined]) {
      const free = D.draw(P, 12, none, key);
      assert.equal(free.length, 12);
      assert.equal(new Set(free.map(x => x.offset)).size, 12);
    }
  });

  await t.test("requestSeed: a positive integer or nothing — every other caller is unchanged", () => {
    assert.equal(D.requestSeed("12"), 12);
    for (const bad of [undefined, "", "0", "-4", "abc", null]) {
      assert.equal(D.requestSeed(bad), null, JSON.stringify(bad) + " was taken as a seed");
    }
  });
});

test("#693: an album the library holds twice is drawn once", async (t) => {
  const P2 = twice(100);
  const titles = (list) => list.map((a) => a.title);

  await t.test("seeded: thirty albums, each once, and the same thirty as a library holding each once", () => {
    for (const seed of [12345, 777, 1]) {
      const drawn = D.seededPick(P2, 30, seed, key);
      assert.equal(drawn.length, 30);
      assert.equal(new Set(titles(drawn)).size, 30, "seed " + seed + " drew an album twice: " + titles(drawn).join(", "));
      assert.deepEqual(titles(drawn), titles(D.seededPick(pool(100), 30, seed, key)),
        "the second copy moved the draw: it is not the same albums in the same order");
      assert.ok(drawn.every((a) => a.src === "local"), "of two copies, the first in the library's order is drawn");
    }
  });

  await t.test("afresh: each album once, every time", () => {
    for (let round = 0; round < 50; round++) {
      const drawn = D.freePick(P2, 30, key);
      assert.equal(drawn.length, 30);
      assert.equal(new Set(titles(drawn)).size, 30, "a fresh draw took an album twice: " + titles(drawn).join(", "));
    }
  });

  await t.test("asked for more than there are albums: every album once, and it ends", () => {
    assert.equal(D.seededPick(twice(5), 30, 9, key).length, 5);
    const all = D.freePick(twice(5), 30, key);
    assert.deepEqual(titles(all).sort(), titles(pool(5)).sort());
  });

  await t.test("a record with no identity (a title of punctuation only) is only itself", () => {
    const none = () => null;
    assert.equal(D.seededPick(twice(4), 8, 3, none).length, 8);
    assert.equal(D.freePick(twice(4), 8, none).length, 8);
  });

  await t.test("afresh: any of the pool's places, as Math.random gives it", () => {
    // rand() = 0 takes each place in turn: the pool's order, one of each album.
    assert.deepEqual(titles(D.freePick(P2, 3, key, () => 0)), ["title 0", "title 1", "title 2"]);
    // rand() just under 1 takes the last place first.
    assert.equal(D.freePick(P2, 1, key, () => 0.999999)[0].offset, P2.length - 1);
  });
});

test("#693: index.js draws Random albums one of each album, by listenKey", () => {
  // pickFromIndex is the path both /api/random-albums draws take (Home's row and the wall, seeded; a filter's, afresh).
  const asked = [];
  const S = loadIndexFunctions(["pickFromIndex"], {
    seededDraw: D, withSource: (a) => a,
    listenKey: (al) => { asked.push(al.offset); return key(al); },
  });
  const P2 = twice(100);
  for (const seed of [12345, null]) {
    const drawn = S.pickFromIndex(P2, 30, seed).map((a) => a.title);
    assert.equal(new Set(drawn).size, 30, "seed " + seed + " drew an album twice: " + drawn.join(", "));
  }
  assert.ok(asked.length > 0, "the draw did not ask listenKey which album a record is");
});
