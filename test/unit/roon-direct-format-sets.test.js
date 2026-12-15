"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t3 (dev/design/shelf-focus.md §4.1): Focus counted as Roon counts it. lib/roon-direct/format-sets.js reads
// Roon's own Focus histograms (Library::GetAlbumQueryInfo), then each value's albums by a VirtualAlbumQuery requiring
// that value alone, and believes a facet only when every count agrees and every row is an album it knows. A fake
// session here: the query info pushed with its four histograms, each value's query paged. Not evidence that the real
// server answers so; the owner's Focus counts are.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { createFormatSets, histogramOf, FACETS, PAGE } = require("../../lib/roon-direct/format-sets");
const { SIG } = require("../../lib/roon-direct/methods");
const { BinaryReader, BinaryWriter } = require("../../lib/roon-direct/wire");

const H = (t) => `Sooloos.Broker.Api.HistogramItem<${t}>`;
const TYPE = { f: "Sooloos.Broker.Api.FileFormat", r: "int", b: "int", c: "string" };
/** A histogram item as the graph reads an inline struct: members by full name. */
const item = (id, value, count) => ({ $type: H(TYPE[id]), [`${TYPE[id]} ${H(TYPE[id])}::Value`]: value, [`int ${H(TYPE[id])}::Count`]: count });
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * The fake server. `albums`: { oid, albumId, f, r, b, c } each (lists). o.lie: a facet whose value queries the server
 * answers with every album (the criteria not read back); o.stranger: an album the library read never gave, under every
 * value; o.pushWhole: that album pushed whole (an AlbumLite with its AlbumId) with its row; o.refuse: GetAlbumQueryInfo
 * refused; o.partial: a histogram list never arrives whole; o.odd: an item of the wrong kind in one facet; o.late: the
 * query info pushed that many ms after the reply, o.onPush told then.
 */
function fakeSession(albums, o = {}) {
  const sent = [], types = new Map(), objects = new Map(), forgotten = [], released = [], values = [];
  let next = 1000n;
  const graph = {
    objects, maxObjects: 1e6, onObject: null,
    get: (oid) => objects.get(BigInt(oid)),
    forget: (oid) => { forgotten.push(BigInt(oid)); objects.delete(BigInt(oid)); },
    release: (oid) => { released.push(BigInt(oid)); objects.delete(BigInt(oid)); },
  };
  const put = (typeName, fields) => { const oid = next++; objects.set(oid, { oid, typeName, loaded: true, fields }); return oid; };
  const all = o.stranger ? [...albums, o.stranger] : albums;
  /** Reads a criteria struct strictly: each member's declared type checked, the value of the one Require member. */
  const criteria = (r) => {
    assert.equal(r.long(), 1n);
    const t = types.get(r.flexInt());
    assert.equal(t.name, "Sooloos.Broker.Api.AlbumQueryCriteria");
    const body = new BinaryReader(r.bytes(r.flexInt()));
    const out = {};
    for (let i = body.flexInt(); i; i = body.flexInt()) {
      const { name, propType } = t.members[i - 1], short = name.split("::")[1];
      if (short === "UiLanguage") { assert.equal(propType, 20); out.UiLanguage = body.string(); continue; }
      if (short === "IncludeHidden") { assert.equal(propType, 2); out.IncludeHidden = body.boolean(); continue; }
      assert.equal(propType, 24, short + " declared LengthPrefixed, as the server declares every list");
      const inner = new BinaryReader(body.bytes(body.integer()));
      assert.equal(inner.flexInt(), 1, "one value");
      out[short] = /<string>/.test(name) ? inner.string() : inner.integer();
      assert.equal(inner.pos, inner.buf.length);
    }
    return out;
  };
  const queries = new Map();
  const g = {
    uncertain: () => "",
    defineType: (name, members) => { const id = types.size + 1; types.set(id, { name, members }); return id; },
    callNoReply: (oid, sig) => { sent.push([String(oid), sig]); return true; },
    call: async (oid, sig, args) => {
      sent.push([String(oid), sig]);
      const r = new BinaryReader(args);
      if (sig === SIG.albumQueryInfo) {
        assert.deepEqual(r.sooid(), Buffer.from("pp"));
        assert.deepEqual(criteria(r), { UiLanguage: "en", IncludeHidden: true }, "the household's Focus: nothing required, hidden albums too (§19.6)");
        if (o.refuse) return { success: false, status: "NotFound" };
        const fields = { "int Sooloos.Broker.Api.AlbumQueryInfo::FilteredTotalCount": all.length };
        for (const f of FACETS) {
          const n = new Map();
          for (const a of all) for (const v of a[f.id]) n.set(v, (n.get(v) || 0) + 1);
          const items = [...n].map(([v, c]) => item(f.id, v, c));
          if (o.odd === f.id) items.push(item(f.id, "x", 1));
          const count = o.partial === f.id ? items.length + 1 : items.length;
          fields[`Sooloos.DataList<${H(TYPE[f.id])}> Sooloos.Broker.Api.AlbumQueryInfo::${f.list}`] = { $ref: String(put(`Sooloos.DataList<${H(TYPE[f.id])}>`, { $items: items, $count: count })) };
        }
        const qid = put("Sooloos.Broker.Api.AlbumQueryInfo", fields);
        if (o.late) {
          const q = objects.get(qid);
          objects.delete(qid);
          setTimeout(() => { objects.set(qid, q); o.onPush(); }, o.late);
        }
        return { success: true, payload: new BinaryWriter().long(qid).toBuffer() };
      }
      if (sig === SIG.albumQuery) {
        assert.deepEqual(r.sooid(), Buffer.from("pp"));
        const c = criteria(r);
        assert.equal(c.IncludeHidden, true, "each value's query: hidden albums too, as the Focus counts them (§19.6)");
        const [member] = Object.keys(c).filter((k) => k !== "UiLanguage" && k !== "IncludeHidden");
        const f = FACETS.find((x) => x.member.endsWith("::" + member));
        values.push([f.id, c[member]]);
        const hits = all.filter((a) => o.lie === f.id || a[f.id].includes(c[member]));
        const qid = put("Sooloos.Broker.Api.VirtualAlbumLiteQuery", { "int Sooloos.Broker.Api.VirtualAlbumLiteQuery::Count": hits.length });
        queries.set(qid, hits);
        return { success: true, payload: new BinaryWriter().long(qid).toBuffer() };
      }
      if (sig === SIG.albumRetainPage) {
        const page = r.integer(), hits = queries.get(BigInt(oid));
        // The rows come after the reply, as pushes do: the client waits for them.
        setTimeout(() => { for (const a of hits.slice(page * PAGE, (page + 1) * PAGE)) {
          if (a === o.stranger && o.pushWhole) {
            const aoid = BigInt(a.oid);
            objects.set(aoid, { oid: aoid, typeName: "Sooloos.Broker.Api.AlbumLite", loaded: true, fields: { "long Sooloos.Broker.Api.AlbumLite::AlbumId": BigInt(a.albumId) } });
            graph.onObject(objects.get(aoid));
          }
          const row = put("Sooloos.Broker.Api.VirtualQueryElement<Sooloos.Broker.Api.AlbumLite>", { "object Sooloos.Broker.Api.VirtualQueryElement`1::Data": { $ref: String(a.oid) } });
          if (graph.onObject) graph.onObject(objects.get(row));
        } }, 5);
        return { success: true };
      }
      throw new Error("the fake has no " + sig);
    },
  };
  const session = { g, graph, root: { library: { oid: 5n }, profileId: Buffer.from("pp"), profiles: [] } };
  return { session, sent, values, forgotten, released, objects };
}

/** A library: an SACD in stereo and 5.1, a FLAC at two rates, a 16/44.1 ALAC, a FLAC 16/44.1. */
const LIB = [
  { oid: 11, albumId: "101", f: [13], r: [2822400], b: [1], c: ["2.0", "5.1"] },
  { oid: 12, albumId: "102", f: [1], r: [96000, 192000], b: [24], c: ["2.0"] },
  { oid: 13, albumId: "103", f: [3], r: [44100], b: [16], c: ["2.0"] },
  { oid: 14, albumId: "104", f: [1], r: [44100], b: [16], c: ["2.0"] },
];
const listOf = (lib) => lib.map((a) => ({ oid: String(a.oid), albumId: a.albumId }));

function rig(fake, extra = {}) {
  const turns = [];
  let facts = 0;
  const sets = createFormatSets(Object.assign({ link: { session: () => fake.session }, on: () => true, profile: () => null, enabled: true,
    inTurn: async (fn) => { turns.push(1); return fn(); }, onFacts: () => { facts++; }, settleMs: 300, timeoutMs: 300 }, extra));
  const done = async () => { for (let i = 0; i < 400 && sets.status().running; i++) await sleep(5); };
  return { sets, turns, done, facts: () => facts };
}

test("THE one: each album under every value Roon's Focus has it under, all four facets believed", async () => {
  const fake = fakeSession(LIB);
  const { sets, done, facts } = rig(fake);
  assert.equal(sets.start(fake.session, listOf(LIB), true), true);
  await done();
  assert.equal(sets.status().last.whole, true, JSON.stringify(sets.status().last));
  assert.deepEqual(sets.of("101"), { f: [13], r: [2822400], b: [1], c: ["2.0", "5.1"] });
  assert.deepEqual(sets.of("102"), { f: [1], r: [96000, 192000], b: [24], c: ["2.0"] });
  assert.equal(sets.of("999"), null, "an album the read didn't see");
  assert.deepEqual(sets.info().facets, ["f", "r", "b", "c"]);
  assert.equal(sets.info().total, 4);
  assert.equal(facts(), 1, "the Shelf told once");
  // one query a value, every value of every facet; the Channels criteria as strings, LengthPrefixed (the fake checks)
  assert.deepEqual(fake.values.filter(([id]) => id === "c"), [["c", "2.0"], ["c", "5.1"]]);
  assert.equal(fake.values.length, 3 + 4 + 3 + 2);
});

test("the query info let go once: its lists released, itself forgotten, Dispose sent once; each value's query disposed", async () => {
  const fake = fakeSession(LIB);
  const { sets, done } = rig(fake);
  sets.start(fake.session, listOf(LIB), true);
  await done();
  assert.equal(fake.sent.filter(([, s]) => s === SIG.albumQueryInfoDispose).length, 1);
  assert.equal(fake.released.length, 4, "the four histograms");
  assert.equal(fake.sent.filter(([, s]) => s === SIG.albumDispose).length, fake.values.length);
  assert.equal(fake.sent.filter(([, s]) => s === SIG.albumReleasePage).length, fake.sent.filter(([, s]) => s === SIG.albumRetainPage).length);
  assert.deepEqual([...fake.objects.values()].filter((x) => /VirtualQueryElement/.test(x.typeName)), [], "every row forgotten");
});

test("the wait for Roon's Focus to arrive holds no turn: playing and hearts go meanwhile", async () => {
  let inside = false, heldWhilePushed = null;
  const fake = fakeSession(LIB, { late: 60, onPush: () => { heldWhilePushed = inside; } });
  const { sets, done } = rig(fake, { inTurn: async (fn) => { inside = true; try { return await fn(); } finally { inside = false; } } });
  sets.start(fake.session, listOf(LIB), true);
  await done();
  assert.equal(sets.status().last.whole, true, JSON.stringify(sets.status().last));
  assert.equal(heldWhilePushed, false, "no turn held while the lists came");
});

test("a facet whose queries don't agree with its histogram is not believed; its albums keep nothing from it", async () => {
  // As the read-back of RequireChannelLayout, never sent before, would look if the server ignored it: every album.
  const fake = fakeSession(LIB, { lie: "c" });
  const { sets, done } = rig(fake);
  sets.start(fake.session, listOf(LIB), true);
  await done();
  assert.deepEqual(sets.info().facets, ["f", "r", "b"]);
  assert.deepEqual(sets.of("101"), { f: [13], r: [2822400], b: [1] });
  const c = sets.status().last.facets.c;
  assert.deepEqual([c.believed, c.values[0]], [false, { value: "2.0", roon: 4, query: 4, rows: 4 }]);
  assert.deepEqual(c.values[1], { value: "5.1", roon: 1, query: 4, rows: 4 });
});

test("an item of the wrong kind in a histogram: that facet not believed", async () => {
  const fake = fakeSession(LIB, { odd: "r" });
  const { sets, done } = rig(fake);
  sets.start(fake.session, listOf(LIB), true);
  await done();
  assert.deepEqual(sets.info().facets, ["f", "b", "c"]);
});

test("a row for an album the read never gave: not believed; the same album pushed whole: believed and known", async () => {
  const stranger = { oid: 77, albumId: "177", f: [1], r: [44100], b: [16], c: ["2.0"] };
  let fake = fakeSession(LIB, { stranger });
  let r = rig(fake);
  r.sets.start(fake.session, listOf(LIB), true);
  await r.done();
  assert.deepEqual(r.sets.info().facets, [], "every facet has a value the stranger is under");
  fake = fakeSession(LIB, { stranger, pushWhole: true });
  r = rig(fake);
  r.sets.start(fake.session, listOf(LIB), true);
  await r.done();
  assert.deepEqual(r.sets.info().facets, ["f", "r", "b", "c"], JSON.stringify(r.sets.status().last));
  assert.deepEqual(r.sets.of("177"), { f: [1], r: [44100], b: [16], c: ["2.0"] });
  assert.ok(fake.objects.has(77n), "an album pushed whole stays for the next library read");
});

test("more albums than a page: each page in a turn of its own, retained and released", async () => {
  const many = Array.from({ length: PAGE + 7 }, (_, i) => ({ oid: 5000 + i, albumId: String(9000 + i), f: [1], r: [44100], b: [16], c: ["2.0"] }));
  const fake = fakeSession(many);
  const { sets, done, turns } = rig(fake);
  sets.start(fake.session, listOf(many), true);
  await done();
  assert.deepEqual(sets.info().facets, ["f", "r", "b", "c"]);
  const retained = fake.sent.filter(([, s]) => s === SIG.albumRetainPage).length;
  assert.equal(retained, 4 * 2, "two pages a value, one value a facet");
  // the histograms' call and their let-go, then for each of the four queries: its opening, two pages and its dispose
  assert.equal(turns.length, 2 + 4 * 4);
});

test("refused or never whole: cut short, nothing believed, the last whole read kept; Dispose sent for an object that came", async () => {
  let fake = fakeSession(LIB, { refuse: true });
  let r = rig(fake);
  r.sets.start(fake.session, listOf(LIB), true);
  await r.done();
  assert.equal(r.sets.status().last.whole, false);
  assert.match(r.sets.status().last.why, /refused its Focus/);
  assert.equal(fake.sent.filter(([, s]) => s === SIG.albumQueryInfoDispose).length, 0, "no object to let go");
  assert.equal(r.sets.of("101"), null);
  fake = fakeSession(LIB, { partial: "c" });
  r = rig(fake);
  r.sets.start(fake.session, listOf(LIB), true);
  await r.done();
  assert.match(r.sets.status().last.why, /did not arrive whole/);
  assert.equal(fake.sent.filter(([, s]) => s === SIG.albumQueryInfoDispose).length, 1, "let go all the same");
  assert.equal(fake.values.length, 0, "no value asked about");
});

test("native mode turned off mid-read: cut short at the next turn, the last whole read kept", async () => {
  const fake = fakeSession(LIB);
  let on = true;
  const { sets, done } = rig(fake, { on: () => on });
  sets.start(fake.session, listOf(LIB), true);
  await done();
  assert.deepEqual(sets.of("103"), { f: [3], r: [44100], b: [16], c: ["2.0"] });
  const sent = fake.sent.length;
  const r2 = rig(fake, { on: () => on, inTurn: async (fn) => { on = false; return fn(); } });
  r2.sets.start(fake.session, listOf(LIB), true);
  await r2.done();
  assert.match(r2.sets.status().last.why, /native mode is off/);
  assert.equal(fake.sent.length, sent, "nothing sent");
  assert.deepEqual(sets.of("103"), { f: [3], r: [44100], b: [16], c: ["2.0"] });
});

test("not asked for (a test's stage 1): nothing sent; the same list within the interval: not read again", async () => {
  const fake = fakeSession(LIB);
  assert.equal(rig(fake, { enabled: false }).sets.start(fake.session, listOf(LIB), true), false);
  assert.deepEqual(fake.sent, []);
  const { sets, done } = rig(fake);
  sets.start(fake.session, listOf(LIB), true);
  await done();
  assert.equal(sets.start(fake.session, listOf(LIB), false), false, "unchanged, within twelve hours");
  assert.equal(sets.start(fake.session, listOf(LIB), true), true, "the list changed");
  await done();
});

test("histogramOf: values and counts; no value left out; a value of the wrong kind or a count that isn't one is odd", () => {
  assert.deepEqual(histogramOf([item("f", 1, 3), item("f", 0, 2), item("f", 13, 1)], "int"), { values: [{ value: 1, albums: 3 }, { value: 13, albums: 1 }], odd: 0 });
  assert.deepEqual(histogramOf([item("c", "5.1", 2), item("c", "", 4), item("c", 6, 1), item("c", "2.0", -1)], "string"), { values: [{ value: "5.1", albums: 2 }], odd: 2 });
  assert.deepEqual(histogramOf([item("r", 44100n, 2), item("r", 44.1, 1)], "int"), { values: [{ value: 44100, albums: 2 }], odd: 1 });
});
