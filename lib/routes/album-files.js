// @ts-check
"use strict";
/*
 * album-files.js — an album page's Extra (2.1.2-t4, dev/design/album-extra.md §3): the artwork and booklets in the
 * album's folder in /music, read and never written. Not /api/album/extras (album-extras.js), the year and the review.
 *
 *   GET /api/album/files?title=&artist=            → { items: [{ id, kind: "image" | "pdf", name, folder, bytes }] }
 *                                                    (empty with no /music, an album not found there, or nothing extra)
 *   GET /api/album/file?title=&artist=&id=         → the file, Range honoured; 404 for an id the listing doesn't list
 *   GET /api/album/file/thumb?title=&artist=&id=   → a picture at most 480px a side (a JPEG), or the picture itself
 *
 * The album is found as the credits and the phone's downloads find it (index.js albumDirOf), then its own folder above
 * a disc's (CD1, Disc 2: lib/album-files.js albumRoot). /music itself is never an album's folder: loose tracks at its
 * top would otherwise make every album in it this one's Extra. The files are cached by the browser privately for a day:
 * an album's scans don't change from one look to the next.
 */

const path = require("path");
const { createExtraCache, inside, albumRoot } = require("../album-files");
const { createThumbs } = require("../album-thumbs");

/**
 * @param {{ get: Function }} app
 * @param {{ dirOf: (title: string, artist: string) => string | null, root: string, thumbsDir: string, ffmpeg: () => string,
 *           debug?: boolean, cache?: ReturnType<typeof createExtraCache>, thumbs?: ReturnType<typeof createThumbs> }} d
 *   dirOf: the folder the walk found the album's audio in, or null; root: /music (MUSIC_DIR); thumbsDir: where
 *   thumbnails are kept (the data folder's)
 */
function mountAlbumFiles(app, d) {
  const cache = d.cache || createExtraCache();
  const thumbs = d.thumbs || createThumbs({ dir: d.thumbsDir, ffmpeg: d.ffmpeg });

  const root = path.resolve(d.root);
  /** The album's folder the request names, or null. @param {any} q */
  const folderOf = (q) => {
    const title = String((q && q.title) || "").trim();
    const found = title ? d.dirOf(title, String((q && q.artist) || "").trim()) : null;
    const dir = found ? albumRoot(path.resolve(found)) : null;
    return dir && dir !== root && dir !== path.dirname(root) ? dir : null;
  };
  /** The listed item the request names, with its folder, or null. @param {any} q */
  const itemOf = async (q) => {
    const dir = folderOf(q);
    const item = dir ? await cache.resolve(dir, q && q.id) : null;
    return dir && item ? { dir, item } : null;
  };
  /** @param {any} res @param {string} dir @param {string} abs */
  const send = async (res, dir, abs) => {
    if (!(await inside(dir, abs))) return res.status(404).end();
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Cache-Control", "private, max-age=86400");
    res.sendFile(abs, { dotfiles: "allow", cacheControl: false }, (/** @type {any} */ err) => {
      if (err && !res.headersSent) res.status(404).end();
      if (err && d.debug && err.code !== "ECONNABORTED") console.error("[album:file]", err.message);
    });
  };

  app.get("/api/album/files", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-cache");
    const dir = folderOf(req.query);
    const items = dir ? await cache.itemsOf(dir) : [];
    res.json({ items: items.map(({ id, kind, name, folder, bytes }) => ({ id, kind, name, folder, bytes })) });
  });

  app.get("/api/album/file", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const hit = await itemOf(req.query);
    if (!hit) return res.status(404).end();
    await send(res, hit.dir, hit.item.abs);
  });

  app.get("/api/album/file/thumb", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const hit = await itemOf(req.query);
    if (!hit || hit.item.kind !== "image" || !(await inside(hit.dir, hit.item.abs))) return res.status(404).end();
    const small = await thumbs.of(hit.item.abs);
    if (small) await send(res, d.thumbsDir, small);
    else await send(res, hit.dir, hit.item.abs);
  });
}

module.exports = { mountAlbumFiles };
