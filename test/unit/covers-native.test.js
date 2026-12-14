"use strict";
// ---------------------------------------------------------------------------
// Covers from your server itself (dev/design/native-remote.md §18.2, 2.0.9): the server's own image key (eight
// letters, its protocol's broker:///image/<key>…) fetched from its own web server at
// /mobile/1/api/image/<key>.<size>.jpg (Server.ev_http_get_image in the decompiled server), the official image
// service when that fails or the cover has no key of the server's. lib/roon-direct/images.js and lib/covers.js.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { createImages, isNativeKey, imageUrl } = require("../../lib/roon-direct/images");
const { createCovers } = require("../../lib/covers");

/** A fake http.get: answers each URL from `pages` ({ status, body, type }), and records what was asked. */
function fakeGet(pages, asked) {
  return (url, cb) => {
    asked.push(url);
    const req = new EventEmitter();
    req.setTimeout = () => req;
    req.destroy = (e) => req.emit("error", e);
    setImmediate(() => {
      const p = pages[url];
      if (!p) return req.emit("error", new Error("ECONNREFUSED"));
      const res = new EventEmitter();
      res.statusCode = p.status;
      res.headers = { "content-type": p.type || "image/jpeg" };
      res.resume = () => {};
      cb(res);
      setImmediate(() => { if (p.body) res.emit("data", Buffer.from(p.body)); res.emit("end"); });
    });
    return req;
  };
}

test("the server's own key, and its address on the server's web server as its apps ask it", () => {
  assert.equal(isNativeKey("tzqgaaaa"), true);
  assert.equal(isNativeKey("0123456789abcdef0123456789abcdef"), false, "an official image_key");
  assert.equal(isNativeKey("tzqgaaa"), false);
  assert.equal(isNativeKey("TZQGAAAA"), false);
  assert.equal(imageUrl("10.0.0.5", 9330, "tzqgaaaa", 500), "http://10.0.0.5:9330/mobile/1/api/image/tzqgaaaa.500.jpg");
  assert.equal(imageUrl("fe80::1", 9330, "tzqgaaaa", 120.4), "http://[fe80::1]:9330/mobile/1/api/image/tzqgaaaa.120.jpg");
  assert.throws(() => imageUrl("10.0.0.5", 9330, "../../x", 500));
});

test("a picture fetched from the server; a 404, an empty body and no address are refusals", async () => {
  const asked = [];
  const get = fakeGet({
    "http://h:9330/mobile/1/api/image/aaaaaaaa.500.jpg": { status: 200, body: "JPEG" },
    "http://h:9330/mobile/1/api/image/bbbbbbbb.500.jpg": { status: 404 },
    "http://h:9330/mobile/1/api/image/cccccccc.500.jpg": { status: 200, body: "" },
  }, asked);
  const im = createImages({ host: () => "h", port: () => 9330, get });
  const pic = await im.fetch("aaaaaaaa", 500);
  assert.equal(pic.body.toString(), "JPEG");
  assert.equal(pic.content_type, "image/jpeg");
  await assert.rejects(im.fetch("bbbbbbbb", 500), /404/);
  await assert.rejects(im.fetch("cccccccc", 500), /empty/);
  await assert.rejects(createImages({ host: () => null, port: () => 9330, get }).fetch("aaaaaaaa", 500), /address/);
});

/** The cover store over a fake server and a fake official image service. */
function store(o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "covers-"));
  const calls = { native: [], official: [] };
  const index = { albums: o.albums || [], builtAt: 1, covers: new Map(o.covers || []) };
  const c = createCovers({
    dir, core: () => (o.core === false ? null : {}), connected: () => o.core !== false || o.native !== false, indexBuilt: () => true, index: () => index, gapMs: 0, log: () => {},
    official: async (key, opts) => { calls.official.push([key, opts.width]); if ((o.officialMissing || []).includes(key)) throw new Error("nope"); return { content_type: "image/jpeg", body: Buffer.from("OFF:" + key) }; },
    native: () => (o.native === false ? null : { fetch: async (key, size) => { calls.native.push([key, size]); if ((o.nativeMissing || []).includes(key)) throw new Error("404"); return { content_type: "image/jpeg", body: Buffer.from("OWN:" + key) }; } }),
  });
  return { c, calls, dir, index };
}

test("THE one: a cover by the server's own key comes from the server itself, its official twin never asked", async () => {
  const { c, calls } = store({ covers: [["aaaaaaaa", "off1"]] });
  const pic = await c.fetchCover("aaaaaaaa", 400);
  assert.equal(pic.body.toString(), "OWN:aaaaaaaa");
  assert.equal(pic.via, "roon");
  assert.deepEqual(calls.official, []);
});

test("an official key whose album the library paired comes from the server too, by the album's own key", async () => {
  const { c, calls } = store({ covers: [["aaaaaaaa", "off1"]] });
  const pic = await c.fetchCover("off1", 500);
  assert.equal(pic.body.toString(), "OWN:aaaaaaaa");
  assert.deepEqual(calls.native, [["aaaaaaaa", 500]]);
  assert.deepEqual(calls.official, []);
});

test("the server's way failing, or a key it has no twin for, the official image service", async () => {
  const s = store({ covers: [["aaaaaaaa", "off1"]], nativeMissing: ["aaaaaaaa"] });
  assert.equal((await s.c.fetchCover("aaaaaaaa", 400)).body.toString(), "OFF:off1", "the server's key, by its official twin");
  assert.equal((await s.c.fetchCover("off1", 400)).via, "official");
  const t = store({});
  assert.equal((await t.c.fetchCover("off2", 400)).body.toString(), "OFF:off2", "an official key nothing pairs");
  assert.deepEqual(t.calls.native, []);
  const u = store({ nativeMissing: ["zzzzzzzz"] });
  assert.equal((await u.c.fetchCover("zzzzzzzz", 400)).body.toString(), "OFF:zzzzzzzz",
    "the server's key, not on the server and with no twin: offered to the official service by itself");
  await assert.rejects(store({ nativeMissing: ["zzzzzzzz"], officialMissing: ["zzzzzzzz"] }).c.fetchCover("zzzzzzzz", 400),
    "neither has it: refused");
});

test("not paired: the server's own covers still come; an official key does not", async () => {
  const { c } = store({ core: false });
  assert.equal((await c.fetchCover("aaaaaaaa", 400)).via, "roon");
  await assert.rejects(c.fetchCover("off2", 400), /Not paired/);
});

test("the prewarm stores each album's tile master from the server by its own key, the official service for the rest", async () => {
  const { c, calls, dir } = store({ albums: [{ image_key: "off1" }, { image_key: "off2" }, { image_key: null }],
    covers: [["aaaaaaaa", "off1"]] });
  await c.prewarm();
  assert.deepEqual(calls.native, [["aaaaaaaa", 500]]);
  assert.deepEqual(calls.official, [["off2", 500]]);
  const files = fs.readdirSync(dir).sort();
  assert.equal(files.length, 2);
  assert.equal(fs.readFileSync(path.join(dir, Buffer.from("off1").toString("base64url") + ".jpg")).toString(), "OWN:aaaaaaaa");
});

test("/api/image: a cover from the server, the disk store, 404 when nothing has it, 503 with no way at all", async () => {
  const routes = {};
  const s = store({ covers: [["aaaaaaaa", "off1"]], officialMissing: ["gone"] });
  s.c.mount({ get: (p, h) => { routes[p] = h; } });
  const ask = (key, size) => new Promise((resolve) => {
    const out = { status: 200, headers: {} };
    const res = { set: (k, v) => { out.headers[k] = v; }, send: (b) => { out.body = b; resolve(out); },
      status: (n) => { out.status = n; return { end: () => resolve(out) }; } };
    routes["/api/image/:image_key"]({ params: { image_key: key }, query: size ? { size: String(size) } : {} }, res);
  });
  const a = await ask("aaaaaaaa", 120);
  assert.equal(a.body.toString(), "OWN:aaaaaaaa");
  assert.equal(a.headers["Content-Type"], "image/jpeg");
  assert.equal((await ask("gone", 120)).status, 404);
  const none = store({ core: false, native: false });
  const r2 = {};
  none.c.mount({ get: (p, h) => { r2[p] = h; } });
  const st = await new Promise((resolve) => {
    r2["/api/image/:image_key"]({ params: { image_key: "off9" }, query: { size: "120" } },
      { set() {}, send() {}, status: (n) => ({ end: () => resolve(n) }) });
  });
  assert.equal(st, 503);
  const unpaired = store({ core: false });
  const r3 = {};
  unpaired.c.mount({ get: (p, h) => { r3[p] = h; } });
  const body = await new Promise((resolve) => {
    r3["/api/image/:image_key"]({ params: { image_key: "aaaaaaaa" }, query: { size: "120" } },
      { set() {}, send: (b) => resolve(b.toString()), status: (n) => ({ end: () => resolve(n) }) });
  });
  assert.equal(body, "OWN:aaaaaaaa", "not paired, the server's own cover is still served");
});

test("a server trickling bytes is cut off by the whole fetch's bound, not only by a silence", { timeout: 3000 }, async () => {
  const get = (url, cb) => {
    const req = new EventEmitter();
    req.setTimeout = () => req;
    let tick;
    req.destroy = (e) => { clearInterval(tick); req.emit("error", e); };
    setImmediate(() => {
      const res = new EventEmitter();
      res.statusCode = 200; res.headers = {}; res.resume = () => {};
      cb(res);
      // unref: a fetch never cut off fails the test by its timeout, not by holding the run open for ever.
      tick = setInterval(() => res.emit("data", Buffer.from("x")), 10);
      tick.unref();
    });
    return req;
  };
  const t0 = Date.now();
  await assert.rejects(createImages({ host: () => "h", port: () => 9330, get, timeoutMs: 120 }).fetch("aaaaaaaa", 500), /didn't send/);
  assert.ok(Date.now() - t0 < 1000, "cut off at its bound");
});

test("/api/image: a server's key with an official twin is stored once, under the twin prewarm keeps", async () => {
  const routes = {};
  const s = store({ covers: [["aaaaaaaa", "off1"]], albums: [{ image_key: "off1" }] });
  s.c.mount({ get: (p, h) => { routes[p] = h; } });
  const ask = (key) => new Promise((resolve) => {
    routes["/api/image/:image_key"]({ params: { image_key: key }, query: { size: "400" } },
      { set() {}, send: (b) => resolve(b.toString()), status: (n) => ({ end: () => resolve(n) }) });
  });
  assert.equal(await ask("aaaaaaaa"), "OWN:aaaaaaaa");
  await new Promise((r) => { setTimeout(r, 30); });
  assert.deepEqual(fs.readdirSync(s.dir).filter((f) => f.endsWith(".jpg")), [Buffer.from("off1").toString("base64url") + ".jpg"]);
  assert.equal(await ask("off1"), "OWN:aaaaaaaa", "the twin's request is served from the same copy");
  assert.equal(s.calls.native.length, 1, "fetched once");
  await s.c.prewarm();
  assert.equal(s.calls.native.length, 1, "prewarm keeps it: nothing pruned, nothing fetched again");
});

test("/api/image: not paired, a cover only the official service could give is unavailable (503), not missing", async () => {
  const routes = {};
  const s = store({ core: false, nativeMissing: ["zzzzzzzz"] });
  s.c.mount({ get: (p, h) => { routes[p] = h; } });
  const st = await new Promise((resolve) => {
    routes["/api/image/:image_key"]({ params: { image_key: "off9" }, query: { size: "120" } },
      { set() {}, send() { resolve(200); }, status: (n) => ({ end: () => resolve(n) }) });
  });
  assert.equal(st, 503);
});

test("/api/image: a server's key is served from its twin's prewarmed tile with the server and the Core both away", async () => {
  const routes = {};
  const s = store({ covers: [["aaaaaaaa", "off1"]], core: false, native: false });
  fs.writeFileSync(path.join(s.dir, Buffer.from("off1").toString("base64url") + ".jpg"), "DISK");
  s.c.mount({ get: (p, h) => { routes[p] = h; } });
  const got = await new Promise((resolve) => {
    routes["/api/image/:image_key"]({ params: { image_key: "aaaaaaaa" }, query: { size: "400" } },
      { set() {}, send: (b) => resolve(b.toString()), status: (n) => ({ end: () => resolve(n) }) });
  });
  assert.equal(got, "DISK");
});

test("the official key paired with one of the server's own (a zone's now playing says it, lib/zone-live.js); none for another", () => {
  const { c } = store({ covers: [["aaaaaaaa", "off1"]] });
  assert.equal(c.officialKeyFor("aaaaaaaa"), "off1");
  assert.equal(c.officialKeyFor("bbbbbbbb"), null, "not paired");
  assert.equal(c.officialKeyFor("off1"), null, "an official key has no twin of its own");
});
