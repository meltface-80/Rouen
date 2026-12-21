// @ts-check
"use strict";
/*
 * windows-window.js — Rouen's own window on Windows (2.1.5-t1, dev/design/windows-window.md §5), for an executable built
 * with --window (a test build, §3). lib/windows-bootstrap.js loads it from the install, as it loads lib/updater.js, so
 * only Node's own modules are used here.
 *
 *   waitFor(port, o)         whether Rouen answers within the time given, asked every half second (o.ask: the
 *                            bootstrap's own ask, which also tells whether Rouen already runs)
 *   stageProgram(app, home)  the window program to run: the install's, copied out of it (an update overlays app\)
 *   open(d)                  starts the window program (tools/windows/window), or the browser when there is no window
 *   keepConsole(home, c)     the process holding the console and its executable, for a window a second Rouen.exe opens
 *   consoleOf(home)          that process, or null
 */
const fs = require("fs");
const path = require("path");

/** How long Rouen is waited for before the window opens: a first start on a slow computer unpacks and reads a while. */
const WAIT_MS = 180000;
/** How often it is asked meanwhile. */
const EVERY_MS = 500;
/**
 * How long a second Rouen.exe waits for the window to say it is up (a line "ready" on its output, once WebView2 has
 * started), so that a window that cannot start still gets the browser: WebView2's first start on a slow computer takes
 * several seconds.
 */
const READY_MS = 60000;
/** The window program's answer when WebView2 is not on the computer or cannot start (Program.cs). */
const NO_WEBVIEW = 3;
/** Its answer to arguments it does not know. */
const BAD_ARGS = 2;

/** The window program in an install. @param {string} app */
function programOf(app) { return path.join(app, "bin", "window", "RouenWindow.exe"); }

/**
 * Beside the install, never in it (every update overlays app\): WebView2's own folder, the window's place, the
 * process holding the console, and the copies of the window program that run.
 * @param {string} home
 */
function filesOf(home) {
  return { data: path.join(home, "webview"), state: path.join(home, "window-place.txt"), pid: path.join(home, "console.pid"),
    programs: path.join(home, "window") };
}

/**
 * The window program to run: the install's bin\window copied to home\window\<version>, once per version, and run from
 * there. Windows will not overwrite a program that is running, nor a library it has loaded, so a window run from the
 * install would make every in-app update (and a newer executable's unpack) fail while it is open. The copies of other
 * versions are removed once nothing runs from them. Null when the install has no window program or the copy fails.
 * @param {string} app @param {string} home
 * @returns {string | null}
 */
function stageProgram(app, home) {
  const src = path.dirname(programOf(app));
  if (!fs.existsSync(programOf(app))) return null;
  let version = "";
  try { version = String(JSON.parse(fs.readFileSync(path.join(app, "package.json"), "utf8")).version || ""); }
  catch (e) { version = ""; /* no readable version: one folder for it, copied afresh when that changes */ }
  const root = filesOf(home).programs;
  const name = (version || "unversioned").replace(/[^A-Za-z0-9._-]/g, "_");
  const dst = path.join(root, name);
  const exe = path.join(dst, "RouenWindow.exe");
  if (!fs.existsSync(exe)) {
    const part = dst + ".part";
    try {
      fs.rmSync(part, { recursive: true, force: true });
      fs.rmSync(dst, { recursive: true, force: true });
      fs.cpSync(src, part, { recursive: true });
      fs.renameSync(part, dst);
    } catch (e) {
      return null; // not copied (the disk full, say): the browser, rather than a window that would hold every update
    }
  }
  let others = [];
  try { others = fs.readdirSync(root).filter((n) => n !== name); }
  catch (e) { others = []; /* nothing to tidy */ }
  for (const n of others) {
    try { fs.rmSync(path.join(root, n), { recursive: true, force: true }); }
    catch (e) { /* a window of that version still open: removed at a later start */ }
  }
  return exe;
}

/**
 * Whether Rouen answers within the time given, asked every half second.
 * @param {number | string} port
 * @param {{ ask: (port: number | string) => Promise<boolean>, waitMs?: number, everyMs?: number,
 *   sleep?: (ms: number) => Promise<void>, now?: () => number }} o
 */
async function waitFor(port, o) {
  const now = o.now || Date.now;
  const sleep = o.sleep || ((/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); }));
  const until = now() + (o.waitMs === undefined ? WAIT_MS : o.waitMs);
  for (;;) {
    if (await o.ask(port)) return true;
    if (now() >= until) return false;
    await sleep(o.everyMs === undefined ? EVERY_MS : o.everyMs);
  }
}

/**
 * @typedef {{ pid: number, exe: string }} Console
 *   the process holding Rouen's console and its executable: the window watches the process only while it is that
 *   executable, since Windows gives a finished process's number to the next one
 */

/** Keeps the process holding the console, for a window a second Rouen.exe opens. @param {string} home @param {Console} c */
function keepConsole(home, c) {
  try {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(filesOf(home).pid, JSON.stringify({ pid: c.pid, exe: c.exe }));
  } catch (e) {
    // Not kept: a window a second Rouen.exe opens then stays when the console closes, as a browser tab does.
  }
}

/** The process kept by keepConsole, or null. @param {string} home @returns {Console | null} */
function consoleOf(home) {
  try {
    const j = JSON.parse(fs.readFileSync(filesOf(home).pid, "utf8"));
    return j && Number.isInteger(j.pid) && j.pid > 0 && typeof j.exe === "string" && j.exe ? { pid: j.pid, exe: j.exe } : null;
  } catch (e) {
    return null; // none kept, or unreadable: the window is not tied to a console
  }
}

/**
 * Starts the window, or the browser when there is no window: the program not in the install, failing to start, or
 * ending with anything but 0 (3: WebView2 not on this computer or not starting; 2: arguments it does not know; any
 * other: no .NET Framework 4.8, a fault). Detached, so that it closes itself when the console's process ends and keeps
 * its place, rather than being killed with it; started(child) hands it to the caller, which ends it when Rouen stops.
 * Settles "window" once it runs (at once, or with readyMs given, once it says "ready" or readyMs has passed), "closed"
 * when it ends with 0, "browser" when the browser was opened instead.
 * @param {{ app: string, home: string, url: string, console?: Console | null, readyMs?: number,
 *   spawn: typeof import("child_process").spawn, log: (...a: any[]) => void, openBrowser: (url: string) => void,
 *   started?: (child: import("child_process").ChildProcess) => void,
 *   stage?: (app: string, home: string) => string | null, setTimeout?: (fn: () => void, ms: number) => any }} d
 * @returns {Promise<"window" | "closed" | "browser">}
 */
function open(d) {
  return new Promise((resolve) => {
    let settled = false;
    /** @param {"window" | "closed" | "browser"} how */
    const settle = (how) => { if (!settled) { settled = true; resolve(how); } };
    let browsed = false;
    /** @param {string} why */
    const browser = (why) => {
      if (browsed) return;
      browsed = true;
      d.log(why + ": Rouen opens in your browser instead, at " + d.url);
      d.openBrowser(d.url);
      settle("browser");
    };
    const exe = (d.stage || stageProgram)(d.app, d.home);
    if (!exe) { browser("the window program is not in this install, or could not be copied out of it (" + programOf(d.app) + ")"); return; }
    const f = filesOf(d.home);
    const args = ["--url", d.url, "--data", f.data, "--state", f.state];
    if (d.console) args.push("--pid", String(d.console.pid), "--pid-exe", d.console.exe);
    let child;
    try {
      child = d.spawn(exe, args, { detached: true, stdio: ["ignore", "pipe", "ignore"] });
    } catch (e) {
      browser("the window could not start (" + (/** @type {Error} */ (e)).message + ")");
      return;
    }
    child.on("error", (/** @type {Error} */ e) => { browser("the window could not start (" + e.message + ")"); });
    child.on("exit", (/** @type {number | null} */ code) => {
      if (code === 0 || code === null) settle("closed");
      else if (code === NO_WEBVIEW) browser("WebView2 is not on this computer, or could not start (Microsoft's WebView2 Runtime gives Rouen its window)");
      else if (code === BAD_ARGS) browser("the window program did not take what it was given");
      else browser("the window stopped (exit code " + code + "; it needs .NET Framework 4.8, part of Windows 10 1903 and later)");
    });
    if (typeof child.unref === "function") child.unref();
    if (d.started) d.started(child);
    const out = child.stdout;
    if (out) {
      out.on("data", (/** @type {Buffer} */ b) => {
        if (!/ready/.test(String(b))) return;
        settle("window");
        out.destroy();   // said once; nothing more is read
      });
      out.on("error", () => { /* the window gone: its exit says how */ });
    }
    if (d.readyMs) (d.setTimeout || setTimeout)(() => { settle("window"); }, d.readyMs);
    else settle("window");
  });
}

module.exports = { waitFor, stageProgram, open, keepConsole, consoleOf, programOf, filesOf, READY_MS, NO_WEBVIEW, BAD_ARGS };
