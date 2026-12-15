"use strict";
// GET /api/similar, mounted (lib/routes/similar.js, moved out of index.js unchanged in 2.0.10-t32): each suggestion told where to
// go — in the library, its offset and the identity the queue is sent; not, a link per enabled service — and a failure
// is an empty row, never an error. Each test was broken on purpose once and failed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { mountSimilar } = require("../../lib/routes/similar");

function rig(o = {}) {
  const routes = {}; const asked = [];
  mountSimilar({ get: (p, h) => { routes[p] = h; } }, {
    acts: async (primary) => { asked.push(primary); if (o.fail) throw new Error("Deezer down"); return o.acts || []; },
    shareLinks: {
      primaryArtist: (a) => a.split(" & ")[0],
      localeFromAcceptLanguage: (h) => (h ? "fr" : "en"),
      serviceLinks: (artist, album, opts) => [{ service: "qobuz", url: `q:${artist}/${album}/${opts.locale}/${opts.enabled.join(",")}` }],
    },
    settings: () => ({ services: ["qobuz"] }),
    enabledServices: (links, st) => st.services,
    resolve: (title, artist) => (title === "Blue" && artist === "Joni Mitchell" ? { offset: 42, title: "Blue", subtitle: "Joni Mitchell" } : null),
  });
  const call = async (query, headers = {}) => {
    let status = 200; let out = null; const set = {};
    const res = { status(s) { status = s; return res; }, json(b) { out = b; return res; }, set(k, v) { set[k] = v; return res; } };
    await routes["/api/similar"]({ query, headers }, res);
    return { status, out, set };
  };
  return { call, asked };
}

test("no artist: 400", async () => {
  const r = await rig().call({ artist: "  " });
  assert.equal(r.status, 400);
  assert.deepEqual(r.out, { error: "artist query parameter required" });
});

test("each act told where to go: in the library by offset and identity, else a link per enabled service", async () => {
  const w = rig({ acts: [{ name: "Joni Mitchell", album: "Blue" }, { name: "Carole King", album: "Tapestry" }, { name: "Nick Drake" }] });
  const r = await w.call({ artist: "Crosby & Nash" }, { "accept-language": "fr-FR" });
  assert.deepEqual(w.asked, ["Crosby"], "the first credited act");
  assert.equal(r.set["Cache-Control"], "no-store");
  assert.deepEqual(r.out.acts, [
    { name: "Joni Mitchell", album: "Blue", in_library: true, offset: 42, library_title: "Blue", library_subtitle: "Joni Mitchell", services: [] },
    { name: "Carole King", album: "Tapestry", in_library: false, offset: null, library_title: null, library_subtitle: null,
      services: [{ service: "qobuz", url: "q:Carole King/Tapestry/fr/qobuz" }] },
    { name: "Nick Drake", in_library: false, offset: null, library_title: null, library_subtitle: null,
      services: [{ service: "qobuz", url: "q:Nick Drake//fr/qobuz" }] },
  ]);
});

test("a failure is an empty row, never an error", async () => {
  const r = await rig({ fail: true }).call({ artist: "Crosby" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.out, { acts: [] });
});

test("index.js mounts it with its own suggestions, settings and library", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
  assert.match(src, /\nmountSimilar\(app, \{ acts: suggestActs, shareLinks, settings: loadPersistedSettings, enabledServices, resolve: resolveLibraryAlbum \}\);/);
  assert.equal(src.includes('app.get("/api/similar"'), false, "moved, not copied");
});
