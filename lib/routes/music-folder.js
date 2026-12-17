// @ts-check
"use strict";
/*
 * music-folder.js — Setup → Music folder's two routes (2.1.3-t5, dev/design/music-folder.md §2–§3): the Windows
 * install's music folder, read, and chosen. The folder itself is lib/music-folder.js's.
 *
 *   GET  /api/music-folder          { can, from: "saved" | "env" | "default", dir, mounted }
 *                                   can: the page is there (the Windows install, run by its launcher); dir: the folder
 *                                   this run reads ("" for none chosen); mounted: whether it is there now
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
 * @param {{ get: Function, post: Function }} app
 * @param {{ music: { dir: string, from: string }, updating: () => boolean, env?: Record<string, string | undefined>,
 *           dataDir?: string, exit?: (code: number) => void, check?: typeof check,
 *           there?: (dir: string) => Promise<boolean> }} d
 *   music: the folder this run reads and where it came from (lib/music-folder.js atStart); updating: an update being
 *   downloaded, unpacked or restarted into; env, dataDir, exit, check, there: the process's own unless given (tests)
 */
function mountMusicFolder(app, d) {
  const env = d.env || process.env;
  const dataDir = d.dataDir || path.join(__dirname, "..", "..", "data");
  const exit = d.exit || ((code) => { process.exit(code); });
  const checkDir = d.check || check;
  const isThere = d.there || there;
  const can = isWindowsBuild(env) && env.RRA_VIA_LAUNCHER === "1";

  app.get("/api/music-folder", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-cache");
    const from = d.music.from;
    const mounted = from !== "default" && await isThere(d.music.dir);
    res.json({ can, from, dir: from === "default" ? "" : d.music.dir, mounted });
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

module.exports = { mountMusicFolder, there };
