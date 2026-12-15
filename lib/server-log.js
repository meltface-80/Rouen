// @ts-check
"use strict";
/*
 * server-log.js — Rouen's own log files, written and read back.
 *
 * Written (moved out of index.js unchanged in 2.1.1-t10): every console.log/warn/error line gets an ISO-8601 UTC prefix
 * (it correlates with Roon Server's own logs) and is ALSO appended to data/logs/MusicD-Remote_log.txt on the data volume,
 * so it outlives the container and can be sent with a bug report, like Roon's own RoonServer_log.txt. At ~8 MB the
 * current file rotates to MusicD-Remote_log.01.txt (newest) … up to .10.txt (oldest, then dropped): Roon's scheme, capped
 * at 10 files (~88 MB worst case) instead of Roon's 20. stdout is untouched: `docker logs` shows the same lines. If the
 * data volume is unavailable the file side turns itself off; stdout always works.
 *
 * Written as well since 2.1.1-t10, so the files hold what `docker logs` holds: the launcher's own lines (it writes only
 * while index.js is not running, so the file has one writer at a time), and a crash's trace (uncaughtExceptionMonitor,
 * which changes nothing about the crash itself). Until then both reached `docker logs` alone, and a container replaced
 * took them with it.
 *
 * Read (2.1.1-t10; the owner, 2026-12-15: "Make it so the logs in the app capture the docker container logs as well"):
 * the last hours of the files, newest first across the rotation, at most MAX_READ of them, for the app's Save log
 * (GET /api/debug/server-log, dev/design/android-app.md §4.13).
 */
const path = require("path");
const util = require("util");
const nodeFs = require("fs");

const NAME = "MusicD-Remote_log";
/** The size at which the current file rotates. */
const MAX_BYTES = 8 * 1024 * 1024;
/** The numbered files kept. */
const MAX_FILES = 10;
/** The most of the log one read answers: the newest lines kept. A day of the owner's log, with debug on, is under it. */
const MAX_READ = 3 * 1024 * 1024;
/** The hours a read goes back, unless asked for fewer or more (at most a week). */
const HOURS = 24;
const MAX_HOURS = 168;

/** A line's own time, where it starts with one; a line without is the one before it continued (a trace, an object). */
const STAMP = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) /;

/** @param {string} dir */
const fileOf = (dir) => path.join(dir, NAME + ".txt");
/** @param {string} dir @param {number} i */
const numberedOf = (dir, i) => path.join(dir, NAME + "." + String(i).padStart(2, "0") + ".txt");

/**
 * The writer: the current file appended to, rotated at maxBytes, turned off for good when the volume fails.
 * @param {{ dir: string, maxBytes?: number, maxFiles?: number, fs?: typeof nodeFs }} o
 */
function createServerLog(o) {
  const fs = o.fs || nodeFs;
  const dir = o.dir;
  const file = fileOf(dir);
  const maxBytes = o.maxBytes ?? MAX_BYTES;
  const maxFiles = o.maxFiles ?? MAX_FILES;
  /** @type {import("fs").WriteStream | null} */
  let stream = null;
  let bytes = 0;
  let dead = false;   // volume unavailable — stdout-only from then on

  function open() {
    fs.mkdirSync(dir, { recursive: true });
    bytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
    stream = fs.createWriteStream(file, { flags: "a" });
    stream.on("error", () => { dead = true; stream = null; });
  }
  function rotate() {
    if (stream) { stream.end(); stream = null; }
    if (fs.existsSync(numberedOf(dir, maxFiles))) fs.unlinkSync(numberedOf(dir, maxFiles));
    for (let i = maxFiles - 1; i >= 1; i--) {
      if (fs.existsSync(numberedOf(dir, i))) fs.renameSync(numberedOf(dir, i), numberedOf(dir, i + 1));
    }
    if (fs.existsSync(file)) fs.renameSync(file, numberedOf(dir, 1));
    open();
  }
  /** @param {string} line one line, its newline included */
  function write(line) {
    if (dead) return;
    try {
      if (!stream) open();
      if (bytes >= maxBytes) rotate();
      if (!stream) return;
      bytes += Buffer.byteLength(line);
      stream.write(line);
    } catch (e) { dead = true; stream = null; }   // volume gone — stdout keeps working
  }

  return { file, maxFiles, write, dead: () => dead };
}

/**
 * console.log/warn/error stamped with the time, to stdout as before and to the file through `write`. Run once, before
 * anything logs.
 * @param {{ log: Function, warn: Function, error: Function }} con @param {(line: string) => void} write
 * @param {() => Date} [now]
 */
function stampConsole(con, write, now) {
  const at = now || (() => new Date());
  for (const level of /** @type {const} */ (["log", "warn", "error"])) {
    const orig = con[level].bind(con);
    con[level] = (/** @type {any[]} */ ...args) => {
      const ts = at().toISOString();
      orig(ts, ...args);
      write(ts + " " + util.format(...args) + "\n");
    };
  }
}

/**
 * One line appended to the current file at once, for a writer that isn't index.js's: the launcher, and a crash's trace.
 * Never throws: stdout has the line whatever happens here.
 * @param {string} dir @param {string} line without its newline @param {{ fs?: typeof nodeFs, now?: () => Date }} [o]
 */
function appendLine(dir, line, o) {
  const fs = (o && o.fs) || nodeFs;
  const at = (o && o.now) || (() => new Date());
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(fileOf(dir), at().toISOString() + " " + line + "\n");
  } catch (e) { /* the volume unavailable: the line is on stdout already, which `docker logs` keeps */ }
}

/**
 * A crash's trace into the file as well as onto stderr: uncaughtExceptionMonitor runs before Node prints it and exits,
 * and changes nothing about either. Written at once, synchronously: the process is going.
 * @param {{ on: (event: "uncaughtExceptionMonitor", fn: (err: any, origin: string) => void) => any }} proc
 * @param {string} dir @param {{ fs?: typeof nodeFs, now?: () => Date, dead?: () => boolean }} [o]
 */
function keepCrashes(proc, dir, o) {
  proc.on("uncaughtExceptionMonitor", (err, origin) => {
    if (o && o.dead && o.dead()) return;
    const said = err && err.stack ? String(err.stack) : String(err);
    appendLine(dir, "[crash] " + origin + ": " + said, o);
  });
}

/**
 * The log's last `hours`, oldest first, from the newest file back through the numbered ones: whole lines, a line's
 * continuation (a trace) kept with it, at most `maxRead` bytes (the newest kept, `cut` when older ones went).
 * @param {{ dir: string, hours?: number, maxRead?: number, maxFiles?: number, now?: () => number, fs?: typeof nodeFs }} o
 * @returns {Promise<{ lines: string[], cut: boolean }>}
 */
async function readRecent(o) {
  const fs = o.fs || nodeFs;
  const since = (o.now ? o.now() : Date.now()) - (o.hours ?? HOURS) * 3600 * 1000;
  const maxRead = o.maxRead ?? MAX_READ;
  const maxFiles = o.maxFiles ?? MAX_FILES;
  const files = [fileOf(o.dir)];
  for (let i = 1; i <= maxFiles; i++) files.push(numberedOf(o.dir, i));
  /** @type {string[][]} newest first, each an entry: its stamped line, then its continuation */
  const entries = [];
  let bytes = 0;
  /** Lines at the top of a newer file with no stamped line before them there: the end of an entry in the older file. */
  /** @type {string[]} */
  let carry = [];
  for (const f of files) {
    /** @type {string} */
    let text;
    try { text = await fs.promises.readFile(f, "utf8"); }
    catch (e) {
      if (e && /** @type {any} */ (e).code === "ENOENT") continue;
      throw e;
    }
    const lines = text.split("\n");
    if (lines.length && lines[lines.length - 1] === "") lines.pop();
    /** @type {string[]} */
    let tail = carry;
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = STAMP.exec(lines[i]);
      if (!m) { tail = [lines[i], ...tail]; continue; }
      const entry = [lines[i], ...tail];
      tail = [];
      if (Date.parse(m[1]) < since) return { lines: entries.reverse().flat(), cut: false };
      const size = entry.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0);
      if (bytes + size > maxRead) return { lines: entries.reverse().flat(), cut: true };
      bytes += size;
      entries.push(entry);
    }
    carry = tail;
  }
  return { lines: entries.reverse().flat(), cut: false };
}

/**
 * GET /api/debug/server-log?hours=: the log's last hours (HOURS unless asked, at most MAX_HOURS) as text, a line saying
 * what it holds first. The app's Save log hides what is personal in it, a line at a time (LogRedact.line).
 * @param {{ get: Function }} app
 * @param {{ read: (hours: number) => Promise<{ lines: string[], cut: boolean }>, maxRead?: number }} d
 */
function mountServerLog(app, d) {
  const mb = Math.round((d.maxRead ?? MAX_READ) / (1024 * 1024));
  app.get("/api/debug/server-log", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const asked = Number(req.query.hours);
    const hours = Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_HOURS) : HOURS;
    try {
      const r = await d.read(hours);
      const head = r.lines.length
        ? `Rouen's own log, the lines docker logs shows: the last ${hours} h` + (r.cut ? `, its newest ${mb} MB` : "") +
          ` (${r.lines.length} lines).`
        : `Nothing in Rouen's own log in the last ${hours} h.`;
      res.type("text/plain; charset=utf-8").send([head, ...r.lines].join("\n") + "\n");
    } catch (e) {
      res.status(500).type("text/plain; charset=utf-8").send("Rouen's own log couldn't be read: " +
        String((e && /** @type {any} */ (e).message) || e) + "\n");
    }
  });
}

module.exports = { createServerLog, stampConsole, appendLine, keepCrashes, readRecent, mountServerLog, fileOf, numberedOf,
  MAX_BYTES, MAX_FILES, MAX_READ, HOURS, MAX_HOURS };
