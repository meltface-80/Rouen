// @ts-check
"use strict";
// An album page's Extra, the server (dev/design/album-extra.md §2–§3, 2.1.2-t4; every folder, name and format 2.1.2-t7):
// what the album's folder in /music lists, in what order, what it leaves out, and that no request reads a file the
// listing does not list.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { listExtra, createExtraCache, inside, albumRoot, showOf, ffmpegMay, MAX_FILES, MAX_DIRS } = require("../../lib/album-files");
const { createThumbs, SMALL } = require("../../lib/album-thumbs");
const { mountAlbumFiles } = require("../../lib/routes/album-files");

/** A file of n bytes (or the text given) at root/rel. @param {string} root @param {string} rel @param {number|string} [body] */
function put(root, rel, body) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), typeof body === "string" ? body : Buffer.alloc(body || 10, 7));
}

/** An album's folder as a ripped CD with its scans keeps it, and a secret beside it. */
function album() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "album-files-"));
  const dir = path.join(base, "Artist", "Album");
  for (const f of ["01 One.flac", "02 Two.flac", "album.cue", "rip.log", "cover.jpg", "Back.jpg", "Inlay.png",
    "Scans/Front.jpg", "Scans/page 10.jpg", "Scans/page 2.jpg", "Scans/Disc 1/cd.webp", "Scans/Disc 1/deep/too-deep.jpg",
    "Booklet.pdf", "Scans/booklet 2.PDF", "scan.tif", "._Back.jpg", ".hidden/x.jpg"]) put(dir, f);
  put(base, "secret.jpg", "secret");
  return { base, dir };
}

test("THE ONE: booklets first, then every picture whatever its name or format, the album's own folder first, any depth", async () => {
  const { dir } = album();
  const got = (await listExtra(dir)).map((x) => [x.kind, x.folder, x.name, x.id, x.show]);
  assert.deepEqual(got, [
    ["pdf", "", "Booklet", "Booklet.pdf", undefined],
    ["pdf", "Scans", "booklet 2", "Scans/booklet 2.PDF", undefined],
    ["image", "", "Back", "Back.jpg", "file"],
    ["image", "", "cover", "cover.jpg", "file"],
    ["image", "", "Inlay", "Inlay.png", "file"],
    ["image", "", "scan", "scan.tif", "jpeg"],
    ["image", "Scans", "Front", "Scans/Front.jpg", "file"],
    ["image", "Scans", "page 2", "Scans/page 2.jpg", "file"],
    ["image", "Scans", "page 10", "Scans/page 10.jpg", "file"],
    ["image", "Scans/Disc 1", "cd", "Scans/Disc 1/cd.webp", "file"],
    ["image", "Scans/Disc 1/deep", "too-deep", "Scans/Disc 1/deep/too-deep.jpg", "file"],
  ]);
});

test("left out: audio and the rip's files, dotfiles and hidden folders; the front cover, any case and kind, stays", async () => {
  const { dir } = album();
  const ids = (await listExtra(dir)).map((x) => x.id);
  for (const no of ["01 One.flac", "album.cue", "rip.log", "._Back.jpg", ".hidden/x.jpg"]) assert.ok(!ids.includes(no), no + " is not Extra's");
  for (const name of ["Folder.PNG", "front.webp", "ALBUM.gif", "cover.jpg"]) {
    const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "album-front-"));
    put(d2, name);
    assert.deepEqual((await listExtra(d2)).map((x) => x.id), [name], name + ": name irrelevant (the owner), an Extra of one picture");
  }
});

test("every picture format by its extension, any case: shown as it is, through the server's JPEG, or tried as it is", async () => {
  const file = ["jpg", "JPEG", "jpe", "jfif", "pjpeg", "pjp", "png", "apng", "gif", "webp", "avif", "bmp", "dib", "ico", "cur", "svg",
    "jxl", "HEIC", "heif", "hif", "jxr", "wdp", "hdp", "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "orf", "rw2", "raf",
    "pef", "srw", "x3f", "3fr", "erf", "kdc", "mrw", "mef", "mos", "dcr", "rwl", "iiq"];
  const jpeg = ["tif", "TIFF", "psd", "tga", "icb", "vda", "vst", "jp2", "j2k", "j2c", "jpc", "jpf", "jpx", "jpm", "jls", "dds", "exr",
    "hdr", "pcx", "pnm", "ppm", "pgm", "pbm", "pam", "pfm", "sgi", "rgb", "rgba", "bw", "ras", "sun", "qoi", "xbm", "xpm", "xwd",
    "dpx", "fits", "fit", "fts", "pcd", "dng"];
  for (const e of file) assert.equal(showOf("p." + e), "file", e);
  for (const e of jpeg) assert.equal(showOf("p." + e), "jpeg", e);
  for (const e of ["pdf", "flac", "cue", "log", "txt", "nfo", "m3u", "db", "ini", "jpg.part", "jpgx", "png~"]) assert.equal(showOf("p." + e), null, e);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "album-formats-"));
  for (const e of [...file, ...jpeg, "txt", "nfo"]) put(d, "Art/p." + e);
  const got = await listExtra(d);
  assert.equal(got.length, file.length + jpeg.length, "every picture listed, nothing else");
  assert.ok(got.every((x) => x.kind === "image"));
  for (const e of ["heic", "HEIF", "hif", "avif", "svg"]) assert.equal(ffmpegMay("p." + e), false, e + " is never given to ffmpeg");
  for (const e of ["jpg", "tif", "psd", "jxl", "png", "cr2"]) assert.equal(ffmpegMay("p." + e), true, e);
});

test("a link is left out, so the listing never leads out of the album's folder", async () => {
  const { base, dir } = album();
  fs.symlinkSync(path.join(base, "secret.jpg"), path.join(dir, "Linked.jpg"));
  fs.symlinkSync(base, path.join(dir, "Up"));
  const ids = (await listExtra(dir)).map((x) => x.id);
  assert.ok(!ids.includes("Linked.jpg") && !ids.some((i) => i.startsWith("Up/")), ids.join(", "));
});

test("at most MAX_FILES are listed; an empty folder, a missing one, lists nothing", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "album-many-"));
  for (let i = 0; i < MAX_FILES + 30; i++) put(d, "Scans/p" + i + ".jpg");
  assert.equal((await listExtra(d)).length, MAX_FILES);
  assert.deepEqual(await listExtra(fs.mkdtempSync(path.join(os.tmpdir(), "album-empty-"))), []);
  assert.deepEqual(await listExtra(path.join(d, "nope")), []);
});

test("the cap comes after the order: a booklet in a subfolder is kept past MAX_FILES + 50 scans at the top", async () => {
  assert.equal(MAX_FILES, 500);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "album-crowd-"));
  for (let i = 0; i < MAX_FILES + 50; i++) put(d, "scan " + i + ".jpg");
  put(d, "Booklet/booklet.pdf");
  const got = await listExtra(d);
  assert.equal(got.length, MAX_FILES);
  assert.deepEqual([got[0].id, got[1].id, got[MAX_FILES - 1].id], ["Booklet/booklet.pdf", "scan 0.jpg", "scan " + (MAX_FILES - 2) + ".jpg"]);
});

test("a set of discs: the album's folder is the one above the disc the walk found; every disc's pictures read", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "album-discs-"));
  const top = path.join(base, "Artist", "Box Set");
  for (const f of ["CD1/01 a.flac", "CD1/cover.jpg", "CD1/disc art.png", "CD2/01 b.flac", "CD2/folder.jpg", "Disc 3 - Live/01 c.flac",
    "Scans/back.jpg", "Booklet.pdf", "cover.jpg"]) put(top, f);
  for (const disc of ["CD1", "CD 2", "cd02", "Disc 1", "Disk2", "Disc 3 - Live", "DISQUE 1"]) assert.equal(albumRoot(path.join(top, disc)), top, disc);
  for (const not of ["Discography", "CDs", "Scans", "Disco Inferno", "Live 1977"]) assert.equal(albumRoot(path.join(top, not)), path.join(top, not), not);
  assert.deepEqual((await listExtra(albumRoot(path.join(top, "CD2")))).map((x) => x.id),
    ["Booklet.pdf", "cover.jpg", "CD1/cover.jpg", "CD1/disc art.png", "CD2/folder.jpg", "Scans/back.jpg"]);
});

test("a folder inside with music of its own that isn't a disc is another album's: neither it nor anything in it is read", async () => {
  const artist = fs.mkdtempSync(path.join(os.tmpdir(), "album-artist-"));
  for (const f of ["01 single.flac", "single art.jpg", "Other Album/01 x.flac", "Other Album/back.jpg", "Other Album/Scans/inlay.jpg",
    "Third/CD1/01 y.mp3", "Third/CD1/cd.jpg", "Artwork/Disc 2/01 z.flac", "Artwork/Disc 2/label.png", "Artwork/front.jpg"]) put(artist, f);
  assert.deepEqual((await listExtra(artist)).map((x) => x.id), ["single art.jpg", "Artwork/front.jpg", "Artwork/Disc 2/label.png", "Third/CD1/cd.jpg"],
    "Other Album passed over whole; a disc's music is the disc's, wherever it is");
});

test("a NAS's or a disk's own folders are never read, at any depth (Synology's @eaDir thumbnails above all)", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "album-nas-"));
  for (const f of ["01 a.flac", "front.jpg", "@eaDir/front.jpg/SYNOPHOTO_THUMB_XL.jpg", "Scans/@EADIR/b.jpg/SYNOPHOTO_THUMB_M.jpg",
    "Scans/b.jpg", "#recycle/old.jpg", "#snapshot/x.jpg", "$RECYCLE.BIN/y.png", "System Volume Information/z.jpg", "lost+found/w.jpg"]) put(d, f);
  assert.deepEqual((await listExtra(d)).map((x) => x.id), ["front.jpg", "Scans/b.jpg"]);
});

test("any depth, nearer folders first: at most MAX_DIRS folders are read, the album's own and those inside it before theirs", async () => {
  assert.equal(MAX_DIRS, 200);
  const deep = fs.mkdtempSync(path.join(os.tmpdir(), "album-deep-"));
  put(deep, "a/b/c/d/e/f/g/h/scan.jpg");
  assert.deepEqual((await listExtra(deep)).map((x) => x.id), ["a/b/c/d/e/f/g/h/scan.jpg"], "eight levels down");
  const wide = fs.mkdtempSync(path.join(os.tmpdir(), "album-wide-"));
  put(wide, "Deep/1/2/p.jpg");
  for (let i = 0; i < MAX_DIRS + 20; i++) put(wide, "Wide " + String(i).padStart(3, "0") + "/p.jpg");
  const ids = (await listExtra(wide)).map((x) => x.id);
  assert.equal(ids.length, MAX_DIRS - 2, "the album's own, Deep, and MAX_DIRS - 2 of the Wide folders");
  assert.ok(!ids.some((i) => i.startsWith("Deep/")), "Deep's own folders wait behind every folder at the top, past the cap");
});

test("the listing is read once per folder, and again once the folder changes or it is ten minutes old", async () => {
  const { dir } = album();
  let reads = 0, t = 1000;
  const cache = createExtraCache({ now: () => t, list: (d) => { reads++; return listExtra(d); } });
  await cache.itemsOf(dir); await cache.itemsOf(dir);
  assert.equal(reads, 1, "opened twice, read once");
  t += 10 * 60 * 1000;
  await cache.itemsOf(dir);
  assert.equal(reads, 2, "ten minutes on, read again");
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(dir, later, later);
  await cache.itemsOf(dir);
  assert.equal(reads, 3, "the folder's time moved: read again");
});

test("resolve answers only an id the listing lists: never a path joined onto the folder", async () => {
  const { dir } = album();
  const cache = createExtraCache();
  assert.equal((await cache.resolve(dir, "Scans/page 2.jpg"))?.abs, path.join(dir, "Scans", "page 2.jpg"));
  assert.equal((await cache.resolve(dir, "cover.jpg"))?.id, "cover.jpg", "the front cover is listed (2.1.2-t7)");
  for (const bad of ["../../secret.jpg", "01 One.flac", "/etc/passwd", "Scans/../Back.jpg", "", null, ["Back.jpg"]])
    assert.equal(await cache.resolve(dir, bad), null, JSON.stringify(bad));
});

test("inside: a listed file swapped for a link out of the folder after it was listed is not inside", async () => {
  const { base, dir } = album();
  assert.equal(await inside(dir, path.join(dir, "Back.jpg")), true);
  fs.unlinkSync(path.join(dir, "Back.jpg"));
  fs.symlinkSync(path.join(base, "secret.jpg"), path.join(dir, "Back.jpg"));
  assert.equal(await inside(dir, path.join(dir, "Back.jpg")), false);
  assert.equal(await inside(dir, path.join(dir, "gone.jpg")), false);
  fs.mkdirSync(dir + "-other");
  put(dir + "-other", "x.jpg");
  assert.equal(await inside(dir, dir + "-other/x.jpg"), false, "a sibling folder sharing the name's start is outside");
});

/**
 * The routes on a stand-in app (the suites run with no npm install), the album found at dir for "Album" by "Artist"
 * only. A call answers what the route did: its status, headers, JSON, or the file it handed to sendFile and how.
 */
function served(/** @type {string} */ dir, /** @type {any} */ thumbs, /** @type {string} */ root = "/music", /** @type {any} */ cache = undefined,
  /** @type {any} */ views = undefined) {
  /** @type {Record<string, Function>} */
  const routes = {};
  const thumbsDir = fs.mkdtempSync(path.join(os.tmpdir(), "album-thumbs-"));
  mountAlbumFiles({ get: (/** @type {string} */ p, /** @type {Function} */ fn) => { routes[p] = fn; } },
    { dirOf: (t, a) => (t === "Album" && a === "Artist" ? dir : null), root, thumbsDir, ffmpeg: () => "ffmpeg", thumbs: thumbs && thumbs(thumbsDir), cache,
      viewsDir: thumbsDir + "-views", views: views && views(thumbsDir + "-views") });
  return async (/** @type {string} */ route, /** @type {Record<string, any>} */ query) => {
    /** @type {{ status: number, headers: Record<string, string>, json: any, file: string|null, opts: any }} */
    const out = { status: 200, headers: {}, json: undefined, file: null, opts: null };
    const res = {
      headersSent: false,
      set(/** @type {string} */ k, /** @type {string} */ v) { out.headers[k.toLowerCase()] = v; return res; },
      status(/** @type {number} */ s) { out.status = s; return res; },
      json(/** @type {any} */ j) { out.json = j; return res; },
      end() { return res; },
      sendFile(/** @type {string} */ f, /** @type {any} */ opts, /** @type {Function} */ cb) { out.file = f; out.opts = opts; cb(null); },
    };
    await routes[route]({ query: Object.assign({ title: "Album", artist: "Artist" }, query) }, res);
    return out;
  };
}

test("GET /api/album/files: the items without their place on disk; an album not in /music has none", async () => {
  const { dir } = album();
  const call = served(dir);
  const j = (await call("/api/album/files", {})).json;
  assert.equal(j.items.length, 11);
  assert.deepEqual(Object.keys(j.items[0]).sort(), ["bytes", "folder", "id", "kind", "name"], "no path on disk sent");
  assert.deepEqual(j.items[0], { id: "Booklet.pdf", kind: "pdf", name: "Booklet", folder: "", bytes: 10 });
  assert.deepEqual(j.items[2], { id: "Back.jpg", kind: "image", name: "Back", folder: "", bytes: 10, show: "file" }, "a picture's show");
  assert.deepEqual(j.items[5], { id: "scan.tif", kind: "image", name: "scan", folder: "", bytes: 10, show: "jpeg" });
  assert.deepEqual((await call("/api/album/files", { title: "Streaming only" })).json, { items: [] });
  assert.deepEqual((await call("/api/album/files", { title: "" })).json, { items: [] }, "no title: nothing");
});

test("GET /api/album/file: a listed file, sent with nosniff and kept privately a day; anything else a 404, never sent", async () => {
  const { dir } = album();
  const call = served(dir);
  const r = await call("/api/album/file", { id: "Scans/page 2.jpg" });
  assert.equal(r.status, 200);
  assert.equal(r.file, path.join(dir, "Scans", "page 2.jpg"));
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.equal(r.headers["cache-control"], "private, max-age=86400");
  assert.equal(r.headers["content-security-policy"], "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
    "a file opened on its own (an SVG) runs nothing and reaches nothing");
  assert.deepEqual(r.opts, { dotfiles: "allow", cacheControl: false }, "express's own Cache-Control off; a dot in /music's path allowed");
  assert.equal((await call("/api/album/file", { id: "Booklet.pdf" })).file, path.join(dir, "Booklet.pdf"));
  assert.equal((await call("/api/album/file", { id: "cover.jpg" })).file, path.join(dir, "cover.jpg"), "listed since 2.1.2-t7");
  for (const id of ["../../secret.jpg", "01 One.flac", "%2e%2e/%2e%2e/secret.jpg", "", undefined]) {
    const bad = await call("/api/album/file", { id });
    assert.equal(bad.status, 404, String(id));
    assert.equal(bad.file, null, String(id));
  }
  assert.equal((await call("/api/album/file", { id: "Back.jpg", title: "Other" })).file, null, "another album's");
});

test("GET /api/album/file: a listed file swapped for a link out of the folder is a 404", async () => {
  const { base, dir } = album();
  // The listing as it was before the swap, as one kept for ten minutes would be: only the link check stands between.
  /** @type {any} */
  let first = null;
  const call = served(dir, null, "/music", createExtraCache({ list: async (d) => (first = first || (await listExtra(d))) }));
  assert.equal((await call("/api/album/file", { id: "Back.jpg" })).status, 200, "listed");
  fs.unlinkSync(path.join(dir, "Back.jpg"));
  fs.symlinkSync(path.join(base, "secret.jpg"), path.join(dir, "Back.jpg"));
  const r = await call("/api/album/file", { id: "Back.jpg" });
  assert.equal(r.status, 404);
  assert.equal(r.file, null);
});

test("GET /api/album/file/thumb: the small picture when one is made, the picture itself when not; a booklet a 404", async () => {
  const { dir } = album();
  /** @type {string[]} */
  const asked = [];
  let made = true;
  const call = served(dir, (/** @type {string} */ thumbsDir) => ({
    of: async (/** @type {string} */ abs) => { asked.push(abs); if (!made) return null; const f = path.join(thumbsDir, "t.jpg"); fs.writeFileSync(f, "SMALL"); return f; },
  }));
  const r = await call("/api/album/file/thumb", { id: "Back.jpg" });
  assert.equal(r.status, 200);
  assert.match(String(r.file), /album-thumbs-[^/]+\/t\.jpg$/);
  assert.deepEqual(asked, [path.join(dir, "Back.jpg")]);
  made = false;
  assert.equal((await call("/api/album/file/thumb", { id: "Back.jpg" })).file, path.join(dir, "Back.jpg"));
  for (const id of ["Booklet.pdf", "../../secret.jpg"]) {
    const bad = await call("/api/album/file/thumb", { id });
    assert.equal(bad.status, 404, id);
    assert.equal(bad.file, null, id);
  }
  assert.equal(asked.length, 2, "a booklet or a path never asks for a thumbnail");
  for (const f of ["Art/still.avif", "logo.svg"]) {
    put(dir, f);
    const r2 = await call("/api/album/file/thumb", { id: f });
    assert.equal(r2.file, path.join(dir, f), f + ": the file itself, never given to ffmpeg");
  }
  for (const f of ["Phone.HEIC", "photo.heif"]) {
    put(dir, f);
    const r2 = await call("/api/album/file/thumb", { id: f });
    assert.equal(r2.status, 404, f + ": no thumbnail, and the file is no tile: only Safari shows it");
    assert.equal(r2.file, null, f);
  }
  assert.equal(asked.length, 2, "HEIC, HEIF, AVIF and SVG never ask for a thumbnail");
});

test("GET /api/album/file/thumb: a picture no browser shows as it is is a tile only once made small, however small; else a 404", async () => {
  const { dir } = album();
  put(dir, "huge.cr2", 10);
  /** @type {Array<[string, any]>} */
  const asked = [];
  let made = false;
  const call = served(dir, (/** @type {string} */ thumbsDir) => ({
    of: async (/** @type {string} */ abs, /** @type {any} */ opts) => {
      asked.push([path.basename(abs), opts]);
      if (!made) return null;
      const f = path.join(thumbsDir, "t.jpg");
      fs.writeFileSync(f, "SMALL");
      return f;
    },
  }));
  for (const id of ["scan.tif", "huge.cr2"]) {
    const r = await call("/api/album/file/thumb", { id });
    assert.equal(r.status, 404, id + ": none made, and the file itself never sent to fill a tile");
    assert.equal(r.file, null, id);
  }
  assert.equal((await call("/api/album/file/thumb", { id: "Back.jpg" })).file, path.join(dir, "Back.jpg"), "a JPEG none was made of: itself");
  assert.deepEqual(asked, [["scan.tif", { always: true }], ["huge.cr2", { always: true }], ["Back.jpg", { always: false }]]);
  made = true;
  assert.match(String((await call("/api/album/file/thumb", { id: "scan.tif" })).file), /album-thumbs-[^/]+\/t\.jpg$/);
});

test("GET /api/album/file/view: the server's JPEG of a picture, a 404 when none can be made, for a booklet, or one ffmpeg never gets", async () => {
  const { dir } = album();
  for (const f of ["Phone.heic", "logo.svg", "still.AVIF"]) put(dir, f);
  /** @type {string[]} */
  const asked = [];
  let made = true;
  const call = served(dir, null, "/music", undefined, (/** @type {string} */ viewsDir) => ({
    of: async (/** @type {string} */ abs) => {
      asked.push(abs);
      if (!made) return null;
      fs.mkdirSync(viewsDir, { recursive: true });
      const f = path.join(viewsDir, "v.jpg");
      fs.writeFileSync(f, "BIG");
      return f;
    },
  }));
  const r = await call("/api/album/file/view", { id: "scan.tif" });
  assert.equal(r.status, 200);
  assert.match(String(r.file), /-views\/v\.jpg$/);
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.deepEqual(asked, [path.join(dir, "scan.tif")]);
  assert.equal((await call("/api/album/file/view", { id: "Back.jpg" })).status, 200, "a picture the browser couldn't show after all");
  made = false;
  const none = await call("/api/album/file/view", { id: "scan.tif" });
  assert.deepEqual([none.status, none.file], [404, null], "ffmpeg couldn't: a 404, never the file");
  for (const id of ["Booklet.pdf", "Phone.heic", "logo.svg", "still.AVIF", "../../secret.jpg", "01 One.flac"]) {
    const bad = await call("/api/album/file/view", { id });
    assert.deepEqual([bad.status, bad.file], [404, null], id);
  }
  assert.equal(asked.length, 3, "a booklet, HEIC, SVG, AVIF or a path never asks for a JPEG");
});

test("GET /api/album/files: /music itself is no album's folder; a disc's walk lists the album's own folder", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "album-root-"));
  put(base, "01 loose.flac");
  put(base, "Artist/Album/back.jpg");
  assert.deepEqual((await served(base, null, base)("/api/album/files", {})).json, { items: [] }, "the walk's /music: nothing");
  assert.deepEqual((await served(path.join(base, "CD1"), null, base)("/api/album/files", {})).json, { items: [] }, "a disc at /music's top: nothing");
  const top = path.join(base, "Artist", "Album");
  put(top, "CD1/01 a.flac");
  const j = (await served(path.join(top, "CD1"), null, base)("/api/album/files", {})).json;
  assert.deepEqual(j.items.map((/** @type {any} */ x) => x.id), ["back.jpg"]);
});

test("thumbnails: a small picture is sent as it is; a big one made once, kept, and made again once it changes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-src-"));
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-keep-"));
  put(dir, "small.jpg", SMALL);
  put(dir, "big.jpg", SMALL + 1);
  let makes = 0;
  const thumbs = createThumbs({ dir: keep, ffmpeg: () => "ffmpeg", make: async (src, out) => { makes++; fs.writeFileSync(out, "t" + makes); return true; } });
  assert.equal(await thumbs.of(path.join(dir, "small.jpg")), null);
  const [a, b] = await Promise.all([thumbs.of(path.join(dir, "big.jpg")), thumbs.of(path.join(dir, "big.jpg"))]);
  assert.equal(a, b);
  assert.equal(makes, 1, "two asks at once make it once");
  assert.equal(fs.readFileSync(String(a), "utf8"), "t1");
  assert.equal(await thumbs.of(path.join(dir, "big.jpg")), a);
  assert.equal(makes, 1, "kept");
  put(dir, "big.jpg", SMALL + 2);
  const c = await thumbs.of(path.join(dir, "big.jpg"));
  assert.notEqual(c, a);
  assert.equal(makes, 2, "a changed picture gets a new thumbnail");
  assert.deepEqual(fs.readdirSync(keep).filter((n) => n.includes(".part")), [], "no half-made file left");
});

test("the viewer's JPEGs: small: -1 makes one of any picture, however small, kept as a thumbnail is", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "view-src-"));
  put(dir, "tiny.tif", 10);
  let makes = 0;
  const views = createThumbs({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "view-keep-")), ffmpeg: () => "ffmpeg", small: -1,
    make: async (src, out) => { makes++; fs.writeFileSync(out, "v"); return true; } });
  const v = await views.of(path.join(dir, "tiny.tif"));
  assert.match(String(v), /\.jpg$/);
  assert.equal(await views.of(path.join(dir, "tiny.tif")), v);
  assert.equal(makes, 1);
});

test("thumbnails: always makes one however small (a picture no browser shows), kept as any is", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-always-"));
  put(dir, "tiny.tif", 10);
  let makes = 0;
  const thumbs = createThumbs({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "thumb-keep-")), ffmpeg: () => "ffmpeg",
    make: async (src, out) => { makes++; fs.writeFileSync(out, "t"); return true; } });
  assert.equal(await thumbs.of(path.join(dir, "tiny.tif")), null, "small, not asked always: the picture itself");
  assert.equal(makes, 0);
  const t = await thumbs.of(path.join(dir, "tiny.tif"), { always: true });
  assert.match(String(t), /\.jpg$/);
  assert.equal(makes, 1);
});

test("thumbnails: ffmpeg is given the instance's own time, and one that runs past it is not kept", { skip: process.platform === "win32" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-time-"));
  put(dir, "big.tif", SMALL + 1);
  // A stand-in for ffmpeg: a second's work, then its output written (the last argument).
  const bin = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "thumb-bin-")), "slow-ffmpeg");
  fs.writeFileSync(bin, '#!/bin/sh\nsleep 1\nfor a; do out="$a"; done\nprintf J > "$out"\n', { mode: 0o755 });
  const quick = createThumbs({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "thumb-keep-")), ffmpeg: () => bin, timeoutMs: 200, small: -1 });
  assert.equal(await quick.of(path.join(dir, "big.tif")), null, "killed at 200 ms");
  const patient = createThumbs({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "thumb-keep-")), ffmpeg: () => bin, timeoutMs: 5000, small: -1 });
  assert.match(String(await patient.of(path.join(dir, "big.tif"))), /\.jpg$/, "given 5 s: made");
});

test("thumbnails: one that can't be made is the picture itself, and not tried again", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-bad-"));
  put(dir, "bad.jpg", SMALL + 1);
  let tries = 0;
  const thumbs = createThumbs({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "thumb-keep-")), ffmpeg: () => "ffmpeg",
    make: async (src, out) => { tries++; fs.writeFileSync(out, ""); return false; } });
  assert.equal(await thumbs.of(path.join(dir, "bad.jpg")), null);
  assert.equal(await thumbs.of(path.join(dir, "bad.jpg")), null);
  assert.equal(tries, 1);
});

test("thumbnails: one that only ran out of time is tried again on the next ask", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-slow-"));
  put(dir, "slow.jpg", SMALL + 1);
  /** @type {Array<boolean | null>} */
  const answers = [null, true];
  let tries = 0;
  const thumbs = createThumbs({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "thumb-keep-")), ffmpeg: () => "ffmpeg",
    make: async (src, out) => { tries++; const a = answers.shift(); if (a) fs.writeFileSync(out, "t"); return a === undefined ? false : a; } });
  assert.equal(await thumbs.of(path.join(dir, "slow.jpg")), null, "timed out: the picture itself this time");
  assert.match(String(await thumbs.of(path.join(dir, "slow.jpg"))), /\.jpg$/, "made on the next ask");
  assert.equal(tries, 2);
});

test("thumbnails: the folder is kept under its cap, the least recently used going first", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-cap-"));
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-keep-"));
  let t = 1_000_000;
  const thumbs = createThumbs({ dir: keep, ffmpeg: () => "ffmpeg", cap: 250, now: () => t,
    make: async (src, out) => { fs.writeFileSync(out, Buffer.alloc(100)); return true; } });
  /** @type {string[]} */
  const made = [];
  for (let i = 0; i < 4; i++) {
    put(dir, "p" + i + ".jpg", SMALL + 1);
    t += 61 * 1000;
    made.push(String(await thumbs.of(path.join(dir, "p" + i + ".jpg"))));
    const at = new Date(t);
    fs.utimesSync(made[i], at, at);
  }
  const left = fs.readdirSync(keep).map((n) => path.join(keep, n)).sort();
  assert.deepEqual(left, [made[2], made[3]].sort(), "the oldest two went");
});

test("ffmpeg makes a real thumbnail no bigger than 480 a side (skipped where no ffmpeg is installed)", async (t) => {
  const { ffmpegThumb } = require("../../lib/album-thumbs");
  const { spawnSync } = require("node:child_process");
  if (spawnSync("ffmpeg", ["-version"]).status !== 0) return t.skip("no ffmpeg here");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "thumb-ff-"));
  const src = path.join(dir, "src.png"), out = path.join(dir, "out.jpg");
  assert.equal(spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=red:s=1600x1200", "-frames:v", "1", src]).status, 0);
  assert.equal(await ffmpegThumb("ffmpeg", src, out), true);
  const probe = spawnSync("ffmpeg", ["-hide_banner", "-i", out]).stderr.toString();
  assert.match(probe, /480x360/);
  assert.equal(await ffmpegThumb("ffmpeg", path.join(dir, "nope.png"), path.join(dir, "x.jpg")), false);
  assert.equal(await ffmpegThumb("/no/such/ffmpeg", src, path.join(dir, "y.jpg")), false);
  assert.equal(await ffmpegThumb("ffmpeg", src, path.join(dir, "z.jpg"), 1), null, "out of time: null, not false");
  const view = path.join(dir, "view.jpg");
  assert.equal(await ffmpegThumb("ffmpeg", src, view, undefined, 3200, 3), true);
  assert.match(spawnSync("ffmpeg", ["-hide_banner", "-i", view]).stderr.toString(), /1600x1200/, "the viewer's: never made bigger");
  const tiny = path.join(dir, "tiny.png"), tinyOut = path.join(dir, "tiny.jpg");
  assert.equal(spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=200x100", "-frames:v", "1", tiny]).status, 0);
  assert.equal(await ffmpegThumb("ffmpeg", tiny, tinyOut), true);
  assert.match(spawnSync("ffmpeg", ["-hide_banner", "-i", tinyOut]).stderr.toString(), /200x100/, "a thumbnail never bigger than its picture");
  const tif = path.join(dir, "scan.tif"), tifOut = path.join(dir, "scan.jpg");
  assert.equal(spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=800x600", "-frames:v", "1", tif]).status, 0);
  assert.equal(await ffmpegThumb("ffmpeg", tif, tifOut), true, "a TIFF made a JPEG");
});
