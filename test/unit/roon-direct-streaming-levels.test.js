"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t13 (lib/roon-direct/streaming-levels.js, streaming-tree.js, dev/design/native-remote.md §19.12): TIDAL's and
// Qobuz's menus and lists from the server itself, as its own browse makes them (Universe.cs LoadTidal…, LoadQobuz…).
// A menu its lists' titles; a list the service's call from 0 for the browse's own count, each item as the browse makes
// it; an item of a list, a search, anything not read whole: not sent (the official browse's).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter, BinaryReader } = require("../../lib/roon-direct/wire");
const { createStreamingLevels, itemOf, answered, nTracks } = require("../../lib/roon-direct/streaming-levels");
const { TREE, nodeAt, FAVORITES } = require("../../lib/roon-direct/streaming-tree");
const { STREAM_SIG } = require("../../lib/roon-direct/streaming-sig");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });

/**
 * The graph's reader, faked over a small form: tag 0 a PartialList (its Items the bytes that follow), tag 1 a reference,
 * tag 2 null.
 * The real one reads the server's types; what is tested here is what is made of what it reads.
 */
function fakeReader(g) {
  g.readValue = (r) => {
    const tag = r.integer();
    if (tag === 0) return { [k("PartialList", "Items")]: r.bytes(r.integer()), [k("PartialList", "Total")]: 99 };
    if (tag === 2) return null;
    return ref(r.integer());
  };
  return g;
}
const refs = (oids) => { const w = new BinaryWriter().integer(oids.length); for (const o of oids) { if (o === null) w.integer(2); else w.integer(1).integer(o); } return w.toBuffer(); };
/** A PartialList answer: tag 0, then its Items, LengthPrefixed. */
const partial = (oids) => { const items = refs(oids); return new BinaryWriter().integer(0).integer(items.length).bytes(items).toBuffer(); };
/** A bare IList answer, LengthPrefixed (answer-list.js). */
const bare = (oids) => { const items = refs(oids); return new BinaryWriter().integer(items.length).bytes(items).toBuffer(); };

/** A graph with the Broker naming both services, two albums, a playlist, an artist, a track, two moods. */
function graphOf(o = {}) {
  const g = fakeReader(new ObjectGraph());
  put(g, 1, "Broker", o.noService ? {} : { [k("Broker", "Tidal")]: ref(10), [k("Broker", "Qobuz")]: ref(11) });
  put(g, 950, "Image", { [k("Image", "Url")]: "broker:///image/cover1.jpg" });
  put(g, 951, "Image", { [k("Image", "Url")]: "broker:///image/face.jpg" });
  put(g, 101, "AlbumLite", { [k("AlbumLite", "Title")]: "Blue", [k("AlbumLite", "PerformedBy")]: o.linked ? "[[77|Joni Mitchell]]" : "Joni Mitchell",
    [k("AlbumLite", "Image")]: ref(950) });
  if (!o.lateAlbum) put(g, 102, "AlbumLite", { [k("AlbumLite", "Title")]: "Hejira", [k("AlbumLite", "PerformedBy")]: "", [k("AlbumLite", "Image")]: null });
  put(g, 201, "Playlist", { [k("Playlist", "Name")]: "Folk Now", [k("Playlist", "TrackCount")]: 1 });
  put(g, 301, "PerformerLite", { [k("PerformerLite", "Name")]: "Nick Drake", [k("PerformerLite", "Avatar")]: ref(951) });
  put(g, 3001, "PerformerLite", { [k("PerformerLite", "Name")]: "Nick Drake", [k("PerformerLite", "IsVariousArtists")]: false, [k("PerformerLite", "IsUnknownComposer")]: false });
  put(g, 1101, "DataList", { $items: [{ [k("Credit", "Type")]: 1, [k("Credit", "Role")]: "", [k("Credit", "Performer")]: ref(3001) }] });
  put(g, 900, "AlbumLite", { [k("AlbumLite", "PerformedBy")]: "Nick Drake", [k("AlbumLite", "IsVariousArtists")]: false, [k("AlbumLite", "Image")]: ref(950) });
  put(g, 401, "TrackLite", { [k("TrackLite", "Title")]: "Pink Moon", [k("TrackLite", "Credits")]: ref(1101), [k("TrackLite", "Album")]: ref(900) });
  put(g, 501, "TidalMood", { [k("TidalMood", "Name")]: "Chill", [k("TidalMood", "Image")]: ref(950) });
  put(g, 502, "TidalMood", { [k("TidalMood", "Name")]: "Party", [k("TidalMood", "Image")]: null });
  return g;
}

/** A session over that graph whose service calls answer `answer(sig)` (a payload) or refuse. */
function rig(o = {}) {
  const graph = graphOf(o);
  const calls = [], opted = [];
  const s = { graph, g: { uncertain: () => o.uncertain || "",
    call: async (oid, sig, buf, opts) => { calls.push({ oid, sig, args: buf.toString("hex") }); opted.push(opts);
      if (o.gate) await o.gate;
      if (o.reject) throw new Error("timed out");
      return o.refuse ? { success: false, status: "NotFound" } : { success: true, status: "Success", payload: (o.answer || (() => partial([101, 102])))(sig) }; } } };
  if (o.full) graph.maxObjects = graph.objects.size + o.full;
  let chain = Promise.resolve();
  const turns = [];
  const inTurn = (fn) => { turns.push(1); const t = (o.held ? new Promise(() => {}) : chain).then(fn); chain = t.catch(() => {}); return t; };
  const lines = [];
  let t = 1000;
  const levels = createStreamingLevels({ link: o.noLink ? null : { session: () => s }, inTurn, off: () => o.off || null, log: (l) => lines.push(l),
    waitMs: o.waitMs ?? 1000, answerMs: o.answerMs ?? 200, now: () => t });
  return { levels, calls, opted, turns, lines, s, graph, later: (ms) => { t += ms; } };
}

test("the tree: TIDAL's and Qobuz's menus as Universe.cs lays them out, each list's call a read on the allowlist", () => {
  assert.deepEqual(TREE.tidal.kids.map((x) => x.title), ["What's New", "TIDAL Rising", "Playlists", "Genres", "Your Favorites"]);
  assert.deepEqual(TREE.qobuz.kids.map((x) => x.title), ["New Releases", "Playlists", "Taste of Qobuz", "My Qobuz"]);
  const lists = [];
  const walk = (svc, n) => { if ("kids" in n) n.kids.forEach((x) => walk(svc, x)); else lists.push([svc, n]); };
  walk("tidal", TREE.tidal); walk("qobuz", TREE.qobuz);
  assert.equal(lists.length, 33, "every read the browse makes of a service, once");
  for (const [svc, n] of lists) assert.ok(STREAM_SIG[svc][n.call], `${svc} ${n.call} has its signature`);
  assert.equal(new Set(lists.map(([svc, n]) => svc + n.call)).size, 33, "no read twice");
  assert.deepEqual(lists.filter(([, n]) => n.count === FAVORITES).map(([svc, n]) => svc + ":" + n.call).sort(),
    ["qobuz:favoriteAlbums", "qobuz:favoriteArtists", "qobuz:favoriteTracks", "tidal:favoriteAlbums", "tidal:favoriteArtists", "tidal:favoriteTracks"]);
  assert.ok(lists.filter(([svc, n]) => n.genres).every(([svc, n]) => svc === "qobuz" && STREAM_SIG.qobuz[n.call].includes("IList<string>")),
    "only Qobuz's editorial reads take genres");
  assert.ok(lists.filter(([svc, n]) => svc === "qobuz" && !n.genres).every(([, n]) => !STREAM_SIG.qobuz[n.call].includes("IList<string>")));
});

test("a path: each step a menu's kid at its place with its title, else the one so titled; past a list, nothing", () => {
  const menus = [];
  const each = (n) => { if ("kids" in n) { menus.push(n); n.kids.forEach(each); } };
  each(TREE.tidal); each(TREE.qobuz);
  assert.ok(menus.every((m) => new Set(m.kids.map((x) => x.title.toLowerCase())).size === m.kids.length), "no menu holds two of one title");
  assert.equal(nodeAt("tidal", []), TREE.tidal);
  assert.equal(nodeAt("tidal", [["What's New", 0], ["Albums", 0], ["Masters", 3]]).call, "mastersAlbums");
  assert.equal(nodeAt("tidal", [["what's new ", 4], ["Tracks", -1], ["Top20", 9]]).call, "topTracks", "by title when the place is wrong");
  assert.equal(nodeAt("qobuz", [["My Qobuz", 3], ["Favorite Artists", 1]]).call, "favoriteArtists");
  assert.equal(nodeAt("tidal", [["Your Favorites", 4], ["Albums", 1], ["Blue", 0]]), null, "an album of a list: the official way's");
  assert.equal(nodeAt("tidal", [["Genres", 3], ["Jazz", 2]]), null, "a genre of the list: the official way's");
  assert.equal(nodeAt("tidal", [["Nowhere", 0]]), null);
});

test("an answer: a PartialList's Items read whole; a bare list (moods, genres); anything else null", () => {
  const g = graphOf();
  assert.deepEqual(answered(g, partial([101, 102]), true), [ref(101), ref(102)]);
  assert.deepEqual(answered(g, partial([]), true), []);
  assert.deepEqual(answered(g, bare([501, 502]), false), [ref(501), ref(502)]);
  const cut = partial([101, 102]);
  g.readValue = () => ({ [k("PartialList", "Items")]: Buffer.concat([refs([101, 102]), Buffer.from([1])]) });
  assert.equal(answered(g, cut, true), null, "bytes after its items");
  g.readValue = () => ({ [k("PartialList", "Items")]: new BinaryWriter().integer(5).toBuffer() });
  assert.equal(answered(g, cut, true), null, "more items than bytes");
  g.readValue = () => ({});
  assert.equal(answered(g, cut, true), null, "no Items");
  assert.equal(answered(fakeReader(graphOf()), Buffer.from([0]), true), null, "cut short: null, never a throw");
  void BinaryReader;
});

test("an item as the browse makes it: album Title/PerformedBy/Image; playlist Name/N Tracks; artist Name/Avatar; track as MakeTrackItem", () => {
  const g = graphOf();
  assert.deepEqual(itemOf(g, "album", ref(101)), { title: "Blue", subtitle: "Joni Mitchell", hint: "list", image_key: "cover1" });
  assert.deepEqual(itemOf(g, "album", ref(102)), { title: "Hejira", subtitle: null, hint: "list", image_key: null });
  assert.deepEqual(itemOf(g, "playlist", ref(201)), { title: "Folk Now", subtitle: "1 Track", hint: "list", image_key: null });
  assert.deepEqual(itemOf(g, "artist", ref(301)), { title: "Nick Drake", subtitle: null, hint: "list", image_key: "face" });
  assert.deepEqual(itemOf(g, "track", ref(401)), { title: "Pink Moon", subtitle: "Nick Drake", hint: "action_list", image_key: "cover1" });
  assert.deepEqual(itemOf(g, "mood", ref(501)), { title: "Chill", subtitle: null, hint: "list", image_key: "cover1" });
  assert.deepEqual(itemOf(g, "genre", { [k("TidalGenre", "Name")]: "Jazz", [k("TidalGenre", "Image")]: null }),
    { title: "Jazz", subtitle: null, hint: "list", image_key: null }, "an inline value");
  assert.deepEqual([nTracks(1), nTracks(12), nTracks(null)], ["1 Track", "12 Tracks", "0 Tracks"]);
});

test("an item still to come: undefined (it, its picture, its track's album); one never to be: null", () => {
  const g = graphOf({ lateAlbum: true });
  assert.equal(itemOf(g, "album", ref(102)), undefined);
  put(g, 103, "AlbumLite", { [k("AlbumLite", "Title")]: "Court and Spark", [k("AlbumLite", "Image")]: ref(960) });
  assert.equal(itemOf(g, "album", ref(103)), undefined, "its picture's object");
  put(g, 402, "TrackLite", { [k("TrackLite", "Title")]: "Road", [k("TrackLite", "Credits")]: ref(1101), [k("TrackLite", "Album")]: ref(909) });
  assert.equal(itemOf(g, "track", ref(402)), undefined, "the track's album");
  put(g, 202, "Playlist", { [k("Playlist", "TrackCount")]: 3 });
  assert.equal(itemOf(g, "playlist", ref(202)), null, "loaded without its name");
  assert.equal(itemOf(g, "album", null), null, "no item");
  assert.equal(itemOf(g, "track", { [k("TrackLite", "Title")]: "Inline" }), null, "a track not by reference");
});

test("a menu: its lists' titles in order, each a list, nothing sent", async () => {
  const { levels, calls, turns } = rig();
  assert.deepEqual(await levels.level("tidal", [["What's New", 0], ["Albums", 0]], 0, 60), { title: "Albums", count: 4, offset: 0, page: null,
    items: ["New", "Recommended", "Top 20", "Masters"].map((title, pos) => ({ title, subtitle: null, hint: "list", image_key: null, pos })) });
  assert.deepEqual((await levels.level("qobuz", [], 1, 2)).items.map((x) => [x.title, x.pos]), [["Playlists", 1], ["Taste of Qobuz", 2]], "a page of it");
  assert.equal(calls.length + turns.length, 0);
});

test("a list: the service's call on the Broker's member, from 0 for the browse's count, its items made whole, shown as the official answer", async () => {
  const { levels, calls, lines } = rig({ answer: () => partial([101, 102]) });
  const r = await levels.level("tidal", [["What's New", 0], ["Albums", 0], ["New", 0]], 0, 60);
  assert.deepEqual(r, { title: "New", count: 2, offset: 0, page: null, items: [
    { title: "Blue", subtitle: "Joni Mitchell", hint: "list", image_key: "cover1", pos: 0 },
    { title: "Hejira", subtitle: null, hint: "list", image_key: null, pos: 1 }] });
  assert.deepEqual(calls, [{ oid: 10n, sig: STREAM_SIG.tidal.newAlbums, args: new BinaryWriter().integer(0).integer(50).toBuffer().toString("hex") }]);
  assert.deepEqual(lines, ["[streaming] TIDAL newAlbums: 2 from your server"]);
  assert.deepEqual(rig().opted, []);
  assert.deepEqual((await levels.level("tidal", [["What's New", 0], ["Albums", 0], ["New", 0]], 1, 60)).items.map((x) => x.pos), [1],
    "the next page: the read kept");
  assert.equal(calls.length, 1);
  const linked = rig({ linked: true });
  assert.equal((await linked.levels.level("tidal", [["TIDAL Rising", 1], ["Albums", 0]], 0, 60)).items[0].subtitle, "Joni Mitchell",
    "a credit with its artist as a link read as names, as the official answer's (§10.2)");
});

test("the arguments: Qobuz's editorial reads with no genre, its own without; moods and genres with none; favourites for 4,700", async () => {
  const { levels, calls } = rig({ answer: (sig) => (sig.includes("GetMoods") ? bare([501, 502]) : partial([])) });
  await levels.level("qobuz", [["New Releases", 0], ["Press Awards", 2]], 0, 60);
  await levels.level("qobuz", [["My Qobuz", 3], ["Favorite Albums", 2]], 0, 60);
  const moods = await levels.level("tidal", [["Playlists", 2]], 0, 60);
  await levels.level("tidal", [["Your Favorites", 4], ["Tracks", 2]], 0, 60);
  const hex = (w) => w.toBuffer().toString("hex");
  assert.deepEqual(calls.map((c) => [c.oid, c.sig, c.args]), [
    [11n, STREAM_SIG.qobuz.pressAwardsAlbums, hex(new BinaryWriter().integer(0).integer(50).flexInt(1).flexInt(0))],
    [11n, STREAM_SIG.qobuz.favoriteAlbums, hex(new BinaryWriter().integer(0).integer(FAVORITES))],
    [10n, STREAM_SIG.tidal.moods, ""],
    [10n, STREAM_SIG.tidal.favoriteTracks, hex(new BinaryWriter().integer(0).integer(FAVORITES))]]);
  assert.deepEqual(moods.items.map((x) => [x.title, x.image_key, x.hint]), [["Chill", "cover1", "list"], ["Party", null, "list"]]);
});

test("not sent, the official way's: another root, an item of a list, off, no connection, being checked, too full, no service, refused, not a list, not whole, busy", async () => {
  const at = [["TIDAL Rising", 1], ["Albums", 0]];
  for (const [o, why, path] of [
    [{}, /Only TIDAL/, null], [{}, /item of a list/, [["TIDAL Rising", 1], ["Albums", 0], ["Blue", 0]]],
    [{ off: "Native mode is off." }, /off/], [{ noLink: true }, /isn't connected/], [{ uncertain: "x" }, /being checked/],
    [{ full: 25000 }, /too little room/], [{ noService: true }, /didn't name its TIDAL service/], [{ refuse: true }, /refused the list \("NotFound"\)/],
    [{ answer: () => Buffer.from([7]) }, /wasn't a list/], [{ lateAlbum: true }, /didn't all come/], [{ held: true, waitMs: 30 }, /busy/],
  ]) {
    const { levels } = rig(o);
    const r = await levels.level(path === null ? "search" : "tidal", path || at, 0, 60);
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(o) + " → " + JSON.stringify(r));
  }
});

test("kept a minute per connection, a dozen lists at most: read again after it, or on another connection", async () => {
  const { levels, calls, later, s } = rig({ answer: (sig) => partial(/PartialList<Sooloos\.Broker\.Api\.Playlist>/.test(sig) ? [201] : [101, 102]) });
  const at = [["TIDAL Rising", 1], ["Albums", 0]];
  await levels.level("tidal", at, 0, 60);
  later(59999);
  await levels.level("tidal", at, 0, 60);
  assert.equal(calls.length, 1);
  later(1);
  await levels.level("tidal", at, 0, 60);
  assert.equal(calls.length, 2, "a minute on: read again");
  await levels.level("qobuz", [["New Releases", 0], ["Still Trending", 1]], 0, 60);
  assert.equal(calls.length, 3, "another service's list is its own");
  const twelve = [["New Releases", 0], ["Playlists", 1], ["Taste of Qobuz", 2]].flatMap(([m]) => {
    const menu = TREE.qobuz.kids.find((x) => x.title === m);
    return menu.kids.map((x, i) => [[m, 0], [x.title, i]]);
  });
  for (const p of twelve) await levels.level("qobuz", p, 0, 60);
  assert.equal(calls.length, 2 + twelve.length, "the twelve: Still Trending kept, the rest read");
  await levels.level("tidal", at, 0, 60);
  assert.equal(calls.length, 3 + twelve.length, "the oldest of more than twelve let go");
  void s;
});

test("the call is quiet, its own limit, answered outside the turn: a slow service holds no play up and marks nothing", async () => {
  let open;
  const gate = new Promise((r) => { open = r; });
  const { levels, opted, turns } = rig({ gate });
  const at = [["TIDAL Rising", 1], ["Albums", 0]];
  const first = levels.level("tidal", at, 0, 60);
  const again = levels.level("tidal", at, 50, 60);
  await new Promise((r) => { setImmediate(r); });
  assert.deepEqual(opted, [{ timeoutMs: 15000, quiet: true }]);
  assert.equal(turns.length, 1, "the same list asked again while it is read: the same read, no second call");
  open();
  const [a, b] = await Promise.all([first, again]);
  assert.equal(a.count, 2);
  assert.equal(b.count, 2);
});

test("a list the server didn't send is the official way's for a minute, without asking again; a busy turn is not remembered", async () => {
  for (const o of [{ reject: true }, { refuse: true }, { answer: () => Buffer.from([7]) }, { answer: () => partial([101, null]) }]) {
    const { levels, calls, later } = rig(o);
    const at = [["TIDAL Rising", 1], ["Albums", 0]];
    const r1 = await levels.level("tidal", at, 0, 60);
    const r2 = await levels.level("tidal", at, 0, 60);
    assert.ok("notSent" in r1 && "notSent" in r2 && / \(a minute ago\)$/.test(r2.notSent), JSON.stringify([o, r1, r2]));
    assert.equal(calls.length, 1);
    later(60000);
    await levels.level("tidal", at, 0, 60);
    assert.equal(calls.length, 2, "a minute on: asked again");
  }
  const { levels } = rig({ answer: () => partial([101, null]), answerMs: 5000 });
  const t0 = Date.now();
  const r = await levels.level("tidal", [["TIDAL Rising", 1], ["Albums", 0]], 0, 60);
  assert.ok(/can't show/.test(r.notSent) && Date.now() - t0 < 1000, "an item never to be: no wait");
  const busy = rig({ held: true, waitMs: 20 });
  await busy.levels.level("tidal", [["TIDAL Rising", 1], ["Albums", 0]], 0, 60);
  assert.ok(/busy/.test((await busy.levels.level("tidal", [["TIDAL Rising", 1], ["Albums", 0]], 0, 60)).notSent), "busy: tried again");
});

test("the menus too only while native mode is in force with a connection", async () => {
  for (const [o, why] of [[{ off: "Native mode is off." }, /off/], [{ noLink: true }, /isn't connected/]]) {
    const r = await rig(o).levels.level("tidal", [], 0, 60);
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(r));
  }
});

test("2.0.10-t18 (§19.17): a play's list is the one kept, whatever its age, and never read; a mood's, through its own list kept", async () => {
  const { levels, calls, later } = rig({ answer: (sig) => (/TidalMood/.test(sig) && !/Playlists/.test(sig) ? bare([501, 502]) : partial(/Playlist>/.test(sig) ? [201] : [101, 102])) });
  const at = [["TIDAL Rising", 1], ["Albums", 0]];
  assert.match((await levels.listAt("tidal", at, true)).notSent, /isn't kept/, "not read: nothing kept");
  assert.equal(calls.length, 0, "a play's list read");
  const read = await levels.listAt("tidal", at);
  later(10 * 60000);
  assert.equal(await levels.listAt("tidal", at, true), read, "ten minutes on: the very list kept");
  assert.equal(calls.length, 1);
  await levels.listAt("tidal", at);
  assert.equal(calls.length, 2, "a page's read, after its minute: read again");
  const mood = [["Playlists", 2], ["Chill", 0]];
  assert.match((await levels.listAt("tidal", mood, true)).notSent, /isn't kept/, "the moods not read");
  assert.equal(calls.length, 2);
  const moods = await levels.listAt("tidal", [["Playlists", 2]]);
  assert.ok(!("notSent" in moods), JSON.stringify(moods));
  assert.match((await levels.listAt("tidal", mood, true)).notSent, /isn't kept/, "the moods kept, the mood's playlists not read");
  assert.equal(calls.length, 3);
  const pl = await levels.listAt("tidal", mood);
  later(10 * 60000);
  assert.equal(await levels.listAt("tidal", mood, true), pl);
  assert.equal(calls.length, 4);
  assert.ok(!("notSent" in await levels.list("tidal", nodeAt("tidal", at), true)), "list(): the kept one too");
  assert.match((await levels.list("tidal", nodeAt("tidal", [["What's New", 0], ["Albums", 1]]), true)).notSent, /isn't kept/);
  assert.equal(calls.length, 4);
});
