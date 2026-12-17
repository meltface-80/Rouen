"use strict";
// ---------------------------------------------------------------------------
// v1.9.70-t14 (lib/roon-direct/track-times.js, lib/routes/album-track-times.js; dev/design/native-remote.md §16.6):
// an album's track lengths from Library::GetAlbumTrackLites, the read the owner's server answered on 2026-10-28 — a
// LengthPrefixed list of TrackLites by reference, pushed with the answer, each with its Title, LengthSeconds,
// TrackNumber and MediaNumber. The graph is objects.js's own; the answer is built here in that form (and the bare one),
// not evidence of the server's: the owner's run of the reads probe is.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph, P, field, isRef } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { SIG, ALLOWED } = require("../../lib/roon-direct/methods");
const { createRoonTrackTimes } = require("../../lib/roon-direct/track-times");
const { listOf } = require("../../lib/roon-direct/answer-list");
const { mountTrackTimes } = require("../../lib/routes/album-track-times");

const A = "Sooloos.Broker.Api.";
const TYPES = {
  10: ["TrackLite", [[`string ${A}TrackLite::Title`, P.String], [`int ${A}TrackLite::LengthSeconds`, P.Int],
    [`int ${A}TrackLite::TrackNumber`, P.Int], [`int ${A}TrackLite::MediaNumber`, P.Int],
    [`${A}AlbumLite ${A}TrackLite::Album`, P.Object], [`${A}Image ${A}TrackLite::Image`, P.Object]]],
  11: ["Image", [[`string ${A}Image::Key`, P.String]]],
};
const frame = (oid, tid, fields) => {
  const w = new BinaryWriter().long(oid).flexInt(tid);
  for (const [i, write] of fields) { w.flexInt(i); write(w); }
  return { cmd: 3, isResponse: false, body: w.flexInt(0).toBuffer() };
};
const ref = (oid) => new BinaryWriter().long(oid).toBuffer();

// Morph the Cat, as the owner's server sent it — but a two-disc set, sent out of order, to prove the order is put back.
const TRACKS = [[701n, "H Gang", 315, 2, 1], [702n, "Morph the Cat", 409, 1, 1], [703n, "What I Do", 361, 1, 2], [704n, "Morph the Cat (Reprise)", 171, 9, 2]];

function rig(o = {}) {
  const graph = new ObjectGraph();
  for (const [id, [name, members]] of Object.entries(TYPES)) {
    graph.types.set(Number(id), { id: Number(id), name: A + name, members: members.map(([n, p]) => ({ name: n, propType: p })) });
  }
  const push = (...a) => graph.ingest(frame(...a));
  const calls = [], logged = [];
  const answer = o.answer || (() => {
    for (const [oid, title, secs, num, disc] of o.tracks || TRACKS) {
      const fields = [[1, (w) => w.string(title)], [3, (w) => w.integer(num)], [4, (w) => w.integer(disc)]];
      if (secs !== null) fields.splice(1, 0, [2, (w) => w.integer(secs)]);
      push(oid, 10, fields);
    }
    const named = (o.tracks || TRACKS).map(([oid]) => oid).concat(o.extraRefs || []);
    const inner = new BinaryWriter().flexInt(named.length);
    for (const oid of named) inner.long(oid);
    const body = inner.toBuffer();
    return o.bare ? body : new BinaryWriter().integer(body.length).bytes(body).toBuffer();
  });
  if (o.before) o.before(push);
  let uncertain = o.uncertain || "";
  const s = { graph, root: { library: { oid: 3n } },
    g: {
      uncertain: () => uncertain,
      call: async (oid, sig, args) => {
        calls.push({ oid: String(oid), sig, args });
        if (o.refuse) return { success: false, status: "InvalidArguments" };
        if (o.unanswered) throw new Error("the Core did not answer call 9 within 10000 ms");
        // A copy hidden as a duplicate (o.hiddenCopy): Roon's plain read leaves its tracks out, all of them hidden.
        if (o.hiddenCopy && sig === SIG.albumTrackLites) return { success: true, status: "Success", payload: Buffer.from([0]) };
        if (o.refuseHidden && sig === SIG.albumTrackLitesIncludingHidden) return { success: false, status: "MethodNotFound" };
        return { success: true, status: "Success", payload: answer() };
      } } };
  const known = new Map([["morph the cat||donald fagen", { oid: "406162", title: "Morph the Cat", artist: "Donald Fagen" }]]);
  const times = createRoonTrackTimes({ link: o.noLink ? null : { session: () => (o.noSession ? null : s) }, inTurn: (fn) => fn(),
    off: () => o.off || null, on: () => !!o.on, known: () => (o.notRead ? null : known), keyOf: (t, a) => `${t}||${a}`.toLowerCase(), waitMs: 50, log: (l) => logged.push(l) });
  return { times, calls, graph, logged };
}

test("THE one: every track's length, in disc and track order, from the one read the owner's server answered", async () => {
  const { times, calls } = rig();
  const got = await times.album("Morph the Cat", "Donald Fagen");
  assert.equal(got.read, true, JSON.stringify(got));
  assert.deepEqual(got.tracks, [
    { disc: 1, number: 1, title: "Morph the Cat", seconds: 409 }, { disc: 1, number: 2, title: "H Gang", seconds: 315 },
    { disc: 2, number: 1, title: "What I Do", seconds: 361 }, { disc: 2, number: 9, title: "Morph the Cat (Reprise)", seconds: 171 }]);
  // One call, to the library, with the album by its object id; on the allowlist. Hidden tracks included since 2.0.10-t6
  // (native-remote.md §19.6), as the page shows them.
  assert.deepEqual(calls.map((c) => [c.oid, c.sig]), [["3", SIG.albumTrackLitesIncludingHidden]]);
  assert.deepEqual(calls[0].args, ref(406162n));
  assert.ok(ALLOWED.has(SIG.albumTrackLites));
});

test("the bare list form is read too; a track sent without a length is left out", async () => {
  const { times } = rig({ bare: true, tracks: [[801n, "One", 100, 1, 1], [802n, "Two", null, 2, 1]] });
  const got = await times.album("Morph the Cat", "Donald Fagen");
  assert.deepEqual(got, { read: true, tracks: [{ disc: 1, number: 1, title: "One", seconds: 100 }] });
});

test("nothing asked, and why said, when it can't be: off, not connected, not read yet, being checked, not there, refused, unreadable", async () => {
  const cases = [
    [{ off: "Native mode is off." }, { read: false, why: "Native mode is off." }, 0],
    [{ noSession: true }, { wait: true }, 0], [{ notRead: true }, { wait: true }, 0], [{ uncertain: "a call unanswered" }, { wait: true }, 0],
    [{ off: "Native mode is checking your server after an update.", on: true }, { wait: true }, 0],
    [{ refuse: true }, { read: false }, 2],   // the IncludingHidden read refused, then the plain one
    [{ answer: () => Buffer.from([0xff]) }, { read: false }, 1],
    [{ answer: () => Buffer.from([0]) }, { read: false }, 1],
    // a TrackLite named but never pushed: not a list cut short, but asked again
    [{ extraRefs: [999n] }, { wait: true }, 1],
  ];
  for (const [o, want, n] of cases) {
    const { times, calls } = rig(o);
    const got = await times.album("Morph the Cat", "Donald Fagen");
    const said = JSON.stringify([o, got], (k, v) => (typeof v === "bigint" ? String(v) : v));
    for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k], v, said);
    assert.equal(got.read, false);
    assert.equal(typeof got.why, "string");
    assert.equal(calls.length, n, said);
  }
  const { times, calls } = rig();
  const none = await times.album("Gaucho", "Steely Dan");
  assert.equal(none.read, false);
  assert.equal(calls.length, 0, "an album the server doesn't hold: nothing asked");
});

/** The route, driven without Express: the handler it registers, and a response that records. */
function route(album, o) {
  let handler = null;
  mountTrackTimes({ get: (path, fn) => { assert.equal(path, "/api/album/track-times"); handler = fn; } }, { album }, o);
  return async (query) => {
    const res = { code: 200, body: null, set() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ query }, res);
    return res;
  };
}

test("the route: ok kept for a while (no second ask), pending and none said, a title required", async () => {
  let asks = 0, t = 0;
  const ask = route(async () => { asks++; return { read: true, tracks: [{ disc: 1, number: 1, title: "A", seconds: 60 }] }; }, { now: () => t });
  const first = await ask({ title: "Morph the Cat", artist: "Donald Fagen" });
  assert.deepEqual(first.body, { tracks: [{ disc: 1, number: 1, title: "A", seconds: 60 }], status: "ok" });
  await ask({ title: "morph the cat", artist: "donald fagen" });
  assert.equal(asks, 1, "asked again within the while");
  t = 31 * 60 * 1000;
  await ask({ title: "Morph the Cat", artist: "Donald Fagen" });
  assert.equal(asks, 2, "not asked again after the while");
  assert.equal((await ask({})).code, 400);

  const pending = route(async () => ({ read: false, wait: true, why: "connecting" }));
  assert.deepEqual((await pending({ title: "X" })).body, { tracks: [], status: "pending", why: "connecting" });
  const none = route(async () => ({ read: false, why: "Native mode is off." }));
  assert.deepEqual((await none({ title: "X" })).body, { tracks: [], status: "none", why: "Native mode is off." });
});

test("2.0.4-t9, THE bug (the owner, 2026-11-10: \"sent 0 of the 6 tracks it matched\"): the TrackLites read are kept", async () => {
  // The server sends a track once a connection. An add to a playlist (or a track's heart) made after the album's page
  // read its lengths gets rows naming these TrackLites, and needs each one's Title and its Album (album-tracks.js):
  // let go here, they could never be read again on the connection. What a TrackLite names that this read pushed first
  // (here its image, 900) is still let go; what the graph held before stays.
  const answer = (push) => () => {
    push(900n, 11, [[1, (w) => w.string("img")]]);
    for (const [oid, title, secs, num, disc] of TRACKS) {
      push(oid, 10, [[1, (w) => w.string(title)], [2, (w) => w.integer(secs)], [3, (w) => w.integer(num)], [4, (w) => w.integer(disc)],
        [5, (w) => w.long(406162n)], [6, (w) => w.long(900n)]]);
    }
    const inner = new BinaryWriter().flexInt(TRACKS.length);
    for (const [oid] of TRACKS) inner.long(oid);
    const body = inner.toBuffer();
    return new BinaryWriter().integer(body.length).bytes(body).toBuffer();
  };
  /** @type {any} */
  let pushOut = null;
  const r = rig({ before: (push) => { pushOut = push; push(702n, 10, [[1, (w) => w.string("Morph the Cat")], [2, (w) => w.integer(409)], [3, (w) => w.integer(1)], [4, (w) => w.integer(1)]]); },
    answer: () => answer(pushOut)() });
  const got = await r.times.album("Morph the Cat", "Donald Fagen");
  assert.equal(got.read, true);
  assert.equal(got.tracks.length, 4);
  for (const oid of [701n, 702n, 703n, 704n]) {
    const o = r.graph.get(oid);
    assert.ok(o && typeof field(o, "Title") === "string", `TrackLite ${oid} kept, with its Title`);
  }
  for (const oid of [701n, 703n, 704n]) assert.ok(isRef(field(r.graph.get(oid), "Album")), `TrackLite ${oid} kept with its Album`);
  assert.equal(r.graph.get(900n), undefined, "what a TrackLite names, first pushed by this read: let go");
});

test("the shared list reader gives its form, and a null answer is an empty bare list", () => {
  const graph = new ObjectGraph();
  assert.deepEqual(listOf(graph, Buffer.from([0])), { form: "bare list", items: [] });
  assert.equal(listOf(graph, Buffer.from([0xff])), null);
});

test("v1.9.71-t1: the album index follows what the connection was sent as it grows (a failed read adds to the same map)", () => {
  const { albumIndex } = require("../../lib/roon-direct/albums");
  const keyOf = (t, a) => `${t}||${a}`.toLowerCase();
  const known = new Map([["1", { oid: "1", title: "Morph the Cat", artist: "Donald Fagen" }]]);
  assert.ok(albumIndex(known, keyOf).get("morph the cat||donald fagen"));
  known.set("2", { oid: "2", title: "Kamakiriad", artist: "Donald Fagen" });
  assert.equal((albumIndex(known, keyOf).get("kamakiriad||donald fagen") || {}).oid, "2", "an album added after the index was built");
  // sent again, renamed: a fresh copy under the same id, the size the same
  known.set("1", { oid: "1", title: "Morph the Cat (Deluxe)", artist: "Donald Fagen" });
  assert.equal((albumIndex(known, keyOf).get("morph the cat (deluxe)||donald fagen") || {}).oid, "1", "an album sent again under a new title");
});

test("2.0.3-t21, THE bug (the owner's screenshot, 2026-11-10 11:16): a copy hidden as a duplicate gives its tracks", async () => {
  // The 1973 copy of The Dark Side of the Moon, a duplicate of the 50th Anniversary: its sheet said "Your server gave no
  // tracks for this album." GetAlbumTrackLites leaves hidden tracks out, and a duplicate's are all hidden; the tracks are
  // read with GetAlbumTrackLitesIncludingHidden, the same argument (the album by its object id). A version's page reads
  // its Album since 2.1.2-t11 (version-page.js); since 2.0.10-t6 (native-remote.md §19.6) an album's page's lengths are
  // read this way, its page showing hidden tracks.
  const { times, calls } = rig({ hiddenCopy: true });
  const got = await times.album("Morph the Cat", "Donald Fagen");
  assert.equal(got.read, true, JSON.stringify(got));
  assert.equal(got.tracks.length, 4);
  assert.deepEqual(calls.map((c) => [c.oid, c.sig]), [["3", SIG.albumTrackLitesIncludingHidden]]);
  assert.deepEqual(calls[0].args, ref(406162n));
  assert.ok(ALLOWED.has(SIG.albumTrackLitesIncludingHidden));
  const old = rig({ refuseHidden: true });
  assert.equal((await old.times.album("Morph the Cat", "Donald Fagen")).read, true, "a server refusing it: the plain read");
  assert.deepEqual(old.calls.map((c) => c.sig), [SIG.albumTrackLitesIncludingHidden, SIG.albumTrackLites]);
  assert.match(old.logged.join("\n"), /^an album's tracks: GetAlbumTrackLitesIncludingHidden refused/m, "the log names an album's page, not a version");
});

test("2.0.3-t21, the review: a server that refuses the IncludingHidden read is asked the plain one, and the log says so", async () => {
  const { times, calls, logged } = rig({ refuseHidden: true });
  const got = await times.album("Morph the Cat", "Donald Fagen");
  assert.equal(got.read, true, JSON.stringify(got));
  assert.equal(got.tracks.length, 4, "a visible album's tracks, as t16 read them");
  assert.deepEqual(calls.map((c) => c.sig), [SIG.albumTrackLitesIncludingHidden, SIG.albumTrackLites]);
  assert.deepEqual(calls.map((c) => c.args), [ref(406162n), ref(406162n)]);
  assert.match(logged.join("\n"), /GetAlbumTrackLitesIncludingHidden refused \("MethodNotFound"\); asking the plain read/);
  // Both refused: the second's refusal said, nothing more asked.
  const both = rig({ refuse: true });
  const none = await both.times.album("Morph the Cat", "Donald Fagen");
  assert.equal(none.read, false);
  assert.equal(both.calls.length, 2);
});

test("2.1.2-t11 (#133, the owner's log of 2026-12-16 22:22): a read the server doesn't answer in time is 'not yet', never thrown", async () => {
  // The call's time limit throws (remoting.js request): an album's lengths not yet, and the page asks again.
  const { times } = rig({ unanswered: true });
  const got = await times.album("Morph the Cat", "Donald Fagen");
  assert.deepEqual([got.read, got.wait], [false, true]);
  assert.match(got.why, /didn't answer in time/);
});
