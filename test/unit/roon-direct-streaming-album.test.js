"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t14 (lib/roon-direct/streaming-album.js, dev/design/native-remote.md §19.13): a TIDAL or Qobuz album's page
// from the server, opened from a list it sent, as Universe.cs LoadAlbum makes it: "Play Album" (Play Now, Add Next,
// Queue, Start Radio), then each track "N. Title" ("M-N Title" off disc 1) with its credits' line, no album artist.
// The album at its place with its title, else the first of that title; a hidden track, or anything not whole: the
// official page. Read only.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { SIG } = require("../../lib/roon-direct/methods");
const { nodeAt } = require("../../lib/roon-direct/streaming-tree");
const { createStreamingAlbum, tracksOf, ACTIONS } = require("../../lib/roon-direct/streaming-album");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });
const performer = (g, oid, name) => put(g, oid, "PerformerLite", { [k("PerformerLite", "Name")]: name, [k("PerformerLite", "IsVariousArtists")]: false,
  [k("PerformerLite", "IsUnknownComposer")]: false });
const credits = (g, oid, who) => put(g, oid, "DataList", { $items: who.map((p) => ({ [k("Credit", "Type")]: 3, [k("Credit", "Role")]: "", [k("Credit", "Performer")]: ref(p) })) });

/**
 * A graph, the Album 7000 the server answers with (its tracks 7101… of `o.tracks` [title, disc, number, hidden]), and
 * the list [Blue, Hejira, Blue] whose albums are objects 101, 102, 103.
 */
function rig(o = {}) {
  const g = new ObjectGraph();
  g.readValue = (r) => ref(r.integer());
  performer(g, 3001, "Joni Mitchell");
  performer(g, 3002, "Jaco Pastorius");
  credits(g, 1101, [3001]);
  credits(g, 1102, [3001, 3002, 3001]);
  const tracks = o.tracks || [["All I Want", 1, 1], ["My Old Man", 1, 2]];
  const put7000 = () => {
    tracks.forEach(([title, disc, n, hidden], i) => put(g, 7101 + i, "Track", { [k("Track", "Title")]: title, [k("Track", "MediaNumber")]: disc,
      [k("Track", "TrackNumber")]: n, [k("Track", "IsHidden")]: !!hidden, [k("Track", "Credits")]: ref(i ? 1102 : 1101) }));
    put(g, 7200, "DataList", { $items: tracks.map((_, i) => ref(7101 + i)) });
    put(g, 7000, "Album", { [k("Album", "Title")]: "Blue", [k("Album", "Tracks")]: ref(7200) });
  };
  const calls = [];
  const s = { graph: g, root: { library: { oid: 5n } }, g: { uncertain: () => o.uncertain || "",
    call: async (oid, sig, buf, opts) => { calls.push({ oid, sig, args: buf.toString("hex"), opts });
      if (o.gate) await o.gate;
      if (o.onAnswer) o.onAnswer();
      if (o.reject) throw new Error("timed out");
      if (o.refuse) return { success: false, status: "NotFound" };
      if (!o.late) put7000();
      return { success: true, status: "Success", payload: new BinaryWriter().integer(7000).toBuffer() }; } } };
  const items = [["Blue", "Joni Mitchell"], ["Hejira", "[[1|Joni Mitchell]]"], ["Blue", "Someone Else"]]
    .map(([title, subtitle], i) => ({ title, subtitle, hint: "list", image_key: "c" + i }));
  const listed = [];
  const list = async (service, node) => { listed.push([service, node.call]); return o.notListed ? { notSent: "Your server refused the list." }
    : { items, refs: o.byValue ? items.map(() => ({})) : [ref(101), ref(102), ref(103)], s }; };
  // A menu's lists, as streaming-levels.js names them (the leaves of §19.16 are its own tests').
  const onlys = [];
  const levels = { list, listAt: (service, path, only) => { onlys.push(only); return list(service, nodeAt(service, path)); },
    kindOf: (service, path) => { const n = nodeAt(service, path); return n && !("kids" in n) ? n.kind : null; },
    level: async (...a) => ({ levels: a }) };
  const lines = [];
  const turns = [];
  const inTurn = (fn) => { turns.push(1); return o.held ? new Promise(() => {}) : fn(); };
  let t = 1000;
  let other = !!o.otherSession;
  const album = createStreamingAlbum({ levels, link: { session: () => (other ? {} : s) }, inTurn, off: () => o.off || null,
    log: (l) => lines.push(l), waitMs: o.waitMs ?? 1000, answerMs: o.answerMs ?? 150, now: () => t });
  return { album, calls, listed, lines, turns, g, onlys, later: (ms) => { t += ms; }, swap: () => { other = true; } };
}
const NEW = [["What's New", 0], ["Albums", 0], ["New", 0]];

test("an album of a list: GetAlbum on the list's album object, its page as LoadAlbum makes it", async () => {
  const { album, calls, listed, lines } = rig();
  const r = await album.level("tidal", [...NEW, ["Blue", 0]], 0, 60);
  assert.deepEqual(r, { title: "Blue", count: 3, offset: 0, items: [], page: { kind: "album", menu: "Play Album",
    self: { title: "Blue", subtitle: "Joni Mitchell", hint: "list", image_key: "c0", pos: 0 }, actions: [...ACTIONS],
    tracks: [{ title: "1. All I Want", subtitle: "Joni Mitchell", pos: 1 }, { title: "2. My Old Man", subtitle: "Joni Mitchell, Jaco Pastorius", pos: 2 }],
    shown: 3 } });
  assert.deepEqual(ACTIONS.map((a) => [a.kind, a.title]), [["play_now", "Play Now"], ["play_next", "Add Next"], ["queue", "Queue"], ["radio", "Start Radio"]]);
  assert.deepEqual(listed, [["tidal", "newAlbums"]]);
  assert.deepEqual(calls.map((c) => [c.oid, c.sig, c.args, c.opts]), [[5n, SIG.getAlbum, new BinaryWriter().long(101n).toBuffer().toString("hex"), { timeoutMs: 20000, late: false }]], "not late: its answer names an object the server holds");
  assert.deepEqual(lines, ['[streaming] album "Blue": 2 tracks from your server']);
  await album.level("tidal", [...NEW, ["Blue", 0]], 0, 60);
  assert.equal(calls.length, 1, "opened again: the Album the connection holds");
});

test("which album: at its place with its title, else the first of that title; its credit read as names", async () => {
  const { album, calls } = rig();
  const r = await album.level("qobuz", [["New Releases", 0], ["Still Trending", 1], ["Hejira", 7]], 0, 60);
  assert.deepEqual(r.page.self, { title: "Hejira", subtitle: "Joni Mitchell", hint: "list", image_key: "c1", pos: 7 }, "at the place asked for, as the official self");
  await album.level("qobuz", [["New Releases", 0], ["Still Trending", 1], ["Blue", 2]], 0, 60);
  assert.deepEqual(calls.map((c) => c.args), [new BinaryWriter().long(102n).toBuffer().toString("hex"), new BinaryWriter().long(103n).toBuffer().toString("hex")],
    "two of one title: the one at its place");
});

test("tracks off disc 1: \"M-N Title\"; a hidden one: null (the official page leaves it out)", () => {
  const { g } = rig();
  const album = (tracks) => {
    tracks.forEach(([title, disc, n, hidden], i) => put(g, 8101 + i, "Track", { [k("Track", "Title")]: title, [k("Track", "MediaNumber")]: disc,
      [k("Track", "TrackNumber")]: n, [k("Track", "IsHidden")]: !!hidden, [k("Track", "Credits")]: ref(1101) }));
    put(g, 8200, "DataList", { $items: tracks.map((_, i) => ref(8101 + i)) });
    return { [k("Album", "Tracks")]: ref(8200) };
  };
  assert.deepEqual(tracksOf(g, album([["A", 1, 1], ["B", 2, 1]])).map((t) => t.title), ["1-1 A", "2-1 B"]);
  assert.equal(tracksOf(g, album([["A", 1, 1], ["B", 1, 2, true]])), null);
  assert.equal(tracksOf(g, { [k("Album", "Tracks")]: ref(9999) }), undefined, "its tracks still to come");
});

test("not sent, the official page's: off, a menu or a level (the levels'), not an album list, not listed, not on it, by value, refused, unanswered, late, hidden, busy", async () => {
  const at = [...NEW, ["Blue", 0]];
  assert.deepEqual(await rig().album.level("tidal", NEW, 5, 60), { levels: ["tidal", NEW, 5, 60] }, "a level: the levels'");
  assert.deepEqual(await rig().album.level("search", at, 0, 60), { levels: ["search", at, 0, 60] });
  for (const [o, why, path] of [
    [{ off: "Native mode is off." }, /off/], [{}, /Not an album of a list/, [["TIDAL Rising", 1], ["Tracks", 1], ["Pink Moon", 0]]],
    [{}, /Not an album of a list/, [["Your Favorites", 4], ["Artists", 0], ["Nick Drake", 0]]], [{ notListed: true }, /refused the list/],
    [{}, /isn't on the list/, [...NEW, ["Court and Spark", 0]]], [{ byValue: true }, /by value/], [{ refuse: true }, /refused the album \("NotFound"\)/],
    [{ reject: true }, /didn't answer for the album \(timed out\)/], [{ late: true }, /hadn't arrived/],
    [{ tracks: [["A", 1, 1, true]] }, /hidden track/], [{ tracks: [] }, /no tracks/], [{ held: true, waitMs: 20 }, /busy/],
    [{ otherSession: true }, /connection to your server changed/], [{ uncertain: "x" }, /being checked/],
  ]) {
    const r = await rig(o).album.level("tidal", path || at, 0, 60);
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(o) + " → " + JSON.stringify(r));
  }
});

test("kept while whole: anything of it gone from the graph, asked for afresh; asked twice at once: one request", async () => {
  const { album, calls, g } = rig();
  const at = [...NEW, ["Blue", 0]];
  await album.level("tidal", at, 0, 60);
  g.objects.delete("7102");
  const again = await album.level("tidal", at, 0, 60);
  assert.equal(calls.length, 2, "a track forgotten: GetAlbum again, no wait on what won't come");
  assert.equal(again.page.tracks.length, 2);
  let open;
  const gate = new Promise((r) => { open = r; });
  const two = rig({ gate });
  const a = two.album.level("tidal", at, 0, 60), b = two.album.level("tidal", at, 0, 60);
  await new Promise((r) => { setImmediate(r); });
  open();
  const [x, y] = await Promise.all([a, b]);
  assert.equal(two.calls.length, 1);
  assert.equal(x.page.tracks.length, y.page.tracks.length);
});

test("refused or not whole: the official page's for a minute without asking; busy or the connection changing: not remembered", async () => {
  const at = [...NEW, ["Blue", 0]];
  for (const o of [{ reject: true }, { refuse: true }, { late: true }, { tracks: [["A", 1, 1, true]] }]) {
    const { album, calls, later } = rig(o);
    await album.level("tidal", at, 0, 60);
    const r = await album.level("tidal", at, 0, 60);
    assert.ok(/ \(a minute ago\)$/.test(r.notSent) && calls.length === 1, JSON.stringify([o, r]));
    later(60000);
    await album.level("tidal", at, 0, 60);
    assert.equal(calls.length, 2, "a minute on: asked again");
  }
  const busy = rig({ held: true, waitMs: 20 });
  await busy.album.level("tidal", at, 0, 60);
  assert.ok(/busy/.test((await busy.album.level("tidal", at, 0, 60)).notSent));
});

test("the connection changed while the album was asked for: its answer not read into the old one", async () => {
  let swap;
  const r0 = rig({ onAnswer: () => swap() });
  swap = r0.swap;
  const r = await r0.album.level("tidal", [...NEW, ["Blue", 0]], 0, 60);
  assert.ok(/connection to your server changed/.test(r.notSent), JSON.stringify(r));
});

test("2.0.10-t18 (§19.17): what an album's page holds for its plays: GetAlbum's Album and each track's Track, of the connection read on", async () => {
  const { album, calls } = rig();
  for (let i = 0; i < 2; i++) {
    const got = await album.held("tidal", [...NEW, ["Blue", 0]]);
    assert.deepEqual([got.album, got.tracks.map((t) => [t.title, t.oid]), got.self.title, got.item.image_key],
      [7000n, [["1. All I Want", 7101n], ["2. My Old Man", 7102n]], "Blue", "c0"], i ? "kept" : "read");
    assert.ok(got.s && got.s.graph, "the connection it was read on");
  }
  assert.equal(calls.length, 1);
  assert.match((await rig({ refuse: true }).album.held("tidal", [...NEW, ["Blue", 0]])).notSent, /refused/);
});

test("2.0.10-t18 (§19.17): a play's album is the one kept whole, whatever its age, at its very place; nothing asked for", async () => {
  const { album, calls, onlys, later } = rig();
  assert.match((await album.held("tidal", [...NEW, ["Blue", 0]], true)).notSent, /isn't kept whole/);
  assert.deepEqual([calls.length, onlys], [0, [true]], "GetAlbum sent, or the list read, for a play");
  await album.level("tidal", [...NEW, ["Blue", 0]], 0, 60);
  later(10 * 60000);
  const got = await album.held("tidal", [...NEW, ["Blue", 0]], true);
  assert.deepEqual([got.album, got.tracks.length, onlys.at(-1)], [7000n, 2, true]);
  assert.match((await album.held("tidal", [...NEW, ["Blue", 1]], true)).notSent, /has moved/, "another Blue, or one moved: not sent");
  assert.equal((await album.held("tidal", [...NEW, ["Blue", 1]])).album, 7000n, "a page's: the first of the title, as the official one");
  assert.equal(calls.length, 1);
});
