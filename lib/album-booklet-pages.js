// @ts-check
"use strict";
/*
 * album-booklet-pages.js — a booklet's pages as pictures (2.1.2-t18, dev/design/album-extra.md §6.2), for a browser no
 * pdf.js runs in (Safari before 16.4) or a booklet none could open: how many pages the PDF has (poppler's pdfinfo), and
 * page n as a JPEG with its long side one of SIDES (poppler's pdftoppm), made once and kept as the pictures' views are
 * (lib/album-thumbs.js: named by the file, its size and time, the page and the side; the folder under its cap; at most
 * two made at once). No poppler (Rouen Lite, a server run outside its image): no pages, and the viewer says the booklet
 * couldn't be opened.
 *
 *   createBookletPages({ dir, run? })
 *     .count(abs)            → its pages; 0 when poppler can't say (none here, a file it can't read)
 *     .page(abs, n, side)    → page n's JPEG at the side asked rounded up to one of SIDES; null when it can't be made
 */

const fs = require("fs");
const { spawn } = require("child_process");
const { createThumbs } = require("./album-thumbs");

/** The sides a page is made at (public/album-booklet.js SIDES): one asked is rounded up to one, to the biggest at most. */
const SIDES = [1024, 1600, 2400, 3200, 4096];
/** How long pdfinfo and pdftoppm are given (ms): a 300-page booklet's page on a small box takes a while. */
const COUNT_MS = 20000, PAGE_MS = 60000;
/** Booklets whose pages are known, at most. */
const COUNTS_MAX = 500;

/**
 * A program run to its end: ok true with what it printed when it ended well; false when it failed or couldn't start;
 * null when it ran out of time (worth another try later).
 * @param {string} bin @param {string[]} args @param {number} ms
 * @returns {Promise<{ ok: boolean | null, out: string }>}
 */
function runFile(bin, args, ms) {
  return new Promise((resolve) => {
    /** @type {import("child_process").ChildProcessByStdio<null, import("stream").Readable, null>} */
    let child;
    try {
      child = spawn(bin, args, { stdio: ["ignore", "pipe", "ignore"] });
    } catch (e) {
      resolve({ ok: false, out: "" });   // nothing to start: no pages
      return;
    }
    let out = "", late = false;
    const timer = setTimeout(() => { late = true; child.kill("SIGKILL"); }, ms);
    child.stdout.on("data", (/** @type {Buffer} */ c) => { if (out.length < 65536) out += c.toString("utf8"); });
    child.on("error", () => { clearTimeout(timer); resolve({ ok: false, out: "" }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ ok: late ? null : code === 0, out }); });
  });
}

/** Whether a file is there and not empty. @param {string} f */
function has(f) {
  try { return fs.statSync(f).size > 0; } catch (e) { return false; /* not there: not made */ }
}

/**
 * @param {{ dir: string, run?: typeof runFile, cap?: number }} d
 *   dir: where the pages are kept (album-pages in the data folder); run: for tests, in place of poppler's programs
 */
function createBookletPages(d) {
  const run = d.run || runFile;
  const pictures = createThumbs({ dir: d.dir, ffmpeg: () => "", small: -1, cap: d.cap });
  /** Each booklet's pages, by its path, size and time; one poppler couldn't read is asked again next time. @type {Map<string, Promise<number>>} */
  const counts = new Map();

  /** @param {string} abs @returns {Promise<number>} */
  async function count(abs) {
    /** @type {fs.Stats} */
    let st;
    try { st = await fs.promises.stat(abs); } catch (e) { return 0; /* gone: the route answers 404 */ }
    const key = abs + "\0" + st.size + "\0" + st.mtimeMs;
    let p = counts.get(key);
    if (!p) {
      p = run("pdfinfo", [abs], COUNT_MS).then((r) => {
        const m = /^Pages:\s+(\d+)\s*$/m.exec(r.out);   // nothing printed when it failed
        return m ? Number(m[1]) : 0;
      });
      counts.set(key, p);
      const asked = p;
      void asked.then((n) => { if (!n && counts.get(key) === asked) counts.delete(key); });
      if (counts.size > COUNTS_MAX) counts.delete(/** @type {string} */ (counts.keys().next().value));
    }
    return p;
  }

  /** @param {string} abs @param {number} n @param {number} side @returns {Promise<string | null>} */
  function page(abs, n, side) {
    const s = SIDES.find((x) => x >= side) || SIDES[SIDES.length - 1];
    return pictures.of(abs, {
      tag: `${n}@${s}`,
      make: async (src, out) => {
        const r = await run("pdftoppm", ["-f", String(n), "-l", String(n), "-scale-to", String(s), "-jpeg", "-jpegopt", "quality=85",
          "-singlefile", src, out.replace(/\.jpg$/, "")], PAGE_MS);
        return r.ok && has(out);   // null, out of time, stays null: tried again
      },
    });
  }

  return { count, page };
}

module.exports = { createBookletPages, runFile, SIDES };
