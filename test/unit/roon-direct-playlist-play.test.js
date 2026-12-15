"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t11: a whole Roon playlist played by the server's own Transport::PlayPlaylist (lib/roon-direct/play.js
// playlist, dev/design/native-remote.md §19.10), as the server's own playlist menu sends it (Universe.cs
// PlayPlaylist(Playlist, PlaylistItem)): no item, each kind's PlayParameters read back member by member. The playlist
// is the one of that name the server lists, the household's profile's, one of it. The fakes are not evidence of the
// server; the owner's server is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryReader } = require("../../lib/roon-direct/wire");
const { SIG, ALLOWED, playPlaylistArgs } = require("../../lib/roon-direct/methods");
const { createPlay } = require("../../lib/roon-direct/play");
const { WHY_HOUSEHOLD } = require("../../lib/roon-direct/session");

const A = "Sooloos.Broker.Api.";
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ME = Buffer.from("00112233445566778899aabbccddeeff", "hex");
const YOU = Buffer.from("ffeeddccbbaa99887766554433221100", "hex");

/** The arguments PlayPlaylist was sent, read back. */
function readArgs(buf) {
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
  const playlist = r.long(), item = r.long();
  assert.equal(r.remaining, 0, "nothing after the item");
  return { zone, profile, params, playlist, item };
}

/**
 * play.js on a fake session: a Transport (50), the zone "16aa" (60), the profile (70), and the playlists the server
 * lists (o.lists: [oid, name, profile oid or undefined]).
 */
function rig(o = {}) {
  const graph = new ObjectGraph();
  put(graph, 50, "Transport", {});
  put(graph, 60, "Zone", { [`System.Sooid ${A}Zone::ZoneId`]: Buffer.from("16aa", "hex"), [`x ${A}Zone::Name`]: "TV Speaker" });
  put(graph, 70, "Profile", { [`System.Sooid ${A}Profile::ProfileId`]: ME, [`x ${A}Profile::Name`]: "Me" });
  const profiles = [graph.get(70n)];
  if (o.twoProfiles) { put(graph, 71, "Profile", { [`System.Sooid ${A}Profile::ProfileId`]: YOU, [`x ${A}Profile::Name`]: "You" }); profiles.push(graph.get(71n)); }
  const lists = o.lists || [[900, "Sunday", undefined], [901, "Road trip", undefined]];
  for (const [oid, , owner] of lists) put(graph, oid, "Playlist", owner ? { [`x ${A}Playlist::Profile`]: { $ref: BigInt(owner) } } : {});
  const calls = [], lines = [];
  let uncertain = "";
  const s = { graph, root: { profiles, profileId: ME },
    g: { uncertain: () => uncertain, defineType: () => 7,
      call: async (oid, sig, args) => {
        calls.push({ oid: String(oid), sig, args });
        if (o.silent) { uncertain = "the Core did not answer"; throw new Error(uncertain); }
        if (o.odd) return undefined;
        return o.refused ? { success: false, status: "InvalidArgument" } : { success: true, status: "Success" };
      } } };
  let turns = Promise.resolve();
  const inTurn = (fn) => { const t = turns.then(fn); turns = t.catch(() => {}); return t; };
  const reads = [];
  const playlists = { read: async () => (reads.push(1), o.notRead ? { notSent: "Your server didn't send its playlists." }
    : { list: lists.map(([oid, name], at) => ({ oid: BigInt(oid), name, at })), total: lists.length }) };
  const play = createPlay({ link: { session: () => s }, inTurn, log: (l) => lines.push(l),
    // The library read is no part of a playlist's play: off says so for the album's, and is not asked.
    off: () => "The library in force was read on an earlier connection.", inForce: () => null,
    playlistOff: () => (o.checking ? "Native mode is checking your server after an update." : o.off ? "Native mode is off." : null),
    profile: () => o.chosen || null, playlists: o.noLists ? undefined : playlists, ...(o.playAs ? { playAs: (z) => (z === "16aa" ? o.playAs : null) } : {}),
    zone: (id) => (id === "16aa" ? { zone_id: "16aa", display_name: "TV Speaker" } : null) });
  return { play, calls, lines, reads, session: () => s };
}

test("each kind: PlayPlaylist to the Transport with no item, the playlist of that name, with its Priority", async () => {
  assert.ok(ALLOWED.has(SIG.playPlaylist));
  const want = { play_now: [{ Shuffle: false }, "Play Now"], shuffle: [{ Shuffle: true }, "Shuffle"],
    play_next: [{ Priority: 3, Shuffle: false }, "Add Next"], queue: [{ Priority: 4, Shuffle: false }, "Queue"] };
  for (const [kind, [params, name]] of Object.entries(want)) {
    const { play, calls, lines } = rig();
    assert.deepEqual(await play.playlist(1, "Road trip", "16aa", kind), { ok: true, invoked: name });
    assert.deepEqual([calls.length, calls[0].oid, calls[0].sig], [1, "50", SIG.playPlaylist]);
    assert.deepEqual(readArgs(calls[0].args), { zone: 60n, profile: ME, params, playlist: 901n, item: 0n },
      kind + ": no library read asked for; Now's Priority left out, Next and Queue send theirs");
    assert.deepEqual(lines, [`${name}: the playlist "Road trip" on "TV Speaker"`]);
  }
});

test("2.0.10-t35 (profiles.md §13.2): found among the household's playlists, played as the device's Roon profile", async () => {
  const r = rig({ twoProfiles: true, chosen: ME.toString("hex"), playAs: YOU.toString("hex") });
  assert.deepEqual(await r.play.playlist(1, "Road trip", "16aa", "play_now"), { ok: true, invoked: "Play Now" });
  assert.deepEqual(readArgs(r.calls[0].args).profile, YOU, "THE one for issue #650: the household's profile named");
  const unpaired = rig({ twoProfiles: true, playAs: YOU.toString("hex") });
  assert.deepEqual(await unpaired.play.playlist(1, "Road trip", "16aa", "play_now"), { notSent: WHY_HOUSEHOLD },
    "the list is the household's: on a server of several with none paired, there is none to find it in");
  assert.equal(unpaired.calls.length, 0);
});

test("at Now the arguments are the bytes the smart playlists' proven play sent", () => {
  const g = { defineType: () => 7 };
  const proven = playPlaylistArgs(g, 60n, ME, true, 901n);
  assert.deepEqual(playPlaylistArgs(g, 60n, ME, true, 901n, 0), proven);
  assert.deepEqual(readArgs(proven).params, { Shuffle: true }, "Shuffle alone, as §12.4 proved it");
});

test("the playlist: at its place with its name, else the one of that name, exactly; none or two: not sent", async () => {
  const sent = async (o, offset, name) => { const r = rig(o); await r.play.playlist(offset, name, "16aa", "queue"); return readArgs(r.calls[0].args).playlist; };
  assert.equal(await sent({ lists: [[900, "Sunday", undefined], [902, "SUNDAY", undefined]] }, null, "SUNDAY"), 902n,
    "the exact one, not one in another case");
  const twins = { lists: [[900, "Sunday", undefined], [904, "Sunday", undefined]] };
  assert.equal(await sent(twins, 1, "Sunday"), 904n, "two of a name: the one at the place asked");
  assert.equal(await sent(twins, 0, "Sunday"), 900n);
  assert.equal(await sent({}, 0, "Road trip"), 901n, "moved since: the one of that name");
  assert.equal(await sent({ twoProfiles: true, chosen: ME.toString("hex"), lists: [[900, "Sunday", 71]] }, 0, "Sunday"), 900n,
    "another profile's playlist is played, as the official list shows every profile's");
  for (const [o, offset, name, why] of [
    [{}, 0, "Nope", /no playlist called "Nope"/],
    [{ lists: [[900, "SUNDAY", undefined]] }, 0, "Sunday", /no playlist called "Sunday"/],
    [{ checking: true }, 0, "Sunday", /checking your server after an update/],
    [twins, null, "Sunday", /2 playlists called "Sunday"/],
    [twins, 5, "Sunday", /2 playlists called "Sunday"/],
    [{ twoProfiles: true }, 0, "Sunday", new RegExp(WHY_HOUSEHOLD.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))],
    [{ notRead: true }, 0, "Sunday", /didn't send its playlists/],
    [{ off: true }, 0, "Sunday", /Native mode is off/],
    [{ noLists: true }, 0, "Sunday", /can't read your server's playlists/],
    [{}, 0, "", /No playlist named/],
  ]) {
    const { play, calls } = rig(o);
    const r = await play.playlist(offset, name, "16aa", "queue");
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(o) + " → " + JSON.stringify(r));
    assert.equal(calls.length, 0, "nothing sent: " + JSON.stringify(o));
  }
  const noZone = rig();
  assert.ok("notSent" in await noZone.play.playlist(0, "Sunday", "nope", "queue"));
  assert.equal(noZone.reads.length, 0, "no zone: the playlists aren't waited for");
  assert.match((await noZone.play.playlist(0, "Sunday", "16aa", "play_later")).notSent, /isn't a way to play/);
  // 2.0.10-t24 (§19.23): Start Radio is PlaySwim's, not PlayPlaylist's (roon-direct-swim.test.js).
  const radio = rig();
  await radio.play.playlist(0, "Sunday", "16aa", "radio");
  assert.deepEqual(radio.calls.map((c) => c.sig), [SIG.playSwim], "Start Radio isn't PlayPlaylist");
  assert.equal(noZone.calls.length, 0);
});

test("refused is not sent (the official way may play it); no answer is an error", async () => {
  const refused = rig({ refused: true });
  assert.deepEqual(await refused.play.playlist(0, "Sunday", "16aa", "queue"), { notSent: 'Your server refused to play it ("InvalidArgument").' });
  const silent = rig({ silent: true });
  const r = await silent.play.playlist(0, "Sunday", "16aa", "queue");
  assert.ok("error" in r && !("notSent" in r), JSON.stringify(r));
  const odd = rig({ odd: true });
  const o = await odd.play.playlist(0, "Sunday", "16aa", "queue");
  assert.ok("error" in o && !("notSent" in o), "an answer it can't read is no refusal: the official way must not play it again");
});

test("a track of a playlist's page (§19.11, 2.0.10-t12): PlayTrack with its Priority, on the connection the page was read on", async () => {
  const { playTrackArgs } = require("../../lib/roon-direct/args");
  const want = { play_now: [0, "Play Now"], play_next: [3, "Add Next"], queue: [4, "Queue"] };
  for (const kind of Object.keys(want)) {
    const w = rig();
    const s = { graph: null };
    const r0 = await w.play.playlistTrack({ oid: "5003", title: "Dogs", session: s }, "16aa", kind);
    assert.ok("notSent" in r0 && /earlier connection/.test(r0.notSent), "another connection's track: not sent");
    assert.equal(w.calls.length, 0);
  }
  for (const [kind, [prio, name]] of Object.entries(want)) {
    const w = rig();
    const sess = w.session();
    assert.deepEqual(await w.play.playlistTrack({ oid: "5003", title: "Dogs", session: sess }, "16aa", kind), { ok: true, invoked: name });
    assert.deepEqual([w.calls.length, w.calls[0].oid, w.calls[0].sig], [1, "50", SIG.playTrack]);
    assert.equal(w.calls[0].args.toString("hex"), playTrackArgs(sess.g, 60n, ME, 5003n, prio).toString("hex"), kind);
    assert.deepEqual(w.lines, [`${name}: "Dogs" on "TV Speaker"`]);
  }
  for (const [o, kind, why] of [[{}, "shuffle", /isn't shuffled/], [{ checking: true }, "queue", /checking your server/], [{ off: true }, "queue", /off/]]) {
    const w = rig(o);
    const r = await w.play.playlistTrack({ oid: "5003", title: "Dogs", session: w.session() }, "16aa", kind);
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(r));
    assert.equal(w.calls.length, 0);
  }
});
