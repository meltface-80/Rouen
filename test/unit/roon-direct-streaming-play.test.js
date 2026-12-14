"use strict";
// 2.0.10-t18 (native-remote.md §19.17): TIDAL's and Qobuz's plays sent by the server itself, by the objects the
// pages and lists Rouen read hold, as they are kept (nothing read on a play: the fakes refuse a read); everything else
// not sent, and the official browse plays it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createStreamingPlay } = require("../../lib/roon-direct/streaming-play");

const S = { conn: 1 };
const PATHS = { tracks: [["New Tracks", 3]], playlist: [["Playlists", 1], ["Blue", 4]], album: [["Albums", 2], ["Kind of Blue", 0]], artist: [["Artists", 5], ["Miles", 0]] };

function rig(o = {}) {
  const sent = [];
  const play = {
    async streamed(it, zoneId, kind) { sent.push(["streamed", it, zoneId, kind]); return { ok: true, invoked: "x" }; },
    async playlistTrack(t, zoneId, kind) { sent.push(["track", t, zoneId, kind]); return { ok: true, invoked: "t" }; },
    async artist(it, zoneId, kind) { sent.push(["artist", it, zoneId, kind]); return { ok: true, invoked: "a" }; },
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const sp = createStreamingPlay({
    levels: {
      kindOf: (service, path) => (same(path, PATHS.tracks) ? "track" : path.length === 1 && path[0][0].endsWith(" list") ? path[0][0].split(" ")[0] : null),
      listAt: async (service, path, only) => (only !== true ? { notSent: "read on a play" } : null) || o.list || { items: [{ title: "So What" }, { title: "Freddie" }], refs: [{ $ref: 11n }, { $ref: 12n }], s: S },
    },
    album: { held: async (service, path, only) => (only !== true ? { notSent: "read on a play" } : null) || o.album || { tracks: [{ title: "So What", oid: 21n }, { title: "Blue in Green", oid: 22n }], album: 20n, s: S, self: { title: "Kind of Blue" } } },
    playlist: {
      isPlaylist: (service, path) => same(path, PATHS.playlist),
      held: async (service, path, only) => (only !== true ? { notSent: "read on a play" } : null) || o.playlist || { oid: 30n, rows: [{ title: "Naima", track: "31" }, { title: "Alabama", track: "32" }], s: S, self: { title: "Blue" } },
    },
    artist: { isArtist: (service, path) => same(path, PATHS.artist),
      performerAt: async (service, path) => o.performer || { oid: 40n, title: path[path.length - 1][0], session: S } },
    play: () => (o.noPlay ? null : play),
  });
  return { sp, sent };
}

test("a page's own play: PlayAlbum on the album's object, PlayPlaylist on the playlist's, its own kinds only", async () => {
  const { sp, sent } = rig();
  for (const service of ["tidal", "qobuz"]) {
    assert.equal((await sp.play(service, PATHS.album, "play_next", "z1")).ok, true);
    assert.equal((await sp.play(service, PATHS.playlist, "shuffle", "z1")).ok, true);
  }
  assert.deepEqual(sent.slice(0, 2), [
    ["streamed", { what: "album", oid: 20n, title: "Kind of Blue", session: S }, "z1", "play_next"],
    ["streamed", { what: "playlist", oid: 30n, title: "Blue", session: S }, "z1", "shuffle"],
  ]);
  const before = sent.length;
  for (const [path, kind, why] of [
    [PATHS.album, "shuffle", /album's "shuffle"/], [PATHS.playlist, "play_later", /playlist's "play_later"/],
    [PATHS.artist, "play_now", /artist's "play_now"/], [PATHS.artist, "queue", /artist's "queue"/],
    [PATHS.tracks, "play_now", /Not an album's/], [[], "play_now", /Not an album's/],
  ]) assert.match((await sp.play("tidal", path, kind, "z1")).notSent, why, `${JSON.stringify(path)} ${kind}`);
  assert.match((await sp.play("library", PATHS.album, "play_now", "z1")).notSent, /Only TIDAL's/);
  assert.match((await rig({ noPlay: true }).sp.play("tidal", PATHS.album, "play_now", "z1")).notSent, /can't send/);
  assert.equal(sent.length, before, "nothing sent for any of them");
});

// 2.0.10-t24 (native-remote.md §19.23): Start Radio on an album's and a playlist's page, and an artist's Play Artist.
test("Start Radio on the page's own object; an artist's Shuffle and Start Radio on the list's artist; its refusal said", async () => {
  const { sp, sent } = rig();
  assert.equal((await sp.play("tidal", PATHS.album, "radio", "z1")).ok, true);
  assert.equal((await sp.play("qobuz", PATHS.playlist, "radio", "z1")).ok, true);
  assert.equal((await sp.play("tidal", PATHS.artist, "shuffle", "z1")).ok, true);
  assert.equal((await sp.play("qobuz", PATHS.artist, "radio", "z1")).ok, true);
  assert.deepEqual(sent, [
    ["streamed", { what: "album", oid: 20n, title: "Kind of Blue", session: S }, "z1", "radio"],
    ["streamed", { what: "playlist", oid: 30n, title: "Blue", session: S }, "z1", "radio"],
    ["artist", { oid: 40n, title: "Miles", session: S }, "z1", "shuffle"],
    ["artist", { oid: 40n, title: "Miles", session: S }, "z1", "radio"],
  ]);
  const gone = rig({ performer: { notSent: "That artist has moved." } });
  assert.equal((await gone.sp.play("tidal", PATHS.artist, "radio", "z1")).notSent, "That artist has moved.");
  assert.match((await sp.playTrack("tidal", PATHS.album, 1, "So What", "radio", "z1")).notSent, /track's "radio"/, "a track's Start Radio is the official browse's");
  assert.equal(gone.sent.length + sent.length, 4, "nothing more sent");
});

test("a page not held is not played natively: its reason goes back, nothing is sent", async () => {
  const { sp, sent } = rig({ album: { notSent: "album gone" }, playlist: { notSent: "playlist gone" } });
  assert.equal((await sp.play("tidal", PATHS.album, "play_now", "z1")).notSent, "album gone");
  assert.equal((await sp.play("tidal", PATHS.playlist, "play_now", "z1")).notSent, "playlist gone");
  assert.equal((await sp.playTrack("tidal", PATHS.album, 1, "So What", "play_now", "z1")).notSent, "album gone");
  assert.equal((await sp.playTrack("tidal", PATHS.playlist, 1, "Naima", "play_now", "z1")).notSent, "playlist gone");
  const list = rig({ list: { notSent: "list gone" } });
  assert.equal((await list.sp.playTrack("tidal", PATHS.tracks, 0, "So What", "play_now", "z1")).notSent, "list gone");
  assert.equal(sent.length + list.sent.length, 0);
});

test("a track: the one at its place whose title is the one shown, by PlayTrack on its object", async () => {
  const { sp, sent } = rig();
  assert.equal((await sp.playTrack("tidal", PATHS.tracks, 1, "Freddie", "queue", "z1")).ok, true);
  assert.equal((await sp.playTrack("qobuz", PATHS.album, 2, "Blue in Green", "play_now", "z1")).ok, true);
  assert.equal((await sp.playTrack("tidal", PATHS.playlist, 1, "Naima", "play_next", "z1")).ok, true);
  assert.deepEqual(sent, [
    ["track", { oid: "12", title: "Freddie", session: S }, "z1", "queue"],
    ["track", { oid: "22", title: "Blue in Green", session: S }, "z1", "play_now"],
    ["track", { oid: "31", title: "Naima", session: S }, "z1", "play_next"],
  ]);
  for (const [path, pos, title, kind, why] of [
    [PATHS.tracks, 1, "So What", "play_now", /moved/], [PATHS.tracks, 2, "Freddie", "play_now", /moved/],
    [PATHS.album, 1, "Blue in Green", "play_now", /moved/], [PATHS.album, 0, "So What", "play_now", /moved/],
    [PATHS.playlist, 3, "Naima", "play_now", /moved/], [PATHS.playlist, 0, "Naima", "play_now", /moved/],
    [PATHS.album, 1, "So What", "radio", /track's "radio"/], [PATHS.album, 1, "So What", "shuffle", /track's "shuffle"/],
    [[["album list", 2]], 0, "So What", "play_now", /Not a list of tracks/], [[["artist list", 2]], 0, "So What", "play_now", /Not a list of tracks/], [PATHS.artist, 1, "So What", "play_now", /Not a page/],
  ]) assert.match((await sp.playTrack("tidal", path, pos, title, kind, "z1")).notSent, why, `${JSON.stringify(path)} ${pos} ${kind}`);
  assert.match((await sp.playTrack("library", PATHS.album, 1, "So What", "play_now", "z1")).notSent, /Only TIDAL's/);
  assert.match((await rig({ noPlay: true }).sp.playTrack("tidal", PATHS.album, 1, "So What", "play_now", "z1")).notSent, /can't send/);
  const noRef = rig({ list: { items: [{ title: "So What" }], refs: ["So What"], s: S } });
  assert.match((await noRef.sp.playTrack("tidal", PATHS.tracks, 0, "So What", "play_now", "z1")).notSent, /moved/, "a by-value track is not an object");
  assert.equal(sent.length + noRef.sent.length, 3);
});
