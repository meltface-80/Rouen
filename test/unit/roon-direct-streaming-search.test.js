"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t19 (lib/roon-direct/streaming-search.js, dev/design/native-remote.md §19.18): Roon's search as the streaming
// screen shows it, from the server itself, as its own browse makes it (Universe.cs LoadSearch): Library::UnifiedSearch
// for 50, its result waited for whole, the top hit then each list that holds any; Artists, Albums, Playlists and Tracks
// opened here; the result kept a minute (the 5 latest), and let go by Dispose once it is not. Read only.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { SIG, searchArgs } = require("../../lib/roon-direct/methods");
const { createStreamingSearch, LISTS, TOPS, MAX_COUNT } = require("../../lib/roon-direct/streaming-search");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });
const list = (g, oid, items, count) => put(g, oid, "DataList", { $items: items.map(ref), $count: count ?? items.length });
const PID = Buffer.from("cafebabecafebabecafebabecafebabe", "hex");

/** What the server holds that a search names: albums, an artist, a playlist, a track as the levels' tests have them. */
function held(g) {
  put(g, 950, "Image", { [k("Image", "Url")]: "broker:///image/cover1.jpg" });
  put(g, 951, "Image", { [k("Image", "Url")]: "broker:///image/face.jpg" });
  put(g, 101, "AlbumLite", { [k("AlbumLite", "Title")]: "Blue", [k("AlbumLite", "PerformedBy")]: "[[77|Joni Mitchell]]", [k("AlbumLite", "Image")]: ref(950) });
  put(g, 102, "AlbumLite", { [k("AlbumLite", "Title")]: "Blue Train", [k("AlbumLite", "PerformedBy")]: "John Coltrane", [k("AlbumLite", "Image")]: null });
  put(g, 103, "AlbumLite", { [k("AlbumLite", "Title")]: "Blue (Remaster)", [k("AlbumLite", "PerformedBy")]: "Joni Mitchell", [k("AlbumLite", "Image")]: null });
  list(g, 3011, [101, 103]);
  put(g, 300, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3011) });
  list(g, 3101, [102]);
  put(g, 310, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3101) });
  put(g, 401, "PerformerLite", { [k("PerformerLite", "Name")]: "Blue Rodeo", [k("PerformerLite", "Avatar")]: ref(951), [k("PerformerLite", "MainPerformerAlbumCount")]: 3 });
  put(g, 402, "PerformerLite", { [k("PerformerLite", "Name")]: "Bluey", [k("PerformerLite", "Avatar")]: null, [k("PerformerLite", "MainPerformerAlbumCount")]: 1 });
  put(g, 501, "Playlist", { [k("Playlist", "Name")]: "Blue Monday", [k("Playlist", "TrackCount")]: 1 });
  put(g, 3001, "PerformerLite", { [k("PerformerLite", "Name")]: "Nick Drake", [k("PerformerLite", "IsVariousArtists")]: false, [k("PerformerLite", "IsUnknownComposer")]: false });
  put(g, 1101, "DataList", { $items: [{ [k("Credit", "Type")]: 1, [k("Credit", "Role")]: "", [k("Credit", "Performer")]: ref(3001) }] });
  put(g, 900, "AlbumLite", { [k("AlbumLite", "PerformedBy")]: "Nick Drake", [k("AlbumLite", "IsVariousArtists")]: false, [k("AlbumLite", "Image")]: ref(950) });
  put(g, 601, "TrackLite", { [k("TrackLite", "Title")]: "Blue Moon", [k("TrackLite", "Credits")]: ref(1101), [k("TrackLite", "Album")]: ref(900) });
  list(g, 6011, [601]);
  put(g, 600, "TrackLiteVersions", { [k("TrackLiteVersions", "Tracks")]: ref(6011) });
  put(g, 701, "PerformerLite", { [k("PerformerLite", "Name")]: "Bluegrass Composer", [k("PerformerLite", "Avatar")]: null });
}

/** The result the server pushes for a search: o.top [member, oid], o.lists { member: oids } (o.counts to say more are coming). */
function result(g, rid, o = {}) {
  const fields = {};
  for (const [m] of TOPS) fields[k("UnifiedSearchResults", m)] = null;
  if (o.top) fields[k("UnifiedSearchResults", o.top[0])] = ref(o.top[1]);
  const lists = o.lists || { Performers: [401, 402], Albums: [300, 310], Composers: [701], Playlists: [501], Tags: [], Tracks: [600], Works: [] };
  let n = 0;
  for (const l of LISTS) {
    const oid = rid * 100 + ++n;
    fields[k("UnifiedSearchResults", l.member)] = ref(oid);
    if (!(o.late || []).includes(l.member)) list(g, oid, lists[l.member] || [], (o.counts || {})[l.member]);
  }
  put(g, rid, "UnifiedSearchResults", fields);
}

function rig(o = {}) {
  const g = new ObjectGraph();
  held(g);
  const calls = [], disposed = [];
  let next = 9000;
  const s = { graph: g, root: { library: { oid: 5n }, profiles: [], profileId: PID },
    g: { uncertain: () => o.uncertain || "", defineType: () => 77,
      callNoReply: (oid, sig) => { disposed.push([oid, sig]); return true; },
      call: async (oid, sig, buf) => { calls.push({ oid, sig, args: buf.toString("hex") });
        if (o.refuse) return { success: false, status: "NotFound" };
        if (o.noObject) return { success: true, status: "Success", payload: Buffer.alloc(0) };
        const rid = next++;
        result(g, rid, typeof o.result === "function" ? o.result(calls.length) : o.result);
        if (o.unloaded) g.objects.get(String(rid)).loaded = false;   // named, its members not yet pushed
        const payload = new BinaryWriter().long(o.rid ?? BigInt(rid)).toBuffer();
        return { success: true, status: "Success", payload: o.trailing ? Buffer.concat([payload, Buffer.from([0])]) : payload }; } } };
  if (o.full) g.maxObjects = g.objects.size + o.full;
  let t = 1000, other = false, who = null;
  const lines = [];
  const search = createStreamingSearch({ link: o.noLink ? null : { session: () => (other ? {} : s) },
    inTurn: (fn) => { if (o.swapInTurn) other = true; return fn(); }, off: () => o.off || null,
    profile: () => who, log: (l) => lines.push(l), answerMs: 150, now: () => t });
  return { search, calls, disposed, lines, g, s, later: (ms) => { t += ms; }, swap: () => { other = true; }, as: (p) => { who = p; } };
}

test("the level: UnifiedSearch for 50 as the profile, the top hit, then each list that holds any, as LoadSearch makes it", async () => {
  const { search, calls, lines, s } = rig({ result: { top: ["TopAlbum", 300] } });
  const r = await search.search("blue", [], 0, 60);
  assert.deepEqual(r, { title: "Search", count: 6, offset: 0, page: null, items: [
    { title: "Blue", subtitle: "Joni Mitchell", hint: "list", image_key: "cover1", pos: 0 },
    { title: "Artists", subtitle: "2 Results", hint: "list", image_key: null, pos: 1 },
    { title: "Albums", subtitle: "2 Results", hint: "list", image_key: null, pos: 2 },
    { title: "Composers", subtitle: "1 Result", hint: "list", image_key: null, pos: 3 },
    { title: "Playlists", subtitle: "1 Result", hint: "list", image_key: null, pos: 4 },
    { title: "Tracks", subtitle: "1 Result", hint: "list", image_key: null, pos: 5 }] });
  assert.equal(MAX_COUNT, 50);
  assert.deepEqual(calls.map((c) => [c.oid, c.sig, c.args]), [[5n, SIG.unifiedSearch, searchArgs(s.g, PID, "blue", 50).toString("hex")]]);
  assert.notEqual(searchArgs(s.g, PID, "blue", 50).toString("hex"), searchArgs(s.g, PID, "blue").toString("hex"), "the count not sent");
  assert.deepEqual(lines, ['[streaming] search "blue": 6 from your server']);
  const page = await search.search("blue", [], 2, 2);
  assert.deepEqual([page.count, page.offset, page.items.map((i) => [i.title, i.pos])], [6, 2, [["Albums", 2], ["Composers", 3]]]);
  assert.equal(calls.length, 1, "a page of the level: the search kept");
});

test("the top hit: the last LoadSearch's order holds; an artist \"N Albums\", a track as MakeTrackItem; a composer or a work, the official level", async () => {
  const lib = rig({ result: { top: ["TopPerformer", 401] } });
  const artist = await lib.search.search("blue", [], 0, 1);
  assert.deepEqual(artist.items[0], { title: "Blue Rodeo", subtitle: "3 Albums", hint: "list", image_key: "face", pos: 0 });
  const track = await rig({ result: { top: ["TopLibraryTrack", 600] } }).search.search("blue", [], 0, 1);
  assert.deepEqual(track.items[0], { title: "Blue Moon", subtitle: "Nick Drake", hint: "action_list", image_key: "cover1", pos: 0 });
  for (const [member, why] of [["TopComposer", /doesn't make/], ["TopLibraryWork", /doesn't make/]]) {
    const w = rig({ result: { top: [member, 701] } });
    assert.match((await w.search.search("blue", [], 0, 60)).notSent, why);
    assert.deepEqual(w.disposed.map((d) => d[1]), [SIG.searchDispose], "the result kept, never let go");
  }
  const none = await rig({ result: { lists: {} } }).search.search("zzz", [], 0, 60);
  assert.deepEqual(none.items, [{ title: "No Results", subtitle: null, hint: null, image_key: null, pos: 0 }]);
});

test("two top hits: the last of LoadSearch's order is the one shown", async () => {
  const w = rig();
  w.s.g.call = async (oid, sig, buf) => {
    w.calls.push({ oid, sig, args: buf.toString("hex") });
    result(w.g, 8000, { top: ["TopPerformer", 401] });
    const r = w.g.get(8000n).fields;
    r[k("UnifiedSearchResults", "TopLibraryAlbum")] = ref(310);
    return { success: true, status: "Success", payload: new BinaryWriter().long(8000n).toBuffer() };
  };
  assert.deepEqual((await w.search.search("blue", [], 0, 1)).items[0], { title: "Blue Train", subtitle: "John Coltrane", hint: "list", image_key: null, pos: 0 });
});

test("a list: Artists, Albums (each versions' first), Playlists, Tracks as LoadSearch makes them, from the search kept", async () => {
  const { search, calls } = rig();
  const at = (title, pos) => search.search("blue", [[title, pos]], 0, 60);
  assert.deepEqual((await at("Artists", 0)).items, [{ title: "Blue Rodeo", subtitle: "3 Albums", hint: "list", image_key: "face", pos: 0 },
    { title: "Bluey", subtitle: "1 Album", hint: "list", image_key: null, pos: 1 }]);
  const albums = await at("Albums", 1);
  assert.deepEqual([albums.title, albums.count, albums.items.map((i) => [i.title, i.subtitle, i.pos])],
    ["Albums", 2, [["Blue", "Joni Mitchell", 0], ["Blue Train", "John Coltrane", 1]]]);
  assert.deepEqual((await at("Playlists", 3)).items, [{ title: "Blue Monday", subtitle: "1 Track", hint: "list", image_key: null, pos: 0 }]);
  assert.deepEqual((await at("Tracks", 4)).items, [{ title: "Blue Moon", subtitle: "Nick Drake", hint: "action_list", image_key: "cover1", pos: 0 }]);
  assert.equal(calls.length, 1, "each list a new search");
  const two = await search.search("blue", [["Albums", 1]], 1, 1);
  assert.deepEqual([two.count, two.offset, two.items.map((i) => i.pos)], [2, 1, [1]]);
  for (const [path, why] of [[[["Composers", 2]], /official way shows them/], [[["Nope", 0]], /Not one of the search's lists/],
    [[["Albums", 1], ["Blue", 0]], /An item of a list/], [[["Tags", 0]], /Not one of the search's lists/]]) {
    assert.match((await search.search("blue", path, 0, 60)).notSent, why, JSON.stringify(path));
  }
  assert.equal(calls.length, 1);
});

test("kept a minute per terms and profile, the 5 latest: one let go is Disposed once and forgotten here", async () => {
  const { search, calls, disposed, g, later } = rig();
  await search.search("blue", [], 0, 60);
  later(59999);
  await search.search("blue", [], 0, 60);
  assert.equal(calls.length, 1);
  later(1);
  await search.search("blue", [], 0, 60);
  assert.equal(calls.length, 2, "a minute on: searched again");
  assert.deepEqual(disposed, [[9000n, SIG.searchDispose]], "the old result not let go");
  assert.equal(g.get(9000n), undefined, "this side's copy of it kept");
  assert.ok(g.get(9000n * 100n + 2n), "what it named forgotten too");
  for (const q of ["a", "b", "c", "d"]) await search.search(q, [], 0, 60);
  assert.equal(disposed.length, 1, "five kept");
  await search.search("e", [], 0, 60);
  assert.deepEqual(disposed.map((d) => d[0]), [9000n, 9001n], "the oldest of six not let go");
  await search.search("a", [], 0, 60);
  await search.search("f", [], 0, 60);
  assert.deepEqual(disposed.map((d) => d[0]), [9000n, 9001n, 9003n], "a search used again is the latest");
});

test("asked for again while it is searched: the same search", async () => {
  const { search, calls } = rig();
  const [a, b] = await Promise.all([search.search("blue", [], 0, 60), search.search("blue", [["Albums", 2]], 0, 60)]);
  assert.equal(calls.length, 1);
  assert.equal(a.count, 5, "no top hit: the lists alone");
  assert.equal(b.count, 2);
});

test("not sent, the official browse's: off, no connection, being checked, too full, refused, no result, not whole, changed", async () => {
  for (const [o, why, sent] of [[{ off: "Native mode is off." }, /off/, 0], [{ noLink: true }, /isn't connected/, 0],
    [{ uncertain: "x" }, /being checked/, 0], [{ full: 100 }, /room/, 0], [{ refuse: true }, /refused the search \("NotFound"\)/, 1],
    [{ noObject: true }, /no result object/, 1], [{ result: { late: ["Tracks"] } }, /didn't all come/, 1],
    [{ result: { counts: { Albums: 3 } } }, /didn't all come/, 1], [{ result: { counts: { Albums: -1 } } }, /didn't all come/, 1]]) {
    const w = rig(o);
    const r = await w.search.search("blue", [], 0, 60);
    assert.match(r.notSent, why, JSON.stringify(o));
    assert.equal(w.calls.length, sent, JSON.stringify(o));
    assert.equal(w.disposed.length, o.result ? 1 : 0, "a result not shown kept: " + JSON.stringify(o));
  }
  const w = rig();
  w.s.g.call = async () => { w.swap(); result(w.g, 8000, {}); return { success: true, status: "Success", payload: new BinaryWriter().long(8000n).toBuffer() }; };
  assert.match((await w.search.search("blue", [], 0, 60)).notSent, /changed/);
  assert.deepEqual(w.disposed.map((d) => d[0]), [8000n]);
});

test("the review's: a top hit titled as a list is an item, opened the official way; the list at its own place opens", async () => {
  const w = rig({ result: { top: ["TopAlbum", 330] } });
  put(w.g, 104, "AlbumLite", { [k("AlbumLite", "Title")]: "Albums", [k("AlbumLite", "PerformedBy")]: "Someone", [k("AlbumLite", "Image")]: null });
  list(w.g, 3301, [104]);
  put(w.g, 330, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3301) });
  assert.deepEqual((await w.search.search("albums", [], 0, 3)).items.map((i) => [i.title, i.pos]), [["Albums", 0], ["Artists", 1], ["Albums", 2]]);
  assert.match((await w.search.search("albums", [["Albums", 0]], 0, 60)).notSent, /Not one of the search's lists/, "the top hit opened as the list");
  assert.equal((await w.search.search("albums", [["Albums", 2]], 0, 60)).count, 2);
  assert.deepEqual(w.search.seen("albums", [["Albums", 0]], 1), ["Someone", null], "seen: the top hit opens nothing here");
  assert.deepEqual(w.search.seen("albums", [["Albums", 2]], 1), ["2 Results", "John Coltrane"], "the list at its own place does");
  assert.deepEqual(w.search.seen("albums", [], 1), ["2 Results"], "a place on the level itself");
});

test("a top hit never to be shown (versions with none), and a list's item never to be: the official way at once, said so", async () => {
  const w = rig({ result: { top: ["TopAlbum", 320] } });
  put(w.g, 320, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3201) });
  list(w.g, 3201, []);
  assert.match((await w.search.search("blue", [], 0, 60)).notSent, /doesn't make/);
  const l = rig({ result: { lists: { Albums: [300, 320] } } });
  put(l.g, 320, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3201) });
  list(l.g, 3201, []);
  assert.match((await l.search.search("blue", [["Albums", 0]], 0, 60)).notSent, /hold one Rouen can't show/);
});

test("a list held inline, or not at all: read as it is; the profile searched as is part of what is kept", async () => {
  const w = rig();
  w.s.g.call = async (oid, sig, buf) => {
    w.calls.push({ oid, sig, args: buf.toString("hex") });
    result(w.g, 8000, { lists: { Playlists: [501] } });
    const r = w.g.get(8000n).fields;
    r[k("UnifiedSearchResults", "Playlists")] = [ref(501)];
    r[k("UnifiedSearchResults", "Works")] = null;
    delete r[k("UnifiedSearchResults", "Tags")];
    return { success: true, status: "Success", payload: new BinaryWriter().long(8000n).toBuffer() };
  };
  assert.deepEqual((await w.search.search("blue", [], 0, 60)).items.map((i) => [i.title, i.subtitle]), [["Playlists", "1 Result"]]);
  assert.equal((await w.search.search("blue", [["Playlists", 0]], 0, 60)).items[0].title, "Blue Monday");
  w.as("beefbeef");
  await w.search.search("blue", [], 0, 60);
  assert.equal(w.calls.length, 2, "another profile's search kept for this one");
});

test("the answer not a result object alone, or the connection changed before the turn: not sent", async () => {
  assert.match((await rig({ trailing: true }).search.search("blue", [], 0, 60)).notSent, /no result object/);
  assert.match((await rig({ rid: 1n }).search.search("blue", [], 0, 60)).notSent, /no result object/);
  const w = rig({ swapInTurn: true });
  assert.match((await w.search.search("blue", [], 0, 60)).notSent, /changed/);
  assert.equal(w.calls.length, 0);
});

test("the review's: a search not shown is remembered a minute, its pages and lists the official way at once, not asked again", async () => {
  const w = rig({ result: { late: ["Tracks"] } });
  assert.match((await w.search.search("blue", [], 0, 60)).notSent, /didn't all come/);
  for (const path of [[], [["Albums", 1]]]) assert.match((await w.search.search("blue", path, 0, 60)).notSent, /didn't all come/);
  assert.equal(w.calls.length, 1, "asked once");
  w.later(59999);
  await w.search.search("blue", [], 0, 60);
  assert.equal(w.calls.length, 1);
  w.later(1);
  await w.search.search("blue", [], 0, 60);
  assert.equal(w.calls.length, 2, "a minute on: asked again");
  w.as("someone else");
  await w.search.search("blue", [], 0, 60);
  assert.equal(w.calls.length, 3, "another profile's search is its own");
  const busy = rig();
  busy.s.g.call = async () => ({ success: false, status: "NotFound" });
  for (const q of "abcdefghijklmnopqrstuvwxyz") await busy.search.search(q, [], 0, 60);
  busy.s.g.call = async () => { throw new Error("asked again"); };
  assert.match((await busy.search.search("z", [], 0, 60)).notSent, /refused/, "the latest twenty remembered");
  assert.match((await busy.search.search("a", [], 0, 60)).notSent, /asked again/, "the oldest forgotten");
});

test("the review's: seen says what the kept search showed at each place, for the official walk; nothing sent", async () => {
  const w = rig();
  assert.equal(w.search.seen("blue", [["Albums", 1]], 0), null, "not kept: none");
  await w.search.search("blue", [], 0, 60);
  assert.deepEqual(w.search.seen("blue", [["Albums", 1], ["Blue Train", 1]], -1), ["2 Results", "John Coltrane", null]);
  assert.deepEqual(w.search.seen("blue", [["Tracks", 4]], 0), ["1 Result", "Nick Drake"]);
  assert.deepEqual(w.search.seen("blue", [["Albums", 1], ["Blue", 0], ["Opening", 0]], 0), ["2 Results", "Joni Mitchell", null, null],
    "nothing further was shown here");
  assert.deepEqual(w.search.seen("blue", [["Tracks", 1]], 0), [null, null], "not that title there: nothing said");
  assert.deepEqual(w.search.seen("blue", [["Albums", 1], ["Blue Moon", 0]], -1), ["2 Results", null, null]);
  assert.equal(w.search.seen("red", [], 0), null, "other terms: none");
  w.as("someone else");
  assert.equal(w.search.seen("blue", [], 0), null, "another profile's: none");
  w.as(null);
  w.swap();
  assert.equal(w.search.seen("blue", [], 0), null, "another connection's: none");
  assert.equal(w.calls.length, 1);
  const top = rig({ result: { top: ["TopLibraryAlbum", 300] } });
  await top.search.search("blue", [], 0, 60);
  assert.deepEqual(top.search.seen("blue", [["Blue", 0], ["Opening", 0]], -1), ["Joni Mitchell", null, null], "the top hit opens nothing here");
});

test("2.1.2-t17 held: a search of its own, read whatever its top hit, used while held, then let go; never one of the screen's five", async () => {
  const albums = (graph, r) => { const v = r[k("UnifiedSearchResults", "Albums")]; const o = graph.get(BigInt(v.$ref)); return o ? o.fields.$items : undefined; };
  const r = rig({ result: { top: ["TopComposer", 701] } });
  let during = null;
  const got = await r.search.held("symphony no 5 beethoven", albums, async (s, refs) => { during = r.disposed.length; return { s, refs }; });
  assert.equal(got.value.s, r.s, "used on the search's connection");
  assert.deepEqual(got.value.refs, [ref(300), ref(310)], "a composer's top hit leaves its Albums list readable");
  assert.equal(during, 0, "held while used");
  assert.deepEqual(r.disposed, [[9000n, SIG.searchDispose]], "then let go, once");
  assert.equal(r.calls[0].sig, SIG.unifiedSearch);
  assert.equal(r.calls[0].args, searchArgs(r.s.g, PID, "symphony no 5 beethoven", MAX_COUNT).toString("hex"), "sent as the screen's");
  await r.search.held("symphony no 5 beethoven", albums, async () => 1);
  assert.equal(r.calls.length, 2, "not kept: asked again");
  const screen = rig();
  await screen.search.search("blue", [], 0, 10);
  for (let i = 0; i < 6; i++) await screen.search.held(`disc ${i}`, albums, async () => i);
  await screen.search.search("blue", [], 0, 10);
  assert.equal(screen.calls.filter((c) => c.args === searchArgs(screen.s.g, PID, "blue", MAX_COUNT).toString("hex")).length, 1,
    "the screen's search still kept: six of these count for none of its five");
  const never = rig();
  assert.deepEqual(await never.search.held("x", () => undefined, async () => 1), { notSent: "Your server's search didn't all come within the wait." });
  assert.equal(never.disposed.length, 1, "let go all the same");
  const unloaded = rig({ unloaded: true });
  assert.deepEqual(await unloaded.search.held("x", () => 1, async (s, v) => v), { notSent: "Your server's search didn't all come within the wait." },
    "not read before its members have come");
  const throws = rig();
  await assert.rejects(throws.search.held("x", albums, async () => { throw new Error("boom"); }), /boom/);
  assert.equal(throws.disposed.length, 1, "let go when its use throws");
  const swapped = rig();
  assert.deepEqual(await swapped.search.held("x", (g, f) => { swapped.swap(); return albums(g, f); }, async () => 1), { notSent: "The connection to your server changed." });
  assert.equal(swapped.disposed.length, 1);
  const off = rig({ off: "Native mode is off." });
  assert.deepEqual(await off.search.held("x", albums, async () => 1), { notSent: "Native mode is off." });
  assert.equal(off.calls.length, 0);
  assert.deepEqual(await rig({ noLink: true }).search.held("x", albums, async () => 1), { notSent: "Rouen isn't connected to your server." });
  const refused = rig({ refuse: true });
  assert.match((await refused.search.held("x", albums, async () => 1)).notSent, /refused the search/);
  assert.equal(refused.disposed.length, 0, "nothing held, nothing let go");
});
