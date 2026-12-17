"use strict";
// 2.1.3-t5 (dev/design/music-folder.md): the Windows install's music folder. A user's Windows 11 screenshots showed no
// Extra and box-set disc covers that opened nothing: MUSIC_DIR was never set there, so Rouen looked for \music and
// every feature that reads music files was off. lib/music-folder.js reads the folder index.js starts with;
// lib/routes/music-folder.js is Setup → Music folder's two routes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { atStart, check, save, savedIn, FILE, DEFAULT_DIR } = require("../../lib/music-folder");
const { mountMusicFolder, there, empty } = require("../../lib/routes/music-folder");

const WIN = { RRA_WINDOWS_EXE: "C:\\Users\\a\\Rouen.exe", RRA_VIA_LAUNCHER: "1" };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rouen-music-"));
const quiet = { log: () => {} };

test("at start: MUSIC_DIR from the environment wins, everywhere", () => {
  const data = tmp();
  save(data, "/somewhere/else");
  assert.deepEqual(atStart({ MUSIC_DIR: "/music" }, data, quiet), { dir: "/music", from: "env" });
  assert.deepEqual(atStart(Object.assign({ MUSIC_DIR: "  E:\\Tunes " }, WIN), data, quiet), { dir: "E:\\Tunes", from: "env" });
});

test("at start: off the Windows install, a saved folder is not read; /music as before", () => {
  const data = tmp();
  fs.writeFileSync(path.join(data, FILE), JSON.stringify({ dir: "/srv/music" }));
  assert.deepEqual(atStart({}, data, quiet), { dir: DEFAULT_DIR, from: "default" });
  assert.deepEqual(atStart({ RRA_WINDOWS_EXE: "  " }, data, quiet), { dir: DEFAULT_DIR, from: "default" });
});

test("at start on Windows: the saved folder; none saved, /music", () => {
  const data = tmp();
  assert.deepEqual(atStart(WIN, data, quiet), { dir: DEFAULT_DIR, from: "default" }, "nothing kept");
  fs.writeFileSync(path.join(data, FILE), JSON.stringify({ dir: "D:\\Music" }));
  assert.deepEqual(atStart(WIN, data, quiet), { dir: "D:\\Music", from: "saved" });
  fs.writeFileSync(path.join(data, FILE), "{ not json");
  assert.deepEqual(atStart(WIN, data, quiet), { dir: DEFAULT_DIR, from: "default" }, "a file that can't be read is none");
  fs.writeFileSync(path.join(data, FILE), JSON.stringify({ dir: "" }));
  assert.deepEqual(atStart(WIN, data, quiet), { dir: DEFAULT_DIR, from: "default" }, "emptied is none");
});

test("at start on Windows: a folder moved forgets the old one's albums once, then leaves the walk's record alone", () => {
  const data = tmp();
  const albums = path.join(data, "local-albums.json");
  fs.writeFileSync(albums, JSON.stringify({ keys: ["old"] }));
  const lines = [];
  assert.equal(save(data, "D:\\Music"), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, FILE), "utf8")), { dir: "D:\\Music", moved: true });
  assert.deepEqual(atStart(WIN, data, { log: (l) => lines.push(l) }), { dir: "D:\\Music", from: "saved" });
  assert.equal(fs.existsSync(albums), false, "the old folder's albums were kept");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, FILE), "utf8")), { dir: "D:\\Music" }, "moved still set");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[music\] music folder changed to D:\\Music/);
  fs.writeFileSync(albums, JSON.stringify({ keys: ["new"] }));
  atStart(WIN, data, { log: (l) => lines.push(l) });
  assert.equal(fs.existsSync(albums), true, "the next start forgot the new folder's albums too");
  assert.equal(lines.length, 1);
  assert.equal(fs.existsSync(path.join(data, FILE + ".tmp")), false, "written through a temporary file, then renamed");
});

test("at start: a moved record that can't be cleared is said, kept moved, and the folder still read", () => {
  const data = tmp();
  save(data, "D:\\Music");
  const lines = [];
  const broken = Object.assign({}, fs, { rmSync: () => { throw new Error("EBUSY"); } });
  assert.deepEqual(atStart(WIN, data, { fs: broken, log: (l) => lines.push(l) }), { dir: "D:\\Music", from: "saved" });
  assert.deepEqual(lines, ["[music] couldn't clear the old folder's record: EBUSY"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, FILE), "utf8")), { dir: "D:\\Music", moved: true },
    "the next start would not try again");
});

test("at start: cleared but not kept as read is said apart from the change", () => {
  const data = tmp();
  fs.writeFileSync(path.join(data, "local-albums.json"), "{}");
  save(data, "D:\\Music");
  const lines = [];
  const broken = Object.assign({}, fs, { renameSync: () => { throw new Error("EPERM"); } });
  assert.deepEqual(atStart(WIN, data, { fs: broken, log: (l) => lines.push(l) }), { dir: "D:\\Music", from: "saved" });
  assert.equal(fs.existsSync(path.join(data, "local-albums.json")), false);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], "[music] couldn't keep the music folder as read: EPERM");
  assert.match(lines[1], /^\[music\] music folder changed to D:\\Music/);
});

test("save: the same folder again changes nothing; another is kept as moved", () => {
  const data = tmp();
  assert.equal(savedIn(data), "");
  assert.equal(save(data, ""), false, "none, when none was kept");
  assert.equal(fs.existsSync(path.join(data, FILE)), false);
  assert.equal(save(data, "D:\\Music"), true);
  atStart(WIN, data, quiet);
  assert.equal(save(data, "D:\\Music"), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, FILE), "utf8")), { dir: "D:\\Music" }, "rewritten by the same folder");
  assert.equal(save(data, ""), true, "emptied is a change");
  assert.equal(savedIn(data), "");
});

test("check: whole, there, and a folder; quotes off; nothing is none", async () => {
  const dir = tmp();
  const file = path.join(dir, "a.flac");
  fs.writeFileSync(file, "x");
  assert.deepEqual(await check(dir), { dir });
  assert.deepEqual(await check('  "' + dir + '"  '), { dir }, "File Explorer's Copy as path");
  assert.deepEqual(await check(dir + path.sep), { dir }, "a trailing separator");
  assert.deepEqual(await check(""), { dir: "" });
  assert.deepEqual(await check('""'), { dir: "" });
  assert.deepEqual(await check(undefined), { dir: "" });
  assert.deepEqual(await check(42), { dir: "" });
  assert.match(String((await check("Music")).error), /^Give the folder's whole path, as File Explorer shows it: D:\\Music, or \\\\NAS\\Music/);
  assert.equal((await check(path.join(dir, "gone"))).error, "Rouen can't find or open " + path.join(dir, "gone") + " on this computer.");
  assert.equal((await check(file)).error, file + " is a file, not a folder.");
  let synced = 0;
  const slow = Object.assign({}, fs, { statSync: () => { synced++; return fs.statSync(dir); } });
  assert.deepEqual(await check(dir, { fs: slow }), { dir });
  assert.equal(synced, 0, "the folder asked on the server's own thread");
});

test("there: a folder is, a file or nothing isn't", async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "f"), "x");
  assert.deepEqual([await there(dir), await there(path.join(dir, "f")), await there(path.join(dir, "gone"))], [true, false, false]);
});

/** The routes, mounted on a fake app; each call waits for its route to answer. */
function mounted(o) {
  const routes = {};
  const exits = [];
  const asked = [];
  const app = { get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  mountMusicFolder(app, Object.assign({ music: { dir: "/music", from: "default" }, updating: () => false, env: WIN,
    dataDir: tmp(), exit: (c) => exits.push(c), there: (d) => { asked.push(d); return Promise.resolve(false); },
    empty: () => Promise.resolve(false) }, o));
  const call = async (k, body) => {
    const res = { code: 200, body: null, headers: {}, status(c) { this.code = c; return this; },
      json(b) { this.body = b; return this; }, set(h, v) { this.headers[h] = v; return this; } };
    await routes[k]({ body }, res);
    return res;
  };
  return { call, exits, asked };
}

test("GET: the folder this run reads, where from, whether it is there; can only on the Windows install by its launcher", async () => {
  let m = mounted({});
  let r = await m.call("GET /api/music-folder");
  assert.deepEqual(r.body, { can: true, docker: false, from: "default", dir: "", mounted: false });
  assert.equal(r.headers["Cache-Control"], "no-cache");
  assert.deepEqual(m.asked, [], "/music read on a Windows drive is not a folder chosen, and not asked");
  m = mounted({ music: { dir: "D:\\Music", from: "saved" }, there: (d) => Promise.resolve(d === "D:\\Music") });
  r = await m.call("GET /api/music-folder");
  assert.deepEqual(r.body, { can: true, docker: false, from: "saved", dir: "D:\\Music", mounted: true, empty: false, albums: null });
  r = await mounted({ music: { dir: "/music", from: "env" }, there: () => Promise.resolve(true), env: {} }).call("GET /api/music-folder");
  assert.deepEqual(r.body, { can: false, docker: false, from: "env", dir: "/music", mounted: true, empty: false, albums: null },
    "neither Windows nor Docker (Rouen Lite, a plain npm start): no page");
  r = await mounted({ env: { RRA_WINDOWS_EXE: "C:\\Rouen.exe" } }).call("GET /api/music-folder");
  assert.equal(r.body.can, false, "not run by its launcher: a restart would not come back");
});

test("GET on Docker (2.1.4-t1): /music is the folder unnamed; there or not, empty or not, and the albums found in it", async () => {
  const DOCKER = { DOCKER: "1" };
  let m = mounted({ env: DOCKER });
  let r = await m.call("GET /api/music-folder");
  assert.deepEqual(r.body, { can: false, docker: true, from: "default", dir: "/music", mounted: false },
    "no -v line: the image has no /music");
  assert.deepEqual(m.asked, ["/music"]);
  r = await mounted({ env: DOCKER, there: () => Promise.resolve(true), empty: () => Promise.resolve(true) }).call("GET /api/music-folder");
  assert.deepEqual(r.body, { can: false, docker: true, from: "default", dir: "/music", mounted: true, empty: true, albums: null },
    "a -v line naming a folder that isn't on the computer: Docker makes an empty one");
  const data = tmp();
  const rec = (o) => fs.writeFileSync(path.join(data, "local-albums.json"), typeof o === "string" ? o : JSON.stringify(o));
  m = mounted({ env: DOCKER, dataDir: data, there: () => Promise.resolve(true) });
  r = await m.call("GET /api/music-folder");
  assert.equal(r.body.albums, null, "no record: no walk has found an album yet");
  rec({ v: 2, keys: ["a", "b"], dirs: [["a", "/music/A"], ["b", "/music/B"]] });
  r = await m.call("GET /api/music-folder");
  assert.deepEqual(r.body, { can: false, docker: true, from: "default", dir: "/music", mounted: true, empty: false, albums: 2 });
  const asked = [];
  const only = (here) => mounted({ env: DOCKER, dataDir: data, there: (d) => { asked.push(d); return Promise.resolve(d === "/music" || here.includes(d)); } });
  assert.equal((await only([]).call("GET /api/music-folder")).body.albums, null,
    "a record whose folders aren't there is another folder's: the docker command changed, and the walk found nothing to write");
  assert.deepEqual(asked.filter((d) => d !== "/music"), ["/music/A", "/music/B"], "its first, middle and last, each once");
  assert.equal((await only(["/music/B"]).call("GET /api/music-folder")).body.albums, 2, "one of them there is this folder's");
  rec({ v: 1, keys: ["a"], dirs: [["a", "/music/A"]] });
  assert.equal((await m.call("GET /api/music-folder")).body.albums, null, "a record of another format: index.js rebuilds it");
  rec({ v: 2, keys: ["a"] });
  assert.equal((await m.call("GET /api/music-folder")).body.albums, null, "a record from before the walk kept folders");
  rec({ v: 2, keys: ["a"], dirs: [] });
  assert.equal((await m.call("GET /api/music-folder")).body.albums, null, "keys but no folders: a walk is due, not none found");
  rec("{ cut sho");
  assert.equal((await m.call("GET /api/music-folder")).body.albums, null, "a record cut short");
  r = await mounted({ env: Object.assign({ DOCKER: "1" }), music: { dir: "/srv/tunes", from: "env" } }).call("GET /api/music-folder");
  assert.equal(r.body.dir, "/srv/tunes", "MUSIC_DIR given to the container is the folder");
  r = await mounted({ env: DOCKER }).call("POST /api/music-folder", { dir: tmp() });
  assert.equal(r.code, 403, "the docker command gives the folder, not this page");
});

test("empty: nothing but hidden files is empty; a folder or a file in it isn't; a folder that can't be listed isn't called empty", async () => {
  const dir = tmp();
  assert.equal(await empty(dir), true);
  fs.writeFileSync(path.join(dir, ".DS_Store"), "x");
  assert.equal(await empty(dir), true, "Finder's own file");
  fs.mkdirSync(path.join(dir, "Artist"));
  assert.equal(await empty(dir), false);
  assert.equal(await empty(path.join(dir, "gone")), false);
});

test("POST: refused off Windows (403), while Windows' MUSIC_DIR decides (409) or an update installs (409); a path that is no folder said (400)", async () => {
  let m = mounted({ env: {} });
  let r = await m.call("POST /api/music-folder", { dir: tmp() });
  assert.equal(r.code, 403);
  m = mounted({ music: { dir: "E:\\Tunes", from: "env" } });
  r = await m.call("POST /api/music-folder", { dir: tmp() });
  assert.equal(r.code, 409);
  assert.match(r.body.error, /^MUSIC_DIR in Windows' environment variables decides it/);
  const dataDir = tmp();
  m = mounted({ dataDir, updating: () => true });
  r = await m.call("POST /api/music-folder", { dir: tmp() });
  assert.deepEqual([r.code, r.body], [409, { error: "An update is being installed. Save once Rouen has restarted with it." }]);
  let n = 0;
  m = mounted({ dataDir, updating: () => n++ > 0 });
  r = await m.call("POST /api/music-folder", { dir: tmp() });
  assert.equal(r.code, 409, "an update started while the folder was being looked at");
  assert.equal(savedIn(dataDir), "", "kept while an update installs");
  m = mounted({});
  r = await m.call("POST /api/music-folder", { dir: "Music" });
  assert.equal(r.code, 400);
  assert.match(r.body.error, /^Give the folder's whole path/);
  await new Promise((res) => { setTimeout(res, 450); });
  assert.deepEqual(m.exits, []);
});

test("POST: a new folder kept, answered, then the update's restart; the same one again, nothing", async () => {
  const dataDir = tmp();
  const dir = tmp();
  const m = mounted({ dataDir });
  let r = await m.call("POST /api/music-folder", { dir: '"' + dir + '"' });
  assert.deepEqual([r.code, r.body], [200, { ok: true, dir, restarting: true }]);
  assert.equal(savedIn(dataDir), dir);
  assert.deepEqual(m.exits, [], "the answer goes first");
  await new Promise((res) => { setTimeout(res, 450); });
  assert.deepEqual(m.exits, [75], "restarted as an update restarts (the launcher starts index.js again)");
  r = await m.call("POST /api/music-folder", { dir });
  assert.deepEqual(r.body, { ok: true, dir, restarting: false });
  await new Promise((res) => { setTimeout(res, 450); });
  assert.deepEqual(m.exits, [75]);
});

test("POST: a folder that can't be kept is said (500), and nothing restarts", async () => {
  const dataDir = path.join(tmp(), "a-file");
  fs.writeFileSync(dataDir, "x");   // the data folder is a file: nothing can be written in it
  const m = mounted({ dataDir });
  const r = await m.call("POST /api/music-folder", { dir: tmp() });
  assert.equal(r.code, 500);
  assert.match(r.body.error, /^Rouen couldn't keep it: /);
  await new Promise((res) => { setTimeout(res, 450); });
  assert.deepEqual(m.exits, []);
});

test("index.js: MUSIC_DIR is the folder read at start, and Setup → Music folder is mounted with it", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
  assert.match(src, /\nconst MUSIC = musicFolder\.atStart\(process\.env, path\.join\(__dirname, "data"\)\);\nconst MUSIC_DIR = MUSIC\.dir;\n/);
  assert.ok(!/process\.env\.MUSIC_DIR/.test(src), "MUSIC_DIR read from the environment around the start");
  assert.match(src, /\nmountMusicFolder\(app, \{ music: MUSIC, updating: \(\) => \/\^\(downloading\|extracting\|restarting\)\$\/\.test\(updater\.getStatus\(\)\.apply\.phase\) \}\);/);
  assert.equal(src.indexOf("MUSIC_DIR"), src.indexOf("const MUSIC_DIR = MUSIC.dir;") + "const ".length, "MUSIC_DIR named before it is read");
});

test("the walk's record is read in the format index.js writes it", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
  const route = fs.readFileSync(path.join(__dirname, "..", "..", "lib", "routes", "music-folder.js"), "utf8");
  assert.equal(route.match(/const RECORD_VERSION = (\d+);/)[1], src.match(/const SOURCE_KEY_VERSION = (\d+);/)[1]);
});

test("the updater's phases while it installs are the ones index.js waits out", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "lib", "updater.js"), "utf8");
  assert.match(src, /const busy = \["downloading", "extracting", "restarting"\];/);
});
