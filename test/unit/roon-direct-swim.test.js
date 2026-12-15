"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t24: Start Radio and an artist's Shuffle by Transport::PlaySwim (lib/roon-direct/swim.js, play.js swim and
// artist; dev/design/native-remote.md §19.23), as the server's own browse sends them (Universe.cs SwimAlbum,
// SwimPlaylist, SwimArtist): the seed's list, LimitToSeed for an artist's Shuffle, PreplayTrackFromSeed, Priority left
// out at Now. SwimParameters read back member by member from the bytes sent, against the catalogue's declaration.
// The fakes are not evidence of the server; the owner's server is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph, P } = require("../../lib/roon-direct/objects");
const { BinaryReader, BinaryWriter } = require("../../lib/roon-direct/wire");
const { SIG, ALLOWED } = require("../../lib/roon-direct/methods");
const { swimArgs, swimFeedback, SWIM_PARAMETERS, SWIM_MS } = require("../../lib/roon-direct/swim");
const { createPlay } = require("../../lib/roon-direct/play");

const A = "Sooloos.Broker.Api.";
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const PROFILE = Buffer.from("00112233445566778899aabbccddeeff", "hex");
const NAMES = SWIM_PARAMETERS.members.map(([n]) => n.split("::")[1]);

/** The arguments PlaySwim was sent, read back: the zone, the profile, then SwimParameters member by member. */
function readSwim(buf) {
  const r = new BinaryReader(buf);
  const zone = r.long(), profile = r.sooid();
  assert.equal(r.long(), 1n, "SwimParameters inline");
  r.flexInt(); // its type
  const len = r.flexInt();
  assert.equal(r.remaining, len, "its length is the rest");
  /** @type {Record<string, any>} */
  const params = {};
  let last = 0;
  for (let i = r.flexInt(); i; i = r.flexInt()) {
    assert.ok(i > last, "members in their declared order");
    last = i;
    const name = NAMES[i - 1];
    if (name === "LimitToSeed" || name === "PreplayTrackFromSeed") params[name] = r.boolean();
    else if (name === "Albums" || name === "Playlists" || name === "Performers") {
      const size = r.integer(), at = r.remaining;
      const n = r.flexInt(), oids = [];
      for (let k = 0; k < n; k++) oids.push(r.long());
      assert.equal(at - r.remaining, size, "the list's length prefix");
      params[name] = oids;
    } else assert.fail("a member never sent: " + name);
  }
  assert.equal(r.remaining, 0, "nothing after SwimParameters");
  return { zone, profile, params };
}

test("SwimParameters as the catalogue declares it; each seed in its own list, only what is set, in order", () => {
  assert.equal(SWIM_PARAMETERS.name, A + "SwimParameters");
  assert.deepEqual(NAMES, ["BrokerId", "Priority", "Tracks", "Albums", "Composers", "Performers", "Genres", "Labels", "Tags",
    "Playlists", "Mixes", "Works", "Performances", "Sooids", "LimitToSeed", "LimitToLibrary", "PreplayTrackFromSeed",
    "AlbumCriteria", "PerformerCriteria", "ComposerCriteria", "WorkCriteria", "TrackCriteria", "UseLocalGenres",
    "UseMetadataGenres", "IncludeHidden"]);
  // Each member's PropertyType as Roon's TypeDirectory declares it: Guid 3, Enum 9, LengthPrefixed 24 (each list), Bool 2,
  // Object 23 (each criteria), NullableBool 12.
  assert.deepEqual(SWIM_PARAMETERS.members.map(([, t]) => t), [3, 9, ...Array(12).fill(24), 2, 2, 2, ...Array(5).fill(23), 12, 12, 12]);
  const defined = [];
  const g = { defineType: (name, members) => { defined.push([name, members.length]); return 7; } };
  for (const [seed, params] of [
    [{ what: "album", oid: 220281n }, { Albums: [220281n], PreplayTrackFromSeed: true }],
    [{ what: "playlist", oid: 900n }, { Playlists: [900n], PreplayTrackFromSeed: true }],
    [{ what: "artist", oid: 401n }, { Performers: [401n], PreplayTrackFromSeed: true }],
    [{ what: "artist", oid: 401n, limitToSeed: true }, { Performers: [401n], LimitToSeed: true, PreplayTrackFromSeed: true }],
  ]) assert.deepEqual(readSwim(swimArgs(g, 60n, PROFILE, seed)), { zone: 60n, profile: PROFILE, params }, JSON.stringify(seed, (k, v) => (typeof v === "bigint" ? String(v) : v)));
  assert.deepEqual(defined[0], [A + "SwimParameters", 25]);
  assert.throws(() => swimArgs(g, 60n, PROFILE, /** @type {any} */ ({ what: "track", oid: 1n })), /not a seed/);
});

/** PlayFeedback (TypeDirectory 32), by value, as the server answers a play: its Action left out at None. */
const FEEDBACK = 32;
const feedback = (action) => {
  const body = new BinaryWriter();
  if (action) body.flexInt(1).integer(action);
  const b = body.flexInt(0).toBuffer();
  return new BinaryWriter().long(1n).integer(FEEDBACK).integer(b.length).bytes(b).toBuffer();
};
const knows = (graph) => graph.types.set(FEEDBACK, { id: FEEDBACK, name: A + "PlayFeedback", members: [
  { name: A + "PlayAction " + A + "PlayFeedback::Action", propType: P.Enum }, { name: "int " + A + "PlayFeedback::ItemCount", propType: P.Int }] });

test("PlaySwim's answer: a radio started, a Shuffle played; none, measuring, unknown or unread said", () => {
  const graph = new ObjectGraph();
  knows(graph);
  assert.deepEqual(swimFeedback(graph, feedback(5)), { started: true }, "SwimStarted");
  assert.deepEqual(swimFeedback(graph, feedback(1)), { started: true }, "PlayedTracks (an artist's Shuffle)");
  assert.match(swimFeedback(graph, feedback(0)).why, /couldn't start it/, "None, left out of the bytes");
  assert.match(swimFeedback(graph, feedback(6)).why, /measuring/);
  assert.match(swimFeedback(graph, feedback(2)).why, /answered the radio with 2/);
  assert.match(swimFeedback(graph, undefined).why, /isn't one Rouen reads/);
  assert.match(swimFeedback(graph, Buffer.from([1])).why, /isn't one Rouen reads/);
  assert.match(swimFeedback(new ObjectGraph(), feedback(5)).why, /couldn't start it|isn't one Rouen reads/, "a type the server never defined");
  assert.equal(SWIM_MS, 30000);
});

/** play.js on a fake session: a Transport (50), the zone "16aa" (60), the library's album, the playlist "Sunday" (900). */
function rig(o = {}) {
  const graph = new ObjectGraph();
  knows(graph);
  put(graph, 50, "Transport", {});
  put(graph, 60, "Zone", { [`System.Sooid ${A}Zone::ZoneId`]: Buffer.from("16aa", "hex"), [`x ${A}Zone::Name`]: "TV Speaker" });
  put(graph, 900, "Playlist", {});
  const albums = [{ oid: "227007", title: "Animals" }];
  const calls = [], lines = [];
  let uncertain = "";
  const s = { graph, root: { profiles: [], profileId: PROFILE },
    g: { uncertain: () => uncertain, defineType: () => 7,
      call: async (oid, sig, args, opts) => {
        calls.push({ oid: String(oid), sig, args, opts });
        if (o.silent) { uncertain = "the Core did not answer"; throw new Error(uncertain); }
        return o.refused ? { success: false, status: "InvalidArgument" } : { success: true, status: "Success", payload: feedback(o.action ?? 5) };
      } } };
  let turns = Promise.resolve();
  const inTurn = (fn) => { const t = turns.then(fn); turns = t.catch(() => {}); return t; };
  const playlists = { read: async () => ({ list: [{ oid: 900n, name: "Sunday", at: 0 }], total: 1 }) };
  const play = createPlay({ link: { session: () => s }, inTurn, log: (l) => lines.push(l),
    off: () => o.off || null, playlistOff: () => o.playlistOff || null, inForce: () => albums, profile: () => null, playlists,
    zone: (id) => (id === "16aa" ? { zone_id: "16aa", display_name: "TV Speaker" } : null) });
  return { play, calls, lines, albums, s };
}

test("Start Radio on a library album, a library playlist and a streamed one: PlaySwim on the very object, said in the log", async () => {
  assert.ok(ALLOWED.has(SIG.playSwim), "on the allowlist");
  assert.equal(SIG.playSwim, A + "Transport::PlaySwim(" + A + "Zone, System.Sooid, " + A + "SwimParameters, Base.ResultCallback<" + A + "PlayFeedback>)");
  const one = rig();
  assert.deepEqual(await one.play.album(one.albums[0], "16aa", "radio"), { ok: true, invoked: "Start Radio" });
  assert.deepEqual(await one.play.playlist(0, "Sunday", "16aa", "radio"), { ok: true, invoked: "Start Radio" });
  assert.deepEqual(await one.play.streamed({ what: "album", oid: 7000n, title: "Blue", session: one.s }, "16aa", "radio"), { ok: true, invoked: "Start Radio" });
  assert.deepEqual(await one.play.streamed({ what: "playlist", oid: 7100n, title: "Mood", session: one.s }, "16aa", "radio"), { ok: true, invoked: "Start Radio" });
  assert.deepEqual(one.calls.map((c) => [c.oid, c.sig, c.opts]), Array(4).fill(["50", SIG.playSwim, { timeoutMs: 30000 }]), "waited for as the radio is made");
  assert.deepEqual(one.calls.map((c) => readSwim(c.args).params), [
    { Albums: [227007n], PreplayTrackFromSeed: true }, { Playlists: [900n], PreplayTrackFromSeed: true },
    { Albums: [7000n], PreplayTrackFromSeed: true }, { Playlists: [7100n], PreplayTrackFromSeed: true }]);
  assert.deepEqual(readSwim(one.calls[0].args).zone, 60n);
  assert.deepEqual(one.lines, ['Start Radio: "Animals" on "TV Speaker"', 'Start Radio: the playlist "Sunday" on "TV Speaker"',
    'Start Radio: "Blue" on "TV Speaker"', 'Start Radio: the playlist "Mood" on "TV Speaker"']);
});

test("an artist's Shuffle (kept to the artist) and Start Radio; nothing else, nor one read on an earlier connection", async () => {
  const one = rig({ off: "The library hasn't been read on this connection." });
  const miles = { oid: 401n, title: "Miles Davis", session: one.s };
  assert.deepEqual(await one.play.artist(miles, "16aa", "shuffle"), { ok: true, invoked: "Shuffle" });
  assert.deepEqual(await one.play.artist(miles, "16aa", "radio"), { ok: true, invoked: "Start Radio" });
  assert.deepEqual(one.calls.map((c) => readSwim(c.args).params), [
    { Performers: [401n], LimitToSeed: true, PreplayTrackFromSeed: true }, { Performers: [401n], PreplayTrackFromSeed: true }]);
  assert.deepEqual(one.lines, ['Shuffle: the artist "Miles Davis" on "TV Speaker"', 'Start Radio: the artist "Miles Davis" on "TV Speaker"'],
    "no library read waited for");
  for (const [it, kind, why] of [[miles, "play_now", /artist's "play_now"/], [miles, "queue", /artist's "queue"/],
    [{ oid: 401n, title: "Miles Davis", session: {} }, "radio", /earlier connection/]]) {
    assert.match((await one.play.artist(it, "16aa", kind)).notSent, why);
  }
  assert.match((await rig({ playlistOff: "Native mode is off." }).play.artist(miles, "16aa", "radio")).notSent, /off/);
  assert.equal(one.calls.length, 2, "nothing more sent");
  const refused = rig({ refused: true }), silent = rig({ silent: true });
  assert.match((await refused.play.artist(Object.assign({}, miles, { session: refused.s }), "16aa", "radio")).notSent, /refused/,
    "refused: the official way may play it");
  assert.ok("error" in await silent.play.artist(Object.assign({}, miles, { session: silent.s }), "16aa", "radio"), "unanswered: an error, never played twice");
  assert.deepEqual([refused.calls.length, silent.calls.length], [1, 1]);
});

test("a track's Start Radio, and a library album not read, are not sent", async () => {
  const one = rig();
  const t = { oid: "1001", title: "Dogs", session: one.s };
  assert.match((await one.play.track(one.albums[0], t, "16aa", "radio")).notSent, /track's Start Radio/);
  assert.match((await one.play.playlistTrack(t, "16aa", "radio")).notSent, /track's Start Radio/);
  assert.match((await one.play.album({ oid: "1", title: "x" }, "16aa", "radio")).notSent, /isn't in the library/);
  assert.equal(one.calls.length, 0);
});

test("the server answering success with no radio made: an error said, never the official way, and no log of a play", async () => {
  for (const [action, why] of [[0, /couldn't start it/], [6, /measuring/]]) {
    const one = rig({ action });
    const r = await one.play.artist({ oid: 401n, title: "Miles Davis", session: one.s }, "16aa", "radio");
    assert.match(r.error, why);
    assert.deepEqual([one.calls.length, one.lines], [1, []]);
  }
  const shuffled = rig({ action: 1 });
  assert.equal((await shuffled.play.artist({ oid: 401n, title: "Miles Davis", session: shuffled.s }, "16aa", "shuffle")).ok, true);
});
