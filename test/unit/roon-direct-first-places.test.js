"use strict";
// ---------------------------------------------------------------------------
// 2.1.1-t22 (lib/roon-direct/first-places.js; dev/design/roon-native.md §3; the owner, 2026-12-16: "Yes, add them to the
// read-back"): Add Next's and Queue's Priority (3, 4), and a Roon playlist's add (End, 1) and move (After 2, Before 3), each
// a plain number, read back on their first since an update before a second is sent. The servers here are stand-ins that
// put the tracks where a test says; they are not evidence of where Roon puts them.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const fp = require("../../lib/roon-direct/first-places");
const { queueVerdict } = require("../../lib/roon-direct/first-queue");
const { createFirstWrites } = require("../../lib/roon-direct/first-writes");
const { createPlay, PLAY_OFF } = require("../../lib/roon-direct/play");
const { createPlaylists, ADDS_OFF, ADD_SAY } = require("../../lib/roon-direct/playlists");
const { createPlaylistEdit, MOVES_OFF, NOT_TAKEN } = require("../../lib/roon-direct/playlist-edit");
const { SIG, playlistArgs } = require("../../lib/roon-direct/methods");

const A = "Sooloos.Broker.Api.";
const PROFILE = Buffer.from("00112233445566778899aabbccddeeff", "hex");

/** first-writes.js on a store in memory, the check after an update passed. */
function firsts() {
  let kept = null;
  return createFirstWrites({ store: { load: () => kept, save: (v) => { kept = JSON.parse(JSON.stringify(v)); } },
    since: () => "2.1.1-t22|2.75|core", turnMs: 200 });
}
const stateOf = (fw, kind) => fw.status().kinds.find((k) => k.kind === kind).state;
const SAY = { refused: (why, status) => `refused: ${why} (${status})`, off: "off why", wrong: (out) => "wrong: " + out };

// --- where a play's new tracks stand ------------------------------------------------------------------------------

/** 200 played, 201 playing, 202 and 203 to come. */
const mark = (kind, o = {}) => ({ kind, q: 80n, old: new Set(["200", "201", "202", "203"]), seq: ["201", "202", "203"], radio: !!o.radio });

test("Add Next: shown straight after the one playing, which still plays; none there and the queue as it was, otherwise", () => {
  const m = mark("next");
  assert.equal(queueVerdict(m, ["200", "201", "N1", "N2", "202", "203"], "201"), "shown");
  assert.equal(queueVerdict(m, ["200", "201", "202", "203", "N1", "N2"], "201"), "otherwise", "at Queue's place");
  assert.equal(queueVerdict(m, ["200", "N1", "201", "202", "203"], "201"), "otherwise", "before the one playing");
  assert.equal(queueVerdict(m, ["200", "201", "N1", "202", "203"], "N1"), null, "the one playing moved on: Play Now's place looks the same");
  assert.equal(queueVerdict(m, ["200", "201", "202", "203"], "201"), null, "not come yet");
  assert.equal(queueVerdict(m, ["200", "201", "N1", "203"], "201"), null, "another change came between: a track to come gone");
  assert.equal(queueVerdict(m, ["200", "201", "N1", "202", "203", "N2"], "201"), null, "some where asked, some not");
  assert.equal(queueVerdict(mark("next", { radio: true }), ["200", "201", "202", "203", "N1"], "201"), null, "Roon Radio on");
  // Otherwise only as one play's (the review): new tracks in two runs, or a track to come not as it was, may be another app's.
  assert.equal(queueVerdict(m, ["200", "201", "202", "N1", "203", "N2"], "201"), null, "two runs of new tracks");
  assert.equal(queueVerdict(m, ["200", "201", "202", "203", null, "N1"], "201"), null, "an item not read among those to come");
  assert.equal(queueVerdict(m, ["201", "202", "203", "N1", "N2"], "201"), "otherwise", "a played track gone from before it changes nothing");
});

test("Queue: shown straight after the last track to come; at Add Next's place, otherwise; Roon Radio on, not known", () => {
  const m = mark("queue");
  assert.equal(queueVerdict(m, ["200", "201", "202", "203", "N1", "N2"], "201"), "shown");
  assert.equal(queueVerdict(m, ["200", "201", "202", "203", "N1"], "202"), "shown", "the one playing moving on changes nothing");
  assert.equal(queueVerdict(m, ["200", "201", "N1", "N2", "202", "203"], "201"), "otherwise");
  assert.equal(queueVerdict(mark("queue", { radio: true }), ["200", "201", "N1", "202", "203"], "201"), null,
    "a track Roon Radio added may stand where the new ones would go");
  assert.equal(queueVerdict(m, ["200", "202", "201", "203", "N1"], "201"), null, "reordered by another app");
  assert.equal(queueVerdict(m, ["201", "202", "203", "200", "N1"], "201"), null, "a played track moved past the last by another app: not where asked");
});

// --- gated and readBack -------------------------------------------------------------------------------------------

test("gated: a first is told what its read-back showed; one that throws, or has nothing to read back, is not known", async () => {
  const fw = firsts();
  assert.equal(await fp.gated(fw, "playNext", async (first) => ({ out: first, check: async () => "shown" }), SAY), true);
  assert.equal(stateOf(fw, "playNext"), "checked");
  assert.equal(await fp.gated(fw, "playNext", async (first) => ({ out: first, check: async () => assert.fail("read back when checked") }), SAY), false);

  assert.equal(await fp.gated(fw, "playQueue", async () => ({ out: "made", check: async () => "otherwise" }), SAY), "wrong: made");
  assert.equal(stateOf(fw, "playQueue"), "off");
  assert.equal(await fp.gated(fw, "playQueue", async () => assert.fail("sent while off"), SAY), "refused: off why (409)");

  await assert.rejects(fp.gated(fw, "playlistAdds", async () => { throw new Error("boom"); }, SAY), /boom/);
  assert.equal(stateOf(fw, "playlistAdds"), "unused");
  assert.equal(await fp.gated(fw, "playlistAdds", async (first) => ({ out: first }), SAY), true, "the next is the first again");
  assert.equal(stateOf(fw, "playlistAdds"), "unused", "nothing read back: still not known");
  assert.equal(await fp.gated(undefined, "playlistAdds", async (first) => ({ out: first }), SAY), false, "no first-writes: each goes unread");
});

test("gated: a second of the kind while the first is read back waits for it, then goes as the read-back decided", async () => {
  const fw = firsts();
  let release = null;
  const one = fp.gated(fw, "playlistMoves", async () => ({ out: 1, check: () => new Promise((r) => { release = () => r("shown"); }) }), SAY);
  const seen = [];
  const two = fp.gated(fw, "playlistMoves", async (first) => { seen.push(first); return { out: 2 }; }, SAY);
  await new Promise((r) => { setImmediate(r); });
  assert.deepEqual(seen, [], "waiting, not refused, and not sent past the first");
  release();
  assert.deepEqual([await one, await two], [1, 2]);
  assert.deepEqual(seen, [false], "sent once the first read back as sent, and not as a first");
});

test("readBack: a read a turn on the session written on; shown ends it; the last read decides; a throw or a new session, not known", async () => {
  const s = {};
  const d = { link: { session: () => s }, inTurn: (fn) => fn(), sleep: async () => {} };
  let n = 0;
  assert.equal(await fp.readBack(d, s, async () => (++n === 2 ? "shown" : null)), "shown");
  assert.equal(n, 2);
  n = 0;
  assert.equal(await fp.readBack(d, s, async () => { n++; return "otherwise"; }), "otherwise");
  assert.equal(n, fp.READS, "otherwise only once every read has been made");
  n = 0;
  assert.equal(await fp.readBack(d, s, async () => (++n < fp.READS ? "otherwise" : null)), null, "the last read not made: not known");
  assert.equal(await fp.readBack(d, s, async () => { throw new Error("GetItems wasn't answered"); }), null);
  let turns = 0;
  const other = { link: { session: () => ({}) }, inTurn: (fn) => { turns++; return fn(); }, sleep: async () => {} };
  assert.equal(await fp.readBack(other, s, async () => assert.fail("read on another connection")), null);
  assert.equal(turns, 1, "a new connection ends it: nothing more to read on the old one");
});

// --- plays --------------------------------------------------------------------------------------------------------

/**
 * play.js on a stand-in server whose queue is 200 (played), 201 (playing), 202 and 203; a play's two new tracks land
 * where `lands` says: "next" (after the one playing), "end", or "start" (before the one playing).
 */
function playRig(o = {}) {
  const graph = new ObjectGraph();
  const put = (oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
  put(50, "Transport", {});
  put(60, "Zone", { [`System.Sooid ${A}Zone::ZoneId`]: Buffer.from("16aa", "hex"), [`x ${A}Zone::Queue`]: { $ref: 80n },
    [`x ${A}Zone::NowPlaying`]: { $ref: 201n } });
  put(80, "Queue", { [`int ${A}Queue::Count`]: 4 });
  const items = o.items || ["200", "201", "202", "203"];
  const seen = [];
  let added = 0;
  const s = { graph, root: { profiles: [], profileId: PROFILE }, g: { uncertain: () => "", defineType: () => 7,
    call: async () => {
      seen.push("play");
      if (o.refused) return { success: false, status: "InvalidArgument" };
      const fresh = [String(900 + added++), String(900 + added++)];
      const at = items.indexOf("201");
      const lands = o.lands || "next";
      if (lands === "next") items.splice(at + 1, 0, ...fresh);
      else if (lands === "end") items.push(...fresh);
      else items.splice(at, 0, ...fresh);
      return { success: true, status: "Success" };
    } } };
  const fw = firsts();
  const album = { oid: "227007", title: "Animals" };
  const play = createPlay({ link: { session: () => s }, inTurn: (fn) => fn(), off: () => null, playlistOff: () => null,
    inForce: () => [album], profile: () => null, first: fw, sleep: async () => {},
    zone: (id) => (id === "16aa" ? { zone_id: "16aa", display_name: "TV Speaker", settings: { auto_radio: !!o.radio } } : null),
    read: async (_s, q) => { seen.push("read " + q); return o.unreadable ? { error: "refused" } : { count: items.length, current: null, remaining: null, oids: [...items] }; } });
  return { play: (kind) => play.album(album, "16aa", kind), fw, seen, items };
}

test("THE one for plays: the first Add Next since an update, read back straight after the one playing, is checked", async () => {
  const r = playRig();
  assert.deepEqual(await r.play("play_next"), { ok: true, invoked: "Add Next" });
  assert.deepEqual(r.seen, ["read 80", "play", "read 80"], "the queue read before the play was sent, and after");
  assert.equal(stateOf(r.fw, "playNext"), "checked");
  assert.equal(stateOf(r.fw, "playQueue"), "unused", "each kind on its own");
  assert.deepEqual(await r.play("play_next"), { ok: true, invoked: "Add Next" });
  assert.deepEqual(r.seen.slice(3), ["play"], "checked: the next goes unread");
});

test("an Add Next read back at the end: answered why, and off until the next update — the next goes the official way", async () => {
  const r = playRig({ lands: "end" });
  assert.deepEqual(await r.play("play_next"), { error: PLAY_OFF.playNext }, "played, somewhere else: said, never played again");
  assert.equal(stateOf(r.fw, "playNext"), "off");
  const plays = r.seen.filter((x) => x === "play").length;
  assert.deepEqual(await r.play("play_next"), { notSent: PLAY_OFF.playNext }, "not sent: the official way plays it");
  assert.equal(r.seen.filter((x) => x === "play").length, plays, "nothing sent while off");
  assert.deepEqual(await r.play("queue"), { ok: true, invoked: "Queue" }, "Queue, read back at the end, as sent");
  assert.equal(stateOf(r.fw, "playQueue"), "checked");
});

test("a Queue read back where Add Next puts it, or before the one playing: off", async () => {
  for (const lands of ["next", "start"]) {
    const r = playRig({ lands });
    assert.deepEqual(await r.play("queue"), { error: PLAY_OFF.playQueue }, lands);
    assert.equal(stateOf(r.fw, "playQueue"), "off", lands);
  }
});

test("Roon Radio on (the official zone's auto_radio): a Queue where Add Next puts it is played, and not known", async () => {
  const r = playRig({ lands: "next", radio: true });
  assert.deepEqual(await r.play("queue"), { ok: true, invoked: "Queue" });
  assert.equal(stateOf(r.fw, "playQueue"), "unused", "a track Roon Radio added may stand where the new ones would go");
});

test("not read back: no tracks to come (Add Next's place is Queue's) or a queue not readable — played, and the next is the first again", async () => {
  for (const o of [{ items: ["200", "201"] }, { unreadable: true }]) {
    const r = playRig(o);
    assert.deepEqual(await r.play("play_next"), { ok: true, invoked: "Add Next" });
    assert.equal(stateOf(r.fw, "playNext"), "unused");
    assert.deepEqual(r.seen, ["read 80", "play"], "read once, before: nothing to judge after");
  }
});

test("a first Add Next the server refused: not sent, so nothing read back — the official way plays it, and the next is the first", async () => {
  const r = playRig({ refused: true });
  assert.deepEqual(await r.play("play_next"), { notSent: 'Your server refused to play it ("InvalidArgument").' });
  assert.deepEqual(r.seen, ["read 80", "play"], "no read after a play not taken");
  assert.equal(stateOf(r.fw, "playNext"), "unused");
});

test("Play Now and Shuffle carry no Priority to read back: never gated, never read", async () => {
  const r = playRig();
  assert.deepEqual(await r.play("play_now"), { ok: true, invoked: "Play Now" });
  assert.deepEqual(await r.play("shuffle"), { ok: true, invoked: "Shuffle" });
  assert.deepEqual(r.seen, ["play", "play"]);
  assert.ok(r.fw.status().kinds.every((k) => k.state === "unused"));
});

// --- playlist adds ------------------------------------------------------------------------------------------------

/**
 * playlists.js on a stand-in session holding one editable playlist, "Mix", of `n` items; an add puts each album's two
 * tracks at the end, or with `lands: "start"` at the start.
 */
function addRig(o = {}) {
  const objs = new Map();
  const put = (oid, type, fields) => { objs.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
  let items = Array.from({ length: o.n ?? 3 }, (_, i) => String(1000 + i));
  put(9, "Playlists", { [`x ${A}Playlists::AllPlaylists`]: { $ref: 10n } });
  objs.set("10", { oid: 10n, typeName: "DataList", loaded: true, fields: { $items: [{ $ref: 50n }], $count: 1 } });
  put(50, "Playlist", { [`x ${A}Playlist::Name`]: "Mix", [`x ${A}Playlist::PlaylistId`]: Buffer.alloc(16, 0xab),
    [`x ${A}Playlist::TrackCount`]: items.length, [`x ${A}Playlist::IsReadOnly`]: false });
  put(7, "Broker", {});
  const profile = { oid: 2n, typeName: A + "Profile", loaded: true, fields: { [`x ${A}Profile::ProfileId`]: PROFILE } };
  const graph = { maxObjects: 400000, objects: { size: 1000 }, get: (oid) => objs.get(String(oid)),
    ofType: (t) => [...objs.values()].filter((x) => x.typeName === A + t) };
  const seen = [];
  let added = 0;
  const s = { graph, root: { library: { fields: { [`x ${A}Library::Playlists`]: { $ref: 9n } } }, profiles: [profile], profileId: PROFILE },
    g: { uncertain: () => "", defineType: () => 7,
      call: async (_oid, sig) => {
        seen.push(sig === SIG.insertAlbums ? "insert" : sig);
        const fresh = [String(5000 + added++), String(5000 + added++)];
        items = o.lands === "start" ? [...fresh, ...items] : [...items, ...fresh];
        return { success: true, status: "Success" };
      } } };
  const fw = firsts();
  const albums = [{ title: "Dummy", artist: "Portishead", oid: "300", albumId: "77" }];
  const pl = createPlaylists({ link: { session: () => s }, inTurn: (fn) => fn(), on: () => true, profile: () => null,
    albums: () => albums, readOn: () => s, keyOf: () => null, first: fw, sleep: async () => {},
    page: async (_s, q, oid) => {
      assert.equal(oid, 50n, "the playlist's own items");
      seen.push("page " + q.page);
      const ids = items.slice(q.page * 100, q.page * 100 + 100);
      return { count: items.length, countSent: true, complete: true, arrived: ids.length, items: ids.map(() => ({ title: "t", album: null, artist: null })), ids, pushed: {} };
    } });
  return { pl, fw, seen, id: "ab".repeat(16), items: () => items };
}
const DUMMY = [{ title: "Dummy", subtitle: "Portishead" }];

test("THE one for adds: the first add since an update, its old last track read back where it stood, is checked", async () => {
  const r = addRig();
  assert.deepEqual(await r.pl.addAlbums(r.id, DUMMY), { sent: 1, missing: [], failed: [], why: null });
  assert.deepEqual(r.seen, ["page 0", "insert", "page 0"], "the playlist's end read before the add was sent, and after");
  assert.equal(stateOf(r.fw, "playlistAdds"), "checked");
  assert.deepEqual(await r.pl.addAlbums(r.id, DUMMY), { sent: 1, missing: [], failed: [], why: null });
  assert.deepEqual(r.seen.slice(3), ["insert"], "checked: the next goes unread");
});

test("an add read back at the start: said as made (not to be kept in Rouen's too), and off — the next is Rouen's own", async () => {
  const r = addRig({ lands: "start" });
  assert.equal(r.pl.addsHeld(), null);
  assert.deepEqual(await r.pl.addAlbums(r.id, DUMMY), { error: ADDS_OFF, made: true, failed: [], why: null });
  assert.equal(stateOf(r.fw, "playlistAdds"), "off");
  assert.equal(r.pl.addsHeld(), ADDS_OFF, "asked before a new playlist is made for an add (playlists-native.js)");
  assert.deepEqual(await r.pl.addAlbums(r.id, DUMMY), { notSent: ADDS_OFF }, "not sent: the routes keep it in Rouen's own");
  assert.equal(r.seen.filter((x) => x === "insert").length, 1, "nothing sent while off");
});

test("an add put elsewhere still names what the server didn't take, for Rouen's own to keep (the review)", () => {
  assert.deepEqual(ADD_SAY.wrong({ sent: 2, missing: ["Gone"], failed: ["Blue 3"], why: "Your server refused the tracks." }),
    { error: ADDS_OFF, made: true, failed: ["Blue 3"], why: "Your server refused the tracks." });
});

test("an add to a long playlist reads the page its last track is on; to an empty one, nothing tells the end from the start", async () => {
  const long = addRig({ n: 150 });
  await long.pl.addAlbums(long.id, DUMMY);
  assert.deepEqual(long.seen, ["page 1", "insert", "page 1"]);
  assert.equal(stateOf(long.fw, "playlistAdds"), "checked");
  const empty = addRig({ n: 0, lands: "start" });
  assert.deepEqual(await empty.pl.addAlbums(empty.id, DUMMY), { sent: 1, missing: [], failed: [], why: null });
  assert.deepEqual(empty.seen, ["page 0", "insert"], "one page read: none to read after");
  assert.equal(stateOf(empty.fw, "playlistAdds"), "unused", "not read back: the next add is the first again");
});

test("endMark: a list's stale length reads the page the last track is really on; endRead: a playlist not longer yet, not known", async () => {
  const items = Array.from({ length: 90 }, (_, i) => String(1000 + i));
  const pages = [];
  const page = async (_s, q) => { pages.push(q.page); const ids = items.slice(q.page * 100, q.page * 100 + 100); return { count: items.length, ids, items: [] }; };
  const s = { graph: { maxObjects: 400000, objects: { size: 1000 } } };
  const m = await fp.endMark(s, PROFILE, 50n, 150, page);
  assert.deepEqual([m, pages], [{ count: 90, last: "1089" }, [1, 0]], "the list said 150: page 1 is empty, the last is on page 0");
  assert.equal(await fp.endRead(s, PROFILE, 50n, m, page), null, "the same length: nothing added yet");
  items.push("5000");
  assert.equal(await fp.endRead(s, PROFILE, 50n, m, page), "shown");
  items.unshift("4999");
  assert.equal(await fp.endRead(s, PROFILE, 50n, m, page), null, "the old last neither where it stood nor last: not known");
  items.splice(0, 1); items.splice(items.length - 1, 1); items.unshift("4999");
  assert.equal(await fp.endRead(s, PROFILE, 50n, m, page), "otherwise", "what was added went before it: it is still last");
  assert.equal(await fp.endMark({ graph: { maxObjects: 400000, objects: { size: 390000 } } }, PROFILE, 50n, 3, page), null,
    "too little room on the connection for a page: not read");
});

test("tracks added are gated as albums are: the end read first; none taken, nothing read back", async () => {
  const r = addRig();
  const out = await r.pl.addTracks(r.id, [{ title: "Gone", album_title: "Not In The Library", album_subtitle: "Nobody" }]);
  assert.deepEqual(out, { notSent: "None of these tracks were found on their albums in your library." });
  assert.deepEqual(r.seen, ["page 0"], "read before anything was sent; nothing sent");
  assert.equal(stateOf(r.fw, "playlistAdds"), "unused");
  r.fw.gate("playlistAdds"); r.fw.otherwise("playlistAdds", ADDS_OFF);
  assert.deepEqual(await r.pl.addTracks(r.id, [{ title: "x", album_title: "Dummy", album_subtitle: "Portishead" }]), { notSent: ADDS_OFF });
});

// --- playlist moves -----------------------------------------------------------------------------------------------

/**
 * playlist-edit.js on a stand-in playlist of six; `swapped`: the server takes After for Before and Before for After, as
 * an update that renumbered InsertionPoint would; `other`: another app's change lands once the move is sent; `ignored`:
 * the server answers the move and makes none.
 */
function moveRig(o = {}) {
  let items = Array.from({ length: 6 }, (_, i) => ({ oid: String(1000 + i), title: "Song " + (i + 1) }));
  let last = null, moves = 0;
  const s = { root: { profiles: [], profileId: PROFILE }, graph: { maxObjects: 400000, objects: { size: 1000 } }, g: {
    call: async (_oid, sig) => {
      if (sig === SIG.moveItems) moves++;
      if (sig === SIG.moveItems && !o.ignored) {
        const it = items.find((x) => x.oid === last.from), rel = items.find((x) => x.oid === last.rel);
        const rest = items.filter((x) => x !== it);
        const where = o.swapped ? (last.where === "after" ? "before" : "after") : last.where;
        rest.splice(rest.indexOf(rel) + (where === "after" ? 1 : 0), 0, it);
        items = rest;
        if (o.other) items = items.slice(0, -1);
        if (o.otherRemovesIt) items = items.filter((x) => x !== it);
      }
      return { success: true, status: "Success" };
    },
    callNoReply: (_oid, sig) => { if (sig === SIG.removeItems) items = items.filter((x) => x.oid !== last.id); },
  } };
  const fw = firsts();
  const edit = createPlaylistEdit({ link: { session: () => s }, inTurn: (fn) => fn(), profile: () => null, settleMs: 0, sleep: async () => {},
    first: fw, playlists: { editable: async (id) => ({ s, svc: { oid: 9n }, pl: { oid: 50n, id, name: "Mix" } }) },
    page: async (_s, q) => {
      // o.short: once moved, a page that came without the moved track, its count as it was.
      const on = items.slice(q.page * 100, q.page * 100 + 100).filter((x) => !(o.short && moves && x.title === "Song 2"));
      return { count: items.length, countSent: true, complete: true, arrived: on.length,
        items: on.map((x) => ({ title: x.title, album: null, artist: null })), ids: on.map((x) => x.oid), pushed: {} };
    } });
  const realMove = playlistArgs.moveItems, realRemove = playlistArgs.removeItems;
  playlistArgs.moveItems = (pl, ids, where, rel) => { last = { from: String(ids[0]), where, rel: String(rel) }; return realMove(pl, ids, where, rel); };
  playlistArgs.removeItems = (pl, ids) => { last = { id: String(ids[0]) }; return realRemove(pl, ids); };
  const restore = () => { playlistArgs.moveItems = realMove; playlistArgs.removeItems = realRemove; };
  return { edit, fw, restore, titles: () => items.map((x) => x.title) };
}
const DOWN = { id: "ab12", from: 1, fromTitle: "Song 2", to: 4, toTitle: "Song 5" };

test("THE one for moves: the first since an update, read back where it was sent, is checked", async (t) => {
  const r = moveRig();
  t.after(r.restore);
  assert.deepEqual(await r.edit.move(DOWN), { ok: true });
  assert.equal(stateOf(r.fw, "playlistMoves"), "checked");
});

test("a move the server put a place off (After taken as Before), the page otherwise as it was: off; removing still works", async (t) => {
  const r = moveRig({ swapped: true });
  t.after(r.restore);
  assert.deepEqual(await r.edit.move(DOWN), { ok: false, error: MOVES_OFF, status: 502 });
  assert.deepEqual(r.titles(), ["Song 1", "Song 3", "Song 4", "Song 2", "Song 5", "Song 6"], "before Song 5, not after it");
  assert.equal(stateOf(r.fw, "playlistMoves"), "off");
  assert.deepEqual(await r.edit.move({ id: "ab12", from: 0, fromTitle: "Song 1", to: 2, toTitle: "Song 4" }), { ok: false, error: MOVES_OFF, status: 409 });
  assert.deepEqual(await r.edit.remove({ id: "ab12", at: 0, title: "Song 1" }), { ok: true });
});

test("a move answered but not made (the track still at its old place): not taken, not known — the next is the first again", async (t) => {
  const r = moveRig({ ignored: true });
  t.after(r.restore);
  assert.equal((await r.edit.move(DOWN)).error, NOT_TAKEN);
  assert.equal(stateOf(r.fw, "playlistMoves"), "unused", "a move not made is no sign of where moves go");
  // A page that came without the moved track: where it went is not known.
  const short = moveRig({ swapped: true, short: true });
  t.after(short.restore);
  assert.equal((await short.edit.move(DOWN)).error, NOT_TAKEN);
  assert.equal(stateOf(short.fw, "playlistMoves"), "unused", "the moved track not on the page read");
});

test("a move not shown while another app changed the playlist: not known, and the next move is the first again", async (t) => {
  for (const o of [{ swapped: true, other: true }, { otherRemovesIt: true }]) {
    const r = moveRig(o);
    t.after(r.restore);
    const out = await r.edit.move(DOWN);
    assert.equal(out.error, NOT_TAKEN, JSON.stringify(o));
    assert.equal(stateOf(r.fw, "playlistMoves"), "unused", JSON.stringify(o) + ": the rest in order is no sign of where the move went");
    r.restore();
  }
});
