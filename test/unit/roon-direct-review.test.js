"use strict";
// ---------------------------------------------------------------------------
// 2.0.9: an album's review as Roon itself shows it (lib/roon-direct/review.js; dev/design/native-remote.md §16.8).
// Roon's own album page asks Library::GetLocalizedEntityText(Album.ExternalAlbumId, Album.AlbumId, "review", sources)
// (Roon Server 2.75 b1727, AlbumPage.cs). The arguments are pinned byte for byte as Roon's own client writes them
// (Roon_Broker_Api_Library_Proxy with RemotingUtils: WriteOptionalSooid, WriteLong, WriteString, then a length-prefixed
// list of WriteInteger(count) and each WriteString); the answer is read by objects.js's own reader from bytes laid out
// as Roon's server sends them: the LocalizedDescriptionContainer inline (a value), its Blobs a DataList by reference,
// pushed as an object whose items are inline LocalizedDescriptionText values (Roon.Broker.Api.Remote's TypeDirectory).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectGraph, P } = require("../../lib/roon-direct/objects");
const { BinaryWriter, BinaryReader } = require("../../lib/roon-direct/wire");
const { SIG, ALLOWED } = require("../../lib/roon-direct/methods");
const { createReview, reviewArgs, pickReview, legacyReview, plainText, SOURCES } = require("../../lib/roon-direct/review");
const { reviewCredit } = require("../../lib/routes/album-extras");

const A = "Sooloos.Broker.Api.";
const ascii = (s) => [...Buffer.from(s, "utf8")];

test("THE one: GetLocalizedEntityText's arguments are the bytes Roon's own client writes", () => {
  const ext = Buffer.from([0x01, 0x02, 0xab, 0xcd]);
  assert.deepEqual([...reviewArgs(ext, 1234n, "review", SOURCES)], [
    0x04, 0x01, 0x02, 0xab, 0xcd,                    // WriteOptionalSooid: WriteInteger(4), its bytes
    0x89, 0x52,                                      // WriteLong(1234): flex, 9 << 7 | 0x52
    0x06, ...ascii("review"),                        // WriteString
    29,                                              // EndLengthPrefix: the list's 29 bytes, in place (≤ 127)
    0x02,                                            // WriteInteger(sources.Count)
    14, ...ascii("Rovi-albums:en"), 12, ...ascii("Wikipedia:en"),
  ]);
  assert.equal(SIG.localizedEntityText, "Sooloos.Broker.Api.Library::GetLocalizedEntityText(System.Sooid?, long, string, " +
    "System.Collections.Generic.IList<string>, Base.ResultCallback<Sooloos.Broker.Api.LocalizedDescriptionContainer>)",
  "the string Roon.Broker.Api.Remote.dll names the method by");
  assert.ok(ALLOWED.has(SIG.localizedEntityText), "on the allowlist");
});

test("no Sooid is WriteInteger(-1), an id of -1 a ten-byte long, and a list over 127 bytes a two-byte prefix", () => {
  assert.deepEqual([...reviewArgs(null, -1n, "review", [])].slice(0, 15),
    [0x8f, 0xff, 0xff, 0xff, 0x7f, 0x81, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f]);
  const long = ["x".repeat(130)];
  const args = reviewArgs(Buffer.from([7]), 1n, "review", long);
  const at = 1 + 1 + 1 + 1 + 6;                       // the Sooid (2), the id (1), the string (7)
  assert.deepEqual([...args.subarray(at, at + 2)], [0x81, 0x05], "133 bytes: EndLengthPrefix's flex, 1 << 7 | 5");
  assert.equal(args.length, at + 2 + 133);
});

test("the review: the first source asked that has words, its language matched, in Roon's order; whose words they are", () => {
  const blob = (Source, Language, Text, Author) => ({ $type: A + "LocalizedDescriptionText", [`string ${A}LocalizedDescriptionText::Source`]: Source,
    [`string ${A}LocalizedDescriptionText::Language`]: Language, [`string ${A}LocalizedDescriptionText::Text`]: Text,
    [`string ${A}LocalizedDescriptionText::Author`]: Author });
  const wiki = blob("Wikipedia", "en", "Kind of Blue is a studio album by [Miles Davis](52811).", null);
  const tivo = blob("Rovi-albums", "en", "This is the [[0a1b|Miles Davis]] album to own.", "Thom Jurek");
  assert.deepEqual(pickReview([wiki, tivo]), { text: "This is the Miles Davis album to own.", source: "TiVo", author: "Thom Jurek" },
    "TiVo's first, wherever it comes");
  assert.deepEqual(pickReview([wiki, blob("ROVI-ALBUMS", "de", "Ein Album.", "X")]),
    { text: "Kind of Blue is a studio album by Miles Davis.", source: "Wikipedia", author: null }, "another language is not asked for");
  assert.equal(pickReview([blob("Rovi-albums", "EN", "   ", "Y")]), null, "words of nothing are no review");
  assert.equal(pickReview([]), null);
  assert.deepEqual(pickReview([blob("rovi-albums", "En", "Short.", "")]).author, null);
});

test("Roon's link marks keep their words; pictures go; blank runs close up", () => {
  assert.equal(plainText("![Cover](https://upload.wikimedia.org/a.jpg)\n\n\n\nRecorded by [[123|Miles Davis]] and [John Coltrane](4567).  \nEnd."),
    "Recorded by Miles Davis and John Coltrane.\nEnd.");
  assert.equal(plainText("No marks [at all]."), "No marks [at all].");
});

test("Album.Review, the legacy review Roon's page also shows: inline, by reference, or none", () => {
  const g = new ObjectGraph();
  const rev = { $type: A + "Review", [`string ${A}Review::Text`]: "An old review.", [`string ${A}Review::Author`]: "Someone" };
  const album = (v) => ({ fields: v === undefined ? {} : { [`${A}Review ${A}Album::Review`]: v } });
  assert.deepEqual(legacyReview(g, album(rev)), { text: "An old review.", source: null, author: "Someone" });
  g.objects.set("77", { oid: 77n, typeId: 1, typeName: A + "Review", loaded: true, fields: rev });
  assert.equal(legacyReview(g, album({ $ref: 77n })).text, "An old review.");
  assert.equal(legacyReview(g, album(undefined)), null);
  assert.equal(legacyReview(g, album(null)), null);
});

/** objects.js's graph, given the types Roon's server declares for the answer (Roon.Broker.Api.Remote's TypeDirectory). */
function graphWithTypes() {
  const g = new ObjectGraph();
  g.types.set(88, { id: 88, name: A + "LocalizedDescriptionContainer", members: [
    { name: `${A}DataList<${A}LocalizedDescriptionText> ${A}LocalizedDescriptionContainer::Blobs`, propType: P.Object },
    { name: `System.Collections.Generic.IDictionary<string, ${A}Image> ${A}LocalizedDescriptionContainer::Images`, propType: P.LengthPrefixed },
    { name: `${A}LocalizedDescriptionText ${A}LocalizedDescriptionContainer::SelectedBlob`, propType: P.Object }] });
  g.types.set(87, { id: 87, name: A + "LocalizedDescriptionText", members: ["Source", "Language", "Text", "Author", "SourceUrl"]
    .map((n) => ({ name: `string ${A}LocalizedDescriptionText::${n}`, propType: P.String })) });
  g.types.set(776, { id: 776, name: `${A}DataList<${A}LocalizedDescriptionText>`, members: [] });
  return g;
}

/** An inline value: marker 1, its type, its length, its sparse members (index, value), 0. */
function inline(tid, write) {
  const sub = new BinaryWriter();
  write(sub);
  sub.flexInt(0);
  const b = sub.toBuffer();
  return new BinaryWriter().long(1n).integer(tid).integer(b.length).bytes(b).toBuffer();
}
/** The container's bytes, as the server answers: Blobs by reference, an empty Images. */
const containerBytes = (listOid) => inline(88, (w) => { w.flexInt(1).long(listOid); w.flexInt(2).integer(1).integer(0); });
/** The DataList's push: its id, its type, the count, each LocalizedDescriptionText inline. */
function listPush(listOid, blobs) {
  const w = new BinaryWriter().long(listOid).flexInt(776).integer(blobs.length);
  for (const b of blobs) w.bytes(inline(87, (x) => { b.forEach((v, i) => { if (v !== null) x.flexInt(i + 1).string(v); }); }));
  return new BinaryReader(w.toBuffer());
}

/** The module on a fake session: GetAlbum answers the Album by reference; the review its container, its list pushed after. */
function rig(o = {}) {
  const graph = graphWithTypes();
  const ext = Buffer.from("00112233445566778899aabbccddeeff01", "hex");
  const albumFields = o.noAlbumFields ? {} : Object.assign(o.noExt ? {} : { [`System.Sooid? ${A}Album::ExternalAlbumId`]: ext },
    { [`long ${A}AlbumBase::AlbumId`]: 2270255n }, o.legacy ? { [`${A}Review ${A}Album::Review`]: { $type: A + "Review",
      [`string ${A}Review::Text`]: "The legacy one.", [`string ${A}Review::Author`]: null } } : {});
  const calls = [];
  /** The session the link names: the rig's own, or (swap) another made once the Album has come. @type {any} */
  let current = null;
  const s = { graph, root: { library: { oid: 3n } },
    g: { uncertain: () => "",
      call: async (oid, sig, args, opts) => {
        calls.push({ oid: String(oid), sig, args, opts });
        if (sig === SIG.getAlbum) {
          if (o.albumHold) await o.albumHold;
          if (o.swap) current = Object.assign({}, s);
          if (!o.albumLate) graph.objects.set("400", { oid: 400n, typeId: 9, typeName: A + "Album", loaded: true, fields: albumFields });
          return { success: true, status: "Success", payload: new BinaryWriter().long(400n).toBuffer() };
        }
        if (o.hold) await o.hold;
        if (o.throws) throw new Error("call timed out");
        if (o.garbled) return { success: true, status: "Success", payload: Buffer.from([0x01]) };
        if (o.listNever) return { success: true, status: "Success", payload: containerBytes(7000n) };
        if (o.status) return { success: false, status: o.status, payload: Buffer.alloc(0) };
        setTimeout(() => graph.pushObj(listPush(7000n, o.blobs || [["Rovi-albums", "en", "A [[0a|Miles Davis]] landmark.", "Thom Jurek", "https://www.allmusic.com/x"],
          ["Wikipedia", "en", "Kind of Blue is an album.", null, null]]), true, 3), 5);
        return { success: true, status: "Success", payload: containerBytes(7000n) };
      } } };
  const known = new Map([["226343", { oid: "226343", title: "Kind of Blue", artist: "Miles Davis" }]]);
  let turns = 0;
  // swap: the connection is made anew once the Album has come (another session object, as a reconnect gives).
  current = s;
  const lines = [];
  const turn = o.inTurn || ((fn) => fn());
  const review = createReview({ link: o.noLink ? null : { session: () => current }, inTurn: (fn) => { turns++; return turn(fn); }, known: () => known,
    off: () => o.off || null, on: () => !o.off, keyOf: (t, a) => `${t}||${a}`.toLowerCase(), log: (l) => lines.push(l),
    albumMs: 60, answerMs: o.answerMs ?? 300, idMs: 5000 });
  return { review, calls, graph, ext, turns: () => turns, lines, session: () => current };
}

test("read: the Album, then the review asked as Roon's page asks it; TiVo's words, whose they are; the list released", async () => {
  const { review, calls, graph, ext, turns } = rig();
  const got = await review.read("Kind of Blue", "Miles Davis");
  assert.deepEqual(got, { read: true, review: { text: "A Miles Davis landmark.", source: "TiVo", author: "Thom Jurek" } });
  assert.deepEqual(calls.map((c) => [c.oid, c.sig]), [["3", SIG.getAlbum], ["3", SIG.localizedEntityText]]);
  assert.deepEqual([...calls[0].args], [...new BinaryWriter().long(226343n).toBuffer()], "GetAlbum by the library album's object");
  assert.deepEqual(calls[1].args, reviewArgs(ext, 2270255n, "review", SOURCES), "the Album's ExternalAlbumId and AlbumId");
  assert.equal(turns(), 2, "each call in the connection's turn");
  assert.equal(graph.get(7000n), undefined, "the DataList let go once read");
  assert.deepEqual(await review.read("Kind of Blue", "Miles Davis"), got, "kept: asked once a connection");
  assert.equal(calls.length, 2);
});

test("no review: NotFound gives none (or the legacy one), and that is kept; an album Roon hasn't identified isn't asked", async () => {
  const nf = rig({ status: "NotFound" });
  assert.deepEqual(await nf.review.read("Kind of Blue", "Miles Davis"), { read: true, review: null });
  await nf.review.read("Kind of Blue", "Miles Davis");
  assert.equal(nf.calls.length, 2, "none is an answer, kept");
  const legacy = rig({ status: "NotFound", legacy: true });
  assert.deepEqual(await legacy.review.read("Kind of Blue", "Miles Davis"), { read: true, review: { text: "The legacy one.", source: null, author: null } });
  const unknown = rig({ noExt: true });
  assert.deepEqual(await unknown.review.read("Kind of Blue", "Miles Davis"), { read: true, review: null });
  assert.deepEqual(unknown.calls.map((c) => c.sig), [SIG.getAlbum], "no ExternalAlbumId: nothing to ask the service for");
  const wiki = rig({ blobs: [["Wikipedia", "en", "Only Wikipedia's.", null, null]] });
  assert.equal((await wiki.review.read("Kind of Blue", "Miles Davis")).review.source, "Wikipedia");
  const noWords = rig({ blobs: [["Rovi-albums", "fr", "Un album.", "X", null]], legacy: true });
  assert.equal((await noWords.review.read("Kind of Blue", "Miles Davis")).review.text, "The legacy one.", "none in the languages asked: the legacy one");
});

test("a refusal, a call unanswered or an Album that never came is said and not kept: the next open asks again", async () => {
  const refused = rig({ status: "InvalidArgument" });
  const r1 = await refused.review.read("Kind of Blue", "Miles Davis");
  assert.equal(r1.read, false);
  assert.match(r1.why, /refused the review's read: InvalidArgument/);
  await refused.review.read("Kind of Blue", "Miles Davis");
  assert.equal(refused.calls.length, 4, "asked again");
  const thrown = rig({ throws: true });
  const r2 = await thrown.review.read("Kind of Blue", "Miles Davis");
  assert.equal(r2.read, false);
  assert.match(r2.why, /didn't answer \(call timed out\)/);
  const swapped = rig({ swap: true });
  assert.deepEqual(await swapped.review.read("Kind of Blue", "Miles Davis"),
    { read: false, wait: true, why: "The connection to your server changed." });
  assert.deepEqual(swapped.calls.map((c) => c.sig), [SIG.getAlbum], "nothing sent on a connection the Album didn't come on");
  const late = rig({ albumLate: true });
  assert.deepEqual(await late.review.read("Kind of Blue", "Miles Davis"), { read: false, wait: true, why: "Your server's album hadn't arrived." });
});

test("off, not connected, or no such album: why, and nothing sent; two opens at once share one read", async () => {
  const off = rig({ off: "Native mode is off." });
  assert.deepEqual(await off.review.read("Kind of Blue", "Miles Davis"), { read: false, why: "Native mode is off." }, "off: not for now");
  assert.equal(off.calls.length, 0);
  const none = rig({ noLink: true });
  assert.equal((await none.review.read("Kind of Blue", "Miles Davis")).wait, true);
  const other = rig();
  assert.match((await other.review.read("Tusk", "Fleetwood Mac")).why, /no album of that title/);
  assert.equal(other.calls.length, 0);
  const both = rig();
  const [a, b] = await Promise.all([both.review.read("Kind of Blue", "Miles Davis"), both.review.read("Kind of Blue", "Miles Davis")]);
  assert.deepEqual(a, b);
  assert.equal(both.calls.length, 2, "one GetAlbum, one review");
});

test("the album view's credit: the author and the source, as Roon has them", () => {
  assert.equal(reviewCredit({ author: "Thom Jurek", source: "TiVo" }), "Thom Jurek · TiVo");
  assert.equal(reviewCredit({ author: null, source: "Wikipedia" }), "Wikipedia");
  assert.equal(reviewCredit({ author: null, source: null }), "Roon", "the legacy review, whose words Roon doesn't say");
});

test("the review goes out as a quiet call with its own limit, in the turn, its answer waited for after the turn is let go", async () => {
  const { createTurns } = require("../../lib/roon-direct/turns");
  const inTurn = createTurns();
  let open;
  const hold = new Promise((r) => { open = r; });
  const r = rig({ inTurn, hold });
  const reading = r.review.read("Kind of Blue", "Miles Davis");
  await new Promise((res) => { setTimeout(res, 20); });
  assert.deepEqual(r.calls.map((c) => c.opts), [undefined, { timeoutMs: 30000, quiet: true }], "GetAlbum as every call; the review quiet, 30 s");
  let other = false;
  await inTurn(async () => { other = true; });
  assert.equal(other, true, "another read took its turn while the review's answer was awaited");
  open();
  assert.equal((await reading).review.source, "TiVo");
});

test("an album Roon hasn't identified is answered at once: its id comes with the Album, never later", async () => {
  const t0 = Date.now();
  const got = await rig({ noExt: true }).review.read("Kind of Blue", "Miles Davis");
  assert.deepEqual(got, { read: true, review: null });
  assert.ok(Date.now() - t0 < 1000, "waited for an id the Album didn't carry");
});

test("an answer that doesn't read is logged and no review for now, never a rejection; a list that never comes is let go", async () => {
  const g = rig({ garbled: true });
  const got = await g.review.read("Kind of Blue", "Miles Davis");
  assert.deepEqual(got, { read: false, why: "Your server's answer couldn't be read." });
  assert.match(g.lines.join("\n"), /couldn't be read: /);
  const never = rig({ listNever: true, answerMs: 30 });
  const released = [];
  const rel = never.graph.release.bind(never.graph);
  never.graph.release = (ref) => { released.push(String(ref)); return rel(ref); };
  assert.deepEqual(await never.review.read("Kind of Blue", "Miles Davis"), { read: false, wait: true, why: "Your server's review hadn't arrived." });
  assert.deepEqual(released, ["7000"], "the list let go though it never came");
});

test("plainText: addresses with brackets, a bare [[id]], an opening bracket Roon left unclosed", () => {
  assert.equal(plainText("See [Kind of Blue](https://en.wikipedia.org/wiki/Kind_of_Blue_(album)) and ![c](https://x/File:X_(1959).jpg) end."),
    "See Kind of Blue and end.");
  assert.equal(plainText("at [Columbia with [John Coltrane](4567) on tenor. [[12]] and [[3|Miles]]."), "at Columbia with John Coltrane on tenor. and Miles.");
});

test("2.1.2-t17: no such album says missing, and only then (a disc's review then asks Roon's search, disc-review.js)", async () => {
  const other = rig();
  const got = await other.review.read("Get Your Wings", "Aerosmith");
  assert.equal(got.read, false);
  assert.equal(got.missing, true);
  assert.equal(other.calls.length, 0, "nothing sent");
  assert.equal("missing" in await rig({ off: "Native mode is off." }).review.read("Get Your Wings", "Aerosmith"), false, "off: not missing");
  assert.equal("missing" in await rig({ noLink: true }).review.read("Get Your Wings", "Aerosmith"), false, "not connected: not missing");
  assert.equal("missing" in await rig().review.read("Kind of Blue", "Miles Davis"), false, "found: not missing");
});

test("2.1.2-t17: readObject reads an album object a search found as a library album's, keeping nothing; never rejects", async () => {
  const r = rig();
  const got = await r.review.readObject(r.session(), "9001");
  assert.deepEqual(got, { read: true, review: { text: "A Miles Davis landmark.", source: "TiVo", author: "Thom Jurek" } });
  assert.deepEqual(r.calls.map((c) => c.sig), [SIG.getAlbum, SIG.localizedEntityText]);
  assert.deepEqual([...r.calls[0].args], [...new BinaryWriter().long(9001n).toBuffer()], "GetAlbum by the object found");
  assert.deepEqual(r.calls[1].args, reviewArgs(r.ext, 2270255n, "review", SOURCES));
  await r.review.readObject(r.session(), "9001");
  assert.equal(r.calls.length, 4, "kept by its caller, not here: asked again");
  assert.deepEqual(await r.review.read("Kind of Blue", "Miles Davis").then((x) => x.read), true, "the library's own still read on its own");
  const g = rig({ garbled: true });
  assert.deepEqual(await g.review.readObject(g.session(), "9001"), { read: false, why: "Your server's answer couldn't be read." });
  assert.match(g.lines.join("\n"), /a found album couldn't be read/);
  const other = rig();
  assert.deepEqual(await other.review.readObject({ graph: other.graph }, "9001"),
    { read: false, wait: true, why: "The connection to your server changed." }, "a connection not the link's: nothing sent");
  assert.equal(other.calls.length, 0);
});

test("2.1.2-t17: a found album's GetAlbum goes out as a search's album page sends it: in the turn, answered outside it, 20 s, not late", async () => {
  const { createTurns } = require("../../lib/roon-direct/turns");
  const inTurn = createTurns();
  let open;
  const albumHold = new Promise((r) => { open = r; });
  const r = rig({ inTurn, albumHold });
  const reading = r.review.readObject(r.session(), "9001");
  await new Promise((res) => { setTimeout(res, 20); });
  assert.deepEqual(r.calls.map((c) => c.opts), [{ timeoutMs: 20000, late: false }], "a streaming album's: the server may ask its service, and holds the Album");
  let other = false;
  await inTurn(async () => { other = true; });
  assert.equal(other, true, "another read took its turn while the album's answer was awaited");
  open();
  assert.equal((await reading).review.source, "TiVo");
  assert.deepEqual(r.calls[1].opts, { timeoutMs: 30000, quiet: true }, "then the review, quiet, as any album's");
  const lib = rig();
  await lib.review.read("Kind of Blue", "Miles Davis");
  assert.equal(lib.calls[0].opts, undefined, "a library album's GetAlbum as before: in the turn");
});
