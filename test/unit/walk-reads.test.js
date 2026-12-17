"use strict";
// ---------------------------------------------------------------------------
// 2.1.4-t3: the music folder walk's reads, several at once (lib/labels/walk-reads.js, dev/design/music-folder.md).
//
// A Windows PC reading a network share walked 85,135 folders in 1 h 46 min (a log, 2026-12-17): one folder at a time,
// each read a round trip to the share. The folders are now listed several at once and their tags read several at
// once; what must not change is what the walk records, which depends on the ORDER the folders are used in (an album
// key two folders share goes to the later one). So: listed in the walk's order whichever read answers first, used in
// that order whichever read comes back first, and more than one read under way at a time.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { listFolders, inOrder, AT_ONCE } = require("../../lib/labels/walk-reads");

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** A Dirent's stand-in: a name ending in "/" is a folder. @param {string} n */
const ent = (n) => ({ name: n.replace(/\/$/, ""), isFile: () => !n.endsWith("/"), isDirectory: () => n.endsWith("/") });

/**
 * A readdir over a tree given as { folder: [entries] }, each answering after its delay; it counts the reads under way.
 * @param {Record<string, string[]>} tree @param {Record<string, number>} [slow]
 */
function fakeDisk(tree, slow = {}) {
  const seen = { now: 0, most: 0, asked: /** @type {string[]} */ ([]) };
  const readdir = async (/** @type {string} */ dir) => {
    seen.asked.push(dir);
    seen.now++;
    seen.most = Math.max(seen.most, seen.now);
    try {
      await sleep(slow[dir] || 1);
      if (!tree[dir]) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      return tree[dir].map(ent);
    } finally { seen.now--; }
  };
  return { readdir, seen };
}

const M = path.join("/", "m");
const at = (...p) => path.join(M, ...p);
const TREE = {
  [M]: ["notes.txt", "A/", "B/", "C/"],
  [at("A")]: ["01.flac", "02.flac", "CD1/", "CD2/"],
  [at("A", "CD1")]: ["01.flac"],
  [at("A", "CD2")]: ["01.flac"],
  [at("B")]: ["cover.jpg", "Inner/"],
  [at("B", "Inner")]: ["01.mp3"],
  [at("C")]: ["x.FLAC"],
};
const AUDIO = /\.(flac|mp3)$/i;

test("THE ONE: folders listed several at once, in the walk's order whichever answers first", async () => {
  // A is the slowest to answer, so its folders come back last; the walk's order is still A, its discs, then B's, then C.
  const disk = fakeDisk(TREE, { [at("A")]: 40, [at("A", "CD1")]: 30 });
  const got = await listFolders(M, { maxDepth: 5, audio: AUDIO, readdir: disk.readdir });
  assert.deepEqual(got.order, [
    { dir: at("A"), audio: "01.flac" },
    { dir: at("A", "CD1"), audio: "01.flac" },
    { dir: at("A", "CD2"), audio: "01.flac" },
    { dir: at("B", "Inner"), audio: "01.mp3" },
    { dir: at("C"), audio: "x.FLAC" },
  ], "a folder, then the folders inside it, as the disk lists them: the walk's order");
  assert.deepEqual([got.dirs, got.tooDeep, got.unreadable], [7, 0, 0]);
  assert.ok(disk.seen.most > 1, "one folder read at a time: " + disk.seen.most);
  assert.ok(disk.seen.most <= AT_ONCE, "more than AT_ONCE at once: " + disk.seen.most);
});

test("a folder past the depth is left out with all inside it, and counted; one that can't be read is counted", async () => {
  const shallow = await listFolders(M, { maxDepth: 1, audio: AUDIO, readdir: fakeDisk(TREE).readdir });
  assert.deepEqual(shallow.order.map((f) => f.dir), [at("A"), at("C")]);
  assert.deepEqual([shallow.dirs, shallow.tooDeep, shallow.unreadable], [4, 3, 0], "CD1, CD2 and Inner past depth 1");
  const locked = { ...TREE };
  delete locked[at("A")];
  const got = await listFolders(M, { maxDepth: 5, audio: AUDIO, readdir: fakeDisk(locked).readdir });
  assert.deepEqual(got.order.map((f) => f.dir), [at("B", "Inner"), at("C")], "nothing inside a folder that can't be read");
  assert.deepEqual([got.dirs, got.unreadable], [5, 1]);
  const none = await listFolders(M, { maxDepth: 5, audio: AUDIO, readdir: fakeDisk({}).readdir });
  assert.deepEqual([none.order, none.dirs, none.unreadable], [[], 1, 1], "a music folder that can't be read: nothing");
});

test("each item used in order whichever read comes back first, never more than n reads ahead", async () => {
  const items = Array.from({ length: 20 }, (_, i) => i);
  const used = [];
  let now = 0, most = 0, aheadMost = 0;
  await inOrder(items, async (i) => {
    now++;
    most = Math.max(most, now);
    aheadMost = Math.max(aheadMost, i - used.length);
    await sleep(i % 3 === 0 ? 25 : 2);   // every third slow: the ones after it come back first
    now--;
    return "read " + i;
  }, (i, got) => { used.push([i, got]); }, 4);
  assert.deepEqual(used, items.map((i) => [i, "read " + i]), "used in the items' order, each with its own read");
  assert.ok(most > 1, "one read at a time: " + most);
  assert.ok(most <= 4 && aheadMost < 4, "more than n reads ahead: " + most + ", " + aheadMost);
});

test("a use that throws stops it there: nothing after is used, and the error is the walk's", async () => {
  const used = [];
  await assert.rejects(inOrder([1, 2, 3, 4, 5], async (i) => i, (i) => { if (i === 3) throw new Error("broke"); used.push(i); }, 2),
    /broke/);
  assert.deepEqual(used, [1, 2]);
  await inOrder([], async () => { throw new Error("never read"); }, () => { throw new Error("never used"); });
});
