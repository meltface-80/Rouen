"use strict";
// Rouen's own log files, written and read back (lib/server-log.js, 2.1.1-t10). The owner, 2026-12-15: "Make it so the logs
// in the app capture the docker container logs as well". The queue's 503s of that evening were in the app's log, and why
// the server answered them only in `docker logs`, which a container restarted since no longer had.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const L = require("../../lib/server-log");

const ROOT = path.join(__dirname, "..", "..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "server-log-"));
const T0 = Date.parse("2026-12-15T22:00:00.000Z");
const at = (ms) => new Date(T0 + ms).toISOString();

/** A file of stamped lines, as the writer leaves them. @param {string} f @param {Array<[number, string]>} rows */
const writeRows = (f, rows) => fs.writeFileSync(f, rows.map(([ms, s]) => at(ms) + " " + s + "\n").join(""));

/** The route, called. @param {any} read @param {any} [query] */
async function ask(read, query, maxRead) {
  /** @type {any} */
  let handler = null;
  L.mountServerLog({ get: (p, h) => { assert.equal(p, "/api/debug/server-log"); handler = h; } }, { read, maxRead });
  const out = { status: 200, type: "", body: "" };
  const res = {
    status(c) { out.status = c; return res; },
    type(t) { out.type = t; return res; },
    send(b) { out.body = b; return res; },
  };
  await handler({ query: query || {} }, res);
  return out;
}

test("THE one: what the console said reaches the route, a restart between", async () => {
  const dir = tmp();
  const said = [];
  const con = { log: (...a) => said.push(a.join(" ")), warn: (...a) => said.push(a.join(" ")), error: (...a) => said.push(a.join(" ")) };
  let ms = 0;
  const w1 = L.createServerLog({ dir });
  L.stampConsole(con, w1.write, () => new Date(T0 + (ms += 1000)));
  con.warn("[queue] the official way: %s", "native mode isn't connected");
  // The container restarted: a new writer, a new console, the same volume.
  await new Promise((r) => { setTimeout(r, 50); });
  const con2 = { log: (...a) => said.push(a.join(" ")), warn: () => {}, error: () => {} };
  const w2 = L.createServerLog({ dir });
  L.stampConsole(con2, w2.write, () => new Date(T0 + (ms += 1000)));
  con2.log("[roon-direct] link up: session %d", 1);
  await new Promise((r) => { setTimeout(r, 50); });
  const out = await ask((hours) => L.readRecent({ dir, hours, now: () => T0 + 60_000 }));
  assert.equal(out.status, 200);
  assert.match(out.type, /^text\/plain/);
  assert.deepEqual(out.body.split("\n"), [
    "Rouen's own log, the lines docker logs shows: the last 24 h (2 lines).",
    at(1000) + " [queue] the official way: native mode isn't connected",
    at(2000) + " [roon-direct] link up: session 1",
    "",
  ]);
  // stdout unchanged: the stamp, then the arguments as they were.
  assert.equal(said[0], at(1000) + " [queue] the official way: %s native mode isn't connected");
});

test("read across the rotation, oldest first, and only the hours asked for", async () => {
  const dir = tmp();
  writeRows(L.numberedOf(dir, 2), [[-3 * 3600e3, "three hours ago"], [-2 * 3600e3, "two hours ago"]]);
  writeRows(L.numberedOf(dir, 1), [[-3600e3, "an hour ago"]]);
  writeRows(L.fileOf(dir), [[-60e3, "a minute ago"], [0, "now"]]);
  const now = () => T0;
  assert.deepEqual((await L.readRecent({ dir, hours: 24, now })).lines.map((l) => l.slice(25)),
    ["three hours ago", "two hours ago", "an hour ago", "a minute ago", "now"]);
  const r = await L.readRecent({ dir, hours: 2.5, now });
  assert.deepEqual(r.lines.map((l) => l.slice(25)), ["two hours ago", "an hour ago", "a minute ago", "now"]);
  assert.equal(r.cut, false, "the hours, not the size, ended it");
});

test("at most maxRead: the newest kept, and the route says older went", async () => {
  const dir = tmp();
  writeRows(L.fileOf(dir), [[1000, "a".repeat(40)], [2000, "b".repeat(40)], [3000, "c".repeat(40)]]);
  const line = at(0).length + 1 + 40 + 1;
  const r = await L.readRecent({ dir, maxRead: 2 * line, now: () => T0 + 5000 });
  assert.deepEqual(r.lines.map((l) => l.slice(25, 26)), ["b", "c"]);
  assert.equal(r.cut, true);
  const out = await ask(() => Promise.resolve(r), {}, 3 * 1024 * 1024);
  assert.match(out.body.split("\n")[0], /the last 24 h, its newest 3 MB \(2 lines\)\.$/);
});

test("a line's continuation (a crash's trace) stays with it, across a rotation too", async () => {
  const dir = tmp();
  fs.writeFileSync(L.numberedOf(dir, 1), at(-7200e3) + " too old\n" + at(1000) + " [crash] uncaughtException: TypeError: x\n    at a (index.js:1)\n");
  fs.writeFileSync(L.fileOf(dir), "    at b (index.js:2)\n" + at(2000) + " after\n");
  assert.deepEqual((await L.readRecent({ dir, hours: 1, now: () => T0 + 3000 })).lines, [
    at(1000) + " [crash] uncaughtException: TypeError: x", "    at a (index.js:1)", "    at b (index.js:2)", at(2000) + " after",
  ]);
  // The entry too old: its continuation goes with it.
  fs.writeFileSync(L.fileOf(dir), "    at b (index.js:2)\n" + at(2000) + " after\n");
  fs.writeFileSync(L.numberedOf(dir, 1), at(-7200e3) + " too old\n    at a (index.js:1)\n");
  assert.deepEqual((await L.readRecent({ dir, hours: 1, now: () => T0 + 3000 })).lines, [at(2000) + " after"]);
});

test("the writer rotates as it did in index.js: .01 newest, maxFiles kept", async () => {
  const dir = tmp();
  const w = L.createServerLog({ dir, maxBytes: 10, maxFiles: 2 });
  // A moment between lines, as between a server's: the stream opens its file asynchronously, as it always did.
  for (const s of ["one-------\n", "two-------\n", "three-----\n", "four------\n"]) {
    w.write(s);
    await new Promise((r) => { setTimeout(r, 30); });
  }
  assert.equal(fs.readFileSync(L.fileOf(dir), "utf8"), "four------\n");
  assert.equal(fs.readFileSync(L.numberedOf(dir, 1), "utf8"), "three-----\n");
  assert.equal(fs.readFileSync(L.numberedOf(dir, 2), "utf8"), "two-------\n");
  assert.ok(!fs.existsSync(L.numberedOf(dir, 3)), "the oldest dropped");
});

test("a volume that can't be written turns the file side off; nothing throws", () => {
  const dir = tmp();
  const blocked = path.join(dir, "not-a-dir");
  fs.writeFileSync(blocked, "");
  const w = L.createServerLog({ dir: blocked });
  w.write("x\n");
  assert.equal(w.dead(), true);
  w.write("y\n");
  L.appendLine(blocked, "from the launcher");
  assert.ok(true, "no throw");
});

test("a crash's trace goes into the file; the monitor changes nothing else", () => {
  const dir = tmp();
  const proc = new EventEmitter();
  L.keepCrashes(/** @type {any} */ (proc), dir, { now: () => new Date(T0) });
  const err = new TypeError("boom");
  err.stack = "TypeError: boom\n    at f (index.js:9:1)";
  proc.emit("uncaughtExceptionMonitor", err, "uncaughtException");
  assert.equal(fs.readFileSync(L.fileOf(dir), "utf8"), at(0) + " [crash] uncaughtException: TypeError: boom\n    at f (index.js:9:1)\n");
  assert.equal(proc.listenerCount("uncaughtException"), 0, "no handler that would keep a crashed process alive");
  const quiet = tmp();
  const p2 = new EventEmitter();
  L.keepCrashes(/** @type {any} */ (p2), quiet, { dead: () => true });
  p2.emit("uncaughtExceptionMonitor", err, "uncaughtException");
  assert.ok(!fs.existsSync(L.fileOf(quiet)), "the file side off: nothing written");
});

test("the route: hours bounded, a failed read said as one", async () => {
  /** @type {number[]} */
  const asked = [];
  const read = (h) => { asked.push(h); return Promise.resolve({ lines: [], cut: false }); };
  assert.equal((await ask(read, { hours: "2" })).body, "Nothing in Rouen's own log in the last 2 h.\n");
  await ask(read, { hours: "1000" });
  await ask(read, { hours: "abc" });
  await ask(read, { hours: "-1" });
  assert.deepEqual(asked, [2, L.MAX_HOURS, L.HOURS, L.HOURS]);
  const bad = await ask(() => Promise.reject(new Error("EACCES")));
  assert.equal(bad.status, 500);
  assert.equal(bad.body, "Rouen's own log couldn't be read: EACCES\n");
});

test("wired: index.js stamps the console before anything logs, keeps crashes, mounts the route on the same folder", () => {
  const src = fs.readFileSync(path.join(ROOT, "index.js"), "utf8");
  const patch = src.indexOf("serverLog.stampConsole(console, logFiles.write);");
  assert.ok(patch > 0);
  assert.match(src, /const LOG_DIR {2}= path\.join\(__dirname, "data", "logs"\);\nconst serverLog = require\("\.\/lib\/server-log"\);\nconst logFiles = serverLog\.createServerLog\(\{ dir: LOG_DIR \}\);/);
  assert.match(src, /serverLog\.keepCrashes\(process, LOG_DIR, \{ dead: logFiles\.dead \}\);/);
  assert.match(src, /serverLog\.mountServerLog\(app, \{ read: \(hours\) => serverLog\.readRecent\(\{ dir: LOG_DIR, hours \}\) \}\);/);
  // The first statement that runs a console call as index.js loads: a top-level one, or the first module asked to log.
  const first = Math.min(...[src.search(/^console\.(log|warn|error)\(/m), src.indexOf("coreAddress(process.env")].filter((i) => i >= 0));
  assert.ok(first > patch, "a console line before the patch would reach neither the stamp nor the file");
  assert.doesNotMatch(src, /_logToFile|_rotateLogs/, "the writer lives in lib/server-log.js alone");
});

test("wired: the launcher's own lines go to the same files", () => {
  const src = fs.readFileSync(path.join(ROOT, "launcher.js"), "utf8");
  assert.match(src, /const LOG_DIR = path\.join\(__dirname, "data", "logs"\);/);
  assert.match(src, /_orig\(new Date\(\)\.toISOString\(\), \.\.\.args\);\n\s+appendLine\(LOG_DIR, util\.format\(\.\.\.args\)\);/);
});

test("wired: the app's Save log asks for it and hides what is personal a line at a time", () => {
  const kt = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "java", "app", "rouen", "android", "AppLog.kt"), "utf8");
  assert.match(kt, /private const val SERVER_LOG = "\/api\/debug\/server-log"/);
  assert.match(kt, /\.get\(SERVER_LOG, 30_000\)\n\s+if \(r\.code == 200\) r\.text\.lines\(\)\.joinToString\("\\n"\) \{ LogRedact\.line\(it\) \}/,
    "text, so LogRedact.line: jsonLine is for one JSON value to a line");
});
