"use strict";
// ---------------------------------------------------------------------------
// N2c-1 (lib/provider/public/streaming.js, v1.9.39, native-remote.md §10.3):
// TIDAL and Qobuz as Roon shows them, through the official browse API, against
// a fake browse tree (test/lib/fake-roon-browse.js) that records anything it
// is made to carry out. The action menus are album-open.js's own. The fake is
// not evidence of a real Core's tree (§10.2 is).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createStreaming, mountStreaming, parseWhere } = require("../../lib/provider/public/streaming");
const { createAlbumOpen } = require("../../lib/provider/public/album-open");
const { fakeBrowse, streamingTree } = require("../lib/fake-roon-browse");

function rig(o = {}) {
  const tree = streamingTree();
  // As the owner's server sends them: covers, and a catalogue album's credit with its artist as a link.
  const albums = tree.items[1].items[2].items[0].items;
  albums.forEach((a, i) => { a.image_key = "img" + i; });
  albums[0].subtitle = "[[3289978|Aphex Twin]]";
  const f = fakeBrowse(tree, { search: (input) => ({ title: "Search", items: [
    { title: "Albums", hint: "list", items: input === "homogenic" ? [tree.items[2].items[0].items[0]]
      // As the owner's server answered "Iron maiden" (v1.9.39): an album in a search opens a level holding that one album alone.
      : input === "beast" ? [{ title: "The Number of the Beast", subtitle: "Iron Maiden", hint: "list", image_key: "beast", items: [tree.items[2].items[0].items[0]] }] : [] }] }) });
  const { drillActionMenu, matchAction } = createAlbumOpen({ browse: f.browse, load: f.load, roonBrowseError: (_d, what) => new Error(what + " didn't open") });
  const zonesAsked = [], loadsAsked = [];
  const s = createStreaming({ browse: (x) => { if (x.zone_or_output_id) zonesAsked.push(x.zone_or_output_id); return f.browse(x); },
    load: (x) => { loadsAsked.push([x.offset, x.count]); return f.load(x); }, withBrowseSession: f.withBrowseSession, drillActionMenu, matchAction,
    libraryRecord: (t, a) => { const at = o.libraryOffset ? o.libraryOffset(t, a) : null; return at === null ? null : { offset: at, title: t + " (as Roon has it)", subtitle: a }; }, defaultZone: () => "z-default", hasCore: () => o.paired !== false,
    native: o.native, log: o.log });
  return { f, s, zonesAsked, loadsAsked, tree };
}
const SAW = [["What's New", 2], ["New Albums", 0], ["Selected Ambient Works 85-92", 0]];

test("THE one for N2c-1: a service's levels, an album's page and its play — only what was asked is carried out, in the zone", async () => {
  const { f, s, zonesAsked } = rig({ libraryOffset: (t) => (t === "Kid A" ? 41 : null) });
  const top = await s.level({ service: "tidal", path: "[]" });
  assert.deepEqual(top.items.map((i) => [i.title, i.hint, i.pos]),
    [["Search TIDAL", "input", 0], ["Play My Mix", "action", 1], ["What's New", "list", 2], ["Artists", "list", 3], ["My Albums", "list", 4]]);
  const albums = await s.level({ service: "tidal", path: JSON.stringify(SAW.slice(0, 2)) });
  assert.deepEqual(albums.items.map((i) => [i.title, i.subtitle, i.image_key]),
    [["Selected Ambient Works 85-92", "Aphex Twin", "img0"], ["Kid A", "Radiohead", "img1"], ["Third", "Portishead", "img2"]]);
  const page = await s.level({ service: "tidal", path: JSON.stringify(SAW) });
  assert.equal(page.page.kind, "album");
  assert.deepEqual(page.page.self, { title: "Selected Ambient Works 85-92", subtitle: "Aphex Twin", hint: "list", image_key: "img0", pos: 0 });
  assert.deepEqual(page.page.actions.map((a) => a.kind), ["play_now", "play_next", "queue", "radio", "other"]);
  assert.deepEqual(page.page.tracks.map((t) => [t.title, t.pos]), [["1. Opening", 1]]);
  assert.equal(page.page.library_offset, null);
  const kidA = await s.level({ service: "tidal", path: JSON.stringify([...SAW.slice(0, 2), ["Kid A", 1]]) });
  assert.equal(kidA.page.library_offset, 41, "an album in the library not said so");
  assert.deepEqual([kidA.page.library_title, kidA.page.library_subtitle], ["Kid A (as Roon has it)", "Radiohead"], "not opened under Roon's own strings");
  assert.deepEqual(f.done, [], "reading carried something out");
  assert.deepEqual(await s.play({ service: "tidal", path: SAW, kind: "queue", zone_or_output_id: "z1" }), { invoked: "Queue" });
  assert.deepEqual(await s.playTrack({ service: "tidal", path: SAW, pos: 1, title: "1. Opening", kind: "play_now", zone_or_output_id: "z1" }),
    { invoked: "Play Now", track: "1. Opening" });
  assert.deepEqual(f.done, ["Queue @z1", "Play Now @z1"], "carried out more than was asked, or without the zone");
  assert.ok(zonesAsked.length > 4 && zonesAsked.every((z) => z === "z1"), "a step of a play walked without its zone");
});

test("a path is never walked through anything but lists: an action named on it is refused, and nothing carried out", async () => {
  const { f, s } = rig();
  await assert.rejects(s.level({ service: "tidal", path: JSON.stringify([["Play My Mix", 1]]) }), (e) => e.status === 409);
  await assert.rejects(s.play({ service: "tidal", path: [["Play My Mix", 1]], kind: "play_now", zone_or_output_id: "z1" }), (e) => e.status === 409);
  await assert.rejects(s.level({ service: "tidal", path: JSON.stringify([["Search TIDAL", 0]]) }), (e) => e.status === 409);
  assert.deepEqual(f.done, []);
});

test("a track on a level of tracks, with no page around it, is played by its place there, its title the proof", async () => {
  const { f, s } = rig();
  const tracks = await s.level({ service: "tidal", path: JSON.stringify([["What's New", 2], ["New Tracks", 1]]) });
  assert.equal(tracks.page, null);
  assert.deepEqual(tracks.items.map((i) => [i.title, i.hint, i.pos]), [["expectations", "action_list", 0], ["KOYSAR", "action_list", 1]]);
  assert.deepEqual(await s.playTrack({ service: "tidal", path: [["What's New", 2], ["New Tracks", 1]], pos: 1, title: "KOYSAR", kind: "queue", zone_or_output_id: "z2" }),
    { invoked: "Queue", track: "KOYSAR" });
  assert.deepEqual(f.done, ["Queue @z2"]);
});

test("an artist's page keeps the lists it holds beside its menu; a track named \"Play …\" is a track, not a page (the review)", async () => {
  const { f, s } = rig();
  const artist = await s.level({ service: "tidal", path: JSON.stringify([["Artists", 3], ["Aphex Twin", 0]]) });
  assert.equal(artist.page.kind, "other");
  assert.deepEqual(artist.page.actions.map((a) => a.kind), ["shuffle", "radio"]);
  assert.deepEqual(artist.items.map((i) => [i.title, i.hint, i.pos]), [["Albums", "list", 1]], "the artist's Albums dropped");
  const syro = await s.level({ service: "tidal", path: JSON.stringify([["Artists", 3], ["Aphex Twin", 0], ["Albums", 1], ["Syro", 0]]) });
  assert.equal(syro.page.kind, "album");
  const rock = [["What's New", 2], ["Rock Tracks", 2]];
  const tracks = await s.level({ service: "tidal", path: JSON.stringify(rock) });
  assert.equal(tracks.page, null, "a level of tracks taken for a page by its first track's title");
  assert.deepEqual(tracks.items.map((i) => i.title), ["Play the Game", "Under Pressure"]);
  assert.deepEqual(await s.playTrack({ service: "tidal", path: rock, pos: 0, title: "Play the Game", kind: "play_now", zone_or_output_id: "z1" }),
    { invoked: "Play Now", track: "Play the Game" });
  assert.deepEqual(f.done, ["Play Now @z1"]);
});

test("a long page: its items read once past the head, up to 500, and how many there are said", async () => {
  const { s, loadsAsked, tree } = rig();
  const album = tree.items[1].items[2].items[0].items[2];   // Third
  for (let i = 2; i <= 600; i++) album.items.push({ title: i + ". Track", subtitle: "Portishead", hint: "action_list", items: [{ title: "Play Now", hint: "action" }] });
  const path = [["What's New", 2], ["New Albums", 0], ["Third", 2]];
  const before = loadsAsked.length;
  const page = await s.level({ service: "tidal", path: JSON.stringify(path) });
  assert.equal(page.count, 601);
  assert.equal(page.page.shown, 500);
  assert.equal(page.page.tracks.length, 499);
  assert.deepEqual(page.page.tracks.slice(-1)[0], { title: "499. Track", subtitle: "Portishead", pos: 499 });
  const reads = loadsAsked.slice(before).filter(([off, n]) => n > 1);
  assert.ok(!reads.some(([off, n]) => off === 0 && n > 100), "the page's head read twice: " + JSON.stringify(reads));
});

test("a step found by its title when its position moved; one gone, said so", async () => {
  const { s } = rig();
  const moved = await s.level({ service: "tidal", path: JSON.stringify([["What's New", 0], ["New Albums", 7]]) });
  assert.equal(moved.items.length, 3);
  await assert.rejects(s.level({ service: "tidal", path: JSON.stringify([["Gone", 2]]) }), (e) => e.status === 404 && /isn't there any more/.test(e.message));
});

test("a track that moved is not played in its place", async () => {
  const { f, s } = rig();
  await assert.rejects(s.playTrack({ service: "tidal", path: SAW, pos: 1, title: "2. Something else", kind: "play_now", zone_or_output_id: "z1" }),
    (e) => e.status === 409);
  // Nor the page's own menu, taken for a track.
  await assert.rejects(s.playTrack({ service: "tidal", path: SAW, pos: 0, title: "Play Album", kind: "play_now", zone_or_output_id: "z1" }),
    (e) => e.status === 409);
  assert.deepEqual(f.done, []);
});

test("Roon's search, in the zone chosen or the first there is, opened as a service's levels are", async () => {
  const { s, zonesAsked } = rig();
  const found = await s.level({ service: "search", q: "homogenic", path: JSON.stringify([["Albums", 0]]) });
  assert.deepEqual(found.items.map((i) => i.title), ["Homogenic"]);
  assert.ok(zonesAsked.includes("z-default"), "searched with no zone");
  const page = await s.level({ service: "search", q: "homogenic", path: JSON.stringify([["Albums", 0], ["Homogenic", 0]]) });
  assert.equal(page.page.kind, "album");
  // Read in the zone chosen, as a play from it walks it (the review): the tree shown is the tree walked.
  const inZone = rig();
  await inZone.s.level({ service: "search", q: "homogenic", path: "[]", zone_or_output_id: "z9" });
  assert.deepEqual(inZone.zonesAsked, ["z9"]);
});

test("an album that opens a level holding only itself is entered at once, and its page answered, with the step taken said (the owner, v1.9.39)", async () => {
  const { f, s, tree } = rig();
  tree.items[2].items[0].items[0].title = "The Number of the Beast";   // the one album inside, by the same name
  const page = await s.level({ service: "search", q: "beast", path: JSON.stringify([["Albums", 0], ["The Number of the Beast", 0]]) });
  assert.ok(page.page, "the level of one album was shown, to be opened a second time");
  assert.equal(page.page.kind, "album");
  assert.deepEqual(page.entered, [["The Number of the Beast", 0]]);
  // Played by the path the page now has: the step taken included.
  const path = [["Albums", 0], ["The Number of the Beast", 0], ...page.entered];
  assert.deepEqual(await s.play({ service: "search", q: "beast", path, kind: "play_now", zone_or_output_id: "z1" }), { invoked: "Play Now" });
  assert.deepEqual(f.done, ["Play Now @z1"]);
  // A level of one item named otherwise is a level, as Roon gives it.
  const one = await s.level({ service: "qobuz", path: JSON.stringify([["New Releases", 0]]) });
  assert.equal(one.page, null);
  assert.deepEqual(one.items.map((i) => i.title), ["The Number of the Beast"]);
  assert.equal(one.entered, undefined);
});

test("which services your server offers: TIDAL and Qobuz as its browse root lists them, whatever Rouen's own sign-in", async () => {
  const both = rig();
  assert.deepEqual(await both.s.services(), { services: ["tidal", "qobuz"] });
  // A server with TIDAL alone: Qobuz not offered.
  const one = rig();
  one.tree.items.splice(one.tree.items.findIndex((i) => i.title === "Qobuz"), 1);
  assert.deepEqual(await one.s.services(), { services: ["tidal"] });
  assert.deepEqual(one.f.done, [], "asking carried something out");
  await assert.rejects(rig({ paired: false }).s.services(), (e) => e.status === 503);
});

test("what a request may name: a service or a search, and a short path of titles with positions", () => {
  assert.ok(parseWhere({ service: "qobuz", path: "[]" }));
  assert.equal(parseWhere({ service: "spotify", path: "[]" }), null);
  assert.equal(parseWhere({ service: "search", path: "[]" }), null);
  assert.equal(parseWhere({ service: "tidal", path: "not json" }), null);
  assert.equal(parseWhere({ service: "tidal", path: JSON.stringify([["x", "0"]]) }), null);
  assert.equal(parseWhere({ service: "tidal", path: JSON.stringify(Array.from({ length: 11 }, () => ["x", 0])) }), null);
});

test("the routes: a malformed request is 400, unpaired 503, and a play needs a zone", async () => {
  const routes = {};
  const app = { get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  mountStreaming(app, rig({ paired: false }).s);
  const call = async (k, req) => {
    const res = { code: 200, body: null, set() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await routes[k](req, res);
    return res;
  };
  assert.equal((await call("GET /api/streaming/level", { query: { service: "nope" } })).code, 400);
  assert.equal((await call("GET /api/streaming/level", { query: { service: "tidal", path: "[]" } })).code, 503);
  assert.equal((await call("POST /api/streaming/play", { body: { service: "tidal", path: SAW, kind: "play_now" } })).code, 400);
  assert.equal((await call("POST /api/streaming/play", { body: { service: "tidal", path: SAW, kind: "explode", zone_or_output_id: "z" } })).code, 400);
});

test("2.0.10-t13 (§19.12): a service's own level from the server first; what it doesn't send, and a search, the official browse's", async () => {
  const asked = [], lines = [];
  let answer = { title: "TIDAL", count: 5, offset: 0, items: [], page: null };
  const native = { level: async (service, path, offset, count) => { asked.push([service, path, offset, count]);
    if (answer instanceof Error) throw answer; return answer; } };
  const { s, loadsAsked } = rig({ native: () => native, log: (l) => lines.push(l), paired: false });
  assert.equal(await s.level({ service: "tidal", path: "[]", offset: "2", count: "500" }), answer, "the server's, even unpaired");
  assert.deepEqual(asked, [["tidal", [], 2, 100]], "the service by its key, the path, the offset and the count as the route reads them");
  assert.equal(loadsAsked.length, 0, "the official browse not asked");
  const paired = rig({ native: () => native, log: (l) => lines.push(l) });
  for (const [a, logged] of [[{ notSent: "Your server refused the list (\"NotFound\")." }, true], [{ notSent: "Native mode is off." }, false],
    [{ notSent: "An item of a list: the official way opens it." }, false], [{ notSent: "Rouen isn't connected to your server." }, false],
    [{ notSent: "Native mode is checking your server after an update." }, false], [new Error("boom"), true]]) {
    answer = a;
    lines.length = 0;
    const r = await paired.s.level({ service: "tidal", path: "[]" });
    assert.equal(r.items[2].title, "What's New", "the official browse's level");
    assert.equal(lines.length, logged ? 1 : 0, JSON.stringify(lines));
  }
  assert.deepEqual(lines, ["[streaming] tidal level from the official browse: boom"]);
  asked.length = 0;
  await paired.s.level({ service: "search", q: "homogenic", path: "[]" });
  assert.deepEqual(asked, [], "a search is never the server's in this step");
  const none = rig({ native: () => null });
  assert.equal((await none.s.level({ service: "tidal", path: "[]" })).items[2].title, "What's New", "no connection: the official browse");
});

test("2.0.10-t14 (§19.13): an album's page from the server says whether the library holds it, as the official one", async () => {
  const page = { kind: "album", menu: "Play Album", self: { title: "Kid A", subtitle: "Radiohead", hint: "list", image_key: null, pos: 1 }, actions: [], tracks: [], shown: 1 };
  const native = { level: async () => ({ title: "Kid A", count: 1, offset: 0, items: [], page: Object.assign({}, page) }) };
  const { s } = rig({ native: () => native, libraryOffset: (t, a) => (t === "Kid A" && a === "Radiohead" ? 41 : null) });
  const r = await s.level({ service: "tidal", path: JSON.stringify([["What's New", 0], ["Albums", 0], ["New", 0], ["Kid A", 1]]) });
  assert.deepEqual([r.page.library_offset, r.page.library_title, r.page.library_subtitle], [41, "Kid A (as Roon has it)", "Radiohead"]);
  native.level = async () => ({ title: "New", count: 0, offset: 0, items: [], page: null });
  assert.equal((await s.level({ service: "tidal", path: "[]" })).page, null, "a level: no page made up");
});

test("2.0.10-t18 (§19.17): a play sent by the server first; not sent, the official browse's; sent and not answered, an error never played again", async () => {
  const asked = [], lines = [];
  let answer = { ok: true, invoked: 'Queue: "Selected Ambient Works 85-92" on "TV"' };
  const native = { level: async () => ({ notSent: "Native mode is off." }),
    play: async (...a) => { asked.push(["play", ...a]); if (answer instanceof Error) throw answer; return answer; },
    playTrack: async (...a) => { asked.push(["track", ...a]); if (answer instanceof Error) throw answer; return answer; } };
  const unpaired = rig({ native: () => native, log: (l) => lines.push(l), paired: false });
  assert.deepEqual(await unpaired.s.play({ service: "tidal", path: SAW, kind: "queue", zone_or_output_id: "z1" }), { invoked: answer.invoked }, "the server's, even unpaired");
  assert.deepEqual(await unpaired.s.playTrack({ service: "qobuz", path: SAW, pos: 1, title: "1. Opening", kind: "play_now", zone_or_output_id: "z1" }),
    { invoked: answer.invoked, track: "1. Opening" });
  assert.deepEqual(asked, [["play", "tidal", SAW, "queue", "z1"], ["track", "qobuz", SAW, 1, "1. Opening", "play_now", "z1"]]);
  assert.deepEqual(unpaired.f.done, [], "the official browse asked as well");
  const { f, s } = rig({ native: () => native, log: (l) => lines.push(l) });
  // The usual reasons are not a line each (the review); a page moved, a failure, are.
  for (const [a, logged] of [[{ notSent: "\"Blue\" has moved on the list." }, 2], [new Error("boom"), 2],
    [{ notSent: "An album's \"radio\" is the official browse's." }, 0], [{ notSent: "That list isn't kept: the official way plays it." }, 0],
    [{ notSent: "Native mode is off." }, 0], [{ notSent: "Rouen can't send plays to your server." }, 0], [{ notSent: "Only TIDAL's and Qobuz's own pages." }, 0],
    [{ notSent: "Not an album's or a playlist's page: the official way plays it." }, 0], [{ notSent: "Rouen isn't connected to your server." }, 0]]) {
    answer = a;
    lines.length = 0;
    assert.deepEqual(await s.play({ service: "tidal", path: SAW, kind: "queue", zone_or_output_id: "z1" }), { invoked: "Queue" });
    assert.deepEqual(await s.playTrack({ service: "tidal", path: SAW, pos: 1, title: "1. Opening", kind: "play_now", zone_or_output_id: "z1" }),
      { invoked: "Play Now", track: "1. Opening" });
    assert.equal(lines.length, logged, JSON.stringify([a, lines]));
    if (logged) assert.match(lines[0], /^\[streaming\] play from the official browse: (".+" has moved|boom)/);
  }
  assert.equal(f.done.length, 18);
  f.done.splice(4);
  answer = { error: "Your server didn't answer the play." };
  await assert.rejects(s.play({ service: "tidal", path: SAW, kind: "queue", zone_or_output_id: "z1" }), (e) => e.status === 502 && /didn't answer/.test(e.message));
  await assert.rejects(s.playTrack({ service: "tidal", path: SAW, pos: 1, title: "1. Opening", kind: "queue", zone_or_output_id: "z1" }), (e) => e.status === 502);
  assert.equal(f.done.length, 4, "a play sent and not answered was played again the official way");
  asked.length = 0;
  answer = { ok: true, invoked: "x" };
  await s.playTrack({ service: "tidal", path: [], pos: 0, title: "Search TIDAL", kind: "play_now", zone_or_output_id: "z1" }).catch(() => null);
  await s.play({ service: "search", q: "homogenic", path: [["Albums", 0], ["Homogenic", 0]], kind: "play_now", zone_or_output_id: "z1" }).catch(() => null);
  await s.playTrack({ service: "search", q: "homogenic", path: [["Albums", 0], ["Homogenic", 0]], pos: 1, title: "Hunter", kind: "play_now", zone_or_output_id: "z1" }).catch(() => null);
  assert.deepEqual(asked, [], "a search, or a track at the root, sent by the server");
  lines.length = 0;
  const levelsOnly = rig({ native: () => ({ level: native.level }), log: (l) => lines.push(l) });
  assert.deepEqual(await levelsOnly.s.play({ service: "tidal", path: SAW, kind: "queue", zone_or_output_id: "z1" }), { invoked: "Queue" });
  assert.deepEqual(lines, [], "no plays to send is not a play refused");
  const none = rig({ native: () => null });
  assert.deepEqual(await none.s.play({ service: "tidal", path: SAW, kind: "queue", zone_or_output_id: "z1" }), { invoked: "Queue" }, "no connection: the official browse");
});

test("2.0.10-t19 (§19.18): Roon's search's own level and lists from the server first, by its terms; what it doesn't send, the official browse's", async () => {
  const asked = [], lines = [];
  let answer = { title: "Search", count: 1, offset: 0, items: [{ title: "Albums", subtitle: "1 Result", hint: "list", image_key: null, pos: 0 }], page: null };
  const native = { level: async () => { throw new Error("a service's level asked for a search"); },
    search: async (...a) => { asked.push(a); if (answer instanceof Error) throw answer; return answer; } };
  const unpaired = rig({ native: () => native, log: (l) => lines.push(l), paired: false });
  assert.equal(await unpaired.s.level({ service: "search", q: " homogenic ", path: JSON.stringify([["Albums", 0]]), offset: "1", count: "500" }), answer, "the server's, even unpaired");
  assert.deepEqual(asked, [["homogenic", [["Albums", 0]], 1, 100]], "the terms as the route reads them, the path, the offset and the count");
  assert.equal(unpaired.loadsAsked.length, 0);
  const { s } = rig({ native: () => native, log: (l) => lines.push(l) });
  for (const [a, logged] of [[{ notSent: "Your server refused the search (\"NotFound\")." }, 1], [new Error("boom"), 1],
    [{ notSent: "An item of a list: the official way opens it." }, 0], [{ notSent: "The search's Composers: the official way shows them." }, 0],
    [{ notSent: "Not one of the search's lists: the official way opens it." }, 0], [{ notSent: "Native mode is off." }, 0]]) {
    answer = a;
    lines.length = 0;
    const r = await s.level({ service: "search", q: "homogenic", path: "[]" });
    assert.equal(r.items[0].title, "Albums", "the official browse's level");
    assert.equal(lines.length, logged, JSON.stringify([a, lines]));
    if (logged) assert.match(lines[0], /^\[streaming\] search level from the official browse: (Your server refused|boom)/);
  }
  const levelsOnly = rig({ native: () => ({ level: native.level }) });
  assert.equal((await levelsOnly.s.level({ service: "search", q: "homogenic", path: "[]" })).items[0].title, "Albums", "no search of its own: the official one");
});

test("2.0.10-t19, the review's: a search's play or open takes the one the server's own search showed there, of two of one title", async () => {
  const track = (by) => ({ title: "Blue Moon", subtitle: `[[1|${by}]]`, hint: "action_list", items: [{ title: "Play Now", hint: "action" }, { title: "Queue", hint: "action" }] });
  const album = (by) => ({ title: "Blue", subtitle: by, hint: "list", items: [{ title: "Play Album", hint: "action_list", items: [{ title: "Play Now", hint: "action" }] }] });
  const f = fakeBrowse({ title: "Explore", items: [] }, { search: () => ({ title: "Search", items: [
    { title: "Albums", subtitle: "2 Results", hint: "list", items: [album("Weezer"), album("Joni Mitchell")] },
    { title: "Tracks", subtitle: "2 Results", hint: "list", items: [track("Chet Baker"), track("Nick Drake")] }] }) });
  const { drillActionMenu, matchAction } = createAlbumOpen({ browse: f.browse, load: f.load, roonBrowseError: (_d, what) => new Error(what + " didn't open") });
  const by = new Map(), opened = [];
  let seen = null;
  const asked = [];
  const s = createStreaming({ browse: (x) => { if (x.item_key) opened.push(by.get(x.item_key)); return f.browse(x); },
    load: async (x) => { const r = await f.load(x); for (const it of r.items) by.set(it.item_key, `${it.title}/${it.subtitle}`); return r; },
    withBrowseSession: f.withBrowseSession, drillActionMenu: (h, k, key) => { opened.push(by.get(key)); return drillActionMenu(h, k, key); }, matchAction,
    libraryRecord: () => null, defaultZone: () => "z", hasCore: () => true,
    native: () => ({ level: async () => ({ notSent: "x" }), search: async () => ({ notSent: "An item of a list: the official way opens it." }),
      seen: (...a) => { asked.push(a); return seen; } }) });
  const play = () => s.playTrack({ service: "search", q: "blue", path: [["Tracks", 1]], pos: 0, title: "Blue Moon", kind: "play_now", zone_or_output_id: "z" });
  const playedBy = () => opened.filter((o) => /^Blue Moon\//.test(o)).pop();
  await play();
  assert.equal(playedBy(), "Blue Moon/[[1|Chet Baker]]", "nothing seen: the one at its place, as before");
  assert.deepEqual(asked.pop(), ["blue", [["Tracks", 1]], 0]);
  seen = ["2 Results", "Nick Drake"];
  await play();
  assert.equal(playedBy(), "Blue Moon/[[1|Nick Drake]]", "the one the server showed there, found further on");
  seen = ["2 Results", "Ella Fitzgerald"];
  await play();
  assert.equal(playedBy(), "Blue Moon/[[1|Chet Baker]]", "none that says it: the one at its place");
  await s.playTrack({ service: "search", q: "blue", path: [["Tracks", 1]], pos: 1, title: "Blue Moon", kind: "play_now", zone_or_output_id: "z" });
  assert.equal(playedBy(), "Blue Moon/[[1|Nick Drake]]", "none that says it: the one at its place, not the first so titled");
  opened.length = 0;
  seen = ["2 Results", "Joni Mitchell", null];
  await s.level({ service: "search", q: "blue", path: JSON.stringify([["Albums", 0], ["Blue", 0]]) });
  assert.deepEqual(opened.slice(0, 2), ["Albums/2 Results", "Blue/Joni Mitchell"], "a level opened from a list: the one shown");
  assert.deepEqual(asked.pop(), ["blue", [["Albums", 0], ["Blue", 0]], -1]);
  opened.length = 0;
  await s.play({ service: "search", q: "blue", path: [["Albums", 0], ["Blue", 0]], kind: "play_now", zone_or_output_id: "z" });
  assert.equal(opened[1], "Blue/Joni Mitchell", "and its play");
  seen = ["2 Results", "Ella Fitzgerald", null];
  opened.length = 0;
  await s.level({ service: "search", q: "blue", path: JSON.stringify([["Albums", 0], ["Blue", 1]]) });
  assert.equal(opened[1], "Blue/Joni Mitchell", "none that says it: the one at its place, not the first so titled");
  seen = null;
  opened.length = 0;
  await s.level({ service: "search", q: "blue", path: JSON.stringify([["Albums", 0], ["Blue", 0]]) });
  assert.deepEqual(opened.slice(0, 2), ["Albums/2 Results", "Blue/Weezer"], "nothing seen: the one at its place, as before");
});

test("2.0.10-t20 (§19.19): a search's plays sent by the server first; not sent, the official browse's; no search plays, the official's unlogged", async () => {
  const asked = [], lines = [];
  let answer = { ok: true, invoked: "Queue" };
  const native = { level: async () => ({ notSent: "x" }), play: async () => { throw new Error("a service's play asked for a search"); },
    searchPlay: async (...a) => { asked.push(["play", ...a]); return answer; },
    searchPlayTrack: async (...a) => { asked.push(["track", ...a]); return answer; } };
  const { s, f } = rig({ native: () => native, log: (l) => lines.push(l), paired: false });
  assert.deepEqual(await s.play({ service: "search", q: "homogenic", path: [["Albums", 0], ["Homogenic", 0], ["Homogenic", 0]], kind: "queue", zone_or_output_id: "z1" }),
    { invoked: "Queue" }, "the server's, even unpaired");
  assert.deepEqual(asked.pop(), ["play", "homogenic", [["Albums", 0], ["Homogenic", 0], ["Homogenic", 0]], "queue", "z1"]);
  assert.deepEqual(await s.playTrack({ service: "search", q: "homogenic", path: [["Tracks", 1]], pos: 0, title: "Jóga", kind: "play_now", zone_or_output_id: "z1" }),
    { invoked: "Queue", track: "Jóga" });
  assert.deepEqual(asked.pop(), ["track", "homogenic", [["Tracks", 1]], 0, "Jóga", "play_now", "z1"]);
  const paired = rig({ native: () => native, log: (l) => lines.push(l) });
  for (const [a, logged] of [[{ notSent: "That search isn't kept: the official way plays it." }, 0], [{ notSent: "The search's top hit, not an album: the official way opens it." }, 0],
    [{ notSent: "The search's Albums have moved." }, 1]]) {
    answer = a;
    lines.length = 0;
    await paired.s.play({ service: "search", q: "homogenic", path: [["Albums", 0], ["Homogenic", 0]], kind: "play_now", zone_or_output_id: "z1" });
    assert.deepEqual(paired.f.done.slice(-1), ["Play Now @z1"], "the official browse's");
    assert.equal(lines.length, logged, JSON.stringify([a, lines]));
  }
  answer = { error: "Your server didn't answer the play." };
  await assert.rejects(paired.s.play({ service: "search", q: "homogenic", path: [["Albums", 0], ["Homogenic", 0]], kind: "play_now", zone_or_output_id: "z1" }), (e) => e.status === 502);
  lines.length = 0;
  const none = rig({ native: () => ({ level: native.level, play: native.play }), log: (l) => lines.push(l) });
  await none.s.play({ service: "search", q: "homogenic", path: [["Albums", 0], ["Homogenic", 0]], kind: "play_now", zone_or_output_id: "z1" });
  assert.deepEqual(none.f.done, ["Play Now @z1"]);
  assert.equal(lines.length, 0);
  assert.equal(f.done.length, 0);
});
