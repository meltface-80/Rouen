"use strict";
// GET /api/labels/logo-image/:filename, GET /api/labels/logo-candidates and POST /api/labels/logo, mounted
// (lib/routes/label-logos.js, moved out of index.js unchanged: the reads in 2.0.10-t38, the setting in 2.0.10-t40): a
// cached logo by its file name alone; Discogs' candidates for the picker — the search's own images first, else the
// best-named label's images; and a logo set by hand, downloaded into the cache. Each test was broken on purpose once and failed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { mountLabelLogos } = require("../../lib/routes/label-logos");

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

function rig(o = {}) {
  const routes = {}; const asked = []; const fetched = []; const set = []; let waits = 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "logos-"));
  dirs.push(dir);
  const entries = new Map([["warp", { logo_url: null }]]), tried = new Set(["warp", "ecm"]);
  mountLabelLogos({ get: (p, h) => { routes[p] = h; }, post: (p, h) => { routes["POST " + p] = h; } }, {
    dir, token: () => (o.token === undefined ? "tok" : o.token), userAgent: "Rouen-test",
    wait: async () => { waits++; },
    http: async (url, headers) => { asked.push([url, headers]); if (o.fail) throw new Error("Discogs down"); return url.includes("/labels/") ? o.label : o.search; },
    groupKey: (n) => n.toLowerCase().replace(/ (records|ltd)/g, "").replace(/[^a-z]/g, ""), searchTerm: (n) => n.replace(/&/g, "and"),
    setLogo: (k, u) => { if (o.setFails) throw new Error("disk full"); set.push([k, u]); }, entries: () => entries, tried, debug: false,
    fetch: async (url, init) => {
      fetched.push([url, init.headers, init.redirect]);
      if (o.unreachable) throw new Error("timed out");
      return { headers: { get: (h) => (h === "content-type" ? (o.type === undefined ? "image/png" : o.type) : null) }, arrayBuffer: async () => new TextEncoder().encode("PNG").buffer };
    },
  });
  const call = async (p, req) => {
    let status = 200, out = null, file = null, ended = false;
    const res = { status(s) { status = s; return res; }, json(b) { out = b; return res; }, sendFile(f) { file = f; return res; }, end() { ended = true; return res; } };
    await routes[p](Object.assign({ query: {}, params: {} }, req), res);
    return { status, out, file, ended };
  };
  return { call, asked, fetched, set, entries, tried, dir, waits: () => waits };
}

test("a cached logo by its file name alone; none is a 404", async () => {
  const w = rig();
  fs.writeFileSync(path.join(w.dir, "warp.png"), "x");
  const r = await w.call("/api/labels/logo-image/:filename", { params: { filename: "../../warp.png" } });
  assert.equal(r.file, path.join(w.dir, "warp.png"), "a path past the cache's folder served");
  const none = await w.call("/api/labels/logo-image/:filename", { params: { filename: "nope.png" } });
  assert.deepEqual([none.status, none.ended, none.file], [404, true, null]);
});

test("no label: 400; no Discogs token: 400, nothing asked", async () => {
  const w = rig({ token: "" });
  assert.deepEqual((await w.call("/api/labels/logo-candidates", { query: { label: "  " } })).out, { error: "label required" });
  const r = await w.call("/api/labels/logo-candidates", { query: { label: "Warp" } });
  assert.deepEqual([r.status, r.out], [400, { error: "Discogs token not configured — add it in Settings" }]);
  assert.deepEqual(w.asked, []);
});

test("the search's own images first, a placeholder or GIF left out, six at most, through the limiter", async () => {
  const results = [{ id: 1, title: "Warp Records", cover_image: "https://i/spacer.gif" }, { id: 2, title: "Warp", thumb: "https://i/no-image.png" },
    ...Array.from({ length: 8 }, (_, i) => ({ id: 10 + i, title: "Warp " + i, cover_image: `https://i/w${i}.jpg` }))];
  const w = rig({ search: { results } });
  const r = await w.call("/api/labels/logo-candidates", { query: { label: "Warp & Co" } });
  assert.deepEqual(r.out.candidates, Array.from({ length: 6 }, (_, i) => ({ id: 10 + i, title: "Warp " + i, img: `https://i/w${i}.jpg` })));
  assert.equal(w.asked.length, 1);
  assert.equal(w.asked[0][0], "https://api.discogs.com/database/search?type=label&q=Warp%20and%20Co&per_page=25", "the search term as sanitized");
  assert.deepEqual(w.asked[0][1], { Authorization: "Discogs token=tok", "User-Agent": "Rouen-test" });
  assert.equal(w.waits(), 1);
});

test("none usable: the best-named label's own images; no label at all: none", async () => {
  const w = rig({ search: { results: [{ id: 5, title: "Warpig" }, { id: 7, title: "Warp Records Ltd" }] },
    label: { images: [{ uri: "https://i/a.gif" }, { uri: "https://i/b.jpg" }, { uri: "https://i/avatar.png" }] } });
  const r = await w.call("/api/labels/logo-candidates", { query: { label: "Warp" } });
  assert.deepEqual(r.out, { candidates: [{ title: "Warp Records Ltd", img: "https://i/b.jpg" }] }, "the exact name first, not the first result");
  assert.equal(w.asked[1][0], "https://api.discogs.com/labels/7");
  assert.equal(w.waits(), 2);
  assert.deepEqual((await rig({ search: { results: [] } }).call("/api/labels/logo-candidates", { query: { label: "Warp" } })).out, { candidates: [] });
});

test("Discogs failing is a 500 with its message", async () => {
  const r = await rig({ fail: true }).call("/api/labels/logo-candidates", { query: { label: "Warp" } });
  assert.deepEqual([r.status, r.out], [500, { error: "Discogs down" }]);
});

test("a logo set by hand: no label, no URL or a name of nothing: 400, nothing kept", async () => {
  const w = rig();
  for (const [body, error] of [[{ url: "https://i/x.png" }, "label required"], [{ label: "Warp" }, "url required"], [{ label: "!!", url: "https://i/x.png" }, "invalid label name"]]) {
    const r = await w.call("POST /api/labels/logo", { body });
    assert.deepEqual([r.status, r.out], [400, { error }]);
  }
  assert.deepEqual([w.set, w.fetched], [[], []]);
});

test("a Discogs label page: its first usable image, downloaded into the cache and kept; the tile and the lookups told", async () => {
  const w = rig({ label: { images: [{ uri: "https://i/a.gif" }, { uri: "https://i/no-image.png" }, { uri: "https://i/warp.jpg" }] } });
  const r = await w.call("POST /api/labels/logo", { body: { label: "Warp Records", url: "https://www.discogs.com/label/23528-Warp-Records/image/1" } });
  assert.deepEqual(r.out, { ok: true, storedUrl: "/api/labels/logo-image/warp.png" });
  assert.deepEqual(w.asked, [["https://api.discogs.com/labels/23528", { Authorization: "Discogs token=tok", "User-Agent": "Rouen-test" }]]);
  assert.equal(w.waits(), 1, "through the Discogs limiter");
  assert.deepEqual(w.fetched, [["https://i/warp.jpg", { "User-Agent": "Rouen-test", Accept: "image/*,*/*;q=0.8" }, "follow"]]);
  assert.equal(fs.readFileSync(path.join(w.dir, "warp.png"), "utf8"), "PNG");
  assert.deepEqual(w.set, [["warp", "/api/labels/logo-image/warp.png"]]);
  assert.equal(w.entries.get("warp").logo_url, "/api/labels/logo-image/warp.png");
  assert.deepEqual([...w.tried], ["ecm"], "its logo may be looked for again");
});

test("not an image, not reached, or Discogs down: the URL as given is kept; keeping it failing is a 500", async () => {
  const page = rig({ type: "text/html" });
  assert.deepEqual((await page.call("POST /api/labels/logo", { body: { label: "Warp", url: "https://example.com/warp" } })).out, { ok: true, storedUrl: "https://example.com/warp" });
  assert.deepEqual(page.asked, [], "not a Discogs page: Discogs never asked");
  assert.deepEqual(fs.readdirSync(page.dir), []);
  const lost = rig({ unreachable: true });
  assert.deepEqual((await lost.call("POST /api/labels/logo", { body: { label: "Warp", url: "https://i/w.png" } })).out, { ok: true, storedUrl: "https://i/w.png" });
  const down = rig({ fail: true, type: "image/webp" });
  const r = await down.call("POST /api/labels/logo", { body: { label: "Warp", url: "https://discogs.com/label/1-x" } });
  assert.deepEqual(r.out, { ok: true, storedUrl: "/api/labels/logo-image/warp.webp" }, "the page's own URL downloaded");
  assert.equal(down.fetched[0][0], "https://discogs.com/label/1-x");
  const full = await rig({ setFails: true }).call("POST /api/labels/logo", { body: { label: "Warp", url: "https://i/w.png" } });
  assert.deepEqual([full.status, full.out], [500, { error: "disk full" }]);
});

test("index.js mounts it with the token read on each request, the logo cache, the Discogs limiter and the labels' state", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
  assert.match(src, /mountLabelLogos\(app, \{ dir: path\.join\(__dirname, "data", "cache", "logos"\), token: \(\) => discogsToken, userAgent: MB_USER_AGENT,\s+wait: discogsWait, http: httpJson, groupKey: labelGroupKey, searchTerm: sanitizeDiscogsSearchTerm,\s+setLogo: setLabelLogo, entries: \(\) => labelsIndex\.map, tried: discogsLogoTried, debug: DEBUG \}\);/);
  assert.doesNotMatch(src, /app\.(get|post)\("\/api\/labels\/logo(-candidates|-image\/|")/, "left in index.js as well");
});
