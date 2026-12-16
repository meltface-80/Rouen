// @ts-check
"use strict";
/*
 * album-files.js — the files behind an album page's Extra: the pictures and booklets in the album's folder in /music
 * (2.1.2-t4, dev/design/album-extra.md §2–§3; every folder, name and format since 2.1.2-t7). Not /api/album/extras
 * (lib/routes/album-extras.js), which is the year, the review and the links.
 *
 * The folder is the one the /music walk found for the album (lib/labels/file-walk.js, localAlbumDirs): the folder its
 * audio is in, so for a set of discs one of them (Album/CD2); the album's own folder is then the one above (albumRoot).
 * Read here: that folder and every folder inside it, at any depth (the owner: "a folder within the tracks folder"),
 * nearer folders first, at most MAX_DIRS folders read, MAX_FILES files kept; every picture, whatever its name (the
 * front cover too) and whatever its format (§3.1: SHOWN, MADE, TRIED), and PDFs. Left out: a folder inside it holding
 * music of its own that is not one of its discs (another album's: tracks loose in an artist's folder beside its
 * albums' folders), a NAS's own folders (NAS), names starting with a dot (macOS's "._" files, hidden folders), and
 * links. Read without blocking the server, and nothing is written to the folder.
 *
 * A file is served only when the listing lists it (resolve): an id is looked up among the listed ones, never joined
 * onto a path, so no request can name a file the listing would not show; and only while it still lies inside the
 * folder once every link is followed (inside), should a listed file be swapped for a link after it was listed.
 */

const fsp = require("fs").promises;
const path = require("path");

const PDF = /\.pdf$/i;
/** Pictures every browser the Rouen apps and a current Safari, Chrome or Firefox use shows as they are (§3.1). */
const SHOWN = ["jpg", "jpeg", "jpe", "jfif", "pjpeg", "pjp", "png", "apng", "gif", "webp", "avif", "bmp", "dib", "ico", "cur", "svg"];
/** Pictures shown through the server's JPEG of them: ffmpeg reads them, and no browser, or not every one, does. */
const MADE = ["tif", "tiff", "psd", "tga", "icb", "vda", "vst", "jp2", "j2k", "j2c", "jpc", "jpf", "jpx", "jpm", "jls", "dds", "exr",
  "hdr", "pcx", "pnm", "ppm", "pgm", "pbm", "pam", "pfm", "sgi", "rgb", "rgba", "bw", "ras", "sun", "qoi", "xbm", "xpm", "xwd",
  "dpx", "fits", "fit", "fts", "pcd", "dng"];
/** Pictures the browser is given as they are: some show them (Safari: JPEG XL, HEIC), and ffmpeg 7.0 can't, or not whole. */
const TRIED = ["jxl", "heic", "heif", "hif", "jxr", "wdp", "hdp", "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "orf", "rw2",
  "raf", "pef", "srw", "x3f", "3fr", "erf", "kdc", "mrw", "mef", "mos", "dcr", "rwl", "iiq"];
/** @type {Map<string, "file" | "jpeg">} */
const SHOW = new Map([...SHOWN.map((e) => /** @type {[string, "file"]} */ ([e, "file"])), ...MADE.map((e) => /** @type {[string, "jpeg"]} */ ([e, "jpeg"])),
  ...TRIED.map((e) => /** @type {[string, "file"]} */ ([e, "file"]))]);
/** Shown as they are: the tile may be the file itself (SHOWN); any other is a tile only once made small. */
const AS_IS = new Set(SHOWN);
/** Never given to ffmpeg: often a grid of tiles it reads a part of (HEIC, HEIF, AVIF), or a format it can't read (SVG). */
const NOT_FFMPEG = new Set(["heic", "heif", "hif", "avif", "svg"]);
/** One disc of a set: CD1, CD 2, Disc 1, Disk2, Disc 3 - Live, Disque 1. */
const DISC = /^(cd|disc|disk|disque|disco)\s*[-_.]?\s*\d+(\D.*)?$/i;
const AUDIO = /\.(flac|mp3|m4a|mp4|aac|alac|wav|aiff?|ogg|oga|opus|wma|wv|ape|dsf|dff|mka)$/i;
/** A NAS's or a disk's own folders, never an album's: Synology's thumbnails (one folder a file), recycle bins, snapshots. */
const NAS = new Set(["@eadir", "#recycle", "#snapshot", "$recycle.bin", "system volume information", "lost+found"]);
const MAX_FILES = 500;
const MAX_DIRS = 200;
/** A listing is kept this long, or until the folder's own time changes (a file added to a subfolder moves only that). */
const KEEP_MS = 10 * 60 * 1000;
const NATURAL = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * @typedef {{ id: string, kind: "image" | "pdf", name: string, folder: string, bytes: number, abs: string, show?: "file" | "jpeg" }} ExtraItem
 *   show: a picture's only, how the page shows it: the file itself, or the server's JPEG of it (§3.1)
 */

/** A file name's extension, lower case, without its dot. @param {string} name */
const extOf = (name) => { const m = /\.([^./]+)$/.exec(name); return m ? m[1].toLowerCase() : ""; };

/** How a picture is shown ("file" or "jpeg"), or null for a file that is no picture. @param {string} name @returns {"file" | "jpeg" | null} */
function showOf(name) {
  return SHOW.get(extOf(name)) || null;
}

/** Whether the browser is given the picture itself for its tile when it is small (SHOWN). @param {string} name */
function asIs(name) {
  return AS_IS.has(extOf(name));
}

/** Whether ffmpeg may be given the picture, for a thumbnail or the viewer's JPEG. @param {string} name */
function ffmpegMay(name) {
  return !NOT_FFMPEG.has(extOf(name));
}

/** "image", "pdf", or null for a file Extra leaves out. @param {string} name @returns {"image" | "pdf" | null} */
function kindOf(name) {
  if (PDF.test(name)) return "pdf";
  if (showOf(name)) return "image";
  return null;
}

/** The album's own folder: the walk's, or the one above it when that is one disc of a set. @param {string} dir */
function albumRoot(dir) {
  return DISC.test(path.basename(dir)) ? path.dirname(dir) : dir;
}

/**
 * Booklets first, then pictures; each by folder (the album's own first), then by name, numbers in order.
 * @param {ExtraItem} a @param {ExtraItem} b
 */
function byPlace(a, b) {
  if (a.kind !== b.kind) return a.kind === "pdf" ? -1 : 1;
  if (!a.folder !== !b.folder) return a.folder ? 1 : -1;
  return NATURAL.compare(a.folder, b.folder) || NATURAL.compare(a.name, b.name) || NATURAL.compare(a.id, b.id);
}

/**
 * The Extra of the album in dir: its pictures and booklets, in the order shown, MAX_FILES at most (sorted first, so a
 * booklet is never crowded out by scans). Every folder inside it is read, nearer ones first (the album's own, then each
 * inside it, then theirs), so the cap of MAX_DIRS leaves out the farthest; one with music of its own that is not a disc
 * of the album is another album's, and neither it nor anything inside it is read.
 * @param {string} dir  the album's folder
 * @returns {Promise<ExtraItem[]>}
 */
async function listExtra(dir) {
  /** @type {ExtraItem[]} */
  const found = [];
  const queue = [""];
  let read = 0;
  while (queue.length && read < MAX_DIRS) {
    const rel = /** @type {string} */ (queue.shift());
    read++;
    /** @type {import("fs").Dirent[]} */
    let ents;
    try {
      ents = await fsp.readdir(path.join(dir, rel), { withFileTypes: true });
    } catch (e) {
      continue;   // a folder that can't be read (gone, no permission) adds nothing; the rest of the album still lists
    }
    if (rel && !DISC.test(path.basename(rel)) && ents.some((e) => e.isFile() && AUDIO.test(e.name))) continue;   // another album's
    ents.sort((a, b) => NATURAL.compare(a.name, b.name));
    for (const e of ents) {
      if (e.name.startsWith(".") || (e.isDirectory() && NAS.has(e.name.toLowerCase()))) continue;
      const id = rel ? rel + "/" + e.name : e.name;
      if (e.isDirectory()) { queue.push(id); continue; }
      if (!e.isFile()) continue;   // a link, a socket: left out (a link could lead out of the album's folder)
      const kind = kindOf(e.name);
      if (!kind) continue;
      /** @type {ExtraItem} */
      const item = { id, kind, name: e.name.replace(/\.[^.]+$/, ""), folder: rel, bytes: 0, abs: path.join(dir, rel, e.name) };
      if (kind === "image") item.show = showOf(e.name) || "file";
      found.push(item);
    }
  }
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

module.exports = { listExtra, createExtraCache, inside, albumRoot, kindOf, showOf, asIs, ffmpegMay, MAX_FILES, MAX_DIRS };
