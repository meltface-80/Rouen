"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t4: a library album played by the server's own Transport::PlayAlbum (lib/roon-direct/play.js,
// dev/design/native-remote.md §19.4). Each kind's PlayParameters read back member by member from the bytes sent:
// Priority (PlayPriority, Roon.Broker.Api.dll: Now 0, Next 3, Queue 4) left out for Now, Shuffle alone for Shuffle.
// What can't be sent says why and sends nothing; no answer is an error, not a refusal.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryReader } = require("../../lib/roon-direct/wire");
const { SIG, ALLOWED, playAlbumArgs, playPlaylistArgs } = require("../../lib/roon-direct/methods");
const { createPlay, PRIORITY } = require("../../lib/roon-direct/play");

const A = "Sooloos.Broker.Api.";
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const PROFILE = Buffer.from("00112233445566778899aabbccddeeff", "hex");
const OTHER = Buffer.from("ffeeddccbbaa99887766554433221100", "hex");

/** The arguments PlayAlbum was sent, read back. */
function readArgs(buf) {
  const r = new BinaryReader(buf);
  const zone = r.long(), profile = r.sooid();
  assert.equal(r.long(), 1n, "PlayParameters inline");
  r.flexInt(); // its type
  r.flexInt(); // its length
  /** @type {Record<string, any>} */
  const params = {};
  for (let i = r.flexInt(); i; i = r.flexInt()) {
    if (i === 1) params.Priority = r.integer();
    else if (i === 2) params.Shuffle = r.boolean();
    else assert.fail("a member never sent: " + i);
  }
  const album = r.long(), favoritesOnly = r.boolean(), includeHidden = r.boolean();
  assert.equal(r.remaining, 0, "nothing after");
  return { zone, profile, params, album, favoritesOnly, includeHidden };
}

/** The arguments PlayTrack was sent, read back: PlayAlbum's without its two flags. */
function readTrackArgs(buf) {
  const r = new BinaryReader(buf);
  const zone = r.long(), profile = r.sooid();
  assert.equal(r.long(), 1n, "PlayParameters inline");
  r.flexInt(); r.flexInt();
  /** @type {Record<string, any>} */
  const params = {};
  for (let i = r.flexInt(); i; i = r.flexInt()) {
    if (i === 1) params.Priority = r.integer();
    else if (i === 2) params.Shuffle = r.boolean();
    else assert.fail("a member never sent: " + i);
  }
  const track = r.long();
  assert.equal(r.remaining, 0, "nothing after the track");
  return { zone, profile, params, track };
}

/** play.js on a fake session: a Transport (50), the zone "16aa" (60), the library's two albums. */
function rig(o = {}) {
  const graph = new ObjectGraph();
  put(graph, 50, "Transport", {});
  put(graph, 60, "Zone", { [`System.Sooid ${A}Zone::ZoneId`]: Buffer.from("16aa", "hex"), [`x ${A}Zone::Name`]: "TV Speaker" });
  if (o.noTransport) graph.objects.delete("50");
  const albums = [{ oid: "220281", title: "The Dark Side of the Moon" }, { oid: "227007", title: "Animals" }];
  const calls = [];
  const lines = [];
  let uncertain = o.uncertain || "";
  // Two Roon profiles (o.twoProfiles, 2.0.10-t35): the household's (PROFILE) and another's.
  const profiles = [];
  if (o.twoProfiles) {
    put(graph, 70, "Profile", { [`System.Sooid ${A}Profile::ProfileId`]: PROFILE });
    put(graph, 71, "Profile", { [`System.Sooid ${A}Profile::ProfileId`]: OTHER });
    profiles.push(graph.get(70n), graph.get(71n));
  }
  const s = { graph, root: { profiles, profileId: PROFILE },
    g: { uncertain: () => uncertain, defineType: () => 7,
      call: async (oid, sig, args) => {
        calls.push({ oid: String(oid), sig, args });
        if (o.slowFirst && calls.length === 1) await new Promise((r) => { setTimeout(r, 20); });
        if (o.callMs) await new Promise((r) => { setTimeout(r, o.callMs); });
        // Sent and not answered: remoting.js marks the connection uncertain. Closed: refused before sending.
        if (o.silent) { uncertain = "the Core did not answer call 9 within 15000 ms"; throw new Error(uncertain); }
        if (o.closed) throw new Error("connection closed: the nightly reconnect");
        return o.refused ? { success: false, status: "InvalidArgument" } : { success: true, status: "Success" };
      } } };
  let turns = o.held || Promise.resolve();
  const inTurn = (fn) => { const t = turns.then(fn); turns = t.catch(() => {}); return t; };
  const play = createPlay({ link: { session: () => (o.noSession ? null : s) }, inTurn, log: (l) => lines.push(l),
    off: () => o.off || null, playlistOff: o.noPlaylistOff ? undefined : () => o.playlistOff || null, inForce: () => (o.notRead ? null : albums), profile: () => o.household || null,
    // Whose a play on the zone is (stage1.js playAs): asked with the official zone's id.
    ...(o.playAs ? { playAs: (z) => (z === "16aa" ? o.playAs : null) } : {}),
    zone: (id) => (id === "16aa" ? { zone_id: "16aa", display_name: o.otherName || "TV Speaker" } : null), waitMs: o.waitMs });
  return { play, calls, albums, lines, graph, s };
}

test("each kind: PlayAlbum to the Transport, on the server's zone, as the household's profile, with its Priority", async () => {
  assert.ok(ALLOWED.has(SIG.playAlbum));
  const want = { play_now: [{ Shuffle: false }, "Play Now"], shuffle: [{ Shuffle: true }, "Shuffle"],
    play_next: [{ Priority: 3, Shuffle: false }, "Add Next"], queue: [{ Priority: 4, Shuffle: false }, "Queue"] };
  assert.deepEqual(PRIORITY, { play_now: 0, shuffle: 0, play_next: 3, queue: 4 }, "PlayPriority as the server's assembly has it");
  for (const [kind, [params, name]] of Object.entries(want)) {
    const { play, calls, albums, lines } = rig();
    assert.deepEqual(await play.album(albums[1], "16aa", kind), { ok: true, invoked: name });
    assert.equal(calls.length, 1);
    assert.deepEqual([calls[0].oid, calls[0].sig], ["50", SIG.playAlbum]);
    assert.deepEqual(readArgs(calls[0].args), { zone: 60n, profile: PROFILE, params, album: 227007n, favoritesOnly: false, includeHidden: true },
      kind + ": Now's Priority is left out (its default); Next and Queue send theirs");
    assert.deepEqual(lines, [`${name}: "Animals" on "TV Speaker"`]);
  }
});

test("2.0.10-t35 (profiles.md §13.2): played as the device's Roon profile, not the household's", async () => {
  const { play, calls, albums } = rig({ twoProfiles: true, household: PROFILE.toString("hex"), playAs: OTHER.toString("hex") });
  assert.deepEqual(await play.album(albums[1], "16aa", "play_now"), { ok: true, invoked: "Play Now" });
  assert.deepEqual(readArgs(calls[0].args).profile, OTHER, "THE one for issue #650: the household's profile named");
  const before = rig({ twoProfiles: true, household: OTHER.toString("hex") });
  await before.play.album(before.albums[1], "16aa", "play_now");
  assert.deepEqual(readArgs(before.calls[0].args).profile, OTHER, "none given who plays: the household's, as before");
});

test("what can't be sent says why and sends nothing", async () => {
  const cases = [
    [{}, (a) => [a[0], "16aa", "play_later"], /isn't a way to play/],
    [{ off: "The library in force was read on an earlier connection." }, (a) => [a[0], "16aa", "queue"], /earlier connection/],
    [{ noSession: true }, (a) => [a[0], "16aa", "queue"], /isn't connected/],
    [{ uncertain: "GetAlbum" }, (a) => [a[0], "16aa", "queue"], /being checked/],
    [{ notRead: true }, (a) => [a[0], "16aa", "queue"], /isn't in the library/],
    [{}, () => [{ oid: "220281", title: "The Dark Side of the Moon" }, "16aa", "queue"], /isn't in the library/],
    [{}, (a) => [a[0], "nope", "queue"], /Choose a zone/],
    [{ noTransport: true }, (a) => [a[0], "16aa", "queue"], /without its Transport/],
  ];
  for (const [o, args, why] of cases) {
    const { play, calls, albums } = rig(o);
    const r = await play.album(...args(albums));
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(o) + " → " + JSON.stringify(r));
    assert.equal(calls.length, 0, "nothing sent: " + JSON.stringify(o));
  }
  const unknown = rig();
  unknown.graph.objects.delete("60");
  const r = await unknown.play.album(unknown.albums[0], "16aa", "play_now");
  assert.ok("notSent" in r && /couldn't tell which/.test(r.notSent), "a zone the server's graph doesn't hold");
  assert.equal(unknown.calls.length, 0);
});

test("refused is not sent (the official way may play it); no answer is an error, never a refusal", async () => {
  const refused = rig({ refused: true });
  assert.deepEqual(await refused.play.album(refused.albums[0], "16aa", "queue"), { notSent: 'Your server refused to play it ("InvalidArgument").' });
  assert.deepEqual(refused.lines, [], "nothing said played");
  const silent = rig({ silent: true });
  const r = await silent.play.album(silent.albums[0], "16aa", "queue");
  assert.ok("error" in r && /didn't answer/.test(r.error) && !("notSent" in r), JSON.stringify(r));
  const closed = rig({ closed: true });
  const c = await closed.play.album(closed.albums[0], "16aa", "queue");
  assert.deepEqual(c, { notSent: "The play couldn't be sent (connection closed: the nightly reconnect)." }, "refused before it went out: not sent");
});

test("a turn held longer than a play waits (a library read): not sent, and nothing sent when the turn comes", async () => {
  let free = () => {};
  const held = new Promise((r) => { free = r; });
  const { play, calls, albums } = rig({ held, waitMs: 20 });
  const r = await play.album(albums[0], "16aa", "play_now");
  assert.ok("notSent" in r && /busy/.test(r.notSent), JSON.stringify(r));
  free();
  await new Promise((res) => { setTimeout(res, 10); });
  assert.equal(calls.length, 0, "given up on: the official way plays it, so this way must not as well");
  const slowCall = rig({ waitMs: 20, callMs: 60 });
  assert.deepEqual(await slowCall.play.album(slowCall.albums[0], "16aa", "queue"), { ok: true, invoked: "Queue" },
    "the wait is for the turn, not the call: a play sent is never said unsent, or the official way would send it again");
  const quick = rig({ waitMs: 20 });
  assert.ok("ok" in await quick.play.album(quick.albums[0], "16aa", "queue"), "a turn free at once is not given up on");
  await new Promise((res) => { setTimeout(res, 40); });
  assert.equal(quick.calls.length, 1);
});

test("plays asked one after another are sent in that order, each in its own turn", async () => {
  const { play, calls, albums } = rig({ slowFirst: true });
  const both = [play.album(albums[0], "16aa", "queue"), play.album(albums[1], "16aa", "queue")];
  await Promise.all(both);
  assert.deepEqual(calls.map((c) => readArgs(c.args).album), [220281n, 227007n]);
});

// 2.0.10-t5 (§19.5): a track of an album's page played by Transport::PlayTrack.
test("a track: PlayTrack to the Transport, the page's Track by its id, with each kind's Priority", async () => {
  assert.ok(ALLOWED.has(SIG.playTrack));
  assert.match(SIG.playTrack, /^Sooloos\.Broker\.Api\.Transport::PlayTrack\(Sooloos\.Broker\.Api\.Zone, System\.Sooid, Sooloos\.Broker\.Api\.PlayParameters, Sooloos\.Broker\.Api\.TrackBase, /);
  const want = { play_now: [{ Shuffle: false }, "Play Now"], play_next: [{ Priority: 3, Shuffle: false }, "Add Next"],
    queue: [{ Priority: 4, Shuffle: false }, "Queue"] };
  for (const [kind, [params, name]] of Object.entries(want)) {
    const { play, calls, albums, lines, s } = rig();
    const track = { oid: "1001", title: "Dogs", session: s };
    assert.deepEqual(await play.track(albums[1], track, "16aa", kind), { ok: true, invoked: name });
    assert.deepEqual([calls.length, calls[0].oid, calls[0].sig], [1, "50", SIG.playTrack]);
    assert.deepEqual(readTrackArgs(calls[0].args), { zone: 60n, profile: PROFILE, params, track: 1001n }, kind);
    assert.deepEqual(lines, [`${name}: "Dogs" of "Animals" on "TV Speaker"`]);
  }
});

test("a track not sendable says why and sends nothing; refused and unanswered as an album's", async () => {
  const one = rig();
  const t = { oid: "1001", title: "Dogs", session: one.s };
  for (const [args, why] of [[[one.albums[1], t, "16aa", "shuffle"], /isn't shuffled/], [[one.albums[1], t, "16aa", "radio"], /Start Radio is the official browse's/],
    [[one.albums[1], t, "16aa", "play_later"], /isn't a way/],
    [[{ oid: "227007", title: "Animals" }, t, "16aa", "queue"], /isn't in the library/],
    [[one.albums[1], { oid: "1001", title: "Dogs", session: {} }, "16aa", "queue"], /earlier connection/]]) {
    const r = await one.play.track(...args);
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(r));
  }
  assert.equal(one.calls.length, 0);
  const refused = rig({ refused: true });
  assert.ok("notSent" in await refused.play.track(refused.albums[0], { oid: "9", title: "x", session: refused.s }, "16aa", "queue"));
  const silent = rig({ silent: true });
  assert.ok("error" in await silent.play.track(silent.albums[0], { oid: "9", title: "x", session: silent.s }, "16aa", "queue"));
});

// 2.0.10-t18 (native-remote.md §19.17): a TIDAL or Qobuz album or playlist the server sent, played by the object itself.
test("a streamed album or playlist: PlayAlbum or PlayPlaylist on the very object, on the connection it was read on", async () => {
  for (const [what, kind, sig, name, args] of [
    ["album", "play_next", SIG.playAlbum, 'Add Next: "Blue" on "TV Speaker"', (s) => playAlbumArgs(s.g, 60n, PROFILE, false, 7000n, 3)],
    ["album", "shuffle", SIG.playAlbum, 'Shuffle: "Blue" on "TV Speaker"', (s) => playAlbumArgs(s.g, 60n, PROFILE, true, 7000n, 0)],
    ["playlist", "shuffle", SIG.playPlaylist, 'Shuffle: the playlist "Blue" on "TV Speaker"', (s) => playPlaylistArgs(s.g, 60n, PROFILE, true, 7000n, 0)],
    ["playlist", "queue", SIG.playPlaylist, 'Queue: the playlist "Blue" on "TV Speaker"', (s) => playPlaylistArgs(s.g, 60n, PROFILE, false, 7000n, 4)],
  ]) {
    const { play, calls, lines, s } = rig({ off: "The library hasn't been read on this connection." });
    assert.equal((await play.streamed({ what, oid: 7000n, title: "Blue", session: s }, "16aa", kind)).ok, true, "no library read waited for");
    assert.deepEqual([calls.length, calls[0].oid, calls[0].sig, calls[0].args.toString("hex")], [1, "50", sig, args(s).toString("hex")]);
    assert.deepEqual(lines, [name]);
  }
  const { play, calls } = rig();
  assert.match((await play.streamed({ what: "album", oid: 7000n, title: "Blue", session: {} }, "16aa", "play_now")).notSent, /earlier connection/);
  assert.match((await rig({ playlistOff: "Native mode is off." }).play.streamed({ what: "album", oid: 7000n, title: "Blue", session: {} }, "16aa", "play_now")).notSent, /off/);
  assert.match((await play.streamed({ what: "album", oid: 7000n, title: "Blue", session: {} }, "16aa", "play_later")).notSent, /isn't a way to play/);
  assert.match((await rig({ noPlaylistOff: true }).play.streamed({ what: "album", oid: 7000n, title: "Blue", session: {} }, "16aa", "play_now")).notSent, /can't be checked/);
  assert.equal(calls.length, 0);
});
