"use strict";
// GET /api/labels/logo-image/:filename and GET /api/labels/logo-candidates, mounted (lib/routes/label-logos.js, moved out
// of index.js unchanged in 2.0.10-t38): a cached logo by its file name alone, and Discogs' candidates for the picker —
// the search's own images first, else the best-named label's images. Each test was broken on purpose once and failed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { mountLabelLogos } = require("../../lib/routes/label-logos");

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

function rig(o = {}) {
  const routes = {}; const asked = []; let waits = 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "logos-"));
  dirs.push(dir);
  mountLabelLogos({ get: (p, h) => { routes[p] = h; } }, {
    dir, token: () => (o.token === undefined ? "tok" : o.token), userAgent: "Rouen-test",
    wait: async () => { waits++; },
    http: async (url, headers) => { asked.push([url, headers]); if (o.fail) throw new Error("Discogs down"); return url.includes("/labels/") ? o.label : o.search; },
    groupKey: (n) => n.toLowerCase().replace(/ (records|ltd)/g, ""), searchTerm: (n) => n.replace(/&/g, "and"),
  });
  const call = async (p, req) => {
    let status = 200, out = null, file = null, ended = false;
    const res = { status(s) { status = s; return res; }, json(b) { out = b; return res; }, sendFile(f) { file = f; return res; }, end() { ended = true; return res; } };
    await routes[p](Object.assign({ query: {}, params: {} }, req), res);
    return { status, out, file, ended };
  };
  return { call, asked, dir, waits: () => waits };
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

test("index.js mounts it with the token read on each request, the logo cache and the Discogs limiter", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
  assert.match(src, /mountLabelLogos\(app, \{ dir: path\.join\(__dirname, "data", "cache", "logos"\), token: \(\) => discogsToken, userAgent: MB_USER_AGENT,\s+wait: discogsWait, http: httpJson, groupKey: labelGroupKey, searchTerm: sanitizeDiscogsSearchTerm \}\);/);
  assert.doesNotMatch(src, /app\.get\("\/api\/labels\/logo-(candidates|image)/, "left in index.js as well");
});
