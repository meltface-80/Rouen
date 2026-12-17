// @ts-check
"use strict";
/*
 * album-thumbs.js — an album's Extra artwork made small for its tiles (2.1.2-t4, dev/design/album-extra.md §3): a JPEG
 * at most SIDE pixels on its long side, made once by ffmpeg and kept in the data folder, so a 20 MB scan is not sent
 * to a phone to fill a tile. The viewer's JPEG of a picture no browser shows (2.1.2-t7, §3) is made by the same, at
 * `side` 3200 and `small` -1, kept in a folder of its own. Neither is ever made bigger than the picture.
 *
 * A picture already small (SMALL) is sent as it is, unless asked for always (one no browser shows as it is, §3.1), and
 * so is one ffmpeg can't read: of() answers null and the route sends the file, or none (§3). One ffmpeg couldn't read is not tried again while the server runs (FAILED_MAX of them kept); one
 * that only ran out of time (a slow disk, a busy box) is tried again on the next ask. A thumbnail is named by the picture's path, size and time, so a changed picture gets a new one; the
 * folder is kept under CAP, the least recently used going first. At most RUNNING ffmpegs at once, each given TIMEOUT_MS
 * (or the instance's own: the viewer's JPEG of a big scan takes longer). A booklet's pages (lib/album-booklet-pages.js,
 * 2.1.2-t18) are kept by the same, each asked with its own tag (its page and side) and its own make (poppler's).
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");

const SIDE = 480;
const SMALL = 256 * 1024;
const CAP = 200 * 1024 * 1024;
const RUNNING = 2;
const TIMEOUT_MS = 20000;
const PRUNE_EVERY_MS = 60 * 1000;
const FAILED_MAX = 2000;

/** Whether a file is there and not empty. @param {string} f */
function has(f) {
  try { return fs.statSync(f).size > 0; } catch (e) { return false; /* not there: no */ }
}

/** @param {string} f */
function drop(f) {
  try { fs.unlinkSync(f); } catch (e) { /* already gone: nothing to drop */ }
}

/**
 * ffmpeg's thumbnail of src, written to out (a .jpg) at most side pixels on its long side and never bigger than src:
 * true once written; false when ffmpeg couldn't make it; null when it ran out of time, worth another try later.
 * @param {string} bin @param {string} src @param {string} out @param {number} [timeoutMs] @param {number} [side]
 * @param {number} [q]  the JPEG's quality, ffmpeg's 2 (best) to 31
 * @returns {Promise<boolean | null>}
 */
function ffmpegThumb(bin, src, out, timeoutMs, side, q) {
  const s = side || SIDE;
  return new Promise((resolve) => {
    /** @type {import("child_process").ChildProcess} */
    let child;
    try {
      child = spawn(bin, ["-hide_banner", "-loglevel", "error", "-nostdin", "-i", src, "-frames:v", "1",
        "-vf", "scale='min(" + s + ",iw)':'min(" + s + ",ih)':force_original_aspect_ratio=decrease", "-q:v", String(q || 4), "-update", "1", "-y", out],
      { stdio: "ignore" });
    } catch (e) {
      resolve(false);   // no ffmpeg to start: the file itself is sent
      return;
    }
    let late = false;
    const timer = setTimeout(() => { late = true; child.kill("SIGKILL"); }, timeoutMs || TIMEOUT_MS);
    child.on("error", () => { clearTimeout(timer); resolve(false); });
    child.on("close", (code) => { clearTimeout(timer); resolve(late ? null : code === 0 && has(out)); });
  });
}

/**
 * @param {{ dir: string, ffmpeg: () => string, make?: (src: string, out: string) => Promise<boolean | null>, cap?: number,
 *           now?: () => number, side?: number, small?: number, q?: number, timeoutMs?: number }} d
 *   dir: where thumbnails are kept; make: for tests, in place of ffmpeg (true made, false can't be, null not yet); side:
 *   the long side (SIDE); small: a picture this size or under is sent as it is (SMALL; -1, never); q: ffmpeg's quality;
 *   timeoutMs: how long ffmpeg is given (TIMEOUT_MS)
 */
function createThumbs(d) {
  const make = d.make || ((/** @type {string} */ src, /** @type {string} */ out) => ffmpegThumb(d.ffmpeg(), src, out, d.timeoutMs, d.side, d.q));
  const small = d.small === undefined ? SMALL : d.small;
  const cap = d.cap || CAP;
  const now = d.now || Date.now;
  /** @type {Map<string, Promise<string | null>>} */
  const busy = new Map();
  /** Pictures ffmpeg couldn't make small, by thumbnail name: not tried again while the server runs. */
  const failed = new Set();
  /** @type {Array<() => void>} */
  const waiting = [];
  let running = 0, prunedAt = 0;

  const slot = () => new Promise((/** @type {(v?: any) => void} */ go) => { if (running < RUNNING) { running++; go(); } else waiting.push(go); });
  const free = () => { const next = waiting.shift(); if (next) next(); else running--; };

  /** The oldest thumbnails dropped until the folder is under the cap (once a minute at most). */
  function prune() {
    if (now() - prunedAt < PRUNE_EVERY_MS) return;
    prunedAt = now();
    /** @type {{ f: string, size: number, at: number }[]} */
    const all = [];
    let names = [];
    try { names = fs.readdirSync(d.dir); } catch (e) { return; /* no folder yet: nothing kept */ }
    for (const n of names) {
      try { const st = fs.statSync(path.join(d.dir, n)); all.push({ f: path.join(d.dir, n), size: st.size, at: st.mtimeMs }); }
      catch (e) { /* gone while listed: nothing to count */ }
    }
    let total = all.reduce((t, x) => t + x.size, 0);
    for (const x of all.sort((a, b) => a.at - b.at)) {
      if (total <= cap) break;
      drop(x.f);
      total -= x.size;
    }
  }

  /**
   * The thumbnail of the picture at abs, made if need be; null when the picture itself is to be sent (small already,
   * or one that couldn't be made small).
   * @param {string} abs
   * @param {{ always?: boolean, tag?: string, make?: (src: string, out: string) => Promise<boolean | null> }} [opts]
   *   always: made however small (a picture no browser shows); tag: which of the file's pictures (a booklet's page and
   *   side), part of its name; make: this one's own, in place of the instance's
   * @returns {Promise<string | null>}
   */
  async function of(abs, opts) {
    /** @type {fs.Stats} */
    let st;
    try { st = fs.statSync(abs); } catch (e) { return null; /* gone: the route's send answers 404 */ }
    if (st.size <= small && !(opts && opts.always)) return null;
    const tag = opts && opts.tag ? "\0" + opts.tag : "";
    const name = crypto.createHash("sha1").update(abs + "\0" + st.size + "\0" + st.mtimeMs + tag).digest("hex");
    const out = path.join(d.dir, name + ".jpg");
    if (has(out)) {
      try { const t = new Date(now()); fs.utimesSync(out, t, t); } catch (e) { /* kept as it was: pruned a little sooner */ }
      return out;
    }
    if (failed.has(name)) return null;
    const already = busy.get(name);
    if (already) return already;
    const job = (async () => {
      await slot();
      const part = path.join(d.dir, name + ".part.jpg");
      try {
        fs.mkdirSync(d.dir, { recursive: true });
        const made = await ((opts && opts.make) || make)(abs, part);
        if (!made) {
          if (made === false) { if (failed.size >= FAILED_MAX) failed.clear(); failed.add(name); }
          drop(part);
          return null;
        }
        fs.renameSync(part, out);
        prune();
        return out;
      } catch (e) {
        drop(part);   // the data folder can't be written: the picture itself is sent, every time
        return null;
      } finally {
        free();
        busy.delete(name);
      }
    })();
    busy.set(name, job);
    return job;
  }

  return { of, prune };
}

module.exports = { createThumbs, ffmpegThumb, SIDE, SMALL };
