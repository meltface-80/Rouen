"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t5: a library album's page from the server's own album (lib/roon-direct/album-page.js,
// dev/design/native-remote.md §19.5), by the official browse's own rules on the server (Universe.cs LoadAlbum and
// MakeTrackItem): Library::GetAlbum, its shown tracks in order (hidden ones left out), each one's line from its credits
// of the four types (merge keys deduplicating, Various Artists and Unknown Composer left out, none: "Various Artists"),
// its discs. Anything short of a whole page says why.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { SIG } = require("../../lib/roon-direct/methods");
const { createAlbumPage, KEEP } = require("../../lib/roon-direct/album-page");

const A = "Sooloos.Broker.Api.";
const k = (type, m) => `x ${A}${type}::${m}`;
const put = (graph, oid, type, fields) => { graph.objects.set(String(oid), { oid: BigInt(oid), typeName: A + type, loaded: true, fields }); };
const ref = (oid) => ({ $ref: oid });

/** A performer (3000 + n). */
function performer(g, n, name, o = {}) {
  put(g, 3000 + n, "PerformerLite", { [k("PerformerLite", "Name")]: name, [k("PerformerLite", "IsVariousArtists")]: !!o.various,
    [k("PerformerLite", "IsUnknownComposer")]: !!o.unknown });
}
/** A track (1000 + n) with its credits ([type, performer n]) as a DataList (1100 + n). */
function track(g, n, title, credits, o = {}) {
  put(g, 1100 + n, "DataList", { $items: credits.map(([type, p]) => ({ [k("Credit", "Type")]: type, [k("Credit", "Role")]: "", [k("Credit", "Performer")]: ref(3000 + p) })) });
  put(g, 1000 + n, "Track", { [k("Track", "Title")]: title, [k("Track", "MediaNumber")]: o.disc || 1, [k("Track", "TrackNumber")]: n,
    [k("Track", "IsHidden")]: !!o.hidden, [k("Track", "Credits")]: ref(1100 + n) });
}

/** The server's Album 900: Animals, as a two-disc set, its tracks' credits as the browse finds them. */
function animals(g, o = {}) {
  performer(g, 1, "Pink Floyd"); performer(g, 2, "Roger Waters"); performer(g, 3, "Röger Waters!");
  performer(g, 4, "David Gilmour"); performer(g, 5, "VA", { various: true }); performer(g, 6, "[unknown]", { unknown: true });
  performer(g, 7, "Nick Mason");
  track(g, 1, "Pigs on the Wing 1", [[3, 1], [1, 2], [1, 3], [4, 7], [6, 4]]);   // a Performer (4) and Production (6) are not named
  track(g, 2, "Dogs", [[1, 2], [1, 4], [3, 1]], { hidden: !!o.hidden });
  track(g, 3, "Pigs", [[5, 5], [1, 6]], { disc: 2 });                       // nobody to name
  put(g, 901, "DataList", { $items: [ref(1001), ref(1002), ref(1003)] });
  put(g, 902, "DataList", { $items: [{ [k("Disc", "MediaNumber")]: 2, [k("Disc", "Title")]: " Live " }] });
  put(g, 900, "Album", { [k("Album", "Tracks")]: ref(901), [k("Album", "Discs")]: ref(902), [k("Album", "IsLoading")]: true });
}

function rig(o = {}) {
  const graph = new ObjectGraph();
  if (!o.late) animals(graph, o);
  const albums = [{ oid: "227007", title: "Animals" }];
  for (let i = 1; i <= (o.more || 0); i++) albums.push({ oid: String(300000 + i), title: "Album " + i });
  const calls = [], lines = [];
  const s = { graph, root: { library: { oid: 3n } },
    g: { uncertain: () => o.uncertain || "",
      call: async (oid, sig, args) => {
        calls.push({ oid: String(oid), sig, args });
        if (o.refused) return { success: false, status: "NotFound" };
        if (o.threw) throw new Error("the Core did not answer call 5 within 15000 ms");
        if (o.late && !o.never) setTimeout(() => animals(graph, o), 30);
        return { success: true, status: "Success", payload: new BinaryWriter().long(900n).toBuffer() };
      } } };
  if (o.full) graph.maxObjects = graph.objects.size + 1;
  let turns = o.held || Promise.resolve();
  const inTurn = (fn) => { const t = turns.then(fn); turns = t.catch(() => {}); return t; };
  const page = createAlbumPage({ link: { session: () => (o.noSession ? null : s) }, inTurn, off: () => o.off || null, on: () => !!o.on,
    inForce: () => albums, log: (l) => lines.push(l), waitMs: o.waitMs, answerMs: o.answerMs ?? 200 });
  /** Every turn from now held (a library read that doesn't end). */
  const hold = () => { turns = new Promise(() => {}); };
  return { page, calls, albums, lines, graph, s, hold };
}

test("the page: GetAlbum for the album by its object, its shown tracks in order, each line as the official browse writes it", async () => {
  const { page, calls, albums, lines, s } = rig();
  const r = await page.read(albums[0]);
  assert.ok("page" in r, "why" in r ? r.why : "");
  assert.deepEqual(calls.map((c) => [c.oid, c.sig, c.args.toString("hex")]), [["3", SIG.getAlbum, new BinaryWriter().long(227007n).toBuffer().toString("hex")]]);
  assert.deepEqual(r.page.tracks.map((t) => [t.oid, t.title, t.subtitle, t.disc]), [
    ["1001", "Pigs on the Wing 1", "Pink Floyd, Roger Waters", 1],
    ["1002", "Dogs", "Roger Waters, David Gilmour, Pink Floyd", 1],
    ["1003", "Pigs", "Various Artists", 2],
  ], "credits' order; \"Röger Waters!\" is Roger Waters by Roon's merge key; a Performer or Production credit is not named");
  assert.ok(r.page.tracks.every((t) => t.session === s), "each track names the connection its id is good on");
  assert.deepEqual(r.page.discs, ["Disc 1", "Disc 2: Live"]);
  assert.deepEqual(r.page.box, [{ n: 1, title: null }, { n: 2, title: "Live" }], "two discs, one named: a box set (box-sets.md §2)");
  assert.deepEqual(lines, ['[album page] "Animals": 3 tracks from your server']);
});

test("hidden tracks are shown, as Roon's \"Show hidden\" shows them (§19.6); one disc gives no discs; a page kept is asked for once a connection", async () => {
  const { page, calls, albums } = rig({ hidden: true });
  const r = await page.read(albums[0]);
  assert.deepEqual(r.page.tracks.map((t) => t.title), ["Pigs on the Wing 1", "Dogs", "Pigs"], "Dogs hidden, and shown");
  await page.read(albums[0]);
  assert.equal(calls.length, 1, "kept");
  const one = rig();
  one.graph.get(1003n).fields[k("Track", "MediaNumber")] = 1;
  const r1 = await one.page.read(one.albums[0]);
  assert.equal(r1.page.discs, null);
  assert.equal(r1.page.box, null, "one disc: no box set");
  assert.ok(r1.page.tracks.every((t) => !("disc" in t)), "an ordinary album's tracks carry no disc");
  assert.equal(KEEP, 50);
});

test("a box set (box-sets.md §2): two discs or more, named or not; discs by Roon's own numbers", async () => {
  const plain = rig();
  plain.graph.get(902n).fields.$items = [{ [k("Disc", "MediaNumber")]: 2, [k("Disc", "Title")]: "  " }];
  const p = await plain.page.read(plain.albums[0]);
  assert.deepEqual(p.page.discs, ["Disc 1", "Disc 2"]);
  assert.deepEqual(p.page.box, [{ n: 1, title: null }, { n: 2, title: null }], "no disc named: a set of discs all the same (the owner, 2.1.3-t1)");
  assert.deepEqual(p.page.tracks.map((t) => t.disc), [1, 1, 2]);
  const none = rig();
  none.graph.get(902n).fields.$items = [];
  assert.deepEqual((await none.page.read(none.albums[0])).page.box, [{ n: 1, title: null }, { n: 2, title: null }], "the server's Discs naming none");
  const odd = rig();
  odd.graph.get(1003n).fields[k("Track", "MediaNumber")] = 5;
  odd.graph.get(902n).fields.$items = [{ [k("Disc", "MediaNumber")]: 5, [k("Disc", "Title")]: "Get Your Wings" }];
  const o = await odd.page.read(odd.albums[0]);
  assert.deepEqual(o.page.box, [{ n: 1, title: null }, { n: 5, title: "Get Your Wings" }], "each disc by its MediaNumber");
  assert.deepEqual(o.page.tracks.map((t) => t.disc), [1, 1, 2], "a track's disc indexes discs and box, from 1");
});

test("what comes late is waited for; what never comes, or can't be asked, says why", async () => {
  const late = rig({ late: true });
  assert.ok("page" in await late.page.read(late.albums[0]), "the Album and its tracks pushed after the answer");
  const never = rig({ late: true, never: true, answerMs: 10 });
  assert.deepEqual(await never.page.read(never.albums[0]), { why: "Your server's album hadn't arrived.", wait: true });
  const noArtist = rig();
  noArtist.graph.objects.delete("3004");
  const r = await noArtist.page.read(noArtist.albums[0]);
  assert.deepEqual(r, { why: "Your server's album came without all its tracks and their artists.", wait: true });
  const nameless = rig();
  delete nameless.graph.get(3002n).fields[k("PerformerLite", "Name")];
  assert.ok("why" in await nameless.page.read(nameless.albums[0]), "an artist pushed without its name is not left out");
  const noList = rig();
  noList.graph.objects.delete("901");
  assert.ok("why" in await noList.page.read(noList.albums[0]), "a track list not come is not an album without tracks");
  const noTrack = rig();
  noTrack.graph.objects.delete("1002");
  assert.ok("why" in await noTrack.page.read(noTrack.albums[0]), "a track not come is not a shorter album");
  for (const [o, album, why] of [[{ off: "Native mode is off." }, null, /off/], [{ noSession: true }, null, /isn't connected/],
    [{ uncertain: "x" }, null, /being checked/], [{}, { oid: "227007", title: "Animals" }, /isn't in the library/],
    [{ refused: true }, null, /refused the album \("NotFound"\)/]]) {
    const x = rig(o);
    const got = await x.page.read(album || x.albums[0]);
    assert.ok("why" in got && why.test(got.why), JSON.stringify(o) + " → " + JSON.stringify(got));
  }
});

test("a turn held longer than a page waits: not read, and nothing asked when the turn comes", async () => {
  let free = () => {};
  const held = new Promise((r) => { free = r; });
  const { page, calls, albums } = rig({ held, waitMs: 20 });
  const r = await page.read(albums[0]);
  assert.ok("why" in r && /busy/.test(r.why), JSON.stringify(r));
  free();
  await new Promise((res) => { setTimeout(res, 10); });
  assert.equal(calls.length, 0);
});

test("a list not come yet is waited for: a track's credits, the discs; none of the tracks shown, or no list, is not a page", async () => {
  const credits = rig({ answerMs: 10 });
  credits.graph.objects.delete("1102");
  assert.ok("why" in await credits.page.read(credits.albums[0]), "Dogs' credits not come: never \"Various Artists\"");
  const discs = rig({ answerMs: 10 });
  discs.graph.objects.delete("902");
  assert.ok("why" in await discs.page.read(discs.albums[0]), "a set's discs not come");
  const hidden = rig();
  for (const n of [1, 2, 3]) hidden.graph.get(BigInt(1000 + n)).fields[k("Track", "IsHidden")] = true;
  assert.deepEqual((await hidden.page.read(hidden.albums[0])).page.tracks.map((t) => t.title), ["Pigs on the Wing 1", "Dogs", "Pigs"],
    "a copy hidden as a duplicate, every track hidden: its page, not the official way (§19.6)");
  const empty = rig();
  empty.graph.get(901n).fields.$items = [];
  assert.deepEqual(await empty.page.read(empty.albums[0]), { why: "Your server's album shows no tracks." });
  const none = rig({ answerMs: 10 });
  delete none.graph.get(900n).fields[k("Album", "Tracks")];
  assert.ok("why" in await none.page.read(none.albums[0]));
});

test("an album opened before: no turn, no call, its page made afresh from what the server has pushed since", async () => {
  const x = rig({ waitMs: 20 });
  await x.page.read(x.albums[0]);
  x.hold();
  x.graph.get(1002n).fields[k("Track", "Title")] = "Dogs (2018 Remix)";    // the server pushes Dogs retitled
  const again = await x.page.read(x.albums[0]);
  assert.deepEqual(again.page.tracks.map((t) => t.title), ["Pigs on the Wing 1", "Dogs (2018 Remix)", "Pigs"]);
  assert.equal(x.calls.length, 1);
  x.graph.get(901n).fields.$items = [];                                    // the server pushes its tracks gone
  assert.ok("why" in await x.page.read(x.albums[0]), "a page with nothing to show is not given from what is kept");
});

test("the last KEEP albums are kept, the one opened latest last", async () => {
  const x = rig({ more: KEEP });
  for (let i = 0; i < KEEP; i++) await x.page.read(x.albums[i]);
  await x.page.read(x.albums[0]);                                          // opened again: kept longest now
  await x.page.read(x.albums[KEEP]);                                       // one more: the least lately opened goes
  assert.equal(x.calls.length, KEEP + 1);
  await x.page.read(x.albums[0]);
  assert.equal(x.calls.length, KEEP + 1, "the album opened again was kept");
  await x.page.read(x.albums[1]);
  assert.equal(x.calls.length, KEEP + 2, "the least lately opened was let go");
});

// #134 (2.1.2): what passes is said as "not yet" (wait), which /api/album asks the page to ask again on when the
// official way can't give the page either; what lasts is not, and goes the official way's as before (lib/album-page.js).
test("#134: a passing why says wait; a lasting one doesn't", async () => {
  const held = new Promise(() => {});
  const cases = [[{ off: "Your library hasn't been read yet.", on: true }, true], [{ off: "Native mode is off." }, false],
    [{ noSession: true }, true], [{ uncertain: "x" }, true], [{ threw: true }, true], [{ held, waitMs: 20 }, true],
    [{ late: true, never: true, answerMs: 10 }, true], [{ refused: true }, false], [{ full: true }, false]];
  for (const [o, wait] of cases) {
    const x = rig(o);
    const got = await x.page.read(x.albums[0]);
    assert.equal("why" in got && !!got.wait, wait, JSON.stringify(Object.assign({}, o, { held: !!o.held })) + " → " + JSON.stringify(got));
  }
  const x = rig();
  const notIn = await x.page.read({ oid: "227007", title: "Animals" });
  assert.equal(!!notIn.wait, false, "an album not in the library as read");
});
