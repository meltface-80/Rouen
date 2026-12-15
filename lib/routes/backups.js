// @ts-check
"use strict";
/*
 * backups.js — Backup & restore's routes (moved out of index.js unchanged in 2.0.10-t31, dev/quality.md). What a backup
 * holds and how it is made, read and kept is lib/backup.js; what it is made from and restored into (backupLive,
 * backupApply) stays in index.js, which owns that state.
 *
 *   GET    /api/backups                → { boot, parts, keep, backups }   boot changes on every start (the restart seen)
 *   POST   /api/backups                { parts } → { ok, id, backups }
 *   POST   /api/backups/upload         a backup file, raw → { ok, id, backups }
 *   GET    /api/backups/:id/download   the file
 *   DELETE /api/backups/:id            → { ok, backups }
 *   POST   /api/backups/:id/restore    { parts } → { ok, restored, before, restarting }: a "before restore" copy first,
 *                                      then the parts, then a restart (exit 75, as an update)
 */

/**
 * @param {{ get: Function, post: Function, delete: Function }} app
 * @param {{ store: any, backup: any, boot: string, live: () => any, apply: (b: any, parts: string[], state: { changed: boolean }) => string[],
 *           settings: { frozen: () => boolean, freeze: () => void }, raw: any, exit: (code: number) => void }} d
 *   store: lib/backup.js's Store; backup: lib/backup.js; boot: BACKUP_BOOT; raw: the upload's body parser (express.raw);
 *   exit: process.exit
 */
function mountBackups(app, d) {
  app.get("/api/backups", (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    res.json({ boot: d.boot, parts: d.backup.PARTS, keep: d.backup.KEEP, backups: d.store.list() });
  });

  app.post("/api/backups", (/** @type {any} */ req, /** @type {any} */ res) => {
    const parts = d.backup.partsFrom((req.body || {}).parts);
    if (!parts.length) return res.status(400).json({ error: "Choose at least one thing to back up." });
    try {
      const id = d.store.save(d.backup.build(d.live(), parts, "manual"));
      console.log("[backup] made " + id + " (" + parts.join(", ") + ")");
      res.json({ ok: true, id, backups: d.store.list() });
    } catch (e) {
      console.error("[backup] could not make a backup:", /** @type {Error} */ (e).message);
      res.status(500).json({ error: "Couldn't make the backup: " + /** @type {Error} */ (e).message });
    }
  });

  // A backup file from elsewhere, kept beside the others so it can be restored
  // (and downloaded again) like one made here. Raw rather than JSON-parsed: the
  // app-wide JSON limit is 1 MB, and fifty full playlists run past it.
  app.post("/api/backups/upload", d.raw, (/** @type {any} */ req, /** @type {any} */ res) => {
    let b;
    try { b = d.backup.parse(Buffer.isBuffer(req.body) ? req.body.toString("utf8") : ""); }
    catch (e) { return res.status(400).json({ error: /** @type {Error} */ (e).message }); }
    try {
      b.kind = "uploaded";
      const id = d.store.save(b);
      console.log("[backup] stored an uploaded backup as " + id);
      res.json({ ok: true, id, backups: d.store.list() });
    } catch (e) {
      res.status(500).json({ error: "Couldn't keep that backup: " + /** @type {Error} */ (e).message });
    }
  });

  app.get("/api/backups/:id/download", (/** @type {any} */ req, /** @type {any} */ res) => {
    let r;
    try { r = d.store.read(req.params.id); }
    catch (e) { return res.status(404).json({ error: /** @type {Error} */ (e).message }); }
    res.set("Content-Type", "application/json");
    res.set("Content-Disposition", 'attachment; filename="' + req.params.id + '.json"');
    res.set("Cache-Control", "no-store");
    res.send(r.text);
  });

  app.delete("/api/backups/:id", (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.store.remove(req.params.id)) return res.status(404).json({ error: "No such backup." });
    res.json({ ok: true, backups: d.store.list() });
  });

  app.post("/api/backups/:id/restore", (/** @type {any} */ req, /** @type {any} */ res) => {
    if (d.settings.frozen()) return res.status(409).json({ error: "Already restarting after a restore." });
    let b;
    try { b = d.store.read(req.params.id).backup; }
    catch (e) { return res.status(404).json({ error: /** @type {Error} */ (e).message }); }
    const parts = d.backup.partsFrom((req.body || {}).parts).filter(p => b.parts.includes(p));
    if (!parts.length) return res.status(400).json({ error: "Nothing chosen that this backup holds." });
    let before;
    try { before = d.store.save(d.backup.build(d.live(), d.backup.PARTS, "before-restore"), null, req.params.id); }
    catch (e) {
      console.error("[backup] restore refused — no before-restore copy:", /** @type {Error} */ (e).message);
      return res.status(500).json({ error: "Couldn't keep a copy of how things are now, so nothing was restored: " + /** @type {Error} */ (e).message });
    }
    let done;
    const state = { changed: false };
    try { done = d.apply(b, parts, state); }
    catch (e) {
      console.error("[backup] restore of " + req.params.id + " failed" +
                    (state.changed ? " part-way; restarting" : "") + ":", /** @type {Error} */ (e).message);
      if (state.changed) {
        // Part of it is on disk. Restart so what runs is what is stored, and say
        // so: the page waits for the restart either way.
        d.settings.freeze();
        res.status(500).json({ error: "Restore failed part-way: " + /** @type {Error} */ (e).message +
          ". How things were is kept as a “Before restore” backup. The server is restarting.", before, restarting: true });
        setTimeout(() => d.exit(75), 600);
        return;
      }
      return res.status(500).json({ error: "Restore failed: " + /** @type {Error} */ (e).message + ". Nothing was changed.", before });
    }
    d.settings.freeze();
    console.log("[backup] restored " + done.join(", ") + " from " + req.params.id +
                " (kept " + before + "); restarting");
    res.json({ ok: true, restored: done, before, restarting: true });
    // Same exit as an update: the launcher (or Docker, or systemd) starts it again.
    setTimeout(() => d.exit(75), 600);
  });
}

module.exports = { mountBackups };
