"use strict";
// ---------------------------------------------------------------------------
// v2.0.3-t16: an album's versions (lib/roon-direct/versions.js, versions-probe.js, lib/routes/album-versions.js;
// dev/design/album-versions.md). The first test is the owner's read of 2026-11-10 (The Dark Side of the Moon, t13's
// probe) member for member as the server sent it — three library copies grouped (the one opened, named never pushed;
// two hidden duplicates) and two TIDAL releases — held in objects.js's graph; the rest invent values in that shape.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph, P } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { SIG, ALLOWED, playAlbumArgs, playTrackArgs } = require("../../lib/roon-direct/methods");
const { createVersions, versionsOf, formatSaid } = require("../../lib/roon-direct/versions");
const { createVersionsProbe } = require("../../lib/roon-direct/versions-probe");
const { mountAlbumVersions } = require("../../lib/routes/album-versions");
const { createServices } = require("../../lib/roon-direct/services");
const { createVersionPage } = require("../../lib/roon-direct/version-page");

const A = "Sooloos.Broker.Api.";
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const k = (type, name, t = "x") => `${t} ${A}${type}::${name}`;
const HOUSE = Buffer.from("00112233445566778899aabbccddeeff", "hex");
const OTHER = Buffer.from("ffeeddccbbaa99887766554433221100", "hex");
const lite = (graph, oid, m) => put(graph, oid, "AlbumLite", Object.fromEntries(Object.entries(m).map(([n, v]) => [k("AlbumLite", n), v])));
/** An AlternateAlbumVersion struct, inline. */
const ver = (graph, oid, m, listOid) => {
  if (m.Formats) put(graph, listOid, "DataList<string>", { $items: m.Formats });
  const s = { $type: A + "AlternateAlbumVersion", [k("AlternateAlbumVersion", "Album")]: { $ref: BigInt(oid) } };
  if (m.Version) s[k("AlternateAlbumVersion", "Version")] = m.Version;
  if (m.TrackCount !== undefined) s[k("AlternateAlbumVersion", "TrackCount")] = m.TrackCount;
  if (m.Formats) s[k("AlternateAlbumVersion", "Formats")] = { $ref: BigInt(listOid) };
  if (m.Path) s[k("AlternateAlbumVersion", "ContentLocations")] = [{ $type: A + "ContentLocation", [k("ContentLocation", "RelativePath")]: m.Path }];
  return s;
};
/** The Album GetAlbum answered: its AlternateAlbumVersions a struct of three list objects. */
function album(graph, oid, lists, extra = {}) {
  let n = 9000;
  const listRef = (items) => { const o = n++; put(graph, o, "DataList<AlternateAlbumVersion>", { $items: items }); return { $ref: BigInt(o) }; };
  put(graph, oid, "Album", Object.assign({ [k("Album", "Title")]: "The Dark Side of the Moon",
    [k("Album", "AlternateAlbumVersions")]: { $type: A + "AlternateAlbumVersions",
      [k("AlternateAlbumVersions", "LibraryGroupVersions")]: listRef(lists.group || []),
      [k("AlternateAlbumVersions", "LibraryOtherVersions")]: listRef(lists.other || []),
      [k("AlternateAlbumVersions", "StreamingVersions")]: listRef(lists.streaming || []) } },
  Object.fromEntries(Object.entries(extra).map(([n2, v]) => [k("Album", n2), v]))));
}
/** The owner's read: The Dark Side of the Moon. */
function dsotm(graph, o = {}) {
  lite(graph, 220281, { Title: "The Dark Side of the Moon", ContentSource: 1, IsDuplicate: true, IsHidden: true, LibraryAlbumId: "2270255" });
  lite(graph, 227007, { Title: "The Dark Side of the Moon", ContentSource: 1, IsDuplicate: true, IsHidden: true, LibraryAlbumId: "2842159", Version: "oan, EAC - FLAC" });
  if (!o.noStreaming) {
    lite(graph, 38323948, { Title: "The Dark Side of the Moon", ContentSource: 128, RoonReleaseId: "201662" });
    lite(graph, 38323949, { Title: "The Dark Side Of The Moon (50th Anniversary; 2023 Remaster)", ContentSource: 128, RoonReleaseId: "201918" });
  }
  album(graph, 38322294, {
    group: [ver(graph, 226343, { Version: "50th Anniversary", TrackCount: 10, Formats: ["FLAC 192kHz 24bit"], Path: "4tb/Music/Pink Floyd/The Dark Side Of The Moon (50th Anniversary) (1973)" }, 100),
      ver(graph, 227007, { Version: "oan, EAC - FLAC", TrackCount: 10, Formats: ["FLAC 44.1kHz 16bit"], Path: "4tb/Music/Pink Floyd - Discography/Pink Floyd - The Dark Side Of The Moon 1973 [EAC - FLAC] (oan)" }, 101),
      ver(graph, 220281, { TrackCount: 10, Formats: ["FLAC 96kHz 24bit"], Path: "4tb/Music/Pink Floyd/The Dark Side of the Moon (1973)" }, 102)],
    streaming: o.noStreaming ? [] : [ver(graph, 38323948, { TrackCount: 10, Formats: ["FLAC 96kHz 24bit"] }, 103),
      ver(graph, 38323949, { TrackCount: 10, Formats: ["FLAC 192kHz 24bit"] }, 104)],
  }, o.loading ? { IsLoading: true } : {});
}

test("THE one: the owner's Dark Side of the Moon, as Roon groups it — the one open, two hidden copies, two on TIDAL", () => {
  const g = new ObjectGraph();
  dsotm(g);
  const got = versionsOf(g, g.get(38322294n), "226343", new Map());
  assert.equal(got.complete, true);
  assert.deepEqual(got.versions.map((v) => [v.id, v.group, v.name, v.format, v.tracks, v.where, v.hidden, v.current]), [
    ["o226343", "library", "50th Anniversary", "FLAC 192kHz 24-bit", 10, "Library", false, true],
    ["l2842159", "library", "oan, EAC - FLAC", "FLAC 44.1kHz 16-bit", 10, "Library", true, false],
    ["l2270255", "library", "The Dark Side of the Moon (1973)", "FLAC 96kHz 24-bit", 10, "Library", true, false],
    ["s201662", "streaming", "Version 4", "FLAC 96kHz 24-bit", 10, "TIDAL", false, false],
    ["s201918", "streaming", "The Dark Side Of The Moon (50th Anniversary; 2023 Remaster)", "FLAC 192kHz 24-bit", 10, "TIDAL", false, false],
  ], "named by Version, else a title of its own, else its folder, else its place; a library copy known by its LibraryAlbumId, a stream by its release");
  assert.equal(formatSaid("DSD 2.8MHz 1bit"), "DSD 2.8MHz 1-bit");
});

test("a copy the graph let go is said from what was read of it before; still loading, and no versions at all", () => {
  const g = new ObjectGraph();
  dsotm(g, { loading: true });
  const copies = new Map();
  assert.equal(versionsOf(g, g.get(38322294n), "226343", copies).complete, false, "IsLoading: the streaming ones may come yet");
  g.objects.delete("220281");
  const again = versionsOf(g, g.get(38322294n), "226343", copies);
  assert.deepEqual([again.versions[2].id, again.versions[2].hidden], ["l2270255", true]);
  const fresh = versionsOf(g, g.get(38322294n), "226343", new Map());
  assert.deepEqual([fresh.versions[2].id, fresh.versions[2].hidden, fresh.versions[2].where], ["o220281", false, "Library"], "nothing known of it: by its object, never guessed hidden");
  // A library album the library read let go (a visible other release): said from what that read kept of it (the review).
  const lib = versionsOf(g, g.get(38322294n), "226343", new Map(), new Map([["220281", { oid: "220281", title: "The Dark Side of the Moon (Remaster)", contentSource: 1, format: { text: "FLAC 96/24" } }]]));
  assert.deepEqual([lib.versions[2].name, lib.versions[2].where], ["The Dark Side of the Moon (Remaster)", "Library"]);
  put(g, 5, "Album", {});
  assert.equal(versionsOf(g, g.get(5n), "1", new Map()), null);
});

/** The module on a fake session: GetAlbum answers the Album by reference (a bare long, as the wire carries one). */
function rig(o = {}) {
  const graph = new ObjectGraph();
  dsotm(graph, o);
  const calls = [];
  let zoneShows = { zone_id: "16aa", display_name: "TV Speaker", state: "stopped", now_playing: null };
  put(graph, 50, "Transport", {});
  put(graph, 60, "Zone", { [`System.Sooid ${A}Zone::ZoneId`]: Buffer.from("16aa", "hex"), [k("Zone", "Name")]: "TV Speaker" });
  // Two Roon profiles (o.twoProfiles, 2.0.10-t35): the household's (HOUSE) and another's (OTHER).
  const profiles = [];
  if (o.twoProfiles) {
    put(graph, 70, "Profile", { [k("Profile", "ProfileId", "System.Sooid")]: HOUSE });
    put(graph, 71, "Profile", { [k("Profile", "ProfileId", "System.Sooid")]: OTHER });
    profiles.push(graph.get(70n), graph.get(71n));
  }
  const s = { graph, root: { library: { oid: 3n }, profiles, profileId: HOUSE },
    g: { uncertain: () => "", defineType: () => 1,
      call: async (oid, sig, args, opts) => {
        calls.push({ oid: String(oid), sig, args, opts });
        if (sig === SIG.playAlbum) { if (!o.playRefused && !o.silent) zoneShows = Object.assign({}, zoneShows, { state: "playing" }); return o.playRefused ? { success: false, status: "InvalidArgument" } : { success: true }; }
        if (sig === SIG.playTrack) return { success: true };
        if (o.during) o.during(graph);
        if (o.unanswered) throw new Error("the Core did not answer call 7 within 10000 ms");
        // The 1973 copy asked for by its object: its own Album (copy()), its tracks and their lengths; or not answered.
        // (The TIDAL remaster, 38323949, answered with the same Album: what is asked is the test.)
        if (args.equals(new BinaryWriter().long(38323949n).toBuffer())) { copy(graph); return { success: true, status: "Success", payload: new BinaryWriter().long(555n).toBuffer() }; }
        if (args.equals(new BinaryWriter().long(220281n).toBuffer())) {
          if (o.unansweredPage) throw new Error("the Core did not answer call 9 within 10000 ms"); copy(graph); return { success: true, status: "Success", payload: new BinaryWriter().long(555n).toBuffer() }; }
        return { success: true, status: "Success", payload: new BinaryWriter().long(38322294n).toBuffer() };
      } } };
  const known = new Map([["226343", { oid: "226343", title: "The Dark Side of the Moon", artist: "Pink Floyd" }]]);
  const versions = createVersions({ link: { session: () => s }, inTurn: (fn) => fn(), known: () => known, off: () => o.off || null, on: () => !o.off,
    keyOf: (t, a) => `${t}||${a}`.toLowerCase(), answerMs: 50 });
  return { versions, calls, graph, s, known, zone: (id) => (id === "16aa" ? zoneShows : null) };
}

/** The 1973 copy's Album (555), as GetAlbum pushes it: its title, artist and two tracks with their credits and lengths. */
function copy(graph) {
  put(graph, 3001, "PerformerLite", { [k("PerformerLite", "Name")]: "Pink Floyd" });
  [["Speak to Me", 67], ["Breathe (In the Air)", 169]].forEach(([title, secs], i) => {
    put(graph, 1101 + i, "DataList", { $items: [{ [k("Credit", "Type")]: 3, [k("Credit", "Performer")]: { $ref: 3001n } }] });
    put(graph, 1001 + i, "Track", { [k("Track", "Title")]: title, [k("Track", "MediaNumber")]: 1, [k("Track", "TrackNumber")]: i + 1,
      [k("Track", "LengthSeconds")]: secs, [k("Track", "Credits")]: { $ref: BigInt(1101 + i) } });
  });
  put(graph, 556, "DataList", { $items: [{ $ref: 1001n }, { $ref: 1002n }] });
  put(graph, 555, "Album", { [k("Album", "Title")]: "The Dark Side of the Moon", [k("Album", "PerformedBy")]: "Pink Floyd", [k("Album", "Tracks")]: { $ref: 556n } });
}

/** Stage 1's services on the rig, as index.js makes them (2.0.10-t35: a play as the device's Roon profile). */
const servicesOf = (r, playAs) => createServices({ link: { session: () => r.s }, inTurn: (fn) => fn(), log: () => {},
  deps: { keyOf: (t, a) => `${t}||${a}`.toLowerCase(), zone: r.zone }, heartsOff: () => null, known: () => r.known, kept: () => null,
  off: () => null, on: () => true, profile: () => HOUSE.toString("hex"), readAs: () => null, acting: () => null, playAs,
  inForce: () => null, readOn: () => null, checking: () => false, onFacts: () => {} });

test("read: GetAlbum once a connection, the album by its object; none but itself gives none; native mode off says why", async () => {
  const { versions, calls } = rig();
  const got = await versions.read("The Dark Side of the Moon", "Pink Floyd");
  assert.equal(got.read, true);
  assert.equal(got.versions.length, 5);
  assert.ok(got.versions.every((v) => !("oid" in v)), "an object's id is only this connection's: never given out");
  assert.deepEqual(calls.map((c) => [c.oid, c.sig, c.args.toString("hex")]), [["3", SIG.getAlbum, new BinaryWriter().long(226343n).toBuffer().toString("hex")]]);
  await versions.read("The Dark Side of the Moon", "Pink Floyd");
  assert.equal(calls.length, 1, "kept: asked once a connection");
  assert.deepEqual(await rig({ off: "Native mode is off." }).versions.read("x", "y"), { read: false, why: "Native mode is off." });
  const lone = rig();
  const g = lone.graph;
  put(g, 9000, "DataList<AlternateAlbumVersion>", { $items: [ver(g, 226343, { TrackCount: 10 }, 200)] });
  put(g, 9002, "DataList<AlternateAlbumVersion>", { $items: [] });
  assert.deepEqual((await lone.versions.read("The Dark Side of the Moon", "Pink Floyd")).versions, [], "only itself: no versions");
  assert.equal((await rig().versions.read("Animals", "Pink Floyd")).read, false);
});

test("still loading: the Album kept and read again from the graph, no second call; the streaming ones taken as they come", async () => {
  const { versions, calls, graph } = rig({ loading: true, noStreaming: true });
  const first = await versions.read("The Dark Side of the Moon", "Pink Floyd");
  assert.deepEqual([first.complete, first.versions.length], [false, 3]);
  lite(graph, 38323948, { Title: "The Dark Side of the Moon", ContentSource: 128, RoonReleaseId: "201662" });
  put(graph, 9002, "DataList<AlternateAlbumVersion>", { $items: [ver(graph, 38323948, { TrackCount: 10, Formats: ["FLAC 96kHz 24bit"] }, 300)] });
  const al = graph.get(38322294n);
  delete al.fields[k("Album", "IsLoading")];
  const then = await versions.read("The Dark Side of the Moon", "Pink Floyd");
  assert.deepEqual([then.complete, then.versions.length, then.versions[3].where], [true, 4, "TIDAL"]);
  assert.equal(calls.length, 1);
});

test("2.1.2-t11 (#133): a version's own page — the copy's Album by its object, its tracks and lengths — and its plays", async () => {
  const r = rig();
  const { versionPage } = servicesOf(r, () => null);
  const got = await versionPage.read("The Dark Side of the Moon", "Pink Floyd", "l2270255");
  assert.ok("page" in got, "why" in got ? got.why : "");
  assert.deepEqual(r.calls.map((c) => [c.sig, c.args.toString("hex")]).slice(-1), [[SIG.getAlbum, new BinaryWriter().long(220281n).toBuffer().toString("hex")]],
    "the hidden copy's Album, by its object");
  assert.deepEqual(got.page.tracks.map((t) => [t.title, t.subtitle, t.seconds]), [["Speak to Me", "Pink Floyd", 67], ["Breathe (In the Air)", "Pink Floyd", 169]]);
  assert.deepEqual([got.page.album.title, got.page.album.subtitle, got.page.version.name], ["The Dark Side of the Moon", "Pink Floyd", "The Dark Side of the Moon (1973)"]);
  const asked = r.calls.length;
  await versionPage.read("The Dark Side of the Moon", "Pink Floyd", "l2270255");
  assert.equal(r.calls.length, asked, "kept: made again from the Album held, nothing asked");
  assert.match((await versionPage.read("The Dark Side of the Moon", "Pink Floyd", "l999")).why, /doesn't list that version/);

  // Played whole, with the play's priority: the copy by its object, as the sheet sent it since t16.
  assert.deepEqual(await versionPage.play("The Dark Side of the Moon", "Pink Floyd", "l2270255", "16aa", "shuffle"), { ok: true, invoked: "Shuffle" });
  const p = r.calls.filter((c) => c.sig === SIG.playAlbum).pop();
  assert.equal(p.oid, "50", "to the Transport");
  assert.deepEqual(p.args, playAlbumArgs(/** @type {any} */ ({ defineType: () => 1 }), 60n, HOUSE, true, 220281n, 0));
  assert.ok(p.args.toString("hex").endsWith(new BinaryWriter().long(220281n).boolean(false).boolean(true).toBuffer().toString("hex")),
    "the copy by its object, favourites only false, hidden included");
  // A track of it, by its Track on the page: the one at its place when its title is the one asked for.
  assert.deepEqual(await versionPage.track("The Dark Side of the Moon", "Pink Floyd", "l2270255", 1, "Breathe (In the Air)", "16aa", "play_now"),
    { ok: true, invoked: "Play Now", track: "Breathe (In the Air)" });
  const t = r.calls.filter((c) => c.sig === SIG.playTrack).pop();
  assert.deepEqual(t.args, playTrackArgs(/** @type {any} */ ({ defineType: () => 1 }), 60n, HOUSE, 1002n, 0));
  assert.match((await versionPage.track("The Dark Side of the Moon", "Pink Floyd", "l2270255", 0, "Breathe (In the Air)", "16aa", "play_now")).notSent,
    /has changed: open it again/, "the track at that place not the one asked for: none played");
  assert.match((await versionPage.track("The Dark Side of the Moon", "Pink Floyd", "l2270255", 2, "", "16aa", "play_now")).notSent, /has changed/);
  assert.deepEqual(await versionPage.play("The Dark Side of the Moon", "Pink Floyd", "l2270255", "nope", "play_now"), { notSent: "Choose a zone to play on first." });
  assert.match((await servicesOf(rig({ playRefused: true }), () => null).versionPage.play("The Dark Side of the Moon", "Pink Floyd", "l2270255", "16aa", "play_now")).notSent, /refused/);
  assert.ok([SIG.getAlbum, SIG.playAlbum, SIG.playTrack].every((x) => ALLOWED.has(x)));
});

test("2.1.2-t11 (#133): a streaming copy asked as its service's page asks; the copies kept a connection; native mode off", async () => {
  const r = rig();
  const keep1 = createVersionPage({ link: { session: () => r.s }, inTurn: (fn) => fn(), off: () => null, on: () => true, versions: r.versions,
    play: () => null, keep: 1, answerMs: 50 });
  assert.ok("page" in await keep1.read("The Dark Side of the Moon", "Pink Floyd", "l2270255"));
  assert.equal(r.calls.slice(-1)[0].opts, undefined, "a library copy: a call's own time");
  assert.ok("page" in await keep1.read("The Dark Side of the Moon", "Pink Floyd", "s201918"));
  assert.deepEqual(r.calls.slice(-1)[0].opts, { timeoutMs: 20000, late: false }, "a TIDAL copy: the service asked, as streaming-album.js asks");
  const asked = r.calls.length;
  assert.ok("page" in await keep1.read("The Dark Side of the Moon", "Pink Floyd", "l2270255"));
  assert.equal(r.calls.length, asked + 1, "one kept: the 1973 copy, let go for the TIDAL one, asked for again");
  assert.deepEqual(await keep1.play("The Dark Side of the Moon", "Pink Floyd", "l2270255", "16aa", "play_now"), { notSent: "Native mode is off." });
  assert.deepEqual(await keep1.track("The Dark Side of the Moon", "Pink Floyd", "l2270255", 0, "Speak to Me", "16aa", "play_now"), { notSent: "Native mode is off." });
});

test("2.0.10-t35 (profiles.md §13.2): a version played, through stage 1's services, as the device's Roon profile", async () => {
  const r = rig({ twoProfiles: true });
  assert.deepEqual(await servicesOf(r, (z) => (z === "16aa" ? OTHER.toString("hex") : null)).versionPage.play("The Dark Side of the Moon", "Pink Floyd", "l2270255", "16aa", "play_now"),
    { ok: true, invoked: "Play Now" });
  const p = r.calls.find((c) => c.sig === SIG.playAlbum);
  assert.deepEqual(p.args, playAlbumArgs(/** @type {any} */ ({ defineType: () => 1 }), 60n, OTHER, false, 220281n, 0),
    "THE one for issue #650: the household's profile named");
});

test("the probe: each library copy's edit info asked, its DuplicateOf said by which version it names", async () => {
  const { versions, calls, s } = rig();
  const probe = createVersionsProbe({ link: { session: () => s }, inTurn: (fn) => fn(), off: () => null, versions });
  // The edit info's answer: one AlbumEditInfo the hidden copy, its DuplicateOf the one opened. The answer's own form is
  // edit-info.js's (its tests); here, what the probe does with it.
  const orig = s.g.call;
  s.g.call = async (oid, sig, args) => {
    if (sig !== SIG.albumEditInfo) return orig(oid, sig, args);
    calls.push({ oid: String(oid), sig, args });
    return { success: false, status: "InvalidArgument" };
  };
  const out = await probe.run("The Dark Side of the Moon", "Pink Floyd");
  assert.deepEqual(out.versions.map((v) => v.id), ["o226343", "l2842159", "l2270255", "s201662", "s201918"]);
  assert.deepEqual(out.tries.map((t) => t.languages), [[], ["en"]], "refused: tried in both forms, as edit-info.js does, then said so");
  assert.equal(out.editInfo, null);
  assert.equal(calls.filter((c) => c.sig === SIG.albumEditInfo).length, 2);
  assert.ok(!calls.some((c) => /::Edit\(/.test(c.sig)), "nothing written");
});

test("the routes: a title or a 400; the answer as read; a version's page as /api/album's, its plays' outcomes; the probe only with run=1", async () => {
  const routes = {};
  const app = { get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  let played = { ok: true, invoked: "Shuffle" }, read = { why: "w", wait: true };
  const asked = [];
  mountAlbumVersions(app, { read: async () => ({ read: true, complete: false, versions: [{ id: "l1" }] }) }, { run: async () => ({ versions: [] }) },
    { read: async () => read, play: async (...a) => { asked.push(a); return played; }, track: async (...a) => { asked.push(a); return played; } });
  const call = async (key, req) => { const res = { code: 200, headers: {}, set(a, b) { this.headers[a] = b; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes[key](req, res); return res; };
  assert.equal((await call("GET /api/album/versions", { query: {} })).code, 400);
  const r = await call("GET /api/album/versions", { query: { title: "T", artist: "A" } });
  assert.deepEqual([r.body, r.headers["Cache-Control"]], [{ versions: [{ id: "l1" }], status: "ok", complete: false }, "no-store"]);
  const q = { query: { title: "T", artist: "A", id: "l1" } };
  assert.deepEqual([(await call("GET /api/album/version-page", q)).code, (await call("GET /api/album/version-page", q)).body], [503, { error: "w", pending: true }], "not yet: asked again");
  read = { why: "gone" };
  assert.deepEqual([(await call("GET /api/album/version-page", q)).code, (await call("GET /api/album/version-page", q)).body], [404, { error: "gone" }]);
  read = { page: { album: { title: "T", subtitle: "A", image_key: null }, discs: null, version: { id: "l1", name: "1973", format: null, where: "Library" }, copy: "9", session: {},
    tracks: [{ oid: "1", title: "One", subtitle: "A", seconds: 60, session: {} }, { oid: "2", title: "Two", subtitle: "A", disc: 2, session: {} }] } };
  const page = (await call("GET /api/album/version-page", q)).body;
  assert.deepEqual(page.tracks, [{ title: "One", subtitle: "A", seconds: 60 }, { title: "Two", subtitle: "A", disc: 2 }], "as /api/album gives tracks: no object ids, no connection");
  assert.deepEqual(page.actions.map((x) => x.kind), ["play_now", "play_next", "queue", "shuffle", "radio"]);
  assert.equal((await call("GET /api/album/version-page", { query: { title: "T", id: "../x" } })).code, 400);
  const body = { title: "T", artist: "A", id: "s201662", zone_id: "16aa", kind: "shuffle" };
  assert.deepEqual((await call("POST /api/album/version-play", { body })).body, { ok: true, action: "Shuffle" });
  assert.deepEqual(asked.pop(), ["T", "A", "s201662", "16aa", "shuffle"]);
  played = { notSent: "n" };
  assert.deepEqual([(await call("POST /api/album/version-play", { body })).code, (await call("POST /api/album/version-play", { body })).body], [503, { error: "n" }]);
  played = { error: "e" };
  assert.equal((await call("POST /api/album/version-play", { body })).code, 500, "sent, and not answered as asked");
  assert.equal((await call("POST /api/album/version-play", { body: { title: "T", id: "s1", zone_id: "z", kind: "dance" } })).code, 400);
  played = { ok: true, invoked: "Add Next", track: "Two" };
  const tb = { title: "T", artist: "A", id: "l1", track: 1, track_title: "Two", zone_id: "16aa", kind: "play_next" };
  assert.equal((await call("POST /api/album/version-track-play", { body: tb })).code, 200);
  assert.deepEqual(asked.pop(), ["T", "A", "l1", 1, "Two", "16aa", "play_next"]);
  for (const bad of [{ track: -1 }, { track: "1" }, { kind: "shuffle" }, { kind: "radio" }, { zone_id: "" }]) {
    assert.equal((await call("POST /api/album/version-track-play", { body: Object.assign({}, tb, bad) })).code, 400, JSON.stringify(bad));
  }
  assert.equal((await call("GET /api/debug/roon-album-versions", { query: { title: "T" } })).body.ran, false);
  assert.equal((await call("GET /api/debug/roon-album-versions", { query: { run: "1", title: "T" } })).body.ran, true);
});

test("the review's: nothing pushed while the album is asked for is let go — a zone made by grouping meanwhile stays", async () => {
  // A Zone pushed as the server pushes one (objects.js ingest, watchers told), while GetAlbum is out.
  const during = (graph) => {
    graph.types.set(77, { id: 77, name: A + "Zone", members: [{ name: `string ${A}Zone::Name`, propType: P.String }] });
    const w = new BinaryWriter().long(5151n).flexInt(77).flexInt(1).string("Kitchen + Den");
    graph.ingest({ cmd: 3, isResponse: false, body: w.flexInt(0).toBuffer() });
  };
  const { versions, graph } = rig({ during });
  const before = new Set(graph.objects.keys());
  assert.equal((await versions.read("The Dark Side of the Moon", "Pink Floyd")).read, true);
  assert.ok(graph.get(5151n) && graph.get(5151n).loaded, "the grouped zone, pushed meanwhile, still held");
  for (const k2 of before) assert.ok(graph.objects.has(k2), "nothing the graph held before is let go: " + k2);
});

test("2.1.2-t11 (#133, the owner's log of 2026-12-16 22:22): a read the server doesn't answer in time is 'not yet', never a 500", async () => {
  // GetAlbum went unanswered while the server was slow; the call's time limit threw, and the route answered 500 with
  // the bare error, which the version's sheet showed. Not yet: the page asks again.
  const r = rig({ unanswered: true });
  const read = await r.versions.read("The Dark Side of the Moon", "Pink Floyd");
  assert.deepEqual([read.read, read.wait], [false, true]);
  assert.match(read.why, /didn't answer/);
  const routes = {};
  const { versions, versionPage } = servicesOf(r, () => null);
  mountAlbumVersions({ get: (p, h) => { routes[p] = h; }, post: () => {} }, versions, { run: async () => ({}) }, versionPage);
  const res = { code: 200, set() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await routes["/api/album/version-page"]({ query: { title: "The Dark Side of the Moon", artist: "Pink Floyd", id: "l2270255" } }, res);
  assert.deepEqual([res.code, res.body.pending], [503, true], "not yet: the page asks again");
  await routes["/api/album/versions"]({ query: { title: "The Dark Side of the Moon", artist: "Pink Floyd" } }, res);
  assert.equal(res.body.status, "pending");
  // The versions read, the copy's own page unanswered: not yet, too.
  const page = await servicesOf(rig({ unansweredPage: true }), () => null).versionPage.read("The Dark Side of the Moon", "Pink Floyd", "l2270255");
  assert.deepEqual([page.wait, /didn't answer in time/.test(page.why)], [true, true]);
});
