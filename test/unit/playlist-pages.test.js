"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t12 (lib/playlist-pages.js, lib/routes/roon-playlist.js; dev/design/native-remote.md §19.11): the playlist
// list, a playlist's page and its tracks' play from your server first, in the official answer's shape; the official
// browse when the server's way can't; a track's play sent and not answered an error, never the official way after.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPlaylistPages } = require("../../lib/playlist-pages");
const { mountRoonPlaylist } = require("../../lib/routes/roon-playlist");
const { createOrderedPlay } = require("../../lib/ordered-play");

const SESSION = {};
const ROWS = [{ track: "5001", title: "Dogs", subtitle: "Roger Waters", image: "k1" }, { track: "5002", title: "Pigs", subtitle: "Pink Floyd", image: null },
  { track: "5003", title: "Dogs", subtitle: "Pink Floyd", image: null }];

function rig(o = {}) {
  const lines = [], sent = [];
  let kept = o.kept === undefined ? { name: "Animals", subtitle: "3 Tracks", rows: ROWS, session: SESSION } : o.kept;
  const native = o.noNative ? null : {
    list: async () => { if (o.throws === "list") throw new Error("connection closed"); return o.list || { playlists: [{ offset: 0, title: "Animals", subtitle: "3 Tracks", image_key: null }], total: 1 }; },
    page: async () => { if (o.throws === "page") throw new Error("connection closed"); return o.page || { name: "Animals", subtitle: "3 Tracks", rows: o.rows || ROWS, session: SESSION }; },
    kept: (offset, title) => (offset === 4 && title === "Animals" ? kept : null),
  };
  const play = o.noPlay ? null : { playlistTrack: async (t, zone, kind) => { sent.push([t, zone, kind]); if (o.throws === true) throw new Error("boom"); return o.answer || { ok: true, invoked: "Play Now" }; } };
  const p = createPlaylistPages({ native: () => native, play: () => play, fold: (t) => t.toLowerCase(), shown: (t) => t.replace(/^\d+\.\s*/, ""), log: (l) => lines.push(l) });
  return { p, lines, sent, drop: () => { kept = null; } };
}

test("the list and a page in the official answer's shape, with native; not sent: null and the log says why", async () => {
  const { p } = rig();
  assert.deepEqual(await p.list(), { playlists: [{ offset: 0, title: "Animals", subtitle: "3 Tracks", image_key: null }], total: 1, native: true });
  assert.deepEqual(await p.page(4, "Animals"), { title: "Animals", subtitle: "3 Tracks", image_key: null, tracks: [
    { index: 0, title: "Dogs", subtitle: "Roger Waters", image_key: "k1", track_no: null },
    { index: 1, title: "Pigs", subtitle: "Pink Floyd", image_key: null, track_no: null },
    { index: 2, title: "Dogs", subtitle: "Pink Floyd", image_key: null, track_no: null }], total: 4, truncated: false, can_play: true, native: true });
  const no = rig({ list: { notSent: "Your server didn't send its playlists." }, page: { notSent: "Your server didn't say how many tracks the playlist has." } });
  assert.equal(await no.p.list(), null);
  assert.equal(await no.p.page(4, "Animals"), null);
  assert.equal(await no.p.page(4, ""), null, "no title: no page");
  assert.deepEqual(no.lines, ["[playlists] the official list: Your server didn't send its playlists.",
    '[playlist] the official page for "Animals": Your server didn\'t say how many tracks the playlist has.']);
  assert.equal(await rig({ noNative: true }).p.list(), null);
});

test("a track: the kept page's row at its index when its title is the one sent, else the first of that title", async () => {
  const { p, sent } = rig();
  assert.deepEqual(await p.playTrack(4, "Animals", 2, "DOGS", "16aa", "queue"), { invoked: "Play Now", track: "Dogs", native: true });
  assert.deepEqual(await p.playTrack(4, "Animals", 1, "Dogs", "16aa", "play_next"), { invoked: "Play Now", track: "Dogs", native: true });
  assert.deepEqual(sent.map(([t, z, k]) => [t.oid, t.session === SESSION, z, k]), [["5003", true, "16aa", "queue"], ["5001", true, "16aa", "play_next"]]);
});

test("a track the official way: no kept page, no such row, shuffle or radio, not sent; an unanswered play an error", async () => {
  for (const [o, args] of [
    [{}, [5, "Animals", 0, "Dogs", "16aa", "play_now"]], [{}, [4, "Animals", 0, "Sheep", "16aa", "play_now"]],
    [{}, [4, "Animals", 0, "Dogs", "16aa", "shuffle"]], [{}, [4, "Animals", 0, "Dogs", "", "play_now"]],
    [{ answer: { notSent: "Your server refused to play it." } }, [4, "Animals", 0, "Dogs", "16aa", "play_now"]],
    [{ throws: true }, [4, "Animals", 0, "Dogs", "16aa", "play_now"]], [{ noPlay: true }, [4, "Animals", 0, "Dogs", "16aa", "play_now"]],
  ]) assert.equal(await rig(o).p.playTrack(...args), null, JSON.stringify([o, args]));
  await assert.rejects(rig({ answer: { error: "Your server didn't answer." } }).p.playTrack(4, "Animals", 0, "Dogs", "16aa", "play_now"), /didn't answer/);
});

function mount(pages, over = {}) {
  const routes = {}, official = [];
  const app = { get: (p, fn) => { routes["GET " + p] = fn; }, post: (p, fn) => { routes["POST " + p] = fn; } };
  mountRoonPlaylist(app, Object.assign({
    core: () => ({}), connected: () => true, withBrowseSession: (fn) => fn("sk"),
    listPlaylists: async () => (official.push("list"), { playlists: [{ offset: 0, title: "Official", subtitle: "", image_key: "o" }], total: 1 }),
    artCache: () => ({ "key:animals": ["a", "b"] }), keyOf: (t) => "key:" + t.toLowerCase(),
    loadPlaylistSession: async () => (official.push("page"), { item: { title: "Official" }, playMenu: {}, total: 1, items: [] }),
    isTrackItem: () => true, stripTrackNumber: (s) => s, trackNumberOf: () => null, PLAYLIST_ITEMS: 1000,
    invokePlaylistAction: async () => ({ invoked: "Play Now" }),
    invokePlaylistTrackAction: async (...a) => (official.push(["track", ...a]), { invoked: "Play Now", official: true }),
    orderedPlay: createOrderedPlay({ log: () => {} }), pages,
  }, over));
  const call = async (key, req) => {
    let status = 200, body = null;
    const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; }, set() { return this; } };
    await routes[key](Object.assign({ query: {}, body: {} }, req), res);
    return { status, body };
  };
  return { call, official };
}

test("the routes: the server's list, page and track first, the covers' mosaics merged in; the official way after", async () => {
  const { call, official } = mount(rig().p, { core: () => null });
  const list = await call("GET /api/playlists");
  assert.deepEqual(list.body.playlists, [{ offset: 0, title: "Animals", subtitle: "3 Tracks", image_key: null, art_keys: ["a", "b"] }],
    "no core needed for the server's own list");
  assert.equal((await call("GET /api/playlist", { query: { offset: "4", title: "Animals" } })).body.native, true);
  const paired = mount(rig().p);
  const t = await paired.call("POST /api/playlist/play-track", { body: { offset: 4, title: "Animals", track_index: 0, track_title: "Dogs", zone_or_output_id: "16aa", kind: "queue" } });
  assert.equal(t.body.native, true);
  assert.deepEqual([official, paired.official], [[], []], "the official way never asked");

  const off = mount(rig({ list: { notSent: "x" }, page: { notSent: "x" } }).p);
  assert.equal((await off.call("GET /api/playlists")).body.playlists[0].title, "Official");
  assert.equal((await off.call("GET /api/playlist", { query: { offset: "5", title: "Animals" } })).body.title, "Official");
  const r = await off.call("POST /api/playlist/play-track", { body: { offset: 5, title: "Animals", track_index: 0, track_title: "Dogs", zone_or_output_id: "16aa", kind: "queue" } });
  assert.equal(r.body.official, true);
  assert.deepEqual(off.official.map((x) => (Array.isArray(x) ? x[0] : x)), ["list", "page", "track"]);
  assert.equal((await mount(rig({ list: { notSent: "x" } }).p, { core: () => null }).call("GET /api/playlists")).status, 503,
    "neither the server's list nor a core: 503");
  const errored = mount(rig({ answer: { error: "Your server didn't answer." } }).p);
  const e = await errored.call("POST /api/playlist/play-track", { body: { offset: 4, title: "Animals", track_index: 0, track_title: "Dogs", zone_or_output_id: "16aa", kind: "queue" } });
  assert.equal(e.status, 500);
  assert.deepEqual(errored.official, [], "sent and not answered: never the official way after");
});

test("a read that throws is the official way; native mode off is not logged on every request; a title shown as the official page shows it", async () => {
  for (const which of ["list", "page"]) {
    const { p, lines } = rig({ throws: which });
    assert.equal(await p[which](4, "Animals"), null);
    assert.match(lines[0], /failed \(connection closed\)/);
  }
  const off = rig({ list: { notSent: "Native mode is off." }, page: { notSent: "Native mode is off." } });
  assert.deepEqual([await off.p.list(), await off.p.page(4, "Animals"), off.lines], [null, null, []]);
  const numbered = rig({ rows: [{ track: "5001", title: "1. Intro", subtitle: "X", image: null }] });
  assert.equal((await numbered.p.page(4, "Animals")).tracks[0].title, "Intro");
});
