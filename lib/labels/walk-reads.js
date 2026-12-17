// @ts-check
"use strict";
/*
 * walk-reads.js — the music folder walk's reads, several at once (2.1.4-t3, dev/design/music-folder.md). The walk read
 * one folder at a time, and part of each read held up the whole server: on a Windows PC reading a network share, a
 * library of 85,135 folders took 1 h 46 min (a log, 2026-12-17). Here the folders are listed first, AT_ONCE at a time,
 * and then one audio file's tags per folder are read AT_ONCE at a time; each folder's is used in the order the walk
 * always took (a folder, then the folders inside it, as the disk lists them), so what the walk records does not
 * depend on which read came back first. Every read is the kind that holds up nothing else.
 *
 *   listFolders(root, o)            every folder to o.maxDepth, and those with music, in the walk's order
 *   inOrder(items, read, use, n)    each item's read at most n ahead of the one being used, each used in order
 */
const fsp = require("node:fs/promises");
const path = require("node:path");

/** How many reads at once: a share answers each one slowly, and takes several together. */
const AT_ONCE = 8;

/**
 * @typedef {{ dir: string, depth: number, audio: string | null, kids: Folder[] }} Folder
 * @typedef {{ dir: string, audio: string }} AlbumFolder  a folder with music, and its first audio file, whose tags are read
 */

/**
 * Runs fn on every item of a queue fn may lengthen, at most n at once; done once all are. fn rejecting stops it.
 * @template T
 * @param {T[]} queue @param {number} n @param {(item: T) => Promise<void>} fn
 * @returns {Promise<void>}
 */
function drain(queue, n, fn) {
  return new Promise((resolve, reject) => {
    let next = 0, busy = 0, failed = false;
    const pump = () => {
      if (failed) return;
      while (busy < n && next < queue.length) {
        const item = queue[next++];
        busy++;
        fn(item).then(() => { busy--; pump(); }, (e) => { failed = true; reject(e); });
      }
      if (!busy && next >= queue.length) resolve();
    };
    pump();
  });
}

/**
 * Every folder under root, to maxDepth below it, listed AT_ONCE at a time; and the folders with music, in the order the
 * walk always used them. Counted as the walk always counted: every folder looked in (dirs), every folder past
 * maxDepth left out with all inside it (tooDeep), every folder that couldn't be read (unreadable).
 * @param {string} root
 * @param {{ maxDepth: number, audio: RegExp, atOnce?: number,
 *           readdir?: (dir: string) => Promise<import("fs").Dirent[]> }} o  readdir: for tests
 * @returns {Promise<{ order: AlbumFolder[], dirs: number, tooDeep: number, unreadable: number }>}
 */
async function listFolders(root, o) {
  const readdir = o.readdir || ((/** @type {string} */ dir) => fsp.readdir(dir, { withFileTypes: true }));
  /** @type {Folder} */
  const top = { dir: root, depth: 0, audio: null, kids: [] };
  const queue = [top];
  let dirs = 0, tooDeep = 0, unreadable = 0;
  await drain(queue, o.atOnce || AT_ONCE, async (f) => {
    dirs++;
    /** @type {import("fs").Dirent[]} */
    let ents;
    try { ents = await readdir(f.dir); }
    catch (e) { unreadable++; return; /* permission denied or gone mid-walk: counted, and nothing inside it is read */ }
    const first = ents.find((e) => e.isFile() && o.audio.test(e.name));
    f.audio = first ? first.name : null;
    for (const e of ents) {
      if (!e.isDirectory()) continue;
      if (f.depth + 1 > o.maxDepth) { tooDeep++; continue; }
      /** @type {Folder} */
      const kid = { dir: path.join(f.dir, e.name), depth: f.depth + 1, audio: null, kids: [] };
      f.kids.push(kid);
      queue.push(kid);
    }
  });
  /** @type {AlbumFolder[]} */
  const order = [];
  const stack = [top];
  while (stack.length) {
    const f = /** @type {Folder} */ (stack.pop());
    if (f.audio) order.push({ dir: f.dir, audio: f.audio });
    for (let i = f.kids.length - 1; i >= 0; i--) stack.push(f.kids[i]);
  }
  return { order, dirs, tooDeep, unreadable };
}

/**
 * Each item's read, started at most n ahead of the one being used, and each used in the items' order. A use that
 * throws stops it there (the walk breaks off, as it always did); the reads already started finish unheard.
 * @template T, R
 * @param {T[]} items
 * @param {(item: T) => Promise<R>} read  never rejects: a read that fails is its own result
 * @param {(item: T, got: R) => void} use
 * @param {number} [n]
 */
async function inOrder(items, read, use, n = AT_ONCE) {
  /** @type {Map<number, Promise<R>>} */
  const ahead = new Map();
  let started = 0;
  for (let i = 0; i < items.length; i++) {
    while (started < items.length && started < i + n) { ahead.set(started, read(items[started])); started++; }
    const got = await /** @type {Promise<R>} */ (ahead.get(i));
    ahead.delete(i);
    use(items[i], got);
  }
}

module.exports = { listFolders, inOrder, AT_ONCE };
