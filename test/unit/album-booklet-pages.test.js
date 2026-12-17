// @ts-check
"use strict";
// A booklet's pages as pictures, the server (2.1.2-t18, dev/design/album-extra.md §6.2): for a browser no pdf.js runs
// in, how many pages a booklet has and each page as a JPEG made by poppler, kept once made; the routes that give them
// only for a booklet the album's listing lists.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createBookletPages, runFile, SIDES } = require("../../lib/album-booklet-pages");
const { mountAlbumFiles } = require("../../lib/routes/album-files");
const { createExtraCache, listExtra } = require("../../lib/album-files");

/** A file of n bytes (or the text given) at root/rel. @param {string} root @param {string} rel @param {number|string} [body] */
function put(root, rel, body) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), typeof body === "string" ? body : Buffer.alloc(body || 10, 7));
}

/** An album's folder with a booklet, one in a folder inside, and a picture; a secret beside it. */
function album() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "booklet-pages-"));
  const dir = path.join(base, "Artist", "Album");
  for (const f of ["01 One.flac", "Booklet.pdf", "Scans/booklet 2.PDF", "Back.jpg"]) put(dir, f);
  put(base, "secret.pdf", "secret");
  return { base, dir };
}

/**
 * The routes on a stand-in app, the album at dir for "Album" by "Artist" only, with the pages given. A call answers
 * its status, headers, JSON, or the file handed to sendFile.
 * @param {string} dir @param {any} pages @param {string} pagesDir @param {any} [cache]
 */
function served(dir, pages, pagesDir, cache = undefined) {
  /** @type {Record<string, Function>} */
  const routes = {};
  const thumbsDir = fs.mkdtempSync(path.join(os.tmpdir(), "booklet-thumbs-"));
  mountAlbumFiles({ get: (/** @type {string} */ p, /** @type {Function} */ fn) => { routes[p] = fn; } },
    { dirOf: (t, a) => (t === "Album" && a === "Artist" ? dir : null), root: "/music", thumbsDir, ffmpeg: () => "ffmpeg", pages, pagesDir, cache });
  return async (/** @type {string} */ route, /** @type {Record<string, any>} */ query) => {
    /** @type {{ status: number, headers: Record<string, string>, json: any, file: string|null }} */
    const out = { status: 200, headers: {}, json: undefined, file: null };
    const res = {
      headersSent: false,
      set(/** @type {string} */ k, /** @type {string} */ v) { out.headers[k.toLowerCase()] = v; return res; },
      status(/** @type {number} */ s) { out.status = s; return res; },
      json(/** @type {any} */ j) { out.json = j; return res; },
      end() { return res; },
      sendFile(/** @type {string} */ f, /** @type {any} */ _opts, /** @type {Function} */ cb) { out.file = f; cb(null); },
    };
    await routes[route]({ query: Object.assign({ title: "Album", artist: "Artist" }, query) }, res);
    return out;
  };
}

/** Pages that answer as told, noting what they were asked. @param {string} pagesDir */
function fakePages(pagesDir) {
  const asked = { count: /** @type {string[]} */ ([]), page: /** @type {any[]} */ ([]) };
  const o = {
    n: 3, made: true, asked,
    count: async (/** @type {string} */ abs) => { asked.count.push(abs); return o.n; },
    page: async (/** @type {string} */ abs, /** @type {number} */ n, /** @type {number} */ side) => {
      asked.page.push([abs, n, side]);
      if (!o.made) return null;
      fs.mkdirSync(pagesDir, { recursive: true });
      const f = path.join(pagesDir, `p${n}.jpg`);
      fs.writeFileSync(f, "JPEG");
      return f;
    },
  };
  return o;
}

test("GET /api/album/file/pages: a listed booklet's page count, asked fresh; a picture, a stranger or none to give a 404", async () => {
  const { dir } = album();
  const pagesDir = fs.mkdtempSync(path.join(os.tmpdir(), "booklet-pagesdir-"));
  const pages = fakePages(pagesDir);
  const call = served(dir, pages, pagesDir);
  const r = await call("/api/album/file/pages", { id: "Booklet.pdf" });
  assert.deepEqual([r.status, r.json], [200, { pages: 3 }]);
  assert.equal(r.headers["cache-control"], "no-cache");
  assert.deepEqual(pages.asked.count, [path.join(dir, "Booklet.pdf")]);
  assert.deepEqual((await call("/api/album/file/pages", { id: "Scans/booklet 2.PDF" })).json, { pages: 3 }, "one in a folder inside");
  for (const id of ["Back.jpg", "../../secret.pdf", "01 One.flac", "Nope.pdf", undefined]) {
    const bad = await call("/api/album/file/pages", { id });
    assert.deepEqual([bad.status, bad.json], [404, undefined], String(id));
  }
  assert.equal(pages.asked.count.length, 2, "nothing but a listed booklet is given to poppler");
  assert.equal((await call("/api/album/file/pages", { id: "Booklet.pdf", title: "Other" })).status, 404, "an album not in /music");
  pages.n = 0;
  assert.deepEqual((await call("/api/album/file/pages", { id: "Booklet.pdf" })).status, 404, "poppler couldn't say (none on Lite): a 404");
});

test("GET /api/album/file/page: page n at the side asked, sent as the files are; a page it hasn't, or a bad ask, a 404", async () => {
  const { dir } = album();
  const pagesDir = fs.mkdtempSync(path.join(os.tmpdir(), "booklet-pagesdir-"));
  const pages = fakePages(pagesDir);
  const call = served(dir, pages, pagesDir);
  const abs = path.join(dir, "Booklet.pdf");
  const r = await call("/api/album/file/page", { id: "Booklet.pdf", n: "2", side: "1600" });
  assert.equal(r.status, 200);
  assert.equal(r.file, path.join(pagesDir, "p2.jpg"));
  assert.equal(r.headers["x-content-type-options"], "nosniff");
  assert.equal(r.headers["cache-control"], "private, max-age=86400");
  assert.match(r.headers["content-security-policy"], /^sandbox; default-src 'none'/);
  assert.deepEqual(pages.asked.page, [[abs, 2, 1600]]);
  assert.equal((await call("/api/album/file/page", { id: "Booklet.pdf", n: "3", side: "99999" })).status, 200, "its last page, any side");
  for (const q of [{ n: "4", side: "1024" }, { n: "0", side: "1024" }, { n: "-1", side: "1024" }, { n: "1.5", side: "1024" }, { n: "x", side: "1024" },
    { n: "1", side: "0" }, { n: "1", side: "100000" }, { n: "1", side: "big" }, { n: "1" }, { side: "1024" }, { n: "01", side: "1024" }]) {
    const bad = await call("/api/album/file/page", Object.assign({ id: "Booklet.pdf" }, q));
    assert.deepEqual([bad.status, bad.file], [404, null], JSON.stringify(q));
  }
  for (const id of ["Back.jpg", "../../secret.pdf", "Nope.pdf"]) {
    const bad = await call("/api/album/file/page", { id, n: "1", side: "1024" });
    assert.deepEqual([bad.status, bad.file], [404, null], id);
  }
  assert.equal(pages.asked.page.length, 2, "nothing past its pages, nor a bad ask, nor anything else, is given to poppler");
  pages.made = false;
  const none = await call("/api/album/file/page", { id: "Booklet.pdf", n: "1", side: "1024" });
  assert.deepEqual([none.status, none.file], [404, null], "poppler couldn't: a 404");
});

test("a listed booklet swapped for a link out of the folder: neither its count nor a page, poppler never asked", async () => {
  const { base, dir } = album();
  const pagesDir = fs.mkdtempSync(path.join(os.tmpdir(), "booklet-pagesdir-"));
  const pages = fakePages(pagesDir);
  // The listing as it was before the swap, as one kept for ten minutes would be: only the link check stands between.
  /** @type {any} */
  let first = null;
  const call = served(dir, pages, pagesDir, createExtraCache({ list: async (d) => (first = first || (await listExtra(d))) }));
  assert.equal((await call("/api/album/file/pages", { id: "Booklet.pdf" })).status, 200, "listed");
  fs.unlinkSync(path.join(dir, "Booklet.pdf"));
  fs.symlinkSync(path.join(base, "secret.pdf"), path.join(dir, "Booklet.pdf"));
  assert.equal((await call("/api/album/file/pages", { id: "Booklet.pdf" })).status, 404);
  const r = await call("/api/album/file/page", { id: "Booklet.pdf", n: "1", side: "1024" });
  assert.deepEqual([r.status, r.file], [404, null]);
  assert.deepEqual([pages.asked.count.length, pages.asked.page.length], [1, 0]);
});

/**
 * poppler as a test asks: pdfinfo prints `info` (or fails), pdftoppm writes its JPEG (or fails, or runs out of time).
 * Every run is noted.
 */
function fakeRun() {
  const o = {
    runs: /** @type {Array<[string, string[]]>} */ ([]),
    info: "Producer: x\nPages:           12\nEncrypted:      no\n",
    page: /** @type {boolean | null} */ (true),
    run: async (/** @type {string} */ bin, /** @type {string[]} */ args, /** @type {number} */ _ms) => {
      o.runs.push([bin, args]);
      if (bin === "pdfinfo") return o.info === "" ? { ok: false, out: "" } : { ok: true, out: o.info };
      if (o.page) fs.writeFileSync(args[args.length - 1] + ".jpg", "JPEG");
      return { ok: o.page, out: "" };
    },
  };
  return o;
}

test("count: pdfinfo's Pages, asked once per booklet as it is; again once it changes, or when poppler couldn't say", async () => {
  const { dir } = album();
  const abs = path.join(dir, "Booklet.pdf");
  const f = fakeRun();
  const pages = createBookletPages({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "booklet-kept-")), run: f.run });
  assert.equal(await pages.count(abs), 12);
  assert.equal(await pages.count(abs), 12);
  assert.deepEqual(f.runs, [["pdfinfo", [abs]]], "asked once");
  fs.writeFileSync(abs, "a new booklet, longer");
  f.info = "Pages: 30\n";
  assert.equal(await pages.count(abs), 30, "the file changed: asked again");
  f.info = "";
  const other = path.join(dir, "Scans/booklet 2.PDF");
  assert.equal(await pages.count(other), 0, "pdfinfo failed (none here, or a file it can't read)");
  f.info = "Title: Pages: 9\nNo count here\n";
  assert.equal(await pages.count(other), 0, "asked again; no Pages line of its own: none");
  f.info = "Pages: 4\n";
  assert.equal(await pages.count(other), 4, "asked again, and now it can say");
  assert.equal(await pages.count(path.join(dir, "gone.pdf")), 0, "a file gone: none, poppler never asked");
  assert.equal(f.runs.length, 5);
});

test("count: the booklets known are at most 500, the first known going first", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booklet-many-"));
  const f = fakeRun();
  const pages = createBookletPages({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "booklet-kept-")), run: f.run });
  const file = (/** @type {number} */ i) => path.join(dir, `b${i}.pdf`);
  for (let i = 0; i <= 500; i++) { fs.writeFileSync(file(i), "x"); await pages.count(file(i)); }
  await pages.count(file(500));
  await pages.count(file(1));
  assert.equal(f.runs.length, 501, "every one asked once, and the 500 most recent kept");
  await pages.count(file(0));
  assert.equal(f.runs.length, 502, "the first, past 500, asked again");
});

test("page: pdftoppm's JPEG of that page at a side rounded up to SIDES, made once and kept; each page and side its own", async () => {
  const { dir } = album();
  const abs = path.join(dir, "Booklet.pdf");
  const kept = fs.mkdtempSync(path.join(os.tmpdir(), "booklet-kept-"));
  const f = fakeRun();
  const pages = createBookletPages({ dir: kept, run: f.run });
  assert.deepEqual(SIDES, [1024, 1600, 2400, 3200, 4096]);
  const p = await pages.page(abs, 3, 1100);
  assert.ok(p && path.dirname(p) === kept && fs.readFileSync(p, "utf8") === "JPEG", String(p));
  assert.equal(f.runs.length, 1);
  const [bin, args] = f.runs[0];
  assert.equal(bin, "pdftoppm");
  assert.deepEqual(args.slice(0, -1), ["-f", "3", "-l", "3", "-scale-to", "1600", "-jpeg", "-jpegopt", "quality=85", "-singlefile", abs]);
  assert.match(args[args.length - 1], /\.part$/, "written beside the kept one, and renamed once whole");
  assert.equal(await pages.page(abs, 3, 1600), p, "the same page at a side that rounds the same: kept");
  assert.equal(f.runs.length, 1);
  const sides = [];
  for (const [n, side] of [[3, 500], [4, 1100], [3, 4000], [3, 9000]]) {
    const q = await pages.page(abs, n, side);
    assert.ok(q && q !== p, `${n} at ${side}: a picture of its own`);
    sides.push(f.runs[f.runs.length - 1][1][5]);
  }
  assert.deepEqual(sides, ["1024", "1600", "4096", "4096"], "rounded up, to the biggest at most");
  assert.equal(await pages.page(abs, 3, 9000), await pages.page(abs, 3, 4096), "past the biggest: the biggest's");
});

test("page: one poppler can't make is null and not tried again; one that ran out of time is tried again", async () => {
  const { dir } = album();
  const abs = path.join(dir, "Booklet.pdf");
  const f = fakeRun();
  const pages = createBookletPages({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "booklet-kept-")), run: f.run });
  f.page = false;
  assert.equal(await pages.page(abs, 1, 1024), null);
  assert.equal(await pages.page(abs, 1, 1024), null);
  assert.equal(f.runs.length, 1, "couldn't: not tried again");
  f.page = null;
  assert.equal(await pages.page(abs, 2, 1024), null);
  f.page = true;
  assert.ok(await pages.page(abs, 2, 1024), "ran out of time: tried again, and made");
  assert.equal(f.runs.length, 3);
  const quiet = createBookletPages({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "booklet-kept-")), run: async (bin, args) => {
    f.runs.push([bin, args]);
    return { ok: true, out: "" };
  } });
  assert.equal(await quiet.page(abs, 1, 1024), null, "ended well, wrote nothing: none");
  assert.equal(await quiet.page(abs, 1, 1024), null);
  assert.equal(f.runs.length, 4, "and not tried again");
});

test("runFile: what a program printed when it ended well; false when it failed or isn't there; null past its time", { skip: process.platform === "win32" }, async () => {
  assert.deepEqual(await runFile("sh", ["-c", "echo Pages: 7"], 5000), { ok: true, out: "Pages: 7\n" });
  assert.deepEqual(await runFile("sh", ["-c", "echo half; exit 3"], 5000), { ok: false, out: "half\n" });
  assert.deepEqual(await runFile("no-such-poppler-here", [], 5000), { ok: false, out: "" });
  assert.equal((await runFile("sleep", ["5"], 100)).ok, null);
});

/** A PDF of pages w×h points, each filled with its colour. @param {Array<[number, number, string]>} pages */
function makePdf(pages) {
  /** @type {string[]} */
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, k) => `${3 + k * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`];
  pages.forEach(([w, h, rgb], k) => {
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${4 + k * 2} 0 R /Resources << >> >>`);
    const d = `${rgb} rg 0 0 ${w} ${h} re f`;
    objs.push(`<< /Length ${d.length} >>\nstream\n${d}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  return out + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
}

/** A JPEG's width and height, from its frame header. @param {Buffer} b */
function jpegSize(b) {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1], len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + len;
  }
  return null;
}

const poppler = ["pdfinfo", "pdftoppm"].every((b) => spawnSync(b, ["-v"]).error === undefined);

test("with poppler itself: the pages counted, and a page made a JPEG its long side the side, its shape kept", { skip: !poppler && "no poppler here" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booklet-real-"));
  const abs = path.join(dir, "Booklet.pdf");
  fs.writeFileSync(abs, makePdf([[200, 300, "1 0 0"], [300, 200, "0 0 1"], [200, 300, "0 1 0"]]));
  const pages = createBookletPages({ dir: path.join(dir, "kept") });
  assert.equal(await pages.count(abs), 3);
  const p2 = await pages.page(abs, 2, 1000);
  assert.ok(p2);
  assert.deepEqual(jpegSize(fs.readFileSync(p2)), [1024, 683], "on its side: 1024 wide");
  const p1 = await pages.page(abs, 1, 1000);
  assert.ok(p1);
  assert.deepEqual(jpegSize(fs.readFileSync(p1)), [683, 1024], "upright: 1024 tall");
  assert.deepEqual(fs.readdirSync(path.join(dir, "kept")).filter((n) => /part/.test(n)), [], "nothing half made left");
  put(dir, "junk.pdf", "not a PDF at all");
  assert.equal(await pages.count(path.join(dir, "junk.pdf")), 0);
  assert.equal(await pages.page(path.join(dir, "junk.pdf"), 1, 1024), null);
});
