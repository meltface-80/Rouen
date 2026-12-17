// @ts-check
"use strict";
/*
 * music-folder.js — the music folder Rouen reads its music files under (MUSIC_DIR), and the Windows install's own,
 * chosen in Setup → Music folder (2.1.3-t5, dev/design/music-folder.md). Docker mounts its folder at /music; the
 * Windows install had no way to give one, so an album's Extra, a box set's disc covers, local waveforms and file-tag
 * labels were all off there.
 *
 * Read by index.js as it starts, where MUSIC_DIR was read, and not by the launcher: an in-app update replaces the app's
 * files but not the launcher already running (design §3), so only index.js's own start sees what an update brought.
 *
 *   atStart(env, dataDir)   the folder for this run, and where it came from: MUSIC_DIR from the environment, else the
 *                           Windows install's saved one, else /music; a folder changed since the last run first
 *                           removes the walk's record of the old one (local-albums.json)
 *   check(raw)              the folder a path names, or why it can't be one (a promise: the folder is asked off
 *                           the server's thread)
 *   save(dataDir, dir)      kept for the next start, with `moved` when it is not the one kept before
 *   savedIn(dataDir)        the kept folder, "" for none
 */
const nodeFs = require("fs");
const path = require("path");
const { isWindowsBuild } = require("./update-routes");

/** The kept folder, in the data folder: its own file, not settings.json, which lib/settings.js holds in memory. */
const FILE = "music-folder.json";
/** The walk's record of which album is in which folder (index.js LOCAL_ALBUMS_FILE). */
const LOCAL_ALBUMS = "local-albums.json";
/** Where it is in Docker, and where it was looked for everywhere before 2.1.3-t5. */
const DEFAULT_DIR = "/music";

/**
 * The kept file, or null for none.
 * @param {string} dataDir @param {typeof import("fs")} [fs] @returns {{ dir: string, moved: boolean } | null}
 */
function readKept(dataDir, fs) {
  try {
    const j = JSON.parse((fs || nodeFs).readFileSync(path.join(dataDir, FILE), "utf8"));
    return j && typeof j.dir === "string" ? { dir: j.dir, moved: j.moved === true } : null;
  } catch (e) {
    return null;   // none kept, or unreadable: no folder of its own, as before one was ever chosen
  }
}

/** The kept folder, "" for none. @param {string} dataDir @param {typeof import("fs")} [fs] */
function savedIn(dataDir, fs) {
  const k = readKept(dataDir, fs);
  return k ? k.dir : "";
}

/**
 * Written whole or not at all, so a file cut short never reads as another folder.
 * @param {string} dataDir
 * @param {{ dir: string, moved?: boolean }} kept
 * @param {typeof import("fs")} fs
 */
function writeKept(dataDir, kept, fs) {
  const file = path.join(dataDir, FILE);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file + ".tmp", JSON.stringify(kept));
  fs.renameSync(file + ".tmp", file);
}

/**
 * The folder for this run. A folder kept with `moved` (saved, and not the one before) first removes the walk's record
 * of the old one, then is kept without it, so the next start leaves the walk's record alone.
 * @param {Record<string, string | undefined>} env @param {string} dataDir
 * @param {{ fs?: typeof import("fs"), log?: (line: string) => void }} [o]
 * @returns {{ dir: string, from: "env" | "saved" | "default" }}
 */
function atStart(env, dataDir, o) {
  const fs = (o && o.fs) || nodeFs;
  const log = (o && o.log) || ((line) => { console.log(line); });
  const own = (env.MUSIC_DIR || "").trim();
  if (own) return { dir: own, from: "env" };
  if (!isWindowsBuild(env)) return { dir: DEFAULT_DIR, from: "default" };
  const k = readKept(dataDir, fs);
  if (k && k.moved) {
    let cleared = false;
    try {
      fs.rmSync(path.join(dataDir, LOCAL_ALBUMS), { force: true });
      cleared = true;
    } catch (e) {
      // Left moved, so the next start tries again: the old folder's albums are never looked up in the new one.
      log("[music] couldn't clear the old folder's record: " + String(e && /** @type {any} */ (e).message));
    }
    if (cleared) {
      try {
        writeKept(dataDir, { dir: k.dir }, fs);
      } catch (e) {
        // Still moved: the next start clears the walk's record once more, and its walk finds the albums again.
        log("[music] couldn't keep the music folder as read: " + String(e && /** @type {any} */ (e).message));
      }
      log("[music] music folder changed to " + (k.dir || "none") + ": its albums are found afresh by the next walk");
    }
  }
  return k && k.dir ? { dir: k.dir, from: "saved" } : { dir: DEFAULT_DIR, from: "default" };
}

/**
 * The folder a path names: whole (D:\Music, \\NAS\Music), there, and a folder. Quotes round it (File Explorer's "Copy as
 * path") are taken off; nothing at all is no folder.
 * @param {unknown} raw @param {{ fs?: typeof import("fs") }} [o]
 * @returns {Promise<{ dir: string, error?: undefined } | { error: string, dir?: undefined }>}
 */
async function check(raw, o) {
  const fs = (o && o.fs) || nodeFs;
  let s = typeof raw === "string" ? raw.trim() : "";
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1).trim();
  if (!s) return { dir: "" };
  if (!path.isAbsolute(s)) return { error: "Give the folder's whole path, as File Explorer shows it: D:\\Music, or \\\\NAS\\Music on your network." };
  const dir = path.resolve(s);
  let st;
  try { st = await fs.promises.stat(dir); }   // off the server's thread: a network share asleep can take seconds
  catch (e) { return { error: "Rouen can't find or open " + dir + " on this computer." }; }
  if (!st.isDirectory()) return { error: dir + " is a file, not a folder." };
  return { dir };
}

/**
 * Kept for the next start; `moved` when it is not the one kept before, so that start forgets the old one's albums.
 * @param {string} dataDir @param {string} dir @param {{ fs?: typeof import("fs") }} [o] @returns {boolean} whether it changed
 */
function save(dataDir, dir, o) {
  const fs = (o && o.fs) || nodeFs;
  if (savedIn(dataDir, fs) === dir) return false;
  writeKept(dataDir, { dir, moved: true }, fs);
  return true;
}

module.exports = { atStart, check, save, savedIn, FILE, DEFAULT_DIR };
