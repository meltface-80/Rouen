// @ts-check
"use strict";
/*
 * music-folder.js — Setup → Music folder's two routes (2.1.3-t5, dev/design/music-folder.md §2–§3): the music folder,
 * read (the Windows install and Docker, 2.1.4-t1), and chosen (the Windows install). The folder itself is
 * lib/music-folder.js's.
 *
 *   GET  /api/music-folder          { can, docker, from: "saved" | "env" | "default", dir, mounted, empty?, albums? }
 *                                   can: the folder is chosen here (the Windows install, run by its launcher); docker:
 *                                   the page is there to read only, the docker command giving the folder; dir: the
 *                                   folder this run reads ("" for none chosen); mounted: whether it is there now;
 *                                   empty: when it is, whether it holds nothing; albums: when it is, how many albums the
 *                                   last walk found in it (null before a walk has found any)
 *   POST /api/music-folder { dir }  kept, then Rouen restarts to read it: { ok, dir, restarting }; the same folder again
 *                                   changes nothing ({ restarting: false }); 400 { error } for a path that is no
 *                                   folder; 403 off the Windows install; 409 while Windows' own MUSIC_DIR decides it,
 *                                   or while an update is being installed
 *
 * The restart is the one an update asks for (exit 75): the launcher starts index.js again, which reads the folder as
 * it starts. The answer goes first, then the exit, as lib/updater.js does it. Never while an update is being
 * installed: the exit would cut its download off. The folder is looked at off the server's one thread (fs.promises): a
 * network share asleep can take many seconds to answer, and nothing else should wait for it.
 */
const fs = require("fs");
const path = require("path");
const { check, save } = require("../music-folder");
const { isWindowsBuild } = require("../update-routes");
const { UPDATE_EXIT } = require("../relaunch");

const UPDATING = "An update is being installed. Save once Rouen has restarted with it.";

/** Whether a folder is there now, asked without holding up the server. @param {string} dir @returns {Promise<boolean>} */
const there = (dir) => fs.promises.stat(dir).then((s) => s.isDirectory(), () => false);

/**
 * Whether a folder there holds nothing but hidden files: what Docker leaves at /music when the folder its command
 * names isn't on the computer (it makes an empty one). A folder that can't be listed is not called empty.
 * @param {string} dir @returns {Promise<boolean>}
 */
const empty = (dir) => fs.promises.readdir(dir).then((names) => !names.some((n) => !n.startsWith(".")), () => false);

/** The walk's record's format, index.js SOURCE_KEY_VERSION: a record of another is rebuilt there, so counts nothing. */
const RECORD_VERSION = 2;

/**
 * How many albums the last walk found, from its record (data/local-albums.json, index.js setLocalAlbumKeys), which is
 * written only by a walk that found some. Null with no record, one of another format or from before the walk kept
 * folders, or one that isn't this folder's: the record outlives the folder (a docker command changed to name another
 * still mounts it at /music, and a walk that finds nothing there writes none), so a few of its folders, spread through
 * it, are looked for, and with none of them there it counts nothing.
 * @param {string} dataDir @param {(dir: string) => Promise<boolean>} isThere @returns {Promise<number | null>}
 */
async function albumsFound(dataDir, isThere) {
  let rec;
  try {
    rec = JSON.parse(await fs.promises.readFile(path.join(dataDir, "local-albums.json"), "utf8"));
  } catch (e) {
    return null;   // no record yet (no walk has found an album), or one cut short: either way, none to count
  }
  const dirs = rec && rec.v === RECORD_VERSION && Array.isArray(rec.dirs) ? rec.dirs : [];
  if (!dirs.length) return null;
  const picks = [...new Set([0, dirs.length >> 1, dirs.length - 1].map((i) => dirs[i] && dirs[i][1]))]
    .filter((dir) => typeof dir === "string");
  const here = await Promise.all(picks.map(isThere));
  return here.some(Boolean) ? dirs.length : null;
}

/**
 * @param {{ get: Function, post: Function }} app
 * @param {{ music: { dir: string, from: string }, updating: () => boolean, env?: Record<string, string | undefined>,
 *           dataDir?: string, exit?: (code: number) => void, check?: typeof check,
 *           there?: (dir: string) => Promise<boolean>, empty?: (dir: string) => Promise<boolean> }} d
 *   music: the folder this run reads and where it came from (lib/music-folder.js atStart); updating: an update being
 *   downloaded, unpacked or restarted into; env, dataDir, exit, check, there, empty: the process's own unless given
 *   (tests)
 */
function mountMusicFolder(app, d) {
  const env = d.env || process.env;
  const dataDir = d.dataDir || path.join(__dirname, "..", "..", "data");
  const exit = d.exit || ((code) => { process.exit(code); });
  const checkDir = d.check || check;
  const isThere = d.there || there;
  const can = isWindowsBuild(env) && env.RRA_VIA_LAUNCHER === "1";
  const docker = env.DOCKER === "1";

  app.get("/api/music-folder", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-cache");
    const from = d.music.from;
    // On Docker, /music is the folder even unnamed: the docker command mounts it there. Elsewhere unnamed is none.
    const dir = docker || from !== "default" ? d.music.dir : "";
    const mounted = dir !== "" && await isThere(dir);
    /** @type {Record<string, any>} */
    const out = { can, docker, from, dir, mounted };
    if (mounted) {
      out.empty = await (d.empty || empty)(dir);
      out.albums = await albumsFound(dataDir, isThere);
    }
    res.json(out);
  });

  app.post("/api/music-folder", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!can) return res.status(403).json({ error: "The music folder is chosen here only on the Windows install." });
    if (d.music.from === "env") {
      return res.status(409).json({ error: "MUSIC_DIR in Windows' environment variables decides it: change it there." });
    }
    if (d.updating()) return res.status(409).json({ error: UPDATING });
    const c = await checkDir(req.body && req.body.dir);
    if (c.error !== undefined) return res.status(400).json({ error: c.error });
    // Asked again: a share asleep can keep the check waiting long enough for an update to have started meanwhile.
    if (d.updating()) return res.status(409).json({ error: UPDATING });
    let changed;
    try {
      changed = save(dataDir, c.dir);
    } catch (e) {
      return res.status(500).json({ error: "Rouen couldn't keep it: " + String(e && /** @type {any} */ (e).message) });
    }
    res.json({ ok: true, dir: c.dir, restarting: changed });
    if (changed) {
      console.log("[music] music folder set to " + (c.dir || "none") + "; restarting to read it");
      setTimeout(() => exit(UPDATE_EXIT), 400);
    }
  });
}

module.exports = { mountMusicFolder, there, empty };
