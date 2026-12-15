"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t40 (lib/suggested-album.js, dev/design/native-remote.md §19.32): an album asked for by its place and its name
// where the whole library holds nothing at that place (a suggestion not in the library, at public/streaming.js's
// UNLISTED) — its page, its plays and its tracks' — from the server's own search, as the official way's ladder answers
// them: the library by that name first, else Roon's search, chosen by album-search.js's rules. Before, without the
// extension, the album view said "Not paired with a Roon Core yet". Each test was broken on purpose once and failed.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { TOPS, LISTS, createStreamingSearch } = require("../../lib/roon-direct/streaming-search");
const { createSearchOpen } = require("../../lib/roon-direct/streaming-search-open");
const { createSuggestedAlbum } = require("../../lib/suggested-album");

const UNLISTED = 999999;
const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });
const list = (g, oid, items) => put(g, oid, "DataList", { $items: items.map(ref), $count: items.length });
const lite = (g, oid, title, by) => put(g, oid, "AlbumLite", { [k("AlbumLite", "Title")]: title, [k("AlbumLite", "PerformedBy")]: by, [k("AlbumLite", "Image")]: null });
/** An album's versions object holding these albums. */
const versions = (g, oid, albums) => { list(g, oid * 10 + 1, albums); put(g, oid, "AlbumLiteVersions", { [k("AlbumLiteVersions", "Albums")]: ref(oid * 10 + 1) }); };

/** What the server's search holds: Joni Mitchell's Blue (two versions) and Blue (Live), Coltrane's Blue Train (one),
 * Wire's Pink Flag, Ed Sheeran's ÷, + and Divide, and someone's album titled "Albums". */
function held(g) {
  lite(g, 101, "Blue", "[[77|Joni Mitchell]]");
  lite(g, 103, "Blue (Remaster)", "Joni Mitchell");
  lite(g, 102, "Blue Train", "John Coltrane");
  lite(g, 104, "Pink Flag", "Wire");
  lite(g, 105, "Albums", "Someone");
  lite(g, 106, "Blue (Live)", "Joni Mitchell");
  lite(g, 107, "÷", "Ed Sheeran");
  lite(g, 108, "+", "Ed Sheeran");
  lite(g, 109, "Divide", "Ed Sheeran");
  versions(g, 300, [101, 103]);
  versions(g, 310, [102]);
  versions(g, 320, [104]);
  versions(g, 330, [105]);
  versions(g, 340, [106]);
  versions(g, 350, [107]);
  versions(g, 360, [108]);
  versions(g, 370, [109]);
  put(g, 401, "PerformerLite", { [k("PerformerLite", "Name")]: "Joni Mitchell", [k("PerformerLite", "Avatar")]: null, [k("PerformerLite", "MainPerformerAlbumCount")]: 3 });
}

/** The search's result for these terms: what `answers` gives (by terms), else Blue and Blue Train. */
function result(g, rid, terms, answers) {
  const o = (answers && answers[terms]) || { Performers: [401], Albums: [300, 310] };
  const fields = {};
  for (const [m] of TOPS) fields[k("UnifiedSearchResults", m)] = null;
  if (o.top) fields[k("UnifiedSearchResults", o.top[0])] = ref(o.top[1]);
  let n = 0;
  for (const l of LISTS) { const oid = rid * 100 + ++n; fields[k("UnifiedSearchResults", l.member)] = ref(oid); list(g, oid, o[l.member] || []); }
  put(g, rid, "UnifiedSearchResults", fields);
}

/** A search's terms, as searchArgs wrote them (a string after the profile). @param {Buffer} buf */
const termsOf = (buf) => { const s = buf.toString("utf8"); return ["Blue Joni Mitchell", "Blue Train John Coltrane", "Pink Flag (2006 Remastered Version) Wire", "Pink Flag Wire", "Nothing Nobody", "+ Ed Sheeran", "× Ed Sheeran", "Blue Train"].find((t) => s.includes(t)) || "?"; };

const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
/** index.js's creditHasArtist, as its tests have it: a credited artist by whole name. */
const creditHasArtist = (credit, artist) => String(credit).split(/\s*(?:,|&|\/|feat\.)\s*/).map(norm).includes(norm(artist));

/**
 * The server's search as the streaming screen reads it (streaming-search.js, streaming-search-open.js), over a graph
 * the test fills; and the module on top, its official way recorded.
 */
function rig(o = {}) {
  const g = new ObjectGraph();
  held(g);
  let next = 9000;
  const searched = [], sent = [], lines = [], inner = [], read = new Set();
  const s = { graph: g, root: { library: { oid: 5n }, profiles: [], profileId: Buffer.alloc(16) },
    g: { uncertain: () => "", defineType: () => 77, callNoReply: () => true,
      call: async (oid, sig, args) => { const rid = next++; const t = termsOf(args); searched.push(t); result(g, rid, t, o.answers);
        return { success: true, status: "Success", payload: new BinaryWriter().long(BigInt(rid)).toBuffer() }; } } };
  const search = createStreamingSearch({ link: { session: () => s }, inTurn: (fn) => fn(), off: () => null, profile: () => null, answerMs: 100 });
  const album = { tracksFor: async (sess, oid, only) => {
    if (only && !read.has(oid)) return { notSent: "That album isn't kept whole: the official way plays it." };
    read.add(oid);
    return { tracks: o.tracks || [{ title: "1. River", subtitle: "Joni Mitchell", oid: 5001n }, { title: "2. Blue", subtitle: "Joni Mitchell", oid: 5002n }], album: 7000n + oid };
  } };
  const play = { streamed: async (it, zone, kind) => { if (o.throws) throw new Error("no such zone"); sent.push(["album", it.oid, it.title, zone, kind]); return o.played || { ok: true, invoked: "Play Now" }; },
    playlistTrack: async (t, zone, kind) => { if (o.throws) throw new Error("no such zone"); sent.push(["track", t.oid, t.title, zone, kind]); return o.played || { ok: true, invoked: "Queue" }; } };
  const open = createSearchOpen({ search, album, playlist: { rowsFor: async () => ({ notSent: "none" }) }, play: () => play, off: () => null, answerMs: 100 });
  const levels = { search: open.search, searchPlay: open.play, searchPlayTrack: open.playTrack };
  const albums = o.albums || [{ offset: 0, title: "Court and Spark", subtitle: "Joni Mitchell" }];
  const s0 = o.searchThrows ? { search: async () => { throw new Error("the graph went away"); } } : null;
  const official = (name) => async (...args) => { inner.push([name, ...args]); return { official: name }; };
  const mod = createSuggestedAlbum({ open: official("open"), track: official("track"), play: official("play"), albums: () => albums,
    matches: (a, e) => norm(a.title) === norm(e.title) && (!e.subtitle || norm(a.subtitle) === norm(e.subtitle)),
    isLive: (n) => n >= 1e9, search: () => (o.noSearch ? null : s0 || o.levels || levels), paired: () => !!o.paired, normalize: norm, creditHasArtist,
    log: (l) => lines.push(l) });
  return { mod, searched, sent, lines, inner };
}

const BLUE = { title: "Blue", subtitle: "Joni Mitchell" };

test("THE one: alone, a suggestion not in the library opens from the server's search, and plays", async () => {
  const w = rig();
  const page = await w.mod.openAlbum(UNLISTED, null, BLUE);
  assert.deepEqual(w.inner, [], "the official way asked (before: \"Not paired with a Roon Core yet\")");
  assert.deepEqual(page, { album: { title: "Blue", subtitle: "Joni Mitchell", image_key: null },
    tracks: [{ title: "River", subtitle: "Joni Mitchell" }, { title: "Blue", subtitle: "Joni Mitchell" }], discs: null,
    actions: [{ kind: "play_now", title: "Play Now" }, { kind: "play_next", title: "Add Next" }, { kind: "queue", title: "Queue" }, { kind: "radio", title: "Start Radio" }],
    invoked: null, offset: UNLISTED, native: true, library_moved: false, partial: false, declared_tracks: null });
  assert.deepEqual(w.searched, ["Blue Joni Mitchell"]);
  assert.match(w.lines.join("\n"), /\[suggested\] "Blue": Roon's search, "Blue" \(2 tracks\) from your server/);
  const played = await w.mod.playAlbumByOffset(UNLISTED, "z1", "play_now", null, BLUE);
  assert.deepEqual(w.sent, [["album", 7101n, "Blue", "z1", "play_now"]], "its first version's album, by PlayAlbum");
  assert.deepEqual(played, { album: { title: "Blue", subtitle: "Joni Mitchell", image_key: null }, tracks: [], actions: [], invoked: "Play Now", offset: UNLISTED, native: true });
  assert.deepEqual(await w.mod.invokeTrackAction(UNLISTED, 1, "Blue", "z1", "queue", null, BLUE), { invoked: "Queue", track: "Blue" });
  assert.deepEqual(w.sent[1], ["track", "5002", "2. Blue", "z1", "queue"], "the track at its place");
  assert.deepEqual(w.searched, ["Blue Joni Mitchell"], "one search: the plays name what the page showed");
  assert.deepEqual(w.inner, []);
});

test("the library by that name first, at its own place, as the official way relocates; the search never asked", async () => {
  const w = rig({ albums: [{ offset: 4, title: "Blue", subtitle: "Joni Mitchell" }] });
  assert.deepEqual(await w.mod.openAlbum(UNLISTED, null, BLUE), { official: "open" });
  await w.mod.playAlbumByOffset(UNLISTED, "z1", "queue", null, BLUE);
  await w.mod.invokeTrackAction(UNLISTED, 1, "Blue", "z1", "queue", null, BLUE);
  assert.deepEqual(w.inner, [["open", 4, null, BLUE], ["play", 4, "z1", "queue", null, BLUE], ["track", 4, 1, "Blue", "z1", "queue", null, BLUE]]);
  assert.deepEqual([w.searched, w.sent], [[], []]);
});

test("every other place passes straight through: one the library holds, a live one, a genre's, none named", async () => {
  const w = rig({ albums: [{ offset: 7, title: "Hejira", subtitle: "Joni Mitchell" }] });
  const cases = [[7, null, BLUE], [1e9 + 3, null, BLUE], [UNLISTED, { type: "genre", value: "Jazz" }, BLUE], [UNLISTED, null, null], [UNLISTED, null, { title: " ", subtitle: "x" }]];
  for (const [offset, filter, expect] of cases) {
    await w.mod.openAlbum(offset, filter, expect);
    await w.mod.playAlbumByOffset(offset, "z1", "play_now", filter, expect);
    await w.mod.invokeTrackAction(offset, 0, "River", "z1", "play_now", filter, expect);
  }
  assert.deepEqual(w.inner, cases.flatMap(([o, f, e]) => [["open", o, f, e], ["play", o, "z1", "play_now", f, e], ["track", o, 0, "River", "z1", "play_now", f, e]]));
  assert.deepEqual(w.searched, []);
  const decade = rig();
  assert.equal((await decade.mod.openAlbum(UNLISTED, { type: "decade", value: "1970" }, BLUE)).native, true, "a decade's places are the whole library's");
  // No library read yet: nothing says which places it holds. With the extension, its way (it knows its own list).
  const unread = rig({ albums: [], paired: true });
  assert.deepEqual(await unread.mod.openAlbum(12, null, BLUE), { official: "open" });
  await unread.mod.playAlbumByOffset(12, "z1", "play_now", null, BLUE);
  assert.deepEqual([unread.inner.length, unread.searched], [2, []]);
  const alone = rig({ albums: [] });
  assert.equal((await alone.mod.openAlbum(UNLISTED, null, BLUE)).native, true, "alone, the search: the official way can't answer");
});

test("chosen as album-search.js chooses: the whole title by its artist first, never another artist's", async () => {
  const w = rig({ answers: { "Blue Joni Mitchell": { Albums: [340, 300] } } });
  assert.equal((await w.mod.openAlbum(UNLISTED, null, BLUE)).album.title, "Blue", "not Blue (Live), a loose one, first on the list");
  const t = rig({ answers: { "Blue Train John Coltrane": { Albums: [320, 300, 310] } } });
  const page = await t.mod.openAlbum(UNLISTED, null, { title: "Blue Train", subtitle: "John Coltrane" });
  assert.deepEqual(page.album, { title: "Blue Train", subtitle: "John Coltrane", image_key: null }, "the one version entered at once");
  await t.mod.playAlbumByOffset(UNLISTED, "z1", "play_now", null, { title: "Blue Train", subtitle: "John Coltrane" });
  assert.deepEqual(t.sent, [["album", 7102n, "Blue Train", "z1", "play_now"]], "the entered step is part of what a play names");
  // Another artist's album of the same title is never taken.
  const p = rig();
  await assert.rejects(p.mod.openAlbum(UNLISTED, null, { title: "Blue", subtitle: "Nobody" }), /found no album "Blue" by Nobody/);
  // A loose title ("Blue" in "Blue Train") only by the artist asked for; with none asked for, the title alone.
  const loose = rig({ answers: { "Blue Joni Mitchell": { Albums: [310] } } });
  await assert.rejects(loose.mod.openAlbum(UNLISTED, null, BLUE), /found no album/, "Blue Train is Coltrane's");
  // A title that folds to nothing is told by its own string, never by another that folds to nothing too.
  const plus = rig({ answers: { "+ Ed Sheeran": { Albums: [350, 360] } } });
  assert.equal((await plus.mod.openAlbum(UNLISTED, null, { title: "+", subtitle: "Ed Sheeran" })).album.title, "+");
  const times = rig({ answers: { "× Ed Sheeran": { Albums: [370] } } });
  await assert.rejects(times.mod.openAlbum(UNLISTED, null, { title: "×", subtitle: "Ed Sheeran" }), /found no album/, "never loosely: \"\" is in every title");
  const anyone = rig({ answers: { "Blue Train": { Albums: [300, 310] } } });
  assert.equal((await anyone.mod.openAlbum(UNLISTED, null, { title: "Blue Train", subtitle: "" })).album.subtitle, "John Coltrane");
});

test("found nowhere: without its edition next; then not found alone (409), the official way with the extension", async () => {
  const flag = { title: "Pink Flag (2006 Remastered Version)", subtitle: "Wire" };
  const w = rig({ answers: { "Pink Flag (2006 Remastered Version) Wire": { Performers: [401] }, "Pink Flag Wire": { Albums: [320] } } });
  const page = await w.mod.openAlbum(UNLISTED, null, flag);
  assert.deepEqual(w.searched, ["Pink Flag (2006 Remastered Version) Wire", "Pink Flag Wire"]);
  assert.equal(page.album.title, "Pink Flag", "the loose title, by Wire");
  const none = rig({ answers: { "Nothing Nobody": { Performers: [401] } } });
  const e = await none.mod.openAlbum(UNLISTED, null, { title: "Nothing", subtitle: "Nobody" }).catch((x) => x);
  assert.deepEqual([e.message, e.stale], ["Roon's search found no album \"Nothing\" by Nobody.", true]);
  await assert.rejects(none.mod.playAlbumByOffset(UNLISTED, "z1", "play_now", null, { title: "Nothing", subtitle: "Nobody" }), /found no album/);
  assert.deepEqual(none.inner, []);
  const paired = rig({ paired: true, answers: { "Nothing Nobody": { Performers: [401] } } });
  assert.deepEqual(await paired.mod.openAlbum(UNLISTED, null, { title: "Nothing", subtitle: "Nobody" }), { official: "open" });
  assert.match(paired.lines.join("\n"), /\[suggested\] the official way for "Nothing": Roon's search found no album/);
});

test("a top hit titled as the list is not the list; a set's discs said, its tracks without their numbers", async () => {
  const w = rig({ answers: { "Blue Joni Mitchell": { top: ["TopAlbum", 330], Performers: [401], Albums: [300] } },
    tracks: [{ title: "1-1 River", subtitle: "J", oid: 1n }, { title: "1-2 Blue", subtitle: "J", oid: 2n }, { title: "2-1 California", subtitle: "J", oid: 3n }] });
  // The top hit: an album titled "Albums", ahead of the lists (level: the top hit, Artists, Albums).
  const page = await w.mod.openAlbum(UNLISTED, null, BLUE).catch((x) => x);
  assert.ok(!(page instanceof Error), String(page && page.message));
  assert.deepEqual(page.discs, ["Disc 1", "Disc 2"]);
  assert.deepEqual(page.tracks, [{ title: "River", subtitle: "J", disc: 1 }, { title: "Blue", subtitle: "J", disc: 1 }, { title: "California", subtitle: "J", disc: 2 }]);
});

test("not sent: the official way, said why; a play unanswered is an error, never sent again; native mode off unsaid", async () => {
  const notSent = rig({ levels: { search: async () => ({ notSent: "Your server was busy (a library read) for longer than a search waits." }), searchPlay: async () => assert.fail(), searchPlayTrack: async () => assert.fail() } });
  assert.deepEqual(await notSent.mod.openAlbum(UNLISTED, null, BLUE), { official: "open" });
  assert.match(notSent.lines[0], /^\[suggested\] the official way for "Blue": Your server was busy/);
  const refused = rig({ played: { notSent: "That album isn't kept whole: the official way plays it." } });
  assert.deepEqual(await refused.mod.playAlbumByOffset(UNLISTED, "z1", "play_now", null, BLUE), { official: "play" });
  assert.deepEqual(refused.inner, [["play", UNLISTED, "z1", "play_now", null, BLUE]]);
  const lost = rig({ played: { error: "Your server didn't answer the play." } });
  await assert.rejects(lost.mod.playAlbumByOffset(UNLISTED, "z1", "queue", null, BLUE), /didn't answer the play/);
  await assert.rejects(lost.mod.invokeTrackAction(UNLISTED, 0, "River", "z1", "queue", null, BLUE), /didn't answer the play/);
  assert.deepEqual(lost.inner, [], "never the official way after a play was sent");
  const early = rig({ throws: true });
  assert.deepEqual(await early.mod.playAlbumByOffset(UNLISTED, "z1", "queue", null, BLUE), { official: "play" });
  assert.deepEqual(await early.mod.invokeTrackAction(UNLISTED, 0, "River", "z1", "queue", null, BLUE), { official: "track" });
  assert.equal(early.lines.filter((l) => /the official way for "Blue": it failed before sending \(no such zone\)/.test(l)).length, 2, "a throw is from before it sent");
  const off = rig({ noSearch: true });
  assert.deepEqual(await off.mod.openAlbum(UNLISTED, null, BLUE), { official: "open" });
  assert.deepEqual(await off.mod.playAlbumByOffset(UNLISTED, "z1", "play_now", null, BLUE), { official: "play" });
  assert.deepEqual(off.lines, [], "nothing said when native mode has no search");
  const checking = rig({ levels: { search: async () => ({ notSent: "Native mode is checking your server after an update." }) } });
  assert.deepEqual(await checking.mod.openAlbum(UNLISTED, null, BLUE), { official: "open" });
  assert.deepEqual(checking.lines, [], "nor while it is off or checking");
  const zoneless = rig();
  assert.deepEqual(await zoneless.mod.playAlbumByOffset(UNLISTED, null, "play_now", null, BLUE), { official: "play" }, "no zone: the official way's own answer");
  assert.deepEqual(await zoneless.mod.playAlbumByOffset(UNLISTED, "z1", "shuffle", null, BLUE), { official: "play" }, "a play the page doesn't make");
  assert.deepEqual(await zoneless.mod.invokeTrackAction(UNLISTED, 0, "River", "z1", "radio", null, BLUE), { official: "track" }, "a track's Start Radio");
  assert.deepEqual([zoneless.searched, zoneless.sent], [[], []], "nothing searched for them");
  const thrown = rig({ searchThrows: true });
  assert.deepEqual(await thrown.mod.openAlbum(UNLISTED, null, BLUE), { official: "open" });
  assert.match(thrown.lines[0], /the official way for "Blue": it failed \(the graph went away\)/);
});

test("each step of the search not sent, or not opening a page: the official way, said why; the name as Roon is asked it", async () => {
  const shown = (title, subtitle, pos) => ({ title, subtitle, hint: "list", image_key: null, pos });
  const level = { items: [shown("Artists", "1 Result", 0), shown("Albums", "1 Result", 1)], page: null };
  const list = { items: [shown("Blue", "Joni Mitchell", 0)], page: null };
  const fake = (n, answer) => ({ search: async (terms, path) => (path.length === n ? answer : [level, list, list][path.length]) });
  for (const [n, answer, why] of [[1, { notSent: "Busy with the list." }, /Busy with the list/], [2, { notSent: "Busy with the album." }, /Busy with the album/],
    [2, { items: [], page: null }, /shows no version of "Blue"/], [3, list, /"Blue" of the search opened no page/], [3, { notSent: "Busy with the version." }, /Busy with the version/]]) {
    const w = rig({ levels: fake(n, answer) });
    assert.deepEqual(await w.mod.openAlbum(UNLISTED, null, BLUE), { official: "open" }, String(why));
    assert.match(w.lines.join("\n"), why);
  }
  const spaced = rig();
  await spaced.mod.openAlbum(UNLISTED, null, { title: " Blue ", subtitle: " Joni Mitchell " });
  assert.deepEqual(spaced.searched, ["Blue Joni Mitchell"]);
});

test("a track tapped: at its place, else the one of its title; none, not found alone and the official way paired", async () => {
  const w = rig();
  assert.deepEqual(await w.mod.invokeTrackAction(UNLISTED, 0, "Blue", "z1", "play_next", null, BLUE), { invoked: "Queue", track: "Blue" });
  assert.deepEqual(w.sent, [["track", "5002", "2. Blue", "z1", "play_next"]], "moved: the one track of that title");
  const e = await w.mod.invokeTrackAction(UNLISTED, 5, "Nope", "z1", "queue", null, BLUE).catch((x) => x);
  assert.deepEqual([e.message, e.stale], ["Track list changed — close and reopen the album", true]);
  const paired = rig({ paired: true });
  assert.deepEqual(await paired.mod.invokeTrackAction(UNLISTED, 5, "Nope", "z1", "queue", null, BLUE), { official: "track" });
  assert.deepEqual(paired.sent, []);
  // Two of that title, neither at the place tapped: none chosen.
  const twice = rig({ tracks: [{ title: "1. Intro", subtitle: "J", oid: 1n }, { title: "2. Song", subtitle: "J", oid: 2n }, { title: "3. Intro", subtitle: "J", oid: 3n }] });
  assert.equal((await twice.mod.invokeTrackAction(UNLISTED, 1, "Intro", "z1", "queue", null, BLUE).catch((x) => x)).message, "Track list changed — close and reopen the album");
  assert.deepEqual(twice.sent, []);
  // The album found nowhere: not found alone, as its page; no zone: the official way's own answer, nothing searched.
  const none = rig({ answers: { "Nothing Nobody": { Performers: [401] } } });
  await assert.rejects(none.mod.invokeTrackAction(UNLISTED, 0, "River", "z1", "queue", null, { title: "Nothing", subtitle: "Nobody" }), /found no album "Nothing"/);
  assert.deepEqual(none.inner, []);
  const zoneless = rig();
  assert.deepEqual(await zoneless.mod.invokeTrackAction(UNLISTED, 0, "River", "", "queue", null, BLUE), { official: "track" });
  assert.deepEqual(zoneless.searched, []);
});

test("index.js: the album view's routes and every play by place go through it, over the library's own", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "..", "index.js"), "utf8");
  assert.match(src, /const \{ openAlbum, invokeTrackAction, playAlbumByOffset \} = createSuggestedAlbum\(\{ open: openLibraryAlbum, track: libraryTrackAction,\s+play: playLibraryAlbum, albums: \(\) => albumIndex\.albums, matches: albumIdentityMatches, isLive, search: \(\) => roonDirect\.streamingLevels,\s+paired: \(\) => !!core,/);
  assert.match(src, /const \{ playAlbumByOffset: playLibraryAlbum, oneByOne, recordAt, isLive \} = createAlbumPlay\(/);
  assert.match(src, /const \{ openAlbum: openLibraryAlbum, invokeTrackAction: libraryTrackAction, nativeAlbum \} = createNativeAlbumPage\(/);
  assert.match(src, /mountAlbum\(app, \{ connected: \(\) => connection\.connected\(\), parseFilter, openAlbum, /);
  assert.match(src, /mountPlay\(app, \{ connected: \(\) => connection\.connected\(\), parseFilter, playAlbumByOffset, invokeTrackAction, /);
  assert.equal((src.match(/\bopenLibraryAlbum\b|\blibraryTrackAction\b|\bplayLibraryAlbum\b/g) || []).length, 6, "the library's own named only where it is wired");
});
