"use strict";
// ---------------------------------------------------------------------------
// The review probe (lib/roon-direct/review-probe.js, 2.0.9, dev/design/native-remote.md §16.8): where Roon keeps an
// album's review. §16.6 read GetAlbum's Album as it first came (IsLoading true, no review); this one says the Album's
// every declared member, follows its later pushes until it has loaded, and gives its texts in full. The graph is
// objects.js's own; the member names used here ("Review", "Reviews", AlbumReview) are made up for the test, not
// evidence of what the server sends — finding that out is the probe's whole point.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph, P } = require("../../lib/roon-direct/objects");
const { BinaryWriter } = require("../../lib/roon-direct/wire");
const { SIG } = require("../../lib/roon-direct/methods");
const { createReviewProbe } = require("../../lib/roon-direct/review-probe");

const A = "Sooloos.Broker.Api.";
const TYPES = {
  4: ["AlbumLite", [[`string ${A}AlbumLite::Title`, P.String]]],
  5: ["Album", [[`string ${A}Album::Title`, P.String], [`bool ${A}Album::IsLoading`, P.Bool], [`string ${A}Album::Review`, P.String],
    [`${A}AlbumReview ${A}Album::Reviews`, P.Object], [`string ${A}Album::AlbumFormat`, P.String], [`string ${A}Album::Commentary`, P.String]]],
  7: ["Performer", [[`string ${A}Performer::Name`, P.String], [`string ${A}Performer::Biography`, P.String]]],
};
const REVIEW = "Recorded as the band came apart, Rumours turned private heartbreak into the most polished pop of its decade. ".repeat(4);
const frame = (cmd, oid, tid, fields) => {
  const w = new BinaryWriter().long(oid).flexInt(tid);
  for (const [i, write] of fields) { w.flexInt(i); write(w); }
  return { cmd, isResponse: false, body: w.flexInt(0).toBuffer() };
};

/**
 * @param {{ later?: (push: Function, graph: any) => void, never?: boolean, off?: string, known?: Array<any>, refuse?: boolean,
 *   withAnswer?: (push: Function) => void, settleMs?: number, session?: () => any, uncertain?: string, full?: boolean }} [o]
 *   withAnswer: pushed with the answer, before it; session: the link's session, in place of the rig's
 *   later: what the server pushes after its answer (by default the review, IsLoading false, 30 ms on)
 */
function rig(o = {}) {
  const graph = new ObjectGraph();
  for (const [id, [name, members]] of Object.entries(TYPES)) {
    graph.types.set(Number(id), { id: Number(id), name: A + name, members: members.map(([n, p]) => ({ name: n, propType: p })) });
  }
  const push = (oid, tid, fields, cmd = 3) => graph.ingest(frame(cmd, oid, tid, fields));
  const calls = [];
  if (o.full) for (let i = 0; i < graph.maxObjects - 1000; i++) graph.objects.set("x" + i, { loaded: true });
  const s = { graph, root: { library: { oid: 3n } },
    g: {
      uncertain: () => o.uncertain || "",
      call: async (oid, sig, args) => {
        calls.push({ oid: String(oid), sig, args });
        if (o.refuse) return { success: false, status: "InvalidArguments" };
        if (o.withAnswer) o.withAnswer(push);
        // The answer: the Album, still loading, carrying neither review member.
        push(501n, 5, [[1, (w) => w.string("Rumours")], [2, (w) => w.boolean(true)], [5, (w) => w.string("FLAC 44/16")]]);
        setTimeout(() => (o.later || ((p) => p(501n, 5, [[2, (w) => w.boolean(false)], [3, (w) => w.string(REVIEW)]], 5)))(push, graph), 30);
        return { success: true, status: "Success", payload: new BinaryWriter().long(501n).toBuffer() };
      } } };
  const known = new Map((o.known || [{ oid: "50", title: "Rumours", artist: "Fleetwood Mac" }]).map((a) => [a.oid, a]));
  const probe = createReviewProbe({ link: { session: o.session ? () => o.session(s) : () => s }, inTurn: (fn) => fn(), off: () => o.off || null, known: () => known,
    keyOf: (t, a) => (t ? `${t}||${a}`.toLowerCase() : null), albumWaitMs: 50, waitMs: o.never ? 200 : 2000, settleMs: o.settleMs ?? 40 });
  return { probe, calls, graph, s };
}

test("THE one: the review that comes after the Album's first push is found, in full, with the push that brought it", async () => {
  const { probe, calls, graph } = rig();
  const out = await probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.deepEqual(out.asked, { title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(out.album.isLoading, false);
  assert.equal(out.album.texts.Review.text, REVIEW, "the review whole");
  assert.equal(out.album.texts.Review.length, REVIEW.length);
  assert.deepEqual(out.pushes.map((p) => [p.members, p.isLoading]), [
    [["Title", "IsLoading", "AlbumFormat"], true],
    [["IsLoading", "Review"], false],
  ], "the answer's push, then the later one that carried the review");
  assert.equal(out.pushes[1].kind, 5);
  assert.match(out.waited.loadedWithin, /IsLoading went false/);
  assert.equal(out.album.members.AlbumFormat, "text, 10 characters");
  assert.equal(out.album.texts.AlbumFormat, undefined, "a short text that speaks of nothing is not given");
  assert.deepEqual(calls.map((c) => c.sig), [SIG.getAlbum], "GetAlbum alone: nothing else sent, nothing written");
  assert.equal(graph.watchers.size, 0, "its watch on the graph let go");
});

test("every member the server declares for Album, pushed or not — and each that speaks of a review, on any type", async () => {
  const { probe } = rig();
  const out = await probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.deepEqual(out.declaredBefore.types.Album.map((m) => m.name), ["Title", "IsLoading", "Review", "Reviews", "AlbumFormat", "Commentary"]);
  assert.deepEqual(out.declaredBefore.types.Album.find((m) => m.name === "Review"), { name: "Review", type: "String" });
  assert.deepEqual(out.declaredBefore.types.Performer.map((m) => m.name), ["Name", "Biography"]);
  assert.deepEqual(out.declaredBefore.speakingMembers.map((m) => `${m.type}.${m.member}`), ["Album.Review", "Album.Reviews", "Performer.Biography"]);
});

test("a review kept in an object of a type first declared during the read: the type's members, and the object whole", async () => {
  const later = (push, graph) => {
    graph.types.set(9, { id: 9, name: A + "AlbumReview", members: [{ name: `string ${A}AlbumReview::Text`, propType: P.String }, { name: `string ${A}AlbumReview::Source`, propType: P.String }] });
    push(601n, 9, [[1, (w) => w.string(REVIEW)], [2, (w) => w.string("AllMusic")]]);
    push(501n, 5, [[2, (w) => w.boolean(false)], [4, (w) => w.long(601n)]], 5);
  };
  const { probe } = rig({ later });
  const out = await probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.deepEqual(out.typesDeclaredDuringRead.types.AlbumReview, [{ name: "Text", type: "String" }, { name: "Source", type: "String" }]);
  assert.deepEqual(out.typesDeclaredDuringRead.speakingTypes, ["AlbumReview"]);
  assert.equal(out.album.members.Reviews, "object 601");
  assert.equal(out.album.texts.Reviews.object, "AlbumReview", "the object it names, whole");
  assert.equal(out.album.texts.Reviews.textsInFull.Text.text, REVIEW, "and its texts in full");
  assert.equal(out.album.texts.Reviews.textsInFull.Source.text, "AllMusic");
  assert.equal(out.typesDeclaredDuringRead.types.Album, undefined, "only the types new to the read");
});

test("an Album that never finishes loading: what came is given, and it says it was still loading", async () => {
  const { probe } = rig({ never: true, later: () => {} });
  const out = await probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.match(out.waited.loadedWithin, /still loading after 0.2 s/);
  assert.equal(out.album.isLoading, true);
  assert.equal(out.pushes.length, 1);
});

test("another album's pushes during the wait are not the Album's", async () => {
  const later = (push) => {
    push(777n, 5, [[1, (w) => w.string("Tusk")], [3, (w) => w.string("Another album's review entirely, long enough to be taken for one.")]]);
    push(501n, 5, [[2, (w) => w.boolean(false)]], 5);
  };
  const { probe } = rig({ later });
  const out = await probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(out.pushes.length, 2);
  assert.equal(out.album.texts.Review, undefined);
});

test("a review that comes just after IsLoading goes false is still read: the wait settles before it ends", async () => {
  const later = (push) => {
    push(501n, 5, [[2, (w) => w.boolean(false)]], 5);
    // Well after the wait's first look at the loaded Album (it looks every 50 ms): caught only by the settling.
    setTimeout(() => push(501n, 5, [[3, (w) => w.string(REVIEW)]], 5), 150);
  };
  const out = await rig({ later, settleMs: 400 }).probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(out.album.texts.Review.text, REVIEW);
  assert.equal(out.pushes.length, 3);
  assert.deepEqual(out.pushes.map((p) => p.isLoading), [true, false, "not in this push"], "IsLoading as each push carried it, or not");
});

test("a long text under a name that speaks of nothing is given in full too: Roon's name for a review is not known", async () => {
  const later = (push) => push(501n, 5, [[2, (w) => w.boolean(false)], [6, (w) => w.string(REVIEW)]], 5);
  const out = await rig({ later }).probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(out.album.texts.Commentary.text, REVIEW);
});

test("other albums pushed in plenty while it waits don't use up the pushes said: the Album's own are kept", async () => {
  const later = (push) => {
    for (let i = 0; i < 80; i++) push(1000n + BigInt(i), 5, [[1, (w) => w.string("Another")]]);
    push(501n, 5, [[2, (w) => w.boolean(false)], [3, (w) => w.string(REVIEW)]], 5);
  };
  const out = await rig({ later }).probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.deepEqual(out.pushes.map((p) => p.isLoading), [true, false]);
  assert.equal(out.pushesNotSaid, undefined);
});

test("other albums pushed with the answer, before its object is known, don't use up the room for its own later pushes", async () => {
  const withAnswer = (push) => { for (let i = 0; i < 80; i++) push(2000n + BigInt(i), 5, [[1, (w) => w.string("Another")]]); };
  const out = await rig({ withAnswer }).probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.deepEqual(out.pushes.map((p) => p.isLoading), [false], "its own later push said (the answer's own came after the 60 others)");
  assert.equal(out.album.texts.Review.text, REVIEW);
});

test("the connection closing during the wait is said, never taken for an Album still loading", async () => {
  let open = true;
  const r = rig({ later: () => { open = false; }, session: (s) => (open ? s : null) });
  const out = await r.probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(out.connectionClosed, true);
  assert.match(out.waited.loadedWithin, /closed during the read/);
  assert.ok(out.waited.ms < 1500, "the wait ends when the connection goes, not after the whole of it");
  assert.equal(r.s.graph.watchers.size, 0);
});

test("nothing is sent with no connection, too little room, or a connection in doubt; its watch let go every time", async () => {
  const none = rig({ session: () => null });
  assert.equal((await none.probe.run({ title: "Rumours", artist: "Fleetwood Mac" })).status, 503);
  assert.equal(none.calls.length, 0);
  const full = rig({ full: true });
  const f = await full.probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(f.status, 503);
  assert.equal(full.calls.length, 0);
  const doubt = rig({ uncertain: "a call unanswered" });
  const d = await doubt.probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(doubt.calls.length, 0);
  assert.match(String(d.getAlbum.skipped), /nothing more was sent/);
  assert.equal(doubt.graph.watchers.size, 0);
  const refused = rig({ refuse: true });
  await refused.probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(refused.graph.watchers.size, 0);
});

test("the same title and artist twice: the first is read, and that said", async () => {
  const twice = rig({ known: [{ oid: "50", title: "Rumours", artist: "Fleetwood Mac" }, { oid: "52", title: "Rumours", artist: "Fleetwood Mac" }] });
  const out = await twice.probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.match(out.sameTitleAndArtist, /2 albums of your library have this title and artist; the first was read/);
  assert.equal(out.album.texts.Review.text, REVIEW);
});

test("a hidden copy listed first: the visible one is read, and no second copy said (native-remote.md §19.6, the review)", async () => {
  const r = rig({ known: [{ oid: "52", title: "Rumours", artist: "Fleetwood Mac", hidden: true }, { oid: "50", title: "Rumours", artist: "Fleetwood Mac" }] });
  const out = await r.probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(out.sameTitleAndArtist, undefined);
  assert.equal(out.album.texts.Review.text, REVIEW);
});

test("a library declaring more review-like types and members than are said: the rest counted, never dropped unsaid", async () => {
  const r = rig();
  for (let i = 0; i < 50; i++) r.graph.types.set(100 + i, { id: 100 + i, name: A + "Note" + i, members: [1, 2, 3].map((n) => ({ name: `string ${A}Note${i}::Text${n}`, propType: P.String })) });
  const out = await r.probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(out.declaredBefore.speakingTypes.length, 40);
  assert.equal(out.declaredBefore.notSaid.speakingTypes, 10);
  assert.equal(out.declaredBefore.speakingMembers.length, 120);
  assert.equal(out.declaredBefore.notSaid.speakingMembers, 150 + 3 - 120, "Album's two and Performer's one, then the Notes' 150");
});

test("refusals: no title, no such album, a title two albums share, native mode off, GetAlbum refused", async () => {
  assert.equal((await rig().probe.run({})).status, 400);
  assert.equal((await rig().probe.run({ title: "Tusk", artist: "Fleetwood Mac" })).status, 404);
  const two = rig({ known: [{ oid: "50", title: "Rumours", artist: "Fleetwood Mac" }, { oid: "51", title: "Rumours", artist: "The Rumour" }] });
  const both = await two.probe.run({ title: "Rumours" });
  assert.equal(both.status, 404);
  assert.match(both.error, /2 albums of your library have that title: add &artist=/);
  assert.equal((await two.probe.run({ title: "Rumours", artist: "The Rumour" })).asked.artist, "The Rumour");
  assert.deepEqual(await rig({ off: "Native mode is off." }).probe.run({ title: "Rumours" }), { error: "Native mode is off.", status: 503 });
  const refused = await rig({ refuse: true }).probe.run({ title: "Rumours", artist: "Fleetwood Mac" });
  assert.equal(refused.getAlbum.refused, "InvalidArguments");
  assert.match(refused.album.skipped, /GetAlbum named no Album/);
});
