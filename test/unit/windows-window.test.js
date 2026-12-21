"use strict";
// ---------------------------------------------------------------------------
// Rouen's own window on Windows (2.1.5-t1, dev/design/windows-window.md): lib/windows-window.js, and the bootstrap
// (lib/windows-bootstrap.js) opening it for an executable built with --window.
//
// The window program itself (tools/windows/window) runs only on Windows; here it is a fake child process that says
// "ready" or exits with what the real one answers (3: no WebView2 or a fault, 2: arguments it does not know). Rouen
// answering is a fake GET.
// ---------------------------------------------------------------------------
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { spawnSync } = require("node:child_process");
const ww = require("../../lib/windows-window");
const boot = require("../../lib/windows-bootstrap");

const ROOT = path.join(__dirname, "..", "..");
const tick = () => new Promise((r) => { setImmediate(r); });
const ok = (body, status) => ({ status: status || 200, body: JSON.stringify(body) });

test("Rouen's answer on its port is told from anything else's (the bootstrap's own ask)", async (t) => {
  await t.test("Rouen's /api/status, or a 401 from its login or its one-time choice", () => {
    assert.equal(boot.isRouen(ok({ paired: true, zone_count: 3 })), true);
    assert.equal(boot.isRouen(ok({ error: "Log in to Rouen first.", login: true }, 401)), true);
    assert.equal(boot.isRouen(ok({ setup: true, legacy: false }, 401)), true);
    // lib/choices.js, until the one-time choice is made: every first run (the review).
    assert.equal(boot.isRouen(ok({ error: "Choose how Rouen works first.", choose: true, legacy: false }, 401)), true);
  });
  await t.test("anything else: another server, a 401 that isn't Rouen's, no answer", () => {
    assert.equal(boot.isRouen(ok({ paired: true })), false, "a 200 without zone_count");
    assert.equal(boot.isRouen(ok({ error: "no" }, 401)), false);
    assert.equal(boot.isRouen(ok({ zone_count: 1 }, 500)), false);
    assert.equal(boot.isRouen({ status: 200, body: "<html>" }), false);
    assert.equal(boot.isRouen({ status: 200, body: "null" }), false);
    assert.equal(boot.isRouen(null), false);
  });
  await t.test("answering() asks Rouen's own address on the port, with a time limit", async () => {
    const asked = [];
    assert.equal(await boot.answering(3400, async (url, ms) => { asked.push([url, ms]); return ok({ zone_count: 0 }); }), true);
    assert.deepEqual(asked, [["http://127.0.0.1:3400/api/status", 3000]], "127.0.0.1: localhost can be looked up as ::1 first");
    assert.equal(await boot.answering(3400, async () => null), false);
    assert.equal(await boot.answering(3400, async () => { throw new Error("boom"); }), false);
  });
  await t.test("and Node's own GET, against a real server on a free port", async () => {
    const http = require("node:http");
    const srv = http.createServer((req, res) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ zone_count: 2 })); });
    await new Promise((r) => { srv.listen(0, "127.0.0.1", r); });
    try {
      assert.equal(await boot.answering(srv.address().port), true);
    } finally { srv.close(); }
  });
});

test("waitFor: asked every half second until Rouen answers, or the time is up", async (t) => {
  /** A clock that moves only when slept. */
  const clock = () => {
    let at = 0;
    const slept = [];
    return { now: () => at, sleep: async (ms) => { slept.push(ms); at += ms; }, slept };
  };
  await t.test("Rouen answering on the fourth ask", async () => {
    const c = clock();
    let n = 0;
    const up = await ww.waitFor(3399, { ask: async () => ++n >= 4, now: c.now, sleep: c.sleep });
    assert.equal(up, true);
    assert.equal(n, 4);
    assert.deepEqual(c.slept, [500, 500, 500]);
  });
  await t.test("never answering: false once the time is up, not before", async () => {
    const c = clock();
    let n = 0;
    const up = await ww.waitFor(3399, { ask: async () => { n++; return false; }, waitMs: 2000, now: c.now, sleep: c.sleep });
    assert.equal(up, false);
    assert.equal(n, 5, "asked at 0, 0.5, 1, 1.5 and 2 s");
  });
});

test("the console's process and its executable are kept beside the install, for a window a second Rouen.exe opens", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "rouen-pid-"));
  try {
    assert.equal(ww.consoleOf(home), null, "none kept");
    ww.keepConsole(home, { pid: 4242, exe: "C:\\Downloads\\rouen-windows-test.exe" });
    assert.deepEqual(ww.consoleOf(home), { pid: 4242, exe: "C:\\Downloads\\rouen-windows-test.exe" },
      "the executable too: the window watches the number only while it is that program");
    assert.equal(ww.filesOf(home).pid, path.join(home, "console.pid"));
    for (const bad of ["4242", "not json", JSON.stringify({ pid: 0, exe: "x" }), JSON.stringify({ pid: 5 })]) {
      fs.writeFileSync(ww.filesOf(home).pid, bad);
      assert.equal(ww.consoleOf(home), null, bad);
    }
    for (const f of Object.values(ww.filesOf(home))) assert.equal(path.dirname(f), home, "beside app\\, which every update overlays");
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test("the window program runs from a copy outside the install, which an update overlays", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rouen-stage-"));
  const app = path.join(tmp, "app"), home = tmp;
  const program = (version, text) => {
    fs.mkdirSync(path.join(app, "bin", "window", "runtimes", "win-x64", "native"), { recursive: true });
    fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ version }));
    fs.writeFileSync(ww.programOf(app), text);
    fs.writeFileSync(path.join(app, "bin", "window", "runtimes", "win-x64", "native", "WebView2Loader.dll"), "loader " + text);
  };
  try {
    await t.test("THE one: copied under its version, beside the install, whole, and run from there", () => {
      program("2.1.5-t1", "one");
      const exe = ww.stageProgram(app, home);
      assert.equal(exe, path.join(home, "window", "2.1.5-t1", "RouenWindow.exe"));
      assert.ok(!exe.startsWith(app + path.sep), "a window run from app\\ holds files every update overlays");
      assert.equal(fs.readFileSync(exe, "utf8"), "one");
      assert.equal(fs.readFileSync(path.join(path.dirname(exe), "runtimes", "win-x64", "native", "WebView2Loader.dll"), "utf8"), "loader one");
      assert.ok(!fs.existsSync(path.join(home, "window", "2.1.5-t1.part")));
    });
    await t.test("the same version again: not copied again (a window of it may be running)", () => {
      fs.writeFileSync(ww.programOf(app), "changed in place");
      assert.equal(fs.readFileSync(ww.stageProgram(app, home), "utf8"), "one");
    });
    await t.test("a new version: its own copy, and the other versions' removed", () => {
      program("2.1.5-t2", "two");
      fs.mkdirSync(path.join(home, "window", "2.1.5-t0.part"), { recursive: true });
      const exe = ww.stageProgram(app, home);
      assert.equal(fs.readFileSync(exe, "utf8"), "two");
      assert.deepEqual(fs.readdirSync(path.join(home, "window")), ["2.1.5-t2"]);
    });
    await t.test("no window program in the install, or a copy that fails: none to run", () => {
      fs.rmSync(path.join(app, "bin"), { recursive: true, force: true });
      assert.equal(ww.stageProgram(app, home), null);
      program("2.1.5-t3", "three");
      fs.writeFileSync(path.join(home, "window-blocker"), "");
      assert.equal(ww.stageProgram(app, path.join(home, "window-blocker")), null, "a home that is a file: nothing copied");
    });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

const STAGED = "C:\\Rouen\\window\\2.1.5-t1\\RouenWindow.exe";

/** The window program as a fake child, and the browser, recorded. */
function rigOpen(o) {
  const spawned = [], browsed = [], log = [], timers = [];
  const stdout = Object.assign(new EventEmitter(), { destroyed: false, destroy() { this.destroyed = true; } });
  const started = [];
  const child = Object.assign(new EventEmitter(), { unrefed: false, unref() { this.unrefed = true; }, stdout });
  const d = Object.assign({
    app: "C:\\Rouen\\app", home: "C:\\Rouen", url: "http://localhost:3399/",
    spawn: (cmd, args, opts) => {
      spawned.push({ cmd, args, opts });
      if (o && o.throws) throw new Error("spawn EACCES");
      return child;
    },
    log: (...a) => log.push(a.join(" ")), openBrowser: (u) => browsed.push(u), stage: () => STAGED, started: (c) => started.push(c),
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); },
  }, o && o.d);
  const settled = ww.open(d);
  let how = null;
  settled.then((h) => { how = h; });
  return { spawned, browsed, log, timers, child, started, settled, how: () => how };
}

test("open: the window program, or the browser when there is no window", async (t) => {
  await t.test("THE one: the copied program, told the page, its folders and the console, detached", async () => {
    const r = rigOpen({ d: { console: { pid: 4242, exe: "C:\\Downloads\\Rouen.exe" } } });
    assert.equal(r.spawned.length, 1);
    const [s] = r.spawned;
    assert.equal(s.cmd, STAGED, "run from the copy outside the install");
    assert.deepEqual(s.args, ["--url", "http://localhost:3399/", "--data", ww.filesOf("C:\\Rouen").data,
      "--state", ww.filesOf("C:\\Rouen").state, "--pid", "4242", "--pid-exe", "C:\\Downloads\\Rouen.exe"]);
    assert.equal(s.opts.detached, true, "it closes itself when the console's process ends, keeping its place, rather than being killed with it");
    assert.deepEqual(s.opts.stdio, ["ignore", "pipe", "ignore"], "its output is read for its \"ready\"");
    assert.equal(r.child.unrefed, true);
    assert.deepEqual(r.started, [r.child], "handed to the caller, which ends it when Rouen stops");
    assert.equal(await r.settled, "window");
    r.child.emit("exit", 0, null);
    assert.deepEqual(r.browsed, [], "closed: nothing else opens");
  });
  await t.test("no console to watch: no --pid", () => {
    const r = rigOpen({ d: { console: null } });
    assert.ok(!r.spawned[0].args.includes("--pid"));
    assert.ok(!r.spawned[0].args.includes("--pid-exe"));
  });
  await t.test("any end but 0: the browser, once (3: no WebView2; 2: arguments; else no .NET 4.8, a fault)", async () => {
    for (const code of [ww.NO_WEBVIEW, ww.BAD_ARGS, 1, -532462766]) {
      const r = rigOpen();
      r.child.emit("exit", code, null);
      r.child.emit("exit", code, null);
      assert.deepEqual(r.browsed, ["http://localhost:3399/"], "exit " + code);
      assert.match(r.log.join("\n"), /opens in your browser instead/);
    }
    const r = rigOpen();
    r.child.emit("exit", ww.NO_WEBVIEW, null);
    assert.match(r.log.join("\n"), /WebView2 is not on this computer/);
    const net = rigOpen();
    net.child.emit("exit", 1, null);
    assert.match(net.log.join("\n"), /exit code 1; it needs \.NET Framework 4\.8/);
    const killed = rigOpen();
    killed.child.emit("exit", null, "SIGTERM");
    assert.deepEqual(killed.browsed, []);
  });
  await t.test("the program not in the install, or failing to start: the browser", async () => {
    const missing = rigOpen({ d: { stage: () => null } });
    assert.equal(missing.spawned.length, 0);
    assert.equal(await missing.settled, "browser");
    assert.deepEqual(missing.browsed, ["http://localhost:3399/"]);
    assert.match(missing.log.join("\n"), /not in this install/);
    const thrown = rigOpen({ throws: true });
    assert.equal(await thrown.settled, "browser");
    assert.deepEqual(thrown.browsed, ["http://localhost:3399/"]);
    const failed = rigOpen();
    failed.child.emit("error", new Error("spawn ENOENT"));
    failed.child.emit("exit", null, null);
    assert.deepEqual(failed.browsed, ["http://localhost:3399/"], "an error and an exit open one browser");
  });
  await t.test("by default the program runs from its copy outside the install, never from app\\", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rouen-open-"));
    try {
      const app = path.join(tmp, "app");
      fs.mkdirSync(path.join(app, "bin", "window"), { recursive: true });
      fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ version: "2.1.5-t1" }));
      fs.writeFileSync(ww.programOf(app), "program");
      const r = rigOpen({ d: { app, home: tmp, stage: undefined } });
      assert.equal(r.spawned[0].cmd, path.join(tmp, "window", "2.1.5-t1", "RouenWindow.exe"));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  await t.test("a second Rouen.exe's window: settled once it says it is up, or fails, however long WebView2 takes", async () => {
    const r = rigOpen({ d: { readyMs: ww.READY_MS } });
    assert.equal(r.child.unrefed, true, "this executable can end while the window stays");
    await tick();
    assert.equal(r.how(), null, "not settled before the window says anything");
    r.child.emit("exit", ww.NO_WEBVIEW, null);   // WebView2 failing after its slow start
    assert.equal(await r.settled, "browser");
    const up = rigOpen({ d: { readyMs: ww.READY_MS } });
    up.child.stdout.emit("data", Buffer.from("some other line\n"));
    await tick();
    assert.equal(up.how(), null);
    up.child.stdout.emit("data", Buffer.from("ready\r\n"));
    assert.equal(await up.settled, "window");
    assert.equal(up.child.stdout.destroyed, true, "said once: nothing more is read");
    const silent = rigOpen({ d: { readyMs: ww.READY_MS } });
    assert.ok(ww.READY_MS >= 30000, "a slow computer's first WebView2 start takes several seconds");
    assert.deepEqual(silent.timers.map((x) => x.ms), [ww.READY_MS]);
    silent.timers[0].fn();
    assert.equal(await silent.settled, "window", "never saying it: taken as up once the time has passed");
  });
});

/** An install of a version: what the bootstrap reads to know there is one. */
function install(home, version) {
  fs.mkdirSync(path.join(home, "app"), { recursive: true });
  fs.writeFileSync(path.join(home, "app", "package.json"), JSON.stringify({ version }));
}

/** A payload with the real updater, which the bootstrap unpacks with, as windows-bootstrap.test.js makes. */
function payload(version, dir, windowModule) {
  const src = path.join(dir, "src-" + version);
  fs.mkdirSync(path.join(src, "lib"), { recursive: true });
  fs.writeFileSync(path.join(src, "package.json"), JSON.stringify({ version }));
  if (windowModule) fs.writeFileSync(path.join(src, "lib", "windows-window.js"), windowModule);
  for (const f of ["updater.js", "windows-release.js"]) fs.copyFileSync(path.join(ROOT, "lib", f), path.join(src, "lib", f));
  const tgz = path.join(dir, "payload-" + version + ".tar.gz");
  assert.equal(spawnSync("tar", ["-czf", tgz, "-C", src, "."], { stdio: "inherit" }).status, 0);
  return fs.readFileSync(tgz);
}

/** A run of the executable on Windows, its window module a fake that records. */
function rigBoot(home, o) {
  const log = [], spawned = [], exits = [], calls = [];
  const windows = [];
  const ui = {
    READY_MS: 60000,
    waitFor: async (port, w) => { calls.push(["waitFor", port, await w.ask(port)]); return o.answers !== false; },
    keepConsole: (h, c) => { calls.push(["keepConsole", h, c]); },
    consoleOf: (h) => { calls.push(["consoleOf", h]); return { pid: 777, exe: "C:\\first\\Rouen.exe" }; },
    open: async (d) => {
      calls.push(["open", d]);
      const win = { killed: 0, kill() { this.killed++; } };
      windows.push(win);
      if (d.started) d.started(win);
      return "window";
    },
  };
  const asked = [];
  const d = {
    env: { RRA_HOME: home, PORT: "3400" }, execPath: "C:\\Rouen.exe", platform: o.platform || "win32", homedir: "C:\\Users\\x",
    getAsset: (name) => {
      if (name === "version.txt") return Uint8Array.from(Buffer.from(o.version + "\n")).buffer;
      if (name === "window.txt" && o.window) return new ArrayBuffer(1);
      if (name === "app.tgz" && o.payload) return Uint8Array.from(o.payload).buffer;
      throw new Error("no asset " + name);
    },
    log: (...a) => log.push(a.join(" ")),
    spawn: (cmd, args, opts) => {
      const child = Object.assign(new EventEmitter(), { unref() {} });
      spawned.push({ cmd, args, opts, child });
      return child;
    },
    stdin: Object.assign(new EventEmitter(), { isTTY: false, resume() {} }), exit: (c) => exits.push(c),
    pid: 4242, windowModule: o.real ? undefined : (app) => { calls.push(["load", app]); return o.noModule ? null : ui; },
    get: async (url, ms) => { asked.push([url, ms]); return o.running ? ok({ zone_count: 1 }) : null; },
  };
  boot.main(d);
  return { log, spawned, exits, calls, asked, windows, named: (n) => calls.filter((c) => c[0] === n) };
}

test("the bootstrap and the window (windows-bootstrap.js, built with --window)", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rouen window "));
  try {
    await t.test("only an executable built with --window, and only on Windows, opens one", () => {
      const asset = (has) => (name) => { if (name === "window.txt" && has) return new ArrayBuffer(1); throw new Error("no " + name); };
      assert.equal(boot.windowed({ platform: "win32", getAsset: asset(true) }), true);
      assert.equal(boot.windowed({ platform: "win32", getAsset: asset(false) }), false, "a release's executable: the browser");
      assert.equal(boot.windowed({ platform: "linux", getAsset: asset(true) }), false);
    });

    await t.test("THE one: Rouen not running: it starts, its process is kept, and the window opens once it answers", async () => {
      const home = path.join(tmp, "a");
      install(home, "2.1.5-t1");
      const r = rigBoot(home, { version: "2.1.5-t1", window: true });
      await tick(); await tick(); await tick();
      assert.equal(r.asked[0][0], "http://127.0.0.1:3400/api/status", "asked first, on PORT");
      assert.equal(r.spawned.length, 1, "Rouen's supervisor, and nothing else from here");
      assert.equal(r.spawned[0].opts.env.RRA_ENTRY, path.join(home, "app", "launcher.js"));
      assert.deepEqual(r.named("keepConsole"), [["keepConsole", home, { pid: 4242, exe: "C:\\Rouen.exe" }]]);
      assert.equal(r.named("waitFor").length, 1);
      assert.equal(r.named("waitFor")[0][1], "3400");
      const [[, o]] = r.named("open");
      assert.equal(o.url, "http://localhost:3400/");
      assert.equal(o.app, path.join(home, "app"));
      assert.equal(o.home, home);
      assert.deepEqual(o.console, { pid: 4242, exe: "C:\\Rouen.exe" }, "the window watches this process, which holds the console");
      assert.match(r.log.join("\n"), /its window opens once it answers; phones and browsers reach it at http:\/\/localhost:3400\//);
      assert.match(r.log.join("\n"), /close this console window to stop it/);
      assert.deepEqual(r.exits, [], "this executable stays: it holds the console");
      // Rouen stops (an error, the console about to wait for Enter): its window goes with it.
      assert.equal(r.windows[0].killed, 0);
      r.spawned[0].child.emit("exit", 1, null);
      assert.equal(r.windows[0].killed, 1, "a window left over a Rouen that has stopped");
    });

    await t.test("Rouen already running: only the window, detached, watching the first console; nothing else starts", async () => {
      const home = path.join(tmp, "b");
      install(home, "2.1.5-t1");
      const r = rigBoot(home, { version: "2.1.5-t1", window: true, running: true });
      await tick(); await tick(); await tick();
      assert.equal(r.spawned.length, 0, "no second Rouen");
      assert.deepEqual(r.named("waitFor"), []);
      assert.deepEqual(r.named("keepConsole"), [], "the console kept stays the running Rouen's");
      const [[, o]] = r.named("open");
      assert.deepEqual(o.console, { pid: 777, exe: "C:\\first\\Rouen.exe" }, "the console kept by the Rouen.exe that runs");
      assert.equal(o.readyMs, 60000, "waits for the window to say it is up before this executable ends");
      assert.deepEqual(r.exits, [0]);
      assert.match(r.log.join("\n"), /Rouen v2\.1\.5-t1 is already running: its window opens/);
      assert.doesNotMatch(r.log.join("\n"), /start this again/);
    });

    await t.test("a newer executable while Rouen runs says how to install it", async () => {
      const home = path.join(tmp, "c");
      install(home, "2.1.5-t1");
      const r = rigBoot(home, { version: "2.1.5-t2", window: true, running: true });
      await tick(); await tick(); await tick();
      assert.match(r.log.join("\n"), /this executable holds v2\.1\.5-t2: close Rouen's console window, then start this again to install it/);
      assert.equal(fs.readFileSync(path.join(home, "app", "package.json"), "utf8").includes("2.1.5-t1"), true, "nothing unpacked over a running Rouen");
    });

    await t.test("Rouen of an install from before the window running: nothing unpacked over it, the browser, and how", async () => {
      const home = path.join(tmp, "b2");
      install(home, "2.1.4");
      const r = rigBoot(home, { version: "2.1.5-t1", window: true, running: true, noModule: true });
      await tick(); await tick(); await tick();
      assert.equal(r.spawned.filter((x) => x.opts && x.opts.env).length, 0, "no second Rouen");
      assert.equal(JSON.parse(fs.readFileSync(path.join(home, "app", "package.json"), "utf8")).version, "2.1.4",
        "nothing unpacked over a running Rouen: its files are in use");
      assert.equal(r.spawned.filter((x) => x.cmd === "cmd").length, 1, "the browser");
      assert.match(r.log.join("\n"), /no window to open: Rouen opens in your browser/);
      assert.match(r.log.join("\n"), /this executable holds v2\.1\.5-t1: close Rouen's console window, then start this again to install it/);
      assert.deepEqual(r.exits, [0]);
    });

    await t.test("the first run: unpacked, no browser, the window once Rouen answers", async () => {
      const home = path.join(tmp, "d");
      const r = rigBoot(home, { version: "2.1.5-t1", window: true, payload: payload("2.1.5-t1", tmp) });
      await tick(); await tick(); await tick();
      assert.equal(r.asked.length, r.named("waitFor").length, "nothing installed: not asked before the unpack, only by the wait");
      assert.match(r.log.join("\n"), /first run: unpacking Rouen v2\.1\.5-t1/);
      await new Promise((res) => { setTimeout(res, 4200); });
      assert.equal(r.spawned.filter((s) => s.cmd === "cmd").length, 0, "the window, not the browser");
      assert.equal(r.named("open").length, 1);
    });

    await t.test("Rouen not answering in time: no window, and the console says where it will be", async () => {
      const home = path.join(tmp, "e");
      install(home, "2.1.5-t1");
      const r = rigBoot(home, { version: "2.1.5-t1", window: true, answers: false });
      await tick(); await tick(); await tick();
      assert.deepEqual(r.named("open"), []);
      assert.deepEqual(r.named("keepConsole"), [], "a start that never answered keeps no console");
      assert.match(r.log.join("\n"), /did not answer within three minutes, so no window opened: open http:\/\/localhost:3400\//);
    });

    await t.test("an install without lib/windows-window.js: Rouen starts as a release's executable starts it", async () => {
      const home = path.join(tmp, "f");
      install(home, "2.1.5-t1");
      const r = rigBoot(home, { version: "2.1.5-t1", window: true, noModule: true });
      await tick();
      assert.equal(r.spawned.length, 1);
      assert.match(r.log.join("\n"), / — open http:\/\/localhost:3400\/ — close this window to stop it/);
    });

    await t.test("after an unpack, the window module is the unpacked one, not the copy asked whether Rouen runs", async () => {
      const home = path.join(tmp, "h");
      const mod = (who) => "module.exports = { READY_MS: 1, waitFor: async () => true,\n" +
        "  keepConsole() {}, consoleOf() { return null; }, open: async () => { global.__rouenWindowBy = '" + who + "'; return 'window'; } };\n";
      install(home, "2.1.5-t1");
      fs.mkdirSync(path.join(home, "app", "lib"), { recursive: true });
      fs.writeFileSync(path.join(home, "app", "lib", "windows-window.js"), mod("old"));
      const r = rigBoot(home, { version: "2.1.5-t2", window: true, real: true, payload: payload("2.1.5-t2", tmp, mod("new")) });
      for (let i = 0; i < 6; i++) await tick();
      assert.match(r.log.join("\n"), /unpacking the newer/);
      assert.equal(global.__rouenWindowBy, "new", "the module cached before the unpack opened the window");
      delete global.__rouenWindowBy;
    });

    await t.test("a release's executable never touches the window", async () => {
      const home = path.join(tmp, "g");
      install(home, "2.1.5");
      const r = rigBoot(home, { version: "2.1.5", window: false });
      await tick();
      assert.deepEqual(r.calls, [], "lib/windows-window.js not even loaded");
      assert.deepEqual(r.asked, [], "and the port not asked");
      assert.equal(r.spawned.length, 1);
      assert.match(r.log.join("\n"), / — open http:\/\/localhost:3400\/ — close this window to stop it/);
    });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
