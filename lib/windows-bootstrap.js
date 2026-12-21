// @ts-check
"use strict";
/*
 * windows-bootstrap.js — the script inside Rouen.exe (v1.9.67-t7).
 *
 * The Windows build is a Node single-executable application: node.exe with
 * this file, the build's payload (the app and its node_modules built for
 * Windows, as a tar.gz; lib/windows-release.js) and its version inside,
 * made by tools/windows/build.js. Run, it
 *
 *   1. unpacks the payload into %LOCALAPPDATA%\Rouen\app the first time, and
 *      again when the executable holds a newer version than the install —
 *      never an older one, so an in-app update stays — with data/ and
 *      config.json (the pairing, the account, the history) left as they are;
 *   2. runs launcher.js from there in a second Rouen.exe, which supervises
 *      index.js in a third, as `npm start` does on Linux. The one-tap update
 *      then downloads the release's Windows payload, stages it, and the
 *      launcher applies it between two runs (lib/updater.js,
 *      lib/relaunch.js): a Windows install is offered every release the
 *      moment every other install is, and installs it the same way;
 *   3. keeps the console open when Rouen stops with an error, so the reason
 *      can be read before the window goes;
 *   4. built with --window (a test build, 2.1.5-t1, dev/design/windows-window.md),
 *      opens Rouen in its own window once it answers, through
 *      lib/windows-window.js loaded from the install; started while Rouen
 *      runs, it only opens the window.
 *
 * A single executable always runs the script inside it, whatever the command
 * line says, so a copy started with RRA_ENTRY set runs that file instead
 * (launcher.js, then index.js): one executable, three programs. The
 * launcher could run in this process; it runs in its own so that nothing
 * the install's code does — an exception, a process.exit — takes this
 * process, which holds the console, with it.
 *
 * Only Node's own modules are used here: a single executable's `require`
 * reaches nothing else, and an install on disk — the previous version's, or
 * a broken one this run is about to repair — is not something to run before
 * deciding whether to replace it. So two small things are kept in step with
 * lib/updater.js by test rather than shared: the order of versions, and
 * which tar to run.
 */
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const { createRequire } = require("module");

// ---- versions, in the updater's order (lib/updater.js parseVer / cmpVer) ----
/** @param {string | null | undefined} tag */
function parseVer(tag) {
  if (tag == null) return null;
  const m = String(tag).trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)(?:[-+](.+))?$/);
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || null };
}
/** @param {string} a @param {string} b */
function cmpVer(a, b) {
  const pa = parseVer(a), pb = parseVer(b);
  if (!pa || !pb) return 0;
  for (const k of /** @type {const} */ (["major", "minor", "patch"])) {
    if (pa[k] !== pb[k]) return pa[k] > pb[k] ? 1 : -1;
  }
  if (pa.pre && !pb.pre) return -1;
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && pb.pre) {
    // test builds (tN) above betas (betaN), each by number: lib/updater.js's order
    const rank = (/** @type {string} */ p) => {
      const m = /^(t|beta)(\d+)$/i.exec(p);
      return m ? [m[1].toLowerCase() === "t" ? 1 : 0, +m[2]] : null;
    };
    const ra = rank(pa.pre), rb = rank(pb.pre);
    if (ra && rb) return Math.sign(ra[0] - rb[0] || ra[1] - rb[1]);
    return pa.pre > pb.pre ? 1 : (pa.pre < pb.pre ? -1 : 0);
  }
  return 0;
}
/** Whether a is a newer version than b. @param {string} a @param {string} b */
function newer(a, b) { return cmpVer(a, b) > 0; }

/** The tar to unpack with: Windows' own in System32, else the one on PATH (lib/updater.js tarBin). */
function tarBin(platform, env) {
  if (platform === "win32") {
    const sys = path.join(env.SystemRoot || "C:\\Windows", "System32", "tar.exe");
    if (fs.existsSync(sys)) return sys;
  }
  return "tar";
}

/**
 * Where Rouen lives: %LOCALAPPDATA%\Rouen on Windows, ~/.rouen elsewhere,
 * RRA_HOME anywhere.
 * @param {Record<string, string | undefined>} env
 * @param {string} platform
 * @param {string} homedir
 */
function homeDir(env, platform, homedir) {
  if (env.RRA_HOME) return env.RRA_HOME;
  if (platform === "win32" && env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, "Rouen");
  return path.join(homedir, ".rouen");
}

/** The version installed in appDir, or null when there is none. @param {string} appDir */
function installedVersion(appDir) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8")).version;
    return typeof v === "string" && v ? v : null;
  } catch (e) {
    return null; // no app there yet, or no readable package.json: the payload is unpacked
  }
}

/**
 * What to do with the payload: "install" when nothing is there, or the last
 * unpack never finished (its marker is still there: the console closed
 * part-way, say, with package.json copied and node_modules not — which
 * would otherwise read as a finished install of this version); "update"
 * when the executable is newer than the install; "keep" otherwise (the
 * install is this version, or a newer one an in-app update put there).
 * @param {string} embedded  the executable's version
 * @param {string | null} installed
 * @param {boolean} [unfinished]  an unpack was started and not completed
 */
function plan(embedded, installed, unfinished) {
  if (!installed || unfinished) return "install";
  return newer(embedded, installed) ? "update" : "keep";
}

/** The marker of an unpack in progress: written first, removed last. @param {string} home */
function unpackingMarker(home) { return path.join(home, "unpacking"); }

/**
 * Unpack the payload over the app: into a staging directory first, then
 * applied with the updater's own overlay — the staged copy's, since the one
 * on disk, if any, is the old version's — which leaves data/ and config.json
 * alone and copies node_modules whole.
 * @param {Buffer} payload  the tar.gz
 * @param {string} home
 * @param {{ log: (...a: any[]) => void, platform: string, env: Record<string, string | undefined> }} d
 */
function unpack(payload, home, d) {
  const stage = path.join(home, "unpack");
  const tgz = path.join(home, "payload.tar.gz");
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(unpackingMarker(home), "");
  try {
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage, { recursive: true });
    fs.writeFileSync(tgz, payload);
    const ex = spawnSync(tarBin(d.platform, d.env), ["-xzf", tgz, "-C", stage], { stdio: "ignore" });
    if (ex.status !== 0) throw new Error("could not unpack the payload (tar exited " + ex.status + "; Windows 10 1803 and later have it)");
    // The payload is the app itself, packed at its top (tools/windows/build.js).
    const root = stage;
    const updaterFile = path.join(root, "lib", "updater.js");
    if (!fs.existsSync(updaterFile)) throw new Error("the payload holds no lib/updater.js");
    const updater = createRequire(updaterFile)(updaterFile);
    const app = path.join(home, "app");
    fs.mkdirSync(app, { recursive: true });
    updater.applyStaged(root, app, { log: d.log, modules: true });
    fs.rmSync(unpackingMarker(home), { force: true });
    return app;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
    fs.rmSync(tgz, { force: true });
  }
}

// ---- Rouen already running (2.1.5-t1, dev/design/windows-window.md §5) ----
// Asked here, with Node's own http, rather than by lib/windows-window.js: an
// install from before the window has no such file to ask with, and must not
// be unpacked over while it runs.

/**
 * Whether an answer from /api/status is Rouen's: its own (it has zone_count),
 * or a 401 from one of its gates — the login (lib/login.js: login, setup) or
 * the one-time choice (lib/choices.js: choose).
 * @param {{ status: number, body: string } | null} r
 */
function isRouen(r) {
  if (!r) return false;
  let j = null;
  try { j = JSON.parse(r.body); } catch (e) { return false; /* not JSON: something else on the port */ }
  if (!j || typeof j !== "object") return false;
  if (r.status === 200) return "zone_count" in j;
  return r.status === 401 && (j.login === true || j.setup === true || j.choose === true);
}

/**
 * One GET with a time limit: the status and the body's start, or null when
 * nothing answered.
 * @type {(url: string, ms: number) => Promise<{ status: number, body: string } | null>}
 */
function httpGet(url, ms) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: ms }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { if (body.length < 65536) body += c; });
      res.on("end", () => { resolve({ status: res.statusCode || 0, body }); });
      res.on("error", () => { resolve(null); });
    });
    req.on("timeout", () => { req.destroy(); });
    req.on("error", () => { resolve(null); });
  });
}

/**
 * Whether Rouen answers on the port. 127.0.0.1, not localhost: Rouen listens
 * on every address, and localhost can be looked up as ::1 first.
 * @param {number | string} port
 * @param {(url: string, ms: number) => Promise<{ status: number, body: string } | null>} [get]  for tests
 */
function answering(port, get) {
  return (get || httpGet)("http://127.0.0.1:" + port + "/api/status", 3000).then(isRouen, () => false);
}

/**
 * Open the page in the default browser — on the first run only, when the
 * person has nothing else telling them where Rouen is.
 * @param {typeof spawn} spawnFn
 * @param {string} url
 * @param {(...a: any[]) => void} log
 */
function openBrowser(spawnFn, url, log) {
  try {
    spawnFn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch (e) {
    log("could not open the browser (" + e.message + "): open " + url + " yourself");
  }
}

/**
 * @param {{ env: Record<string, string | undefined>, execPath: string, platform: string, homedir: string,
 *   getAsset: (name: string) => ArrayBuffer, log: (...a: any[]) => void, spawn: typeof spawn,
 *   stdin: { isTTY?: boolean, once: (ev: string, fn: () => void) => any, resume: () => any },
 *   exit: (code: number) => void, pid?: number, windowModule?: (app: string) => any,
 *   get?: (url: string, ms: number) => Promise<{ status: number, body: string } | null> }} d
 *   pid: this process, which holds the console; windowModule: lib/windows-window.js's stand-in, get: a GET's (tests)
 */
function main(d) {
  // The second and third process: run the file named, nothing else.
  if (d.env.RRA_ENTRY) {
    const entry = d.env.RRA_ENTRY;
    createRequire(entry)(entry);
    return;
  }

  // Stop with the reason on screen: a double-clicked executable's console
  // closes with it, and the reason with the console.
  const stop = (/** @type {number} */ code, /** @type {string} */ why) => {
    if (code !== 0 && d.stdin.isTTY) {
      d.log(why + " Press Enter to close this window.");
      d.stdin.once("data", () => d.exit(code));
      d.stdin.resume();
      return;
    }
    d.exit(code);
  };

  const home = homeDir(d.env, d.platform, d.homedir);
  const app = path.join(home, "app");
  const port = d.env.PORT || "3399";
  // A windowed executable started while Rouen runs only opens the window, and unpacks nothing (windows-window.md §2).
  if (windowed(d) && installedVersion(app)) {
    answering(port, d.get).then((yes) => { if (yes) again(d, home, app, port); else start(d, stop, home, app, port); });
    return;
  }
  start(d, stop, home, app, port);
}

/**
 * Whether this executable opens Rouen in its own window: built with --window (windows-window.md §3), on Windows.
 * @param {{ platform: string, getAsset: (name: string) => ArrayBuffer }} d
 */
function windowed(d) {
  if (d.platform !== "win32") return false;
  try {
    d.getAsset("window.txt");
    return true;
  } catch (e) {
    return false; // built without --window: the browser, as a release's executable opens
  }
}

/**
 * lib/windows-window.js from the install, or null for an install without it. Read afresh each time: the copy asked
 * whether Rouen runs is the install's before an unpack, and the one that opens the window must be the unpacked one.
 * @param {{ windowModule?: (app: string) => any }} d  windowModule: for tests
 * @param {string} app
 */
function windowOf(d, app) {
  if (d.windowModule) return d.windowModule(app);
  const file = path.join(app, "lib", "windows-window.js");
  if (!fs.existsSync(file)) return null;
  try {
    const req = createRequire(file);
    delete req.cache[req.resolve(file)];
    return req(file);
  } catch (e) {
    return null; // a broken install: the browser, as before the window
  }
}

/**
 * Rouen already runs: its window, and nothing else started. The console says when this executable holds a newer
 * version than the install, which it can only unpack once Rouen has stopped. An install from before the window has
 * none to open: the browser, and how to install this one.
 * @param {any} d @param {string} home @param {string} app @param {string} port
 */
function again(d, home, app, port) {
  const url = "http://localhost:" + port + "/";
  const installed = installedVersion(app);
  let embedded = null;
  try { embedded = Buffer.from(d.getAsset("version.txt")).toString("utf8").trim(); }
  catch (e) { embedded = null; /* no version inside: nothing to compare, the window opens all the same */ }
  d.log("Rouen v" + installed + " is already running: its window opens");
  if (embedded && installed && newer(embedded, installed)) {
    d.log("this executable holds v" + embedded + ": close Rouen's console window, then start this again to install it");
  }
  const ui = windowOf(d, app);
  if (!ui) {
    d.log("this install has no window to open: Rouen opens in your browser, at " + url);
    openBrowser(d.spawn, url, d.log);
    d.exit(0);
    return;
  }
  ui.open({ app, home, url, console: ui.consoleOf(home), readyMs: ui.READY_MS, spawn: d.spawn, log: d.log,
    openBrowser: (/** @type {string} */ u) => openBrowser(d.spawn, u, d.log) }).then(() => d.exit(0), () => d.exit(0));
}

/**
 * Unpacks when it should, then runs Rouen in its supervisor and, when windowed, opens the window once it answers.
 * @param {any} d @param {(code: number, why: string) => void} stop @param {string} home @param {string} app
 * @param {string} port
 */
function start(d, stop, home, app, port) {
  let what, embedded, installed;
  try {
    embedded = Buffer.from(d.getAsset("version.txt")).toString("utf8").trim();
    installed = installedVersion(app);
    what = plan(embedded, installed, fs.existsSync(unpackingMarker(home)));
    if (what === "install") d.log((installed ? "the last unpack did not finish: " : "first run: ") + "unpacking Rouen v" + embedded + " into " + app);
    else if (what === "update") d.log("this is Rouen v" + embedded + " and the install is v" + installed + ": unpacking the newer");
    else if (installed !== embedded) d.log("keeping the install, v" + installed + " (this executable holds v" + embedded + ")");
    if (what !== "keep") unpack(Buffer.from(d.getAsset("app.tgz")), home, { log: d.log, platform: d.platform, env: d.env });
  } catch (e) {
    stop(1, "Rouen could not be unpacked: " + e.message + ".");
    return;
  }

  const url = "http://localhost:" + port + "/";
  const ui = windowed(d) ? windowOf(d, app) : null;
  d.log("Rouen v" + (what === "keep" ? installed : embedded) + " runs from " + app + (ui
    ? " — its window opens once it answers; phones and browsers reach it at " + url + " — close this console window to stop it"
    : " — open " + url + " — close this window to stop it"));
  const child = d.spawn(d.execPath, [], { stdio: "inherit", env: Object.assign({}, d.env, {
    RRA_ENTRY: path.join(app, "launcher.js"), RRA_WINDOWS_EXE: d.execPath,
  }) });
  /** @type {{ kill: () => any } | null} */
  let win = null;
  if (ui) {
    // The window watches this process, which holds the console, and closes itself when it ends. Kept once this Rouen
    // answers, so that a start that fails never takes the place of the Rouen that runs.
    const holder = { pid: d.pid || 0, exe: d.execPath };
    ui.waitFor(port, { ask: (/** @type {string} */ p) => answering(p, d.get) }).then((/** @type {boolean} */ up) => {
      if (!up) { d.log("Rouen did not answer within three minutes, so no window opened: open " + url + " once it does"); return null; }
      ui.keepConsole(home, holder);
      return ui.open({ app, home, url, console: holder.pid ? holder : null, spawn: d.spawn, log: d.log,
        started: (/** @type {any} */ c) => { win = c; }, openBrowser: (/** @type {string} */ u) => openBrowser(d.spawn, u, d.log) });
    }).catch((/** @type {Error} */ e) => { d.log("the window could not open (" + e.message + "): open " + url); });
  } else if (what === "install" && d.platform === "win32") setTimeout(() => openBrowser(d.spawn, url, d.log), 4000);
  child.on("exit", (code) => {
    // Rouen has stopped: its window would show a page that cannot come back (the console holds the reason).
    if (win) {
      try { win.kill(); } catch (e) { /* already closed */ }
    }
    // Killed (code null): no waiting on a console nobody is reading.
    if (code == null) d.exit(1);
    else stop(code, "Rouen stopped (exit code " + code + ").");
  });
}

module.exports = { cmpVer, newer, tarBin, homeDir, installedVersion, plan, unpackingMarker, unpack, windowed, isRouen, answering, main };

// Inside the executable this is the main script, and runs. Anywhere else —
// a test, node given this file — it only exports.
let sea = null;
try { sea = require("node:sea"); }
catch (e) { sea = null; /* Node before 20.12 has no node:sea, and is never a single executable */ }
if (sea && sea.isSea()) {
  main({
    env: process.env, execPath: process.execPath, platform: process.platform, homedir: os.homedir(),
    getAsset: (name) => sea.getAsset(name), log: (...a) => console.log("[rouen]", ...a),
    spawn, stdin: process.stdin, exit: (c) => process.exit(c), pid: process.pid,
  });
}
