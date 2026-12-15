"use strict";
// lib/routes/search-library.js (2.0.9): GET /api/search, the Home search's library results, moved out of index.js unchanged.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { mountSearchLibrary } = require("../../lib/routes/search-library");

function rig(over = {}) {
  const routes = {};
  const idx = { count: 3, building: false, progress: 0 };
  const asked = [];
  mountSearchLibrary({ get: (p, h) => { routes[p] = h; } }, Object.assign({ paired: () => true, index: () => idx, ensure: async () => {},
    normalize: (s) => s.trim().toLowerCase(), albums: (q, lim) => { asked.push([q, lim]); return [{ title: "Kid A" }]; },
    labels: () => [{ name: "XL" }], labelsOn: () => true, artists: () => [{ name: "Radiohead" }] }, over));
  const get = async (query) => {
    const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes["/api/search"]({ query }, res);
    return res;
  };
  return { get, asked, idx };
}

test("search: albums, labels and artists for the words; the limit clamped to 1..100", async () => {
  const r = rig();
  assert.deepEqual((await r.get({ q: " Radio ", limit: "500" })).body,
    { query: " Radio ", count: 1, indexed: 3, results: [{ title: "Kid A" }], labels: [{ name: "XL" }], artists: [{ name: "Radiohead" }] });
  await r.get({ q: "x", limit: "0" });
  await r.get({ q: "x" });
  assert.deepEqual(r.asked, [[" Radio ", 100], ["x", 1], ["x", 60]]);
});

test("search: labels switched off, none; empty words, no search; unpaired 503; first build, building; a throw, 500", async () => {
  assert.deepEqual((await rig({ labelsOn: () => false }).get({ q: "x" })).body.labels, []);
  const e = rig();
  assert.deepEqual((await e.get({ q: "  " })).body, { query: "  ", results: [], indexed: 3 });
  assert.deepEqual(e.asked, []);
  assert.equal((await rig({ paired: () => false }).get({ q: "x" })).code, 503);
  const b = rig({ index: () => ({ count: 0, building: true, progress: 0.4 }) });
  assert.deepEqual((await b.get({ q: "x" })).body, { query: "x", results: [], building: true, progress: 0.4 });
  const t = await rig({ ensure: async () => { throw new Error("boom"); } }).get({ q: "x" });
  assert.deepEqual([t.code, t.body], [500, { error: "boom" }]);
});

test("index.js mounts both, the streaming search on Roon's finder while the link is open (2.0.10-t31), nothing without the server", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../index.js"), "utf8");
  assert.match(src, /mountSearchLibrary\(app, \{ paired: \(\) => connection\.connected\(\),/);
  assert.match(src, /createStreamingSearch\(\{ native: \(\) => \(roonLink\.session\(\) \? roonDirect\.finder : null\), browse, load,/);
  assert.match(src, /streaming: \(q\) => \(connection\.reachable\(\) \? streamingSearch\.search\(q\) : Promise\.resolve\(\[\]\)\)/);
  assert.doesNotMatch(src, /app\.get\("\/api\/search",/);
});
