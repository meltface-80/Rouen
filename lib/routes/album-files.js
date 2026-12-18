// @ts-check
"use strict";
/*
 * album-files.js — an album page's Extra (2.1.2-t4, dev/design/album-extra.md §3): the pictures and booklets in the
 * album's folder in /music, read and never written. Not /api/album/extras (album-extras.js), the year and the review.
 *
 *   GET /api/album/files?title=&artist=            → { items: [{ id, kind: "image" | "pdf", name, folder, bytes, show? }] }
 *                                                    (empty with no /music, an album not found there, or nothing in it;
 *                                                    not found while a first walk reads the music folder, also
 *                                                    reading: { folders, of }, how far it has got: 2.1.4-t3)
 *   GET /api/album/file?title=&artist=&id=         → the file, Range honoured; 404 for an id the listing doesn't list
 *   GET /api/album/file/thumb?title=&artist=&id=   → a picture at most 480px a side (a JPEG), or the picture itself
 *                                                    when small and in a format every browser shows; 404 otherwise
 *   GET /api/album/file/view?title=&artist=&id=    → a picture as a JPEG at most 3200px a side, for one the browser can't
 *                                                    show as it is (2.1.2-t7, §3.1); 404 when none can be made
 *   GET /api/album/file/pages?title=&artist=&id=   → a booklet's { pages: n }, for the browser that can't draw it
 *                                                    (2.1.2-t18, §6.2); 404 when poppler can't say (Rouen Lite has none)
 *   GET /api/album/file/page?…&id=&n=&side=        → its page n as a JPEG, its long side `side` rounded up to one of
 *                                                    lib/album-booklet-pages.js's SIDES; 404 for a page it hasn't
 *
 * A box set (dev/design/box-sets.md §5.2): with box=1 the box's own files, those outside its disc folders, and
 * `discs: { "1": id, … }`, each disc's cover (§5.3) by its id in that disc's files; with disc=N disc N's files and
 * `cover`, its cover's id or null. The file, its thumbnail and its view take the same box=1 or disc=N, and an id is
 * looked up among that part's files alone.
 *
 * HEIC, HEIF, AVIF and SVG are never given to ffmpeg (lib/album-files.js ffmpegMay): AVIF's and SVG's thumbnail is the
 * file, HEIC's and HEIF's none (no browser but Safari shows them), and none of them has a JPEG. Every file is sent under a CSP that runs nothing and reaches nothing, for an SVG opened on its own.
 *
 * The album is found as the credits and the phone's downloads find it (index.js albumDirOf), then its own folder above
 * a disc's (CD1, Disc 2, or Toys in the Attic (CD3) in a set's folder: lib/album-files.js rootOf). /music itself is
 * never an album's folder: loose tracks at its top would otherwise make every album in it this one's Extra. The files
 * are cached by the browser privately for a day: an album's scans don't change from one look to the next.
 */

const path = require("path");
const { createExtraCache, inside, asIs, ffmpegMay } = require("../album-files");
const { createThumbs } = require("../album-thumbs");
const { createBookletPages } = require("../album-booklet-pages");

/** A file opened on its own runs nothing and reaches nothing (an SVG's script, its links); a picture in a page is unmoved. */
const CSP = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'";
/** The viewer's JPEG: as big as a tablet's screen shows, and as ffmpeg makes it; a big scan on a small box takes a while. */
const VIEW_SIDE = 3200, VIEW_MS = 120000;

/**
 * @param {{ get: Function }} app
 * @param {{ dirOf: (title: string, artist: string) => string | null, root: string, thumbsDir: string, ffmpeg: () => string,
 *           debug?: boolean, cache?: ReturnType<typeof createExtraCache>, thumbs?: ReturnType<typeof createThumbs>,
 *           viewsDir?: string, views?: ReturnType<typeof createThumbs>, pagesDir?: string,
 *           pages?: ReturnType<typeof createBookletPages>, reading?: () => { folders: number, of: number } | null }} d
 *   dirOf: the folder the walk found the album's audio in, or null; root: /music (MUSIC_DIR); thumbsDir: where
 *   thumbnails are kept (the data folder's); viewsDir: where the viewer's JPEGs are, album-views beside thumbsDir;
 *   pagesDir: where a booklet's pages are, album-pages beside it; reading: how far a first walk of the music folder has got
 *   (album folders read, of how many), or null with none running or a record of a walk already there (2.1.4-t3)
 */
function mountAlbumFiles(app, d) {
  const cache = d.cache || createExtraCache();
  const thumbs = d.thumbs || createThumbs({ dir: d.thumbsDir, ffmpeg: d.ffmpeg });
  const viewsDir = d.viewsDir || path.join(path.dirname(d.thumbsDir), "album-views");
  const views = d.views || createThumbs({ dir: viewsDir, ffmpeg: d.ffmpeg, side: VIEW_SIDE, small: -1, q: 3, timeoutMs: VIEW_MS });
  const pagesDir = d.pagesDir || path.join(path.dirname(d.thumbsDir), "album-pages");
  const pages = d.pages || createBookletPages({ dir: pagesDir });

  const root = path.resolve(d.root);
  /** The album's folder the request names, or null. @param {any} q @returns {Promise<string | null>} */
  const folderOf = async (q) => {
    const title = String((q && q.title) || "").trim();
    const found = title ? d.dirOf(title, String((q && q.artist) || "").trim()) : null;
    const dir = found ? await cache.rootOf(path.resolve(found)) : null;
    return dir && dir !== root && dir !== path.dirname(root) ? dir : null;
  };
  /**
   * The part of the album's files the request names: disc N's (disc=N, none for a number no disc folder has), a box
   * set's own (box=1), or all of them.
   * @param {any} q @returns {import("../album-files").Scope}
   */
  const scopeOf = (q) => {
    if (q && q.disc !== undefined) return /^[1-9]\d{0,3}$/.test(String(q.disc)) ? Number(q.disc) : -1;
    return q && q.box === "1" ? "box" : undefined;
  };
  /** The listed item the request names, with its folder, or null. @param {any} q */
  const itemOf = async (q) => {
    const dir = await folderOf(q);
    const item = dir ? await cache.resolve(dir, q && q.id, scopeOf(q)) : null;
    return dir && item ? { dir, item } : null;
  };
  /** @param {any} res @param {string} dir @param {string} abs */
  const send = async (res, dir, abs) => {
    if (!(await inside(dir, abs))) return res.status(404).end();
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Content-Security-Policy", CSP);
    res.set("Cache-Control", "private, max-age=86400");
    res.sendFile(abs, { dotfiles: "allow", cacheControl: false }, (/** @type {any} */ err) => {
      if (err && !res.headersSent) res.status(404).end();
      if (err && d.debug && err.code !== "ECONNABORTED") console.error("[album:file]", err.message);
    });
  };

  app.get("/api/album/files", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-cache");
    const dir = await folderOf(req.query), scope = scopeOf(req.query);
    const items = dir ? await cache.itemsOf(dir, scope) : [];
    /** @type {any} */
    const out = { items: items.map(({ id, kind, name, folder, bytes, show }) => (show ? { id, kind, name, folder, bytes, show } : { id, kind, name, folder, bytes })) };
    if (scope === "box") out.discs = dir ? await cache.coversOf(dir) : {};
    else if (typeof scope === "number") out.cover = (dir && (await cache.coversOf(dir))[String(scope)]) || null;
    // Not found while a first walk still reads the music folder: not "none" yet, and the page says so (2.1.4-t3).
    const reading = !dir && d.reading ? d.reading() : null;
    if (reading) out.reading = reading;
    res.json(out);
  });

  app.get("/api/album/file", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const hit = await itemOf(req.query);
    if (!hit) return res.status(404).end();
    await send(res, hit.dir, hit.item.abs);
  });

  app.get("/api/album/file/thumb", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const hit = await itemOf(req.query);
    if (!hit || hit.item.kind !== "image" || !(await inside(hit.dir, hit.item.abs))) return res.status(404).end();
    // A tile is the picture itself only in a format every browser shows (§3.1); any other only once made small, so a
    // 60 MB raw or a PSD ffmpeg can't read is never sent to fill a tile (the page shows its symbol on the 404).
    const plain = asIs(hit.item.id);
    const small = ffmpegMay(hit.item.id) ? await thumbs.of(hit.item.abs, { always: !plain }) : null;
    if (small) await send(res, d.thumbsDir, small);
    else if (plain) await send(res, hit.dir, hit.item.abs);
    else res.status(404).end();
  });

  app.get("/api/album/file/view", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const hit = await itemOf(req.query);
    if (!hit || hit.item.kind !== "image" || !ffmpegMay(hit.item.id) || !(await inside(hit.dir, hit.item.abs))) return res.status(404).end();
    const big = await views.of(hit.item.abs);
    if (big) await send(res, viewsDir, big);
    else res.status(404).end();
  });

  /** The booklet the request names, with how many pages it has (0: none poppler can give), or null. @param {any} q */
  const bookletOf = async (q) => {
    const hit = await itemOf(q);
    if (!hit || hit.item.kind !== "pdf" || !(await inside(hit.dir, hit.item.abs))) return null;
    return { abs: hit.item.abs, n: await pages.count(hit.item.abs) };
  };

  app.get("/api/album/file/pages", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-cache");
    const bk = await bookletOf(req.query);
    if (!bk || !bk.n) return res.status(404).end();
    res.json({ pages: bk.n });
  });

  app.get("/api/album/file/page", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const n = /^[1-9]\d{0,5}$/.test(String(req.query.n)) ? Number(req.query.n) : 0;
    const side = /^[1-9]\d{0,4}$/.test(String(req.query.side)) ? Number(req.query.side) : 0;
    const bk = n && side ? await bookletOf(req.query) : null;
    const pic = bk && n <= bk.n ? await pages.page(bk.abs, n, side) : null;
    if (pic) await send(res, pagesDir, pic);
    else res.status(404).end();
  });
}

module.exports = { mountAlbumFiles };
