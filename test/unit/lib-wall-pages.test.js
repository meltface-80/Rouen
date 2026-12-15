"use strict";
// ---------------------------------------------------------------------------
// The Library wall's first page kept on the device (public/lib-wall-pages.js, 2.0.10-t42,
// dev/design/device-cache.md §3.2): kept for the view it was read in, one view at a time; drawn at once when the wall
// opens in that view, then the live page painted over it tile by tile (the same tiles stay); never kept from a 503,
// an error, an empty page or a later page; a re-read keeps its first page too. The DOM half (the real wall, its tiles
// and a profile switch) is test/dom/library-wall-kept.test.js.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "../../public/lib-wall-pages.js"), "utf8");
const KEPT = "rra-libwall-v1";
const VIEW = "sort=title&dir=asc";

function storage({ full = false, blocked = false } = {}) {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) { if (full) throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" }); m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    blocked,
    map: m,
  };
}

const album = (i, title) => ({ offset: i, title: title || "Album " + i, subtitle: "Artist", image_key: "k" + i });
const albums = (n, from = 0) => Array.from({ length: n }, (_, i) => album(from + i));

/**
 * The wall as app.js gives it: a grid of tiles (paintRow keeps a tile whose key is the same, as app.js's does), the
 * banner, the count, and /api/library/albums answering from `lib` (or a status), each answer when the test says.
 */
function setup({ store = storage(), page = 3, lib = albums(5), total } = {}) {
  const window = {};
  if (store.blocked) Object.defineProperty(window, "localStorage", { get() { throw new Error("SecurityError"); } });
  else window.localStorage = store;
  let built = 0;
  const grid = { kids: [], set innerHTML(_) { this.kids = []; }, appendChild(f) { this.kids.push(...f.kids); } };
  const html = { offline: false };   // offline.js's "rouen-offline": the app answering from the phone
  const document = { createDocumentFragment: () => ({ kids: [], appendChild(x) { this.kids.push(x); } }), querySelector: () => null,
    documentElement: { classList: { contains: (c) => c === "rouen-offline" && html.offline } } };
  const net = { lib, total, status: 200, calls: [], hold: null, holdBody: null };
  const fetch = async (url) => {
    net.calls.push(url);
    if (net.hold) await net.hold;
    const q = new URLSearchParams(url.split("?")[1]);
    const off = +q.get("offset"), count = +q.get("count");
    const status = net.status;
    const body = status === 200 ? { albums: net.lib.slice(off, off + count), total: net.total === undefined ? net.lib.length : net.total }
      : { error: status === 503 ? "Reading your library…" : "no" };
    const hold = net.holdBody;
    return { status, ok: status === 200, json: async () => { if (hold) await hold; return JSON.parse(JSON.stringify(body)); } };
  };
  vm.runInNewContext(SRC, { window, document, fetch, JSON, Array, Math, Error, URLSearchParams });
  const wall = { offset: 0, loading: false, done: false, seq: 0, total: 0, readStamp: null };
  const ui = { banner: [], count: [], active: true, labels: false, view: VIEW, painted: 0 };
  const pages = window.RouenLibWallPages.create({
    wall, active: () => ui.active, labels: () => ui.labels, grid, page, query: () => ui.view, stamp: () => "s",
    tile: (a) => ({ key: "libwall|" + a.offset + a.title, title: a.title, n: ++built }),
    key: (a) => "libwall|" + a.offset + a.title,
    paintRow(g, entries) {
      ui.painted++;
      const had = new Map(g.kids.map((k) => [k.key, k]));
      g.kids = entries.map((e) => had.get(e.key) || e.build());
    },
    setBanner: (msg, isError) => ui.banner.push(msg === null ? null : [msg, !!isError]),
    setCountText: (t) => ui.count.push(t),
    countText: () => "Library · " + wall.total,
  });
  /** The wall opened (or its view changed), as showLibraryWall and applyLibView do. */
  const open = async () => {
    wall.seq++; wall.offset = 0; wall.loading = false; wall.done = false;
    grid.kids = [{ key: undefined, skeleton: true }];
    const drew = pages.drawKept();
    const seq = wall.seq;
    return { drew, read: pages.fetchPage(seq, true) };
  };
  const kept = () => { const v = store.map.get(KEPT); return v === undefined ? null : JSON.parse(v); };
  // An array of this realm: a re-read's tiles are mapped from the page script's own arrays.
  const titles = () => Array.from(grid.kids, (k) => (k.skeleton ? "…" : k.title));
  return { window, pages, wall, grid, ui, net, store, open, kept, titles, html };
}

test("THE one: the first page kept, and drawn at once the next time the wall opens", async () => {
  const w = setup();
  let o = await w.open();
  assert.equal(o.drew, false, "nothing kept yet");
  assert.deepEqual(w.titles(), ["…"], "the skeletons stay until the page comes");
  await o.read;
  assert.deepEqual(w.titles(), ["Album 0", "Album 1", "Album 2"]);
  assert.deepEqual(w.kept(), { view: VIEW, albums: albums(3), total: 5 }, "the first page, for the view it was read in");

  w.ui.banner.push(["Roon Core disconnected", true]);   // a banner up when the wall opens
  const counts = w.ui.count.length;
  w.net.hold = new Promise(() => {});   // the live page never comes
  o = await w.open();
  assert.equal(o.drew, true);
  assert.deepEqual(w.titles(), ["Album 0", "Album 1", "Album 2"], "the kept page not drawn before the live one");
  assert.equal(w.wall.total, 5, "the count is the kept page's");
  assert.deepEqual(w.ui.count.slice(counts), ["Library · 5"], "the count not said for the kept page");
  assert.equal(w.ui.banner.at(-1), null, "an earlier banner left over the kept page");
  assert.equal(w.wall.offset, 0, "the kept page counted as read: the scroll would ask for the next page from it");
  assert.equal(w.wall.loading, true, "the live page still on its way");
});

test("the live page painted over the kept one: the same tiles stay, a changed one is drawn anew", async () => {
  const w = setup();
  await (await w.open()).read;
  const before = w.grid.kids.slice();
  w.net.lib = [album(0), album(1, "Album 1 (Remastered)"), album(2), album(3)];
  let release;
  w.net.hold = new Promise((r) => { release = r; });
  const o = await w.open();
  assert.equal(o.drew, true);
  const kept = w.grid.kids.slice();
  assert.notEqual(kept[0], before[0], "precondition: the kept page is built from the kept copy");
  w.ui.banner.push(["Roon Core disconnected", true]);   // a banner put up while the live page is on its way
  release();
  await o.read;
  assert.deepEqual(w.titles(), ["Album 0", "Album 1 (Remastered)", "Album 2"]);
  assert.equal(w.grid.kids[0], kept[0], "a tile that is the same was drawn again (the wall flickers, a tap is lost)");
  assert.equal(w.grid.kids[2], kept[2]);
  assert.notEqual(w.grid.kids[1], kept[1], "a changed album left as it was kept");
  assert.equal(w.wall.offset, 3);
  assert.equal(w.wall.total, 4, "the live total over the kept one");
  assert.equal(w.ui.count.at(-1), "Library · 4");
  assert.equal(w.ui.banner.at(-1), null, "a banner left over the live page");
  assert.deepEqual(w.kept().albums.map((a) => a.title), ["Album 0", "Album 1 (Remastered)", "Album 2"], "the live page kept in its place");
  assert.equal(w.kept().total, 4);
  await w.pages.fetchPage(w.wall.seq, false);
  assert.deepEqual(w.titles(), ["Album 0", "Album 1 (Remastered)", "Album 2", "Album 3"], "the next page appended after it");
  assert.equal(w.kept().albums.length, 3, "a later page kept as the first");
});

test("a wall opened with nothing kept, or after its view changed, is read as before", async () => {
  const w = setup();
  await (await w.open()).read;
  w.ui.view = "sort=plays&dir=desc";
  w.net.lib = albums(4, 10);
  const painted = w.ui.painted;
  let o = await w.open();
  assert.equal(o.drew, false, "another view's page drawn for this one");
  assert.deepEqual(w.titles(), ["…"]);
  await o.read;
  assert.equal(w.ui.painted, painted, "a page with nothing kept under it painted as over a kept one");
  assert.deepEqual(w.titles(), ["Album 10", "Album 11", "Album 12"], "the skeletons left in the wall");
  assert.deepEqual(w.kept(), { view: "sort=plays&dir=desc", albums: albums(3, 10), total: 4 }, "this view's page did not replace the other's");
  w.ui.view = VIEW;
  o = await w.open();
  assert.equal(o.drew, false, "one view kept at a time: the earlier view's page is gone");
});

test("a page drawn from the kept copy, then the view changed before its live page came", async () => {
  const w = setup();
  await (await w.open()).read;
  let release;
  w.net.hold = new Promise((r) => { release = r; });
  const first = await w.open();
  assert.equal(first.drew, true);
  w.ui.view = "sort=year";
  const second = await w.open();
  assert.equal(second.drew, false);
  release();
  w.net.hold = null;
  await first.read;
  await second.read;
  assert.deepEqual(w.titles(), ["Album 0", "Album 1", "Album 2"]);
  assert.equal(w.grid.kids.length, 3, "the dead read's tiles left in the new view's wall");
  assert.equal(w.kept().view, "sort=year");
});

test("the view changed while the kept page's live body was being read", async () => {
  const w = setup();
  await (await w.open()).read;
  let release;
  w.net.holdBody = new Promise((r) => { release = r; });
  const first = await w.open();
  assert.equal(first.drew, true);
  await new Promise((r) => { setTimeout(r, 0); });   // the answer's head is in, its body on its way
  w.net.holdBody = null;
  w.ui.view = "sort=year";
  w.net.lib = albums(3, 20);
  const second = await w.open();
  await second.read;
  release();
  await first.read;
  assert.deepEqual(w.titles(), ["Album 20", "Album 21", "Album 22"], "the dead read's page painted over the new view's");
  assert.equal(w.kept().view, "sort=year", "the dead read's page kept over the new view's");
});

test("never kept: a 503 while Roon's library is read, an error, a \"Starts with…\" page, an empty page", async () => {
  const w = setup();
  await (await w.open()).read;
  const good = JSON.stringify(w.kept());

  w.net.status = 503;
  await (await w.open()).read;
  assert.deepEqual(w.titles(), [], "the kept page left up while Roon's library is read");
  assert.deepEqual(w.ui.banner.at(-1), ["Reading your library…", true]);
  assert.equal(w.wall.done, true);
  assert.equal(JSON.stringify(w.kept()), good, "a 503 replaced the kept page");

  w.net.status = 500;
  await (await w.open()).read;
  assert.deepEqual(w.titles(), [], "the kept page left up over an error");
  assert.deepEqual(w.ui.banner.at(-1), ["Couldn’t load: HTTP 500", true]);
  assert.equal(JSON.stringify(w.kept()), good);

  w.net.status = 200;
  w.ui.view = VIEW + "&prefix=alb";
  await (await w.open()).read;
  assert.deepEqual(w.titles(), ["Album 0", "Album 1", "Album 2"]);
  assert.equal(JSON.stringify(w.kept()), good, "a page read under a \"Starts with…\" filter kept");
  w.ui.view = VIEW;

  w.net.lib = [];
  await (await w.open()).read;
  assert.deepEqual(w.titles(), [], "the kept page left up over an empty one");
  assert.deepEqual(w.ui.banner.at(-1), ["Nothing matches this focus — try clearing a filter.", false]);
  assert.equal(JSON.stringify(w.kept()), good, "an empty page kept");
});

test("2.0.10-t44: never kept while the Android app answers from the phone (offline.js): its downloads are not the wall", async () => {
  const w = setup();
  await (await w.open()).read;
  const was = w.kept();
  w.html.offline = true;
  w.net.lib = [album(0, "Heathen"), album(1, "Low")];
  await (await w.open()).read;
  assert.deepEqual(w.titles(), ["Heathen", "Low"], "precondition: the phone's page drawn");
  assert.deepEqual(w.kept(), was, "the phone's page kept as the wall's");
  await w.pages.refresh();
  assert.deepEqual(w.kept(), was, "a re-read from the phone kept as the wall's");
  w.html.offline = false;
  w.net.lib = albums(5);
  await w.window.RouenLibWallPages.refresh();
  assert.deepEqual(w.titles(), ["Album 0", "Album 1", "Album 2"], "RouenLibWallPages.refresh(): Rouen back, the wall read again where it stands");
  assert.deepEqual(w.kept(), was, "Rouen's page kept again");
  w.ui.active = false;
  const calls = w.net.calls.length;
  await w.window.RouenLibWallPages.refresh();
  assert.equal(w.net.calls.length, calls, "a wall not on show is not read");
});

test("a re-read keeps its first page, the page's length only", async () => {
  const w = setup({ lib: albums(8) });
  await (await w.open()).read;
  await w.pages.fetchPage(w.wall.seq, false);
  assert.equal(w.wall.offset, 6);
  w.net.lib = [album(0, "Album 0 (Live)"), ...albums(7, 1)];
  await w.pages.refresh();
  assert.equal(w.grid.kids.length, 6);
  assert.deepEqual(w.kept(), { view: VIEW, albums: [album(0, "Album 0 (Live)"), album(1), album(2)], total: 8 });
  w.net.lib = [];
  await w.pages.refresh();
  assert.equal(w.kept().albums.length, 3, "an empty re-read kept");
});

test("what the page's storage holds is read with care", async () => {
  const w = setup();
  for (const bad of ["{", "null", "[]", JSON.stringify({ view: VIEW, albums: "xyz" }), JSON.stringify({ view: VIEW, albums: [] }), JSON.stringify({ view: VIEW, albums: {} })]) {
    w.store.map.set(KEPT, bad);
    assert.equal((await w.open()).drew, false, "drew from " + bad);
  }
  w.store.map.set(KEPT, JSON.stringify({ view: VIEW, albums: albums(2) }));
  assert.equal((await w.open()).drew, true);
  assert.equal(w.wall.total, 2, "a kept page without its total counts its albums");

  const full = setup({ store: storage({ full: true }) });
  await (await full.open()).read;
  assert.deepEqual(full.titles(), ["Album 0", "Album 1", "Album 2"], "a full storage stopped the wall");
  assert.equal(full.kept(), null);

  const blocked = setup({ store: storage({ blocked: true }) });
  const o = await blocked.open();
  assert.equal(o.drew, false);
  await o.read;
  assert.deepEqual(blocked.titles(), ["Album 0", "Album 1", "Album 2"], "blocked storage stopped the wall");
});

test("the kept key is the one a profile switch drops (profiles.js)", () => {
  const w = setup();
  assert.equal(w.window.RouenLibWallPages.KEPT, KEPT);
  const profiles = fs.readFileSync(path.join(__dirname, "../../public/profiles.js"), "utf8");
  assert.match(profiles, new RegExp('KEPT_KEYS = \\[[^\\]]*"' + KEPT + '"'), "profiles.js no longer drops this page on a switch");
});
