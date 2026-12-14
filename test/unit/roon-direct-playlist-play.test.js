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
    : { list: lists.map(([oid, name]) => ({ oid: BigInt(oid), name })) }) };
  const play = createPlay({ link: { session: () => s }, inTurn, log: (l) => lines.push(l),
    // The library read is no part of a playlist's play: off says so for the album's, and is not asked.
    off: () => "The library in force was read on an earlier connection.", inForce: () => null,
    playlistOff: () => (o.checking ? "Native mode is checking your server after an update." : o.off ? "Native mode is off." : null),
    profile: () => o.chosen || null, playlists: o.noLists ? undefined : playlists,
    zone: (id) => (id === "16aa" ? { zone_id: "16aa", display_name: "TV Speaker" } : null) });
  return { play, calls, lines, reads };
}

test("each kind: PlayPlaylist to the Transport with no item, the playlist of that name, with its Priority", async () => {
  assert.ok(ALLOWED.has(SIG.playPlaylist));
  const want = { play_now: [{ Shuffle: false }, "Play Now"], shuffle: [{ Shuffle: true }, "Shuffle"],
    play_next: [{ Priority: 3, Shuffle: false }, "Add Next"], queue: [{ Priority: 4, Shuffle: false }, "Queue"] };
  for (const [kind, [params, name]] of Object.entries(want)) {
    const { play, calls, lines } = rig();
    assert.deepEqual(await play.playlist("Road trip", "16aa", kind), { ok: true, invoked: name });
    assert.deepEqual([calls.length, calls[0].oid, calls[0].sig], [1, "50", SIG.playPlaylist]);
    assert.deepEqual(readArgs(calls[0].args), { zone: 60n, profile: ME, params, playlist: 901n, item: 0n },
      kind + ": no library read asked for; Now's Priority left out, Next and Queue send theirs");
    assert.deepEqual(lines, [`${name}: the playlist "Road trip" on "TV Speaker"`]);
  }
});

test("at Now the arguments are the bytes the smart playlists' proven play sent", () => {
  const g = { defineType: () => 7 };
  const proven = playPlaylistArgs(g, 60n, ME, true, 901n);
  assert.deepEqual(playPlaylistArgs(g, 60n, ME, true, 901n, 0), proven);
  assert.deepEqual(readArgs(proven).params, { Shuffle: true }, "Shuffle alone, as §12.4 proved it");
});

test("the name: exactly, never another case; another profile's left out; none or two: not sent", async () => {
  const exact = rig({ lists: [[900, "Sunday", undefined], [902, "SUNDAY", undefined]] });
  await exact.play.playlist("SUNDAY", "16aa", "queue");
  assert.equal(readArgs(exact.calls[0].args).playlist, 902n, "the exact one, not one in another case");
  const theirs = rig({ twoProfiles: true, chosen: ME.toString("hex"), lists: [[900, "Sunday", 71], [903, "Sunday", 70]] });
  await theirs.play.playlist("Sunday", "16aa", "queue");
  assert.equal(readArgs(theirs.calls[0].args).playlist, 903n, "another profile's playlist of that name is left out");
  for (const [o, name, why] of [
    [{}, "Nope", /no playlist called "Nope"/],
    [{ lists: [[900, "SUNDAY", undefined]] }, "Sunday", /no playlist called "Sunday"/],
    [{ twoProfiles: true, chosen: ME.toString("hex"), lists: [[900, "Sunday", 71], [903, "SUNDAY", 70]] }, "Sunday", /no playlist called "Sunday"/],
    [{ checking: true }, "Sunday", /checking your server after an update/],
    [{ lists: [[900, "Sunday", undefined], [904, "Sunday", undefined]] }, "Sunday", /2 playlists called "Sunday"/],
    [{ twoProfiles: true }, "Sunday", new RegExp(WHY_HOUSEHOLD.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))],
    [{ notRead: true }, "Sunday", /didn't send its playlists/],
    [{ off: true }, "Sunday", /Native mode is off/],
    [{ noLists: true }, "Sunday", /can't read your server's playlists/],
    [{}, "", /No playlist named/],
  ]) {
    const { play, calls } = rig(o);
    const r = await play.playlist(name, "16aa", "queue");
    assert.ok("notSent" in r && why.test(r.notSent), JSON.stringify(o) + " → " + JSON.stringify(r));
    assert.equal(calls.length, 0, "nothing sent: " + JSON.stringify(o));
  }
  const noZone = rig();
  assert.ok("notSent" in await noZone.play.playlist("Sunday", "nope", "queue"));
  assert.equal(noZone.reads.length, 0, "no zone: the playlists aren't waited for");
  assert.ok("notSent" in await noZone.play.playlist("Sunday", "16aa", "radio"), "Start Radio isn't PlayPlaylist");
  assert.equal(noZone.calls.length, 0);
});

test("refused is not sent (the official way may play it); no answer is an error", async () => {
  const refused = rig({ refused: true });
  assert.deepEqual(await refused.play.playlist("Sunday", "16aa", "queue"), { notSent: 'Your server refused to play it ("InvalidArgument").' });
  const silent = rig({ silent: true });
  const r = await silent.play.playlist("Sunday", "16aa", "queue");
  assert.ok("error" in r && !("notSent" in r), JSON.stringify(r));
  const odd = rig({ odd: true });
  const o = await odd.play.playlist("Sunday", "16aa", "queue");
  assert.ok("error" in o && !("notSent" in o), "an answer it can't read is no refusal: the official way must not play it again");
});
