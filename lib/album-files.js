// @ts-check
"use strict";
/*
 * album-files.js — the files behind an album page's Extra: the pictures and booklets in the album's folder in /music
 * (2.1.2-t4, dev/design/album-extra.md §2–§3; every folder, name and format since 2.1.2-t7). Not /api/album/extras
 * (lib/routes/album-extras.js), which is the year, the review and the links.
 *
 * The folder is the one the /music walk found for the album (lib/labels/file-walk.js, localAlbumDirs): the folder its
 * audio is in, so for a set of discs one of them (Album/CD2); the album's own folder is then the one above (albumRoot),
 * or for a disc named anywhere in its folder's name (Album/Toys in the Attic (CD3)) the one above when that is a set's
 * (rootOf: no music of its own, and two or more folders with music, every one a disc's, no two of one number).
 * Read here: that folder and every folder inside it, at any depth (the owner: "a folder within the tracks folder"),
 * nearer folders first, at most MAX_DIRS folders read, MAX_FILES files kept; every picture, whatever its name (the
 * front cover too) and whatever its format (§3.1: SHOWN, MADE, TRIED), and PDFs. Left out: a folder inside it holding
 * music of its own that is not one of its discs (another album's: tracks loose in an artist's folder beside its
 * albums' folders; in a folder with music of its own, only a name that starts as a disc's is one), a NAS's own folders
 * (NAS), names starting with a dot (macOS's "._" files, hidden folders), and links. Read without blocking the server,
 * and nothing is written to the folder.
 *
 * A box set (dev/design/box-sets.md §5) is listed in parts: its own files, those outside its disc folders (a folder
 * directly inside it named as a disc: CD1, Disc 2, Toys in the Attic (CD3)), and each disc's, its folder's at any
 * depth, with the disc's cover (coverOf). The parts are one walk of the box's folder, under the same caps.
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
/** One disc of a set: CD1, CD 2, Disc 1, Disk2, Disc 3 - Live, Disque 1; its number the second part. */
const DISC = /^(cd|disc|disk|disque|disco)\s*[-_.]?\s*(\d+)(\D.*)?$/i;
/** A disc named anywhere in a folder's name (the owner, 2026-12-17: "Toys in the Attic (CD3)"): CD, Disc, Disk or
 *  Disque not within a word, then its number, 1 to 999 (13CD, Abcd 2, Disco Inferno and Disc 2000 are none). */
const NAMED = /(?<![a-z0-9])(?:cd|disc|disk|disque)[\s._#-]*0*([1-9]\d{0,2})(?!\d)/i;
/** A disc's cover in its folder (box-sets.md §5.3): a picture named so, without its extension, in any case. */
const COVER = /^(cover|front|folder)$/i;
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
 * @typedef {{ own: ExtraItem[], discs: Map<number, ExtraItem[]>, covers: Record<string, string> }} BoxParts
 *   a box set's Extra (box-sets.md §5.2): its own, each disc's by its number, and each disc's cover by its id there
 * @typedef {undefined | "box" | number} Scope  which of an album's files: all of them, a box set's own, or disc N's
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
 * The disc a folder's name numbers (CD1: 1, Disc 13: 13, CD01: 1, Toys in the Attic (CD3): 3), or 0 for a folder that is
 * no disc's.
 * @param {string} name @param {boolean} [strict]  only a name that starts as a disc's (DISC), not one named anywhere (NAMED)
 */
function discOf(name, strict) {
  const m = DISC.exec(name);
  if (m) return parseInt(m[2], 10);
  const n = strict ? null : NAMED.exec(name);
  return n ? parseInt(n[1], 10) : 0;
}

/** Whether a folder holds music of its own. @param {import("fs").Dirent[]} ents  its entries */
const hasAudio = (ents) => ents.some((e) => e.isFile() && AUDIO.test(e.name));

/**
 * Whether dir is a set of discs by its folders' names (box-sets.md §5.1): no music of its own, and two or more folders
 * with music, every one named as a disc (discOf), no two of one number; at most MAX_DIRS folders looked at. An artist's
 * folder of albums is none: one not named as a disc, or two sets' discs side by side (Pump (CD1), Nine Lives (CD1)).
 * @param {string} dir @returns {Promise<boolean>}
 */
async function isSet(dir) {
  /** @type {import("fs").Dirent[]} */
  let ents;
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); }
  catch (e) { return false; /* gone or unreadable: no set, so the disc's own folder is kept */ }
  if (hasAudio(ents)) return false;
  const subs = ents.filter((e) => e.isDirectory() && !e.name.startsWith(".") && !NAS.has(e.name.toLowerCase()));
  if (subs.length > MAX_DIRS) return false;
  const withAudio = await Promise.all(subs.map(async (e) => {
    try { return hasAudio(await fsp.readdir(path.join(dir, e.name), { withFileTypes: true })) ? e.name : null; }
    catch (err) { return null; /* unreadable: no music Extra could list in it, so no disc and no other album */ }
  }));
  const seen = new Set();
  for (const name of withAudio) {
    if (name === null) continue;
    const n = discOf(name);
    if (!n || seen.has(n)) return false;
    seen.add(n);
  }
  return seen.size >= 2;
}

/**
 * The album's own folder: albumRoot's for a name that starts as a disc's; for a disc named anywhere in its folder's name,
 * the one above when that is a set's (isSet); else the walk's folder itself.
 * @param {string} dir @returns {Promise<string>}
 */
async function rootOf(dir) {
  const up = albumRoot(dir);
  if (up !== dir || !discOf(path.basename(dir))) return up;
  return (await isSet(path.dirname(dir))) ? path.dirname(dir) : dir;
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
 * Every picture and booklet in dir and the folders inside it, unsorted and unsized. Every folder inside it is read,
 * nearer ones first (the album's own, then each inside it, then theirs), so the cap of MAX_DIRS leaves out the farthest;
 * one with music of its own that is not a disc of the album is another album's, and neither it nor anything inside it
 * is read. strict: the album's folder has music of its own, so only a name that starts as a disc's (DISC) is a disc's
 * in it, not one named anywhere (NAMED): Artist/Pump (CD2) beside the tracks loose in Artist is another album's.
 * @param {string} dir  the album's folder
 * @returns {Promise<{ found: ExtraItem[], strict: boolean }>}
 */
async function walk(dir) {
  /** @type {ExtraItem[]} */
  const found = [];
  const queue = [""];
  let read = 0, strict = false;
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
    const base = path.basename(rel);
    if (!rel) strict = hasAudio(ents);
    else if (!DISC.test(base) && (strict || !NAMED.test(base)) && hasAudio(ents)) continue;   // another album's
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
  return { found, strict };
}

/**
 * Files found, in the order shown and sized, MAX_FILES at most (sorted first, so a booklet is never crowded out by
 * scans); one gone between the walk and the look is left out.
 * @param {ExtraItem[]} found @returns {Promise<ExtraItem[]>}
 */
async function finish(found) {
  const kept = found.sort(byPlace).slice(0, MAX_FILES);
  const sized = await Promise.all(kept.map(async (x) => {
    try { return Object.assign(x, { bytes: (await fsp.stat(x.abs)).size }); }
    catch (e) { return null; /* gone between the list and the look: not listed */ }
  }));
  return /** @type {ExtraItem[]} */ (sized.filter(Boolean));
}

/**
 * The Extra of the album in dir: its pictures and booklets, in the order shown (walk, finish).
 * @param {string} dir  the album's folder
 * @returns {Promise<ExtraItem[]>}
 */
async function listExtra(dir) {
  return finish((await walk(dir)).found);
}

/**
 * A disc's cover among its files (box-sets.md §5.3): a picture named cover, front or folder, the nearest first (the
 * disc's own folder, then the folders inside it), then by folder and name; null for none.
 * @param {ExtraItem[]} items @returns {ExtraItem | null}
 */
function coverOf(items) {
  const depth = (/** @type {ExtraItem} */ x) => x.folder.split("/").length;
  const named = items.filter((x) => x.kind === "image" && COVER.test(x.name));
  named.sort((a, b) => depth(a) - depth(b) || NATURAL.compare(a.folder, b.folder) || NATURAL.compare(a.name, b.name) || NATURAL.compare(a.id, b.id));
  return named[0] || null;
}

/**
 * A box set's Extra in parts (box-sets.md §5.1–§5.3), from one walk of its folder: a file inside a folder directly in
 * the box's folder named as a disc (discOf; in a folder with music of its own, only a name that starts as a disc's) is
 * that disc's, at any depth (two named alike, CD1 and Disc 1, both disc 1's); any other is the box's own. Each part in
 * the order shown, MAX_FILES at most.
 * @param {string} dir  the box's folder
 * @returns {Promise<BoxParts>}
 */
async function listBox(dir) {
  /** @type {ExtraItem[]} */
  const own = [];
  /** @type {Map<number, ExtraItem[]>} */
  const by = new Map();
  const { found, strict } = await walk(dir);
  for (const x of found) {
    const n = x.folder ? discOf(x.folder.split("/")[0], strict) : 0;
    if (!n) { own.push(x); continue; }
    const list = by.get(n);
    if (list) list.push(x); else by.set(n, [x]);
  }
  /** @type {Map<number, ExtraItem[]>} */
  const discs = new Map();
  /** @type {Record<string, string>} */
  const covers = {};
  for (const [n, list] of [...by].sort((a, b) => a[0] - b[0])) {
    const items = await finish(list);
    discs.set(n, items);
    const cover = coverOf(items);
    if (cover) covers[String(n)] = cover.id;
  }
  return { own: await finish(own), discs, covers };
}

/**
 * Listings kept per folder (KEEP_MS, or until the folder's time changes), so an album opened twice is read once, and
 * two asks at once read it once; a box set's parts (listBox) are kept beside its whole listing, read when first asked;
 * and the album's own folder above a disc named anywhere in its name (rootOf), kept as long by the folder above, since
 * every file and thumbnail of the album's asks it.
 * @param {{ now?: () => number, list?: (dir: string) => Promise<ExtraItem[]>, box?: (dir: string) => Promise<BoxParts>,
 *           root?: (dir: string) => Promise<string> }} [opts]  for tests
 */
function createExtraCache(opts) {
  const now = (opts && opts.now) || Date.now;
  const list = (opts && opts.list) || listExtra;
  const box = (opts && opts.box) || listBox;
  const root = (opts && opts.root) || rootOf;
  /** @type {Map<string, { at: number, mtime: number, items?: Promise<ExtraItem[]>, parts?: Promise<BoxParts> }>} */
  const kept = new Map();
  /** The folder's kept listings, made afresh once it changed or is old; null for a folder that is gone. @param {string} dir */
  async function entryOf(dir) {
    let mtime = 0;
    try { mtime = (await fsp.stat(dir)).mtimeMs; } catch (e) { kept.delete(dir); return null; /* the folder is gone: nothing */ }
    const k = kept.get(dir);
    if (k && k.mtime === mtime && now() - k.at < KEEP_MS) return k;
    const fresh = { at: now(), mtime };
    kept.set(dir, fresh);
    if (kept.size > 200) kept.delete(kept.keys().next().value || "");
    return fresh;
  }
  /** @type {Map<string, { at: number, mtime: number, root: Promise<string> }>} */
  const roots = new Map();
  /**
   * The album's own folder for the walk's (rootOf); a name that starts as a disc's, or none, needs no look.
   * @param {string} dir @returns {Promise<string>}
   */
  async function rootOfKept(dir) {
    const up = albumRoot(dir);
    if (up !== dir || !discOf(path.basename(dir))) return up;
    let mtime = 0;
    try { mtime = (await fsp.stat(path.dirname(dir))).mtimeMs; }
    catch (e) { roots.delete(dir); return dir; /* the folder above is gone: no set, the disc's own folder */ }
    const k = roots.get(dir);
    if (k && k.mtime === mtime && now() - k.at < KEEP_MS) return k.root;
    const fresh = { at: now(), mtime, root: root(dir) };
    roots.set(dir, fresh);
    if (roots.size > 200) roots.delete(roots.keys().next().value || "");
    return fresh.root;
  }
  /** A box set's parts. @param {string} dir @returns {Promise<BoxParts | null>} */
  async function partsOf(dir) {
    const k = await entryOf(dir);
    return k ? (k.parts || (k.parts = box(dir))) : null;
  }
  /**
   * The files of a scope: the album's whole Extra, a box set's own, or disc N's (none for a disc with no folder).
   * @param {string} dir @param {Scope} [scope] @returns {Promise<ExtraItem[]>}
   */
  async function itemsOf(dir, scope) {
    if (scope === undefined) {
      const k = await entryOf(dir);
      return k ? (k.items || (k.items = list(dir))) : [];
    }
    const parts = await partsOf(dir);
    if (!parts) return [];
    return scope === "box" ? parts.own : parts.discs.get(scope) || [];
  }
  /** Each disc's cover by its id in that disc's files, by the disc's number. @param {string} dir @returns {Promise<Record<string, string>>} */
  async function coversOf(dir) {
    const parts = await partsOf(dir);
    return parts ? parts.covers : {};
  }
  /**
   * The listed file an id names, or null: looked up among the scope's listed ones, never joined onto the folder.
   * @param {string} dir @param {unknown} id @param {Scope} [scope] @returns {Promise<ExtraItem | null>}
   */
  async function resolve(dir, id, scope) {
    if (typeof id !== "string" || !id) return null;
    return (await itemsOf(dir, scope)).find((x) => x.id === id) || null;
  }
  return { itemsOf, coversOf, resolve, rootOf: rootOfKept };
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

module.exports = { listExtra, listBox, coverOf, discOf, rootOf, createExtraCache, inside, albumRoot, kindOf, showOf, asIs, ffmpegMay, MAX_FILES, MAX_DIRS };
