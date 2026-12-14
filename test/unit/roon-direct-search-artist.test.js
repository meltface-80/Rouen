"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t23 (lib/roon-direct/search-artist.js, dev/design/native-remote.md §19.22): an artist opened from Roon's search
// on the streaming screen, from the server itself, as its browse makes it (LoadArtist): "Play Artist", then the
// library's albums of RequireMainPerformers [the performer] in Roon's Title order, named from the library read; an
// album opened from it, its page and its plays, only from what is kept, at its very place.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { TOPS, LISTS, createStreamingSearch } = require("../../lib/roon-direct/streaming-search");
const { createSearchOpen } = require("../../lib/roon-direct/streaming-search-open");
const { createSearchArtist, namedAlbums, TITLE } = require("../../lib/roon-direct/search-artist");
const { openAlbumQueryByPerformer } = require("../../lib/roon-direct/methods");
const { kindOids } = require("../../lib/roon-direct/appears-on");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });
const list = (g, oid, items) => put(g, oid, "DataList", { $items: items.map(ref), $count: items.length });

function result(g, rid, o) {
  const fields = {};
  for (const [m] of TOPS) fields[k("UnifiedSearchResults", m)] = null;
  if (o.top) fields[k("UnifiedSearchResults", o.top[0])] = ref(o.top[1]);
  const lists = { Performers: [401, 402] };
  let n = 0;
  for (const l of LISTS) { const oid = rid * 100 + ++n; fields[k("UnifiedSearchResults", l.member)] = ref(oid); list(g, oid, lists[l.member] || []); }
  put(g, rid, "UnifiedSearchResults", fields);
}

/** The library read: albums by object id, as stage 1 holds them. */
const KNOWN = new Map([
  ["blue rodeo||five days in july", { oid: "2001", title: "Five Days in July", artist: "Blue Rodeo", imageKey: "img1" }],
  ["blue rodeo||outskirts", { oid: "2002", title: "Outskirts", artist: "Blue Rodeo", imageKey: null }],
  ["x||y", { oid: "2003", title: "Other", artist: "X", imageKey: null }]]);

function rig(o = {}) {
  const g = new ObjectGraph();
  put(g, 401, "PerformerLite", { [k("PerformerLite", "Name")]: "Blue Rodeo", [k("PerformerLite", "Avatar")]: null, [k("PerformerLite", "MainPerformerAlbumCount")]: 2 });
  put(g, 101, "AlbumLite", { [k("AlbumLite", "Title")]: "Blue", [k("AlbumLite", "PerformedBy")]: "Joni Mitchell", [k("AlbumLite", "Image")]: null });
  list(g, 3011, [101]);
  put(g, 300, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(3011) });
  put(g, 402, "PerformerLite", { [k("PerformerLite", "Name")]: "Blue Öyster Cult", [k("PerformerLite", "Avatar")]: null, [k("PerformerLite", "MainPerformerAlbumCount")]: 0 });
  let next = 9000;
  const s = { graph: g, root: { library: { oid: 5n }, profiles: [], profileId: Buffer.alloc(16) },
    g: { uncertain: () => "", defineType: () => 77, callNoReply: () => true,
      call: async () => { const rid = next++; result(g, rid, o); return { success: true, status: "Success", payload: new BinaryWriter().long(BigInt(rid)).toBuffer() }; } } };
  const search = createStreamingSearch({ link: { session: () => s }, inTurn: (fn) => fn(), off: () => null, profile: () => null, answerMs: 100 });
  const reads = [], lines = [], asked = [], sent = [], whole = new Set();
  let clock = 1000;
  const artist = createSearchArtist({ search, link: { session: () => s }, inTurn: o.inTurn || ((fn) => fn()), waitMs: 50, off: () => o.off || null, known: () => (o.unread ? null : KNOWN),
    profile: () => null, log: (l) => lines.push(l), now: () => clock,
    read: async (sess, pid, size) => { reads.push([pid, size]); assert.equal(sess, s); if (o.fail) throw new Error("refused"); if (o.slow) await o.slow; return o.got || { oids: pid === 401n ? ["2002", "2001"] : [], capped: false }; } });
  const album = { tracksFor: async (sess, lite, only) => {
    asked.push([lite, !!only]);
    if (only && !whole.has(lite)) return { notSent: "That album isn't kept whole: the official way plays it." };
    whole.add(lite);
    return { tracks: [{ title: "1. Bad Timing", subtitle: "Blue Rodeo", oid: 5001n }], album: 7000n + lite };
  } };
  const play = { streamed: async (it, zone, kind) => { sent.push(["album", it.oid, it.title, zone, kind]); return { ok: true }; },
    playlistTrack: async (t, zone, kind) => { sent.push(["track", t.oid, t.title, zone, kind]); return { ok: true }; },
    artist: async (it, zone, kind) => { sent.push(["artist", it.oid, it.title, it.session === s, zone, kind]); return { ok: true }; } };
  const open = createSearchOpen({ search, artist, album, playlist: { rowsFor: async () => [] }, play: () => play, off: () => null, log: (l) => lines.push(l), answerMs: 100 });
  return { open, search, reads, lines, asked, sent, at: (t) => { clock = t; } };
}

test("an artist of the Artists list: Play Artist, then their library albums in the server's order, named from the library read", async () => {
  const { open, reads, lines } = rig();
  const p = await open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60);
  assert.deepEqual(reads, [[401n, 3]], "the performer the search sent, the library's size for the misread check");
  assert.equal(p.title, "Blue Rodeo");
  assert.equal(p.count, 3);
  assert.deepEqual(p.items, [{ title: "Outskirts", subtitle: "Blue Rodeo", hint: "list", image_key: null, pos: 1 },
    { title: "Five Days in July", subtitle: "Blue Rodeo", hint: "list", image_key: "img1", pos: 2 }], "the server's order kept");
  assert.equal(p.page.menu, "Play Artist");
  assert.deepEqual(p.page.actions.map((a) => a.kind), ["shuffle", "radio"]);
  assert.deepEqual(p.page.self, { title: "Blue Rodeo", subtitle: "2 Albums", hint: "list", image_key: null, pos: 0 });
  assert.ok(lines.includes(`[streaming] artist "Blue Rodeo" of the search: 2 albums from your server`));
  await open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60);
  assert.equal(reads.length, 1, "kept a minute");
  const none = await open.search("blue", [["Artists", 0], ["Blue Öyster Cult", 1]], 0, 60);
  assert.deepEqual([none.count, none.items, none.page.menu, none.page.self.pos], [1, [], "Play Artist", 1], "none: Play Artist alone, as Roon's own; its self where asked");
});

test("the top hit an artist opens the same; an album of the page its page; its plays only from what is kept, at its place", async () => {
  const { open, asked, sent } = rig({ top: ["TopLibraryPerformer", 401] });
  assert.equal((await open.search("blue", [["Blue Rodeo", 0]], 0, 60)).items.length, 2);
  assert.match((await open.play("blue", [["Blue Rodeo", 0], ["Outskirts", 1]], "play_now", "z1")).notSent, /isn't kept whole|kept/i);
  const page = await open.search("blue", [["Blue Rodeo", 0], ["Outskirts", 1]], 0, 60);
  assert.equal(page.page.self.title, "Outskirts");
  assert.deepEqual(asked, [[2002n, true], [2002n, false]]);
  assert.deepEqual(await open.play("blue", [["Blue Rodeo", 0], ["Outskirts", 1]], "queue", "z1"), { ok: true });
  assert.deepEqual(sent.at(-1), ["album", 9002n, "Outskirts", "z1", "queue"]);
  assert.deepEqual(await open.playTrack("blue", [["Blue Rodeo", 0], ["Outskirts", 1]], 1, "1. Bad Timing", "play_now", "z1"), { ok: true });
  assert.deepEqual(sent.at(-1), ["track", "5001", "1. Bad Timing", "z1", "play_now"]);
  assert.match((await open.play("blue", [["Blue Rodeo", 0], ["Outskirts", 2]], "play_now", "z1")).notSent, /isn't on the artist's page/, "a play: at its very place");
  assert.equal((await open.search("blue", [["Blue Rodeo", 0], ["Outskirts", 2]], 0, 60)).page.self.pos, 2, "opened: the first of its title, its self where asked");
  // 2.0.10-t24 (§19.23): Play Artist's Shuffle and Start Radio on the search's artist; an album of the page isn't shuffled.
  assert.deepEqual(await open.play("blue", [["Blue Rodeo", 0]], "shuffle", "z1"), { ok: true });
  assert.deepEqual(await open.play("blue", [["Blue Rodeo", 0]], "radio", "z2"), { ok: true });
  assert.deepEqual(sent.slice(-2), [["artist", 401n, "Blue Rodeo", true, "z1", "shuffle"], ["artist", 401n, "Blue Rodeo", true, "z2", "radio"]]);
  assert.match((await open.play("blue", [["Blue Rodeo", 0], ["Outskirts", 1]], "shuffle", "z1")).notSent, /album's "shuffle" is the official browse's/);
  assert.deepEqual(await open.play("blue", [["Blue Rodeo", 0], ["Outskirts", 1]], "radio", "z1"), { ok: true });
  assert.deepEqual(sent.at(-1), ["album", 9002n, "Outskirts", "z1", "radio"], "an album of the page: its own Start Radio");
  assert.match((await open.play("blue", [["Blue Rodeo", 0]], "play_now", "z1")).notSent, /artist's page's "play_now" is the official browse's/, "the artist's page itself: no album to play");
  assert.match((await open.search("blue", [["Blue Rodeo", 0], ["Outskirts", 1], ["1. Bad Timing", 1]], 0, 60)).notSent, /An item of an album's page/);
});

test("not an artist, or the query not read: said, and the official way opens it", async () => {
  const plain = rig();
  assert.deepEqual((await plain.open.search("blue", [["Artists", 0]], 0, 60)).items.map((x) => x.title), ["Blue Rodeo", "Blue Öyster Cult"], "the list itself: the search's level");
  assert.equal(plain.reads.length, 0);
  assert.match((await plain.open.search("blue", [["Artists", 0], ["Nope", 0]], 0, 60)).notSent, /"Nope" isn't on the search's Artists/);
  for (const [o, why] of [[{ off: "Native mode is off." }, /^Native mode is off\.$/], [{ unread: true }, /library hasn't been read/],
    [{ fail: true }, /didn't read the artist's albums \(refused\)/], [{ got: { oids: [], capped: false, misread: 3 } }, /taken as misread/],
    [{ got: { oids: ["2001"], capped: true } }, /more albums than a page/],
    [{ got: { oids: ["2001", "2999"], capped: false } }, /1 of the artist's albums aren't in Rouen's read of your library yet/],
    [{ inTurn: () => new Promise(() => {}) }, /busy \(a library read\) for longer than an artist's page waits/]]) {
    const r = rig(o);
    assert.match((await r.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60)).notSent, why, JSON.stringify(o));
  }
  const fresh = rig();
  await fresh.open.search("blue", [], 0, 60);
  assert.match((await fresh.open.play("blue", [["Artists", 0], ["Blue Rodeo", 0], ["Outskirts", 1]], "play_now", "z1")).notSent, /artist's page isn't kept/, "a play reads nothing");
  assert.match((await fresh.open.play("blue", [["Artists", 0], ["Blue Rodeo", 0]], "play_now", "z1")).notSent, /artist.s page isn.t kept/);
  assert.equal(fresh.reads.length, 0, "a play on the artist's own page reads nothing");
  let turns = 0;
  const busy = rig({ inTurn: (fn) => (++turns === 1 ? new Promise(() => {}) : fn()) });
  assert.match((await busy.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60)).notSent, /busy/);
  assert.equal((await busy.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60)).count, 3, "a busy turn isn't remembered: asked again");
  const album = rig({ top: ["TopLibraryAlbum", 300] });
  assert.match((await album.search.artistAt("blue", [["Blue", 0], ["Blue", 0]])).notSent, /top hit, not an artist/);
  const refused = rig({ fail: true });
  await refused.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60);
  assert.match((await refused.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60)).notSent, /refused\)\. \(a minute ago\)$|refused\) \(a minute ago\)$/);
  assert.equal(refused.reads.length, 1, "a refusal remembered a minute, not asked again");
  let go;
  const shared = rig({ slow: new Promise((r) => { go = r; }) });
  const two = [shared.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60), shared.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60)];
  await new Promise((r) => { setImmediate(r); });
  go();
  const [p1, p2] = await Promise.all(two);
  assert.deepEqual([shared.reads.length, p1.count, p2.count], [1, 3, 3], "a read going: shared");
  const kept = rig();
  await kept.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60);
  kept.at(1000 + 61000);
  await kept.open.search("blue", [["Artists", 0], ["Blue Rodeo", 0]], 0, 60);
  assert.equal(kept.reads.length, 2, "past a minute: read again");
  kept.at(1000 + 200000);
  assert.match((await kept.open.play("blue", [["Artists", 0], ["Blue Rodeo", 0]], "play_now", "z1")).notSent, /artist's page's "play_now" is the official browse's/);
  assert.equal(kept.reads.length, 2, "a play on the artist's own page, kept past its minute: nothing read again");
});

test("named from the library read, in the order given; the query in Roon's Title order with the performer (§19.22)", () => {
  assert.deepEqual(namedAlbums(["2003", "2001", "7"], KNOWN), { unnamed: 1, oids: [2003n, 2001n], items: [
    { title: "Other", subtitle: "X", hint: "list", image_key: null }, { title: "Five Days in July", subtitle: "Blue Rodeo", hint: "list", image_key: "img1" }] });
  assert.equal(TITLE, 4);
  const sent = [];
  const g = { defineType: (name, members) => { sent.push(["type", name, members.length]); return name.endsWith("Ordering") ? 21 : 20; },
    call: async (oid, sig, args) => { sent.push(["call", sig, args]); return { success: true, payload: new BinaryWriter().long(77n).toBuffer() }; } };
  return Promise.all([openAlbumQueryByPerformer(g, 5n, Buffer.alloc(16), "mainPerformers", [401n], 100, TITLE),
    openAlbumQueryByPerformer(g, 5n, Buffer.alloc(16), "mainPerformers", [401n], 100)]).then(() => {
    const calls = sent.filter((x) => x[0] === "call");
    assert.ok(calls[0][2].length > calls[1][2].length, "the order carried only when asked");
    assert.ok(sent.some((x) => x[0] === "type" && /AlbumQueryOrdering$/.test(x[1])), "an AlbumQueryOrdering declared");
  });
});

test("appears-on.js's kindOids carries the order asked for to the query", async () => {
  const args = [];
  const s = { g: { defineType: () => 20, callNoReply: () => true, call: async (oid, sig, a) => { args.push(a.length); throw new Error("stop"); } }, graph: null };
  await assert.rejects(kindOids(s, 5n, Buffer.alloc(16), "mainPerformers", [401n], 10, { ordering: TITLE }), /stop/);
  await assert.rejects(kindOids(s, 5n, Buffer.alloc(16), "mainPerformers", [401n], 10), /stop/);
  assert.ok(args[0] > args[1], "with the order, more is sent");
  const graph = { get: () => undefined, objects: new Map() };
  const pages = [];
  const big = { g: { defineType: () => 20, callNoReply: () => true,
    call: async (oid, sig) => { pages.push(sig); return { success: true, payload: new BinaryWriter().long(77n).toBuffer() }; } }, graph };
  graph.get = (id) => (String(id) === "77" ? { oid: 77n, loaded: true, typeName: "Sooloos.Broker.Api.VirtualQuery", fields: { "int Sooloos.Broker.Api.VirtualQuery::Count": 900 } } : undefined);
  const capped = await kindOids(big, 5n, Buffer.alloc(16), "mainPerformers", [401n], 5000, { ordering: TITLE, capFirst: true, countGraceMs: 10, timeoutMs: 100 });
  assert.deepEqual(capped, { oids: [], capped: true });
  assert.equal(pages.length, 1, "more than the pages read take: said at once, none paged");
});

// 2.0.10-t24 (native-remote.md §19.23): Play Artist goes by the search kept, the artist's page read or not; nothing read.
test("Play Artist: from the search as kept, at the artist's very place, by reference; nothing read for it", async () => {
  const fresh = rig();
  assert.match((await fresh.open.play("blue", [["Artists", 0], ["Blue Rodeo", 0]], "shuffle", "z1")).notSent, /search isn't kept/, "the artist's own reason");
  await fresh.open.search("blue", [], 0, 60);
  assert.deepEqual(await fresh.open.play("blue", [["Artists", 0], ["Blue Rodeo", 0]], "radio", "z1"), { ok: true });
  assert.deepEqual(await fresh.open.play("blue", [["Artists", 0], ["Blue Öyster Cult", 1]], "shuffle", "z1"), { ok: true });
  assert.deepEqual(fresh.sent, [["artist", 401n, "Blue Rodeo", true, "z1", "radio"], ["artist", 402n, "Blue Öyster Cult", true, "z1", "shuffle"]]);
  assert.match((await fresh.open.play("blue", [["Artists", 0], ["Blue Rodeo", 1]], "radio", "z1")).notSent, /moved|isn't/, "at its very place");
  assert.match((await fresh.open.play("blue", [["Artists", 0], ["Nope", 0]], "radio", "z1")).notSent, /"Nope"/);
  assert.deepEqual([fresh.reads.length, fresh.sent.length], [0, 2], "nothing read, nothing more sent");
});
