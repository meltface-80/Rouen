// @ts-check
"use strict";
/*
 * album-files.js — the files behind an album page's Extra: the artwork and booklets in the album's folder in /music
 * (2.1.2-t3, dev/design/album-extra.md §2–§3). Not /api/album/extras (lib/routes/album-extras.js), which is the year,
 * the review and the links.
 *
 * The folder is the one the /music walk found for the album (lib/labels/file-walk.js, localAlbumDirs): the folder its
 * audio is in, so for a set of discs one of them (Album/CD2); the album's own folder is then the one above (albumRoot).
 * Read here: that folder and the folders inside it, two levels down, at most MAX_DIRS folders read, MAX_FILES files
 * kept; images every browser shows and PDFs; the front cover at the album's top (and at each disc's) left out, it being
 * the album page's own picture; names starting with a dot (macOS's "._" files, hidden folders) and links left out; a
 * folder inside with music of its own that is not one of the discs left out whole, as another album's (an artist's
 * folder holding its albums). Read without blocking the server, and nothing is written to the folder.
 *
 * A file is served only when the listing lists it (resolve): an id is looked up among the listed ones, never joined
 * onto a path, so no request can name a file the listing would not show; and only while it still lies inside the
 * folder once every link is followed (inside), should a listed file be swapped for a link after it was listed.
 */

const fsp = require("fs").promises;
const path = require("path");

const IMAGE = /\.(jpe?g|png|webp|gif)$/i;
const PDF = /\.pdf$/i;
const FRONT = /^(cover|folder|front|album)\.(jpe?g|png|webp|gif)$/i;
const AUDIO = /\.(flac|mp3|m4a|mp4|aac|alac|wav|aiff?|ogg|oga|opus|wma|wv|ape|dsf|dff|mka)$/i;
/** One disc of a set: CD1, CD 2, Disc 1, Disk2, Disc 3 - Live, Disque 1. */
const DISC = /^(cd|disc|disk|disque|disco)\s*[-_.]?\s*\d+(\D.*)?$/i;
const MAX_FILES = 200;
const MAX_DIRS = 40;
const MAX_DEPTH = 2;
/** A listing is kept this long, or until the folder's own time changes (a file added to a subfolder moves only that). */
const KEEP_MS = 10 * 60 * 1000;
const NATURAL = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** @typedef {{ id: string, kind: "image" | "pdf", name: string, folder: string, bytes: number, abs: string }} ExtraItem */

/** "image", "pdf", or null for a file Extra leaves out. @param {string} name @returns {"image" | "pdf" | null} */
function kindOf(name) {
  if (PDF.test(name)) return "pdf";
  if (IMAGE.test(name)) return "image";
  return null;
}

/** The album's own folder: the walk's, or the one above it when that is one disc of a set. @param {string} dir */
function albumRoot(dir) {
  return DISC.test(path.basename(dir)) ? path.dirname(dir) : dir;
}

/**
 * Booklets first, then artwork; each by folder (the album's own first), then by name, numbers in order.
 * @param {ExtraItem} a @param {ExtraItem} b
 */
function byPlace(a, b) {
  if (a.kind !== b.kind) return a.kind === "pdf" ? -1 : 1;
  if (!a.folder !== !b.folder) return a.folder ? 1 : -1;
  return NATURAL.compare(a.folder, b.folder) || NATURAL.compare(a.name, b.name) || NATURAL.compare(a.id, b.id);
}

/**
 * The Extra of the album in dir: its artwork and booklets, in the order shown, MAX_FILES at most (sorted first, so a
 * booklet is never crowded out by scans).
 * @param {string} dir  the album's folder
 * @returns {Promise<ExtraItem[]>}
 */
async function listExtra(dir) {
  /** @type {ExtraItem[]} */
  const found = [];
  let read = 0;
  /** @param {string} rel @param {number} depth */
  const walk = async (rel, depth) => {
    if (read >= MAX_DIRS) return;
    read++;
    /** @type {import("fs").Dirent[]} */
    let ents;
    try {
      ents = await fsp.readdir(path.join(dir, rel), { withFileTypes: true });
    } catch (e) {
      return;   // a folder that can't be read (gone, no permission) adds nothing; the rest of the album still lists
    }
    const disc = depth > 0 && DISC.test(path.basename(rel));
    if (depth > 0 && !disc && ents.some((e) => e.isFile() && AUDIO.test(e.name))) return;   // another album's
    ents.sort((a, b) => NATURAL.compare(a.name, b.name));
    const sub = [];
    for (const e of ents) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) { if (depth < MAX_DEPTH) sub.push(e.name); continue; }
      if (!e.isFile()) continue;   // a link, a socket: left out (a link could lead out of the album's folder)
      const kind = kindOf(e.name);
      if (!kind || ((depth === 0 || disc) && FRONT.test(e.name))) continue;
      found.push({ id: rel ? rel + "/" + e.name : e.name, kind, name: e.name.replace(/\.[^.]+$/, ""), folder: rel, bytes: 0,
        abs: path.join(dir, rel, e.name) });
    }
    for (const name of sub) await walk(rel ? rel + "/" + name : name, depth + 1);
  };
  await walk("", 0);
  const kept = found.sort(byPlace).slice(0, MAX_FILES);
  const sized = await Promise.all(kept.map(async (x) => {
    try { return Object.assign(x, { bytes: (await fsp.stat(x.abs)).size }); }
    catch (e) { return null; /* gone between the list and the look: not listed */ }
  }));
  return /** @type {ExtraItem[]} */ (sized.filter(Boolean));
}

/**
 * Listings kept per folder (KEEP_MS, or until the folder's time changes), so an album opened twice is read once, and
 * two asks at once read it once.
 * @param {{ now?: () => number, list?: (dir: string) => Promise<ExtraItem[]> }} [opts]  for tests
 */
function createExtraCache(opts) {
  const now = (opts && opts.now) || Date.now;
  const list = (opts && opts.list) || listExtra;
  /** @type {Map<string, { at: number, mtime: number, items: Promise<ExtraItem[]> }>} */
  const kept = new Map();
  /** @param {string} dir @returns {Promise<ExtraItem[]>} */
  async function itemsOf(dir) {
    let mtime = 0;
    try { mtime = (await fsp.stat(dir)).mtimeMs; } catch (e) { kept.delete(dir); return []; /* the folder is gone: nothing */ }
    const k = kept.get(dir);
    if (k && k.mtime === mtime && now() - k.at < KEEP_MS) return k.items;
    const items = list(dir);
    kept.set(dir, { at: now(), mtime, items });
    if (kept.size > 200) kept.delete(kept.keys().next().value || "");
    return items;
  }
  /**
   * The listed file an id names, or null: looked up among the listed ones, never joined onto the folder.
   * @param {string} dir @param {unknown} id @returns {Promise<ExtraItem | null>}
   */
  async function resolve(dir, id) {
    if (typeof id !== "string" || !id) return null;
    return (await itemsOf(dir)).find((x) => x.id === id) || null;
  }
  return { itemsOf, resolve };
}

/**
 * Whether the file at abs lies inside dir once every link in both is followed.
 * @param {string} dir @param {string} abs @returns {Promise<boolean>}
 */
async function inside(dir, abs) {
  try {
    const [d, f] = await Promise.all([fsp.realpath(dir), fsp.realpath(abs)]);
    return f.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
  } catch (e) {
    return false;   // either is gone or unreadable: not served
  }
}

module.exports = { listExtra, createExtraCache, inside, albumRoot, kindOf, MAX_FILES, MAX_DIRS, MAX_DEPTH };
