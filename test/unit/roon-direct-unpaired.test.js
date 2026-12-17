"use strict";
// Rouen without the extension (dev/design/native-remote.md §19.24, 2.0.10-t25): connected, alone, /api/status, the
// server's own list published alone and what its first publish starts, and index.js wired to them. Reached (§19.27,
// 2.0.10-t31): the server answering is enough for /api/status and for what talks only to the server.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createConnected, aloneStart, readingWords, READING } = require("../../lib/roon-direct/unpaired");
const { mountStatus } = require("../../lib/routes/status");

const SRC = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
const RESCAN = fs.readFileSync(path.join(__dirname, "..", "..", "lib", "routes", "labels-rescan.js"), "utf8");
const FOUND = { coreId: "c0ffee00-0000-4000-8000-000000000001", name: "Music Server" };

/** @param {{ core?: any, native?: boolean, linked?: boolean, found?: any }} o */
const world = (o) => createConnected({ core: () => o.core || null, native: () => !!o.native, linked: () => !!o.linked,
  found: () => ("found" in o ? o.found : FOUND) });

test("THE one: connected without the pairing once the server's own list is read; alone is exactly that", () => {
  const none = world({}), alone = world({ native: true }), paired = world({ core: { core_id: "p", display_name: "Paired" } }),
    both = world({ core: { core_id: "p", display_name: "Paired" }, native: true });
  assert.deepEqual([none.connected(), alone.connected(), paired.connected(), both.connected()], [false, true, true, true]);
  assert.deepEqual([none.alone(), alone.alone(), paired.alone(), both.alone()], [false, true, false, false]);
  assert.equal(world({ linked: true }).connected(), false, "the link open is not the list read");
});

test("2.0.10-t31, THE one (§19.27): reached as soon as the server answers, before its library is read", () => {
  const none = world({}), linked = world({ linked: true }), read = world({ native: true }), paired = world({ core: { core_id: "p" } });
  assert.deepEqual([none.reachable(), linked.reachable(), read.reachable(), paired.reachable()], [false, true, true, true]);
  assert.deepEqual([none.reading(), linked.reading(), read.reading(), paired.reading(), world({ native: true, linked: true }).reading(),
    world({ core: { core_id: "p" }, linked: true }).reading()], [false, true, false, false, false, false], "reading: reached, the list not read");
});

test("2.0.10-t31 (§19.27): every route's 'not paired' is said as the library being read, while it is; nothing else changes", () => {
  let reading = true;
  const mw = readingWords({ reading: () => reading });
  const answer = (status, body) => {
    let sent = null; let nexted = false;
    const res = { statusCode: status, json(b) { sent = b; return res; } };
    mw({}, res, () => { nexted = true; });
    assert.ok(nexted, "passes every request on");
    res.json(body);
    return sent;
  };
  assert.equal(READING, "Reading your library from your Roon server…");
  for (const e of ["Not paired with Roon Core yet", "Not paired with Roon Core", "Roon not connected"]) {
    assert.deepEqual(answer(503, { error: e, n: 1 }), { error: READING, n: 1 }, e);
  }
  assert.deepEqual(answer(503, { error: "No albums available" }), { error: "No albums available" }, "a route's own other words");
  assert.deepEqual(answer(500, { error: "Not paired with Roon Core yet" }), { error: "Not paired with Roon Core yet" }, "only a 503");
  assert.deepEqual(answer(200, { albums: [] }), { albums: [] });
  assert.equal(answer(503, null), null);
  reading = false;
  assert.deepEqual(answer(503, { error: "Not paired with Roon Core yet" }), { error: "Not paired with Roon Core yet" }, "no server: as it always said");
});

test("/api/status: paired is connected, via says how, the server's id and name the pairing's else the one found", async () => {
  assert.deepEqual(world({}).status(), { paired: false, via: null, core_id: null, core_name: null, reading: false });
  assert.deepEqual(world({ native: true }).status(), { paired: true, via: "server", core_id: FOUND.coreId, core_name: "Music Server", reading: false });
  assert.deepEqual(world({ native: true, found: null }).status(), { paired: true, via: "server", core_id: null, core_name: null, reading: false },
    "a list read from a server no longer answering SOOD: still connected, its name unknown");
  assert.deepEqual(world({ core: { core_id: "p", display_name: "Paired" }, native: true }).status(),
    { paired: true, via: "extension", core_id: "p", core_name: "Paired", reading: false });
  assert.deepEqual(world({ linked: true }).status(), { paired: true, via: "server", core_id: FOUND.coreId, core_name: "Music Server", reading: true },
    "2.0.10-t31: the server answering is paired for the app, its library still being read");
  assert.deepEqual(world({ core: { core_id: "p", display_name: "Paired" }, linked: true }).status(),
    { paired: true, via: "extension", core_id: "p", core_name: "Paired", reading: false }, "paired: the extension's list, never 'reading'");
  let handler = null;
  mountStatus({ get: (p, h) => { assert.equal(p, "/api/status"); handler = h; } }, { connection: world({ native: true }),
    zones: () => ({ z1: {}, z2: {} }), importing: () => false, recheckPending: () => true, checkedAt: () => 0, index: () => ({ builtAt: 5, count: 8002 }) });
  const body = await new Promise((resolve) => { handler({}, { json: resolve }); });
  assert.deepEqual(body, { paired: true, via: "server", core_id: FOUND.coreId, core_name: "Music Server", reading: false, zone_count: 2,
    library_importing: false, library_recheck_pending: true, library_checked_at: null, index_built_at: 5, index_count: 8002 });
});

test("alone: every list published; the first starts what the official first build started, said once", () => {
  const did = [];
  const publish = aloneStart({ publish: () => did.push("publish"), count: () => 8002, first: () => did.push("first"), log: (l) => did.push(l) });
  publish(); publish();
  assert.deepEqual(did, ["publish", "alone: the server's own list, 8002 albums", "first", "publish"]);
});

test("index.js: connected from the server's list read, never its cached sources; publishLibrary alone; no official walk alone", () => {
  assert.match(SRC, /const connection = createConnected\(\{ core: \(\) => core, native: \(\) => roonDirect\.albums\(\) !== null, linked: \(\) => roonLink\.session\(\) !== null,\n  found: \(\) => roonFinder\.core\(\) \}\);/);
  assert.match(SRC, /onChange: \(\) => \{ if \(publicIndex\.count\) \{ publishLibrary\(false\); harvestAlbumYears\("Roon's album list"\); \} else if \(isAlone\(\)\) publishAlone\(\); bumpLibraryMeta\(\); \},/);
  assert.match(SRC, /libraryViewCounts = showLibrary\(albumIndex, publicIndex, roonDirect\.albums\(\), indexRecord, connection\.alone\(\)\);/);
  const first = SRC.slice(SRC.indexOf("const aloneStarter = aloneStart("), SRC.indexOf("function publishAlone()"));
  for (const s of ["runFileMetadataScan(", "seedLabelsFromCache()", "startSmartPicksMaintenance()", "startDiscoverMaintenance()"]) assert.ok(first.includes(s), s);
  assert.match(SRC, /mountStatus\(app, \{ connection, zones: \(\) => zones,/);
  assert.ok(!/app\.get\("\/api\/status"/.test(SRC), "the route is status.js's alone");
});

test("index.js: unpaired, the server's own zones read again at once; Radio's own sends native first", () => {
  const at = SRC.indexOf("  core_unpaired: function () {");
  const unpaired = SRC.slice(at, SRC.indexOf("\n  }\n});", at));
  // Last, once the per-zone state is cleared: the zones' `added` hooks record afresh rather than being wiped after.
  assert.match(unpaired, /pushStatus\(\);\n    roonDirectZonesAgain\(\);[^\n]*$/);
  for (const s of ["forgetRadioZone", "scrobbleReset()", "delete zonePrevState[k]"]) assert.ok(unpaired.indexOf(s) < unpaired.indexOf("roonDirectZonesAgain()"), s);
  assert.match(SRC, /if \(enabled && connection\.connected\(\) && zones\[zoneId\]\) \{/, "turning Radio on starts it alone");
  assert.match(SRC, /function roonDirectZonesAgain\(\) \{ const s = roonLink\.session\(\); if \(s && s\.graph\) \{ zoneLive\.detach\(\); zoneLive\.attach\(s\.graph, \(\) => roonDirect\.keptOn\(s\)\); \} \}/);   // with what the library read kept (2.0.10-t28)
  assert.match(SRC, /transportFirst\(\)\.change_settings\(zoneId, \{ auto_radio: false \}/);
  assert.match(SRC, /transportFirst\(\)\.control\(zid, "play"/);
  assert.ok(!/core\.services\.RoonApiTransport\.(control|change_settings)\(/.test(SRC), "no transport sent around native first");
});

test("index.js: the routes that work natively ask connected; the ones that still need the extension keep the pairing", () => {
  for (const m of ["mountPlay", "mountRandomPicks", "mountLabelsList", "mountAlbum", "mountShortcuts", "mountBrowseFilters",
    "mountTimeMachine", "mountHomeHistory", "mountHistoryMulti", "mountHomeUnplayed", "mountLibraryAlbums"]) {
    assert.match(SRC, new RegExp("\\n" + m + "\\(app, \\{ connected: \\(\\) => connection\\.connected\\(\\),"), m);
  }
  // 2.0.10-t31 (§19.27): what talks only to the server asks reached, so it works while the library is still being read.
  for (const m of ["mountTransport", "mountZoneDump", "mountZoneReads", "mountZoneSettings", "mountOutputStandby", "mountGroupOutputs",
    "mountAllZones", "mountTransferZone", "mountRoonPlaylist"]) {
    assert.match(SRC, new RegExp("\\n" + m + "\\(app, \\{ (core: \\(\\) => core, )?connected: \\(\\) => connection\\.reachable\\(\\),"), m);
  }
  assert.match(SRC, /streaming: \(q\) => \(connection\.reachable\(\) \? streamingSearch\.search\(q\) : Promise\.resolve\(\[\]\)\)/,
    "Roon's search of the streaming services asks only the server");
  assert.match(SRC, /const streamingSearch = createStreamingSearch\(\{ native: \(\) => \(roonLink\.session\(\) \? roonDirect\.finder : null\),/,
    "Roon's own search asked while the link is open, not only once the list is read");
  const use = SRC.indexOf('app.use("/api", readingWords(connection));');
  assert.ok(use > 0 && use < SRC.indexOf("\nmountStatus(app,") && use < SRC.indexOf("\nmountAlbum(app,") && use < SRC.indexOf("login.mount(app);"),
    "the routes' 'not paired' said as reading, before any route is mounted");
  for (const r of ['"/api/smart-picks"', '"/api/discover"', '"/api/display/content"',
    '"/api/play-unheard"', '"/api/labels/rescan"', '"/api/smart-playlist"', '"/api/user-playlists/add-albums"']) {
    const src = r === '"/api/labels/rescan"' ? RESCAN : SRC;   // lib/routes/labels-rescan.js since 2.1.3-t5
    const at = src.indexOf("app.get(" + r) >= 0 ? src.indexOf("app.get(" + r) : src.indexOf("app.post(" + r);
    assert.ok(at > 0, r);
    assert.match(src.slice(at, at + 300), /if \(!connection\.connected\(\)\) return res\.status\(503\)/, r);
  }
  assert.match(SRC, /\nmountLabelsRescan\(app, \{ enabled: \(\) => labelsEnabled, connection, /, "the rescans given the connection");
  for (const r of ['"/api/reindex"', '"/api/library/rescan"']) {
    const at = SRC.indexOf("app.get(" + r) >= 0 ? SRC.indexOf("app.get(" + r) : SRC.indexOf("app.post(" + r);
    assert.ok(at > 0, r);
    assert.match(SRC.slice(at, at + 300), /if \(!core\) return res\.status\(503\)/, r + ": still the extension's (§19.24)");
  }
});

test("the play routes answer 503 unless connected, and play alone once connected (lib/routes/play.js)", async () => {
  const { mountPlay } = require("../../lib/routes/play");
  const call = async (connected, route, body) => {
    const routes = {}; const played = [];
    mountPlay({ post: (p, h) => { routes[p] = h; } }, { connected: () => connected, parseFilter: () => null,
      playAlbumByOffset: async (offset) => { played.push(offset); return { invoked: "Play Now", offset }; },
      invokeTrackAction: async (offset) => { played.push(offset); return { ok: true }; }, sendOrderFor: (k, l) => l });
    let status = 200; let out = null;
    const res = { status(s) { status = s; return res; }, json(b) { out = b; return res; } };
    await routes[route]({ body }, res);
    return { status, out, played };
  };
  const album = { offset: 1000000, zone_or_output_id: "z", kind: "Play Now", title: "A", subtitle: "x" };
  for (const [route, body] of [["/api/play", album], ["/api/play-track", { offset: 1000000, track: 0, title: "t", zone_or_output_id: "z", kind: "Play Now" }],
    ["/api/play-multi", { items: [{ offset: 1000000 }], zone_or_output_id: "z", kind: "Play Now" }]]) {
    const r = await call(false, route, body);
    assert.equal(r.status, 503, route);
    assert.deepEqual(r.played, [], route + ": nothing sent");
  }
  const ok = await call(true, "/api/play", album);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.played, [1000000], "an album of the server's own list plays alone");
});

test("a played track again (lib/routes/queue-history-multi.js, moved out in 2.1.2-t17) still asks the pairing", async () => {
  const { mountHistoryMulti } = require("../../lib/routes/queue-history-multi");
  const call = async (connected, body, hit = { offset: 7, title: "Album", subtitle: "Artist" }) => {
    const routes = {}; const sent = [];
    mountHistoryMulti({ post: (p, h) => { routes[p] = h; } }, { connected: () => connected, resolvePlayedTrack: () => hit,
      invokeTrackAction: async (...a) => { sent.push(a); return { invoked: "Play Next", track: a[2] }; } });
    let status = 200; let out = null;
    const res = { status(st) { status = st; return res; }, json(b) { out = b; return res; } };
    await routes["/api/queue/play-history-next"]({ body }, res);
    return { status, out, sent };
  };
  const body = { zone_or_output_id: "z", track: "So What", artist: "Miles Davis", album: "Kind of Blue" };
  const off = await call(false, body);
  assert.equal(off.status, 503);
  assert.deepEqual(off.sent, [], "nothing sent unpaired");
  assert.equal((await call(true, { track: "So What" })).status, 400, "a zone is needed");
  assert.equal((await call(true, { zone_or_output_id: "z", track: " " })).status, 400, "a track is needed");
  const none = await call(true, body, null);
  assert.equal(none.status, 404);
  assert.equal(none.out.unresolved, true);
  const ok = await call(true, body);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.sent, [[7, 0, "So What", "z", "play_next", null, { title: "Album", subtitle: "Artist" }]]);
  assert.deepEqual(ok.out, { ok: true, action: "Play Next", track: "So What", album: "Album" });
  assert.doesNotMatch(SRC, /app\.post\("\/api\/queue\/play-history-next"/, "not in index.js any more");
});

test("ensureAlbumIndex alone publishes the server's list once, never walks; a pairing after alone walks at once", async () => {
  const { loadIndexFunctions } = require("../lib/extract");
  const did = [];
  const env = (alone, index, pub) => ({ albumIndex: index, publicIndex: pub, connection: { alone: () => alone },
    publishAlone: () => { did.push("alone"); index.builtAt = 1; }, buildAlbumIndex: async () => { did.push("walk"); },
    isIndexBuilt: () => index.count > 0 && index.builtAt > 0, DEBUG: false, console: { error() {}, log() {} } });
  const index = { count: 0, builtAt: 0, building: null };
  const F = loadIndexFunctions(["ensureAlbumIndex"], env(true, index, { count: 0 }));
  await F.ensureAlbumIndex(); await F.ensureAlbumIndex();
  assert.deepEqual(did, ["alone"], "an empty list is published once, not on every request; no official walk");
  did.length = 0;
  const M = loadIndexFunctions(["startIndexMaintenance"], Object.assign(env(false, { count: 8002, builtAt: 5 }, { count: 0 }), {
    stopIndexMaintenance() {}, _statusSync: "", runFileMetadataScan: async () => {}, labelsEnabled: false, seedLabelsFromCache() {},
    requestLibraryLook: () => did.push("look"), _watchTimer: 1, armLibraryWatch() {}, libraryWatchCadence: () => 0 }));
  M.startIndexMaintenance();
  assert.deepEqual(did, ["walk"], "alone's list is no official list: the pairing walks at once");
});

test("2.0.10-t26 (§19.25): album track lists read the server's own album first, wherever they are read", () => {
  for (const r of ['"/api/smart-playlist"', '"/api/user-playlists/add-albums"']) {
    const at = SRC.indexOf("app.get(" + r) >= 0 ? SRC.indexOf("app.get(" + r) : SRC.indexOf("app.post(" + r);
    const body = SRC.slice(at, SRC.indexOf("\n});", at));
    assert.ok(body.includes("await albumTracks.read(") && body.includes("for (const t of got.rows)"), r);
    assert.ok(!body.includes("loadAlbumSession"), r + ": no official read of its own");
  }
  const deep = SRC.slice(SRC.indexOf("async function deepResolveSharedEntries("), SRC.indexOf("async function deepResolveSharedEntries(") + 3000);
  assert.match(deep, /if \(!connection\.connected\(\) \|\| !pending\.length\) return;/, "the deep pass runs alone, as deep_available offers it");
  assert.match(deep, /const n = await nativeAlbum\(c\.al\.offset, null, expect\);\n\s+if \(n && !n\.hidden\) rememberAlbumTracks\(n\.album\.title, n\.album\.subtitle, n\.tracks\);\n\s+else if \(!n\) await openAlbumByOffset\(c\.al\.offset, null, null, null, expect\);/);
  assert.match(SRC, /const albumTracks = createAlbumTracks\(\{ native: \(offset, expect\) => nativeAlbum\(offset, null, expect\), official: officialAlbumTracks \}\);/);
  const off = SRC.slice(SRC.indexOf("async function officialAlbumTracks("), SRC.indexOf("async function officialAlbumTracks(") + 600);
  assert.ok(off.includes("loadAlbumSession(sk, offset, null, expect, zone)") && off.includes("track_no: trackNumberOf(t.title)"), "the official read as it was");
  assert.match(SRC, /deep_available: connection\.connected\(\) && !!missing\.length/);
  assert.match(SRC, /openAlbum: \(al\) => openNativeAlbum\(al\.offset, null, \{ title: al\.title, subtitle: al\.subtitle \}\),/);
  assert.match(SRC, /function openNativeAlbum\(offset, filter, expect\) \{ return openAlbum\(offset, filter, expect\); \}/);
  assert.match(SRC, /keyOf: playlistKeyOf, core: \(\) => core, isTrack: isTrackItem, page: playlistPageOf, keyFor: \(k\) => covers\.officialKeyFor\(k\) \|\| k,/);
});
