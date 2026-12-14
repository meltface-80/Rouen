"use strict";
// ---------------------------------------------------------------------------
// L3 of dev/design/labels.md (§6, 2.0.9-t26): Roon's Focus → Labels read by hand and set beside Rouen's labels. The
// three calls go through the guarded client's focusProbe() only; the query info is let go on success and failure;
// the comparison matches labels by Rouen's group key. And the Labels list route moved out of index.js with it.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { guarded, FOCUS_SIG, ALLOWED, SIG } = require("../../lib/roon-direct/methods");
const { createLabelFocusProbe, rouenLabelsOf, compareLabels, histogramOf, readingOf, queryInfoArgs, labelsArgs } = require("../../lib/roon-direct/label-focus");
const { BinaryWriter, BinaryReader } = require("../../lib/roon-direct/wire");
const { ALBUM_QUERY_CRITERIA } = require("../../lib/roon-direct/schemas");

const { mountLabelsList } = require("../../lib/routes/labels-list");
const { mountRoonLabelFocus } = require("../../lib/routes/roon-label-focus");

const T = "Sooloos.Broker.Api.HistogramItem<string>";
/** A histogram item as the graph reads an inline struct: members by full name. */
const item = (value, count, priority = false) => ({ $type: T, [`System.String ${T}::Value`]: value, [`int ${T}::Count`]: count, [`bool ${T}::IsPriority`]: priority });
/** A cheap group key, as labelGroupKey would give for these names. */
const gk = (n) => n.toLowerCase().replace(/\s+records$/, "").replace(/[^a-z0-9]/g, "");

test("the allowlist: the Focus probe's three calls through focusProbe(), GetLabels only there, and focusProbe() takes nothing else", () => {
  // GetAlbumQueryInfo and Dispose joined the general allowlist in 2.0.10-t3 (shelf-focus.md §4.1); GetLabels did not.
  assert.ok(!ALLOWED.has(FOCUS_SIG.labels), "on the general allowlist: " + FOCUS_SIG.labels);
  assert.ok(ALLOWED.has(FOCUS_SIG.queryInfo) && ALLOWED.has(FOCUS_SIG.dispose), "Roon's Focus read's two calls");
  const sent = [];
  const remoting = { call: (_o, s) => { sent.push(s); return Promise.resolve({}); }, callNoReply: (_o, s) => { sent.push(s); return true; } };
  const g = guarded(/** @type {any} */ (remoting));
  assert.throws(() => g.call(1n, FOCUS_SIG.labels, Buffer.alloc(0)), /not on the allowlist/);
  assert.throws(() => g.callNoReply(1n, FOCUS_SIG.labels, Buffer.alloc(0)), /not on the allowlist/);
  const f = g.focusProbe();
  for (const off of [SIG.albumQuery, SIG.albumDispose, SIG.addToLibrary, "Sooloos.Broker.Api.AlbumQueryInfo::add_Changed(System.Action<Sooloos.Broker.Api.AlbumQueryInfo>)",
    "Sooloos.Broker.Api.LocalLibrary::GetAlbumQueryInfo(System.Sooid, Sooloos.Broker.Api.AlbumQueryCriteria, Base.ResultCallback<Sooloos.Broker.Api.AlbumQueryInfo>)"]) {
    assert.throws(() => f.call(1n, off, Buffer.alloc(0)), /not on the Focus probe's allowlist/);
  }
  assert.deepEqual(sent, [], "refused before a byte left");
  f.call(2n, FOCUS_SIG.queryInfo, Buffer.alloc(0));
  f.call(3n, FOCUS_SIG.labels, Buffer.alloc(0));
  f.callNoReply(3n, FOCUS_SIG.dispose, Buffer.alloc(0));
  assert.deepEqual(sent, [FOCUS_SIG.queryInfo, FOCUS_SIG.labels, FOCUS_SIG.dispose]);
  assert.deepEqual(g.log, sent, "recorded like every other call");
});

test("focusProbe() is called from label-focus.js alone (this route only)", () => {
  const root = path.join(__dirname, "../..");
  const callers = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".js")) {
        // The name alone, however it is reached (g.focusProbe (), g["focusProbe"](), a destructured copy).
        const n = (fs.readFileSync(p, "utf8").match(/focusProbe/g) || []).length;
        if (n) callers.push([path.relative(root, p), n]);
      }
    }
  };
  walk(path.join(root, "lib"));
  const n = (fs.readFileSync(path.join(root, "index.js"), "utf8").match(/focusProbe/g) || []).length;
  if (n) callers.push(["index.js", n]);
  const methods = callers.find(([f]) => f === "lib/roon-direct/methods.js");
  assert.deepEqual(callers.map(([f]) => f).sort(), ["lib/roon-direct/label-focus.js", "lib/roon-direct/methods.js"]);
  assert.equal(methods && methods[1], 3, "methods.js names it in its header, at its comment and its definition, and nowhere else");
});

test("histogramOf: names and counts; an item of another form said member by member, not dropped", () => {
  const h = histogramOf([item("Warp Records", 12, true), item("ECM", 3), item(null, 40), { $type: T, [`int ${T}::Count`]: 2, [`System.Object ${T}::Value`]: Buffer.from("ab") }]);
  assert.deepEqual(h.labels, [{ name: "Warp Records", albums: 12, priority: true }, { name: "ECM", albums: 3, priority: false }, { name: "", albums: 40, priority: false }]);
  assert.equal(h.odd.length, 1);
  assert.deepEqual(h.odd[0].members, ["Count", "Value"]);
  assert.deepEqual(h.odd[0].value, { bytes: 2 });
  // A member an inline struct leaves out is its default: no Value is the unlabelled bucket, no Count is 0.
  assert.deepEqual(histogramOf([{ $type: T, [`int ${T}::Count`]: 5 }, { $type: T, [`System.String ${T}::Value`]: "Rare" }]).labels,
    [{ name: "", albums: 5, priority: false }, { name: "Rare", albums: 0, priority: false }]);
});

test("rouenLabelsOf: each group with its album count; an album under two labels counted once as labelled", () => {
  const map = new Map([["warp", { display: "Warp", albums: [{ offset: 1 }, { offset: 2 }] }], ["ecm", { display: "ECM", albums: [{ offset: 2 }] }]]);
  const r = rouenLabelsOf({ map, building: true }, 10);
  assert.deepEqual({ ...r, notes: undefined }, { groups: [{ key: "warp", name: "Warp", albums: 2 }, { key: "ecm", name: "ECM", albums: 1 }], albums: 10, labelled: 2, scanning: true, notes: undefined });
  assert.deepEqual(r.notes, ["Rouen's label scan is running: its counts are still growing."]);
});

test("rouenLabelsOf: says why Rouen's side may be short — Labels off, never scanned, waiting for Roon; nothing when whole", () => {
  const map = new Map();
  assert.match(rouenLabelsOf({ map, builtAt: 5 }, 1, false).notes.join(" "), /Labels is off in Settings/);
  assert.match(rouenLabelsOf({ map, builtAt: 0 }, 1).notes.join(" "), /hasn't run since Rouen started/);
  assert.match(rouenLabelsOf({ map, builtAt: 5, waitingForRoon: true }, 1).notes.join(" "), /waiting for Roon's labels/);
  assert.deepEqual(rouenLabelsOf({ map, builtAt: 5 }, 1).notes, []);
});

test("compareLabels: matched by Rouen's group key; differing, only Roon's, only Rouen's", () => {
  const rouen = { groups: [{ key: "warp", name: "Warp", albums: 5 }, { key: "ecm", name: "ECM", albums: 3 }, { key: "4ad", name: "4AD", albums: 2 }], albums: 20, labelled: 10, scanning: false };
  const c = compareLabels([{ name: "Warp Records", albums: 4 }, { name: "Warp", albums: 3 }, { name: "ECM", albums: 3 }, { name: "Sub Pop", albums: 6 }, { name: "Domino", albums: 1 }], rouen, gk);
  assert.deepEqual(c.inBoth, { sameCount: 1, differingCount: 1, differing: [{ label: "Warp", roon: 7, rouen: 5, roonNames: ["Warp Records", "Warp"] }] });
  assert.deepEqual(c.onlyRoon, { count: 2, albums: 7, labels: [{ label: "Sub Pop", albums: 6 }, { label: "Domino", albums: 1 }] });
  assert.deepEqual(c.onlyRouen, { count: 1, albums: 2, labels: [{ label: "4AD", albums: 2 }] });
  assert.equal(c.roonUnnamedAlbums, undefined);
  assert.equal(compareLabels([{ name: "!!!", albums: 2 }], rouen, gk).roonUnnamedAlbums, 2, "a name with no key is counted apart");
});

test("readingOf: says whether the list may be capped and whether an album counts under two labels", () => {
  const ls = (n, each) => Array.from({ length: n }, (_, i) => ({ name: "L" + i, albums: each }));
  assert.match(readingOf(ls(100, 1), 500).mayBeCapped, /round number: the list may be cut short/);
  assert.match(readingOf(ls(37, 1), 500).mayBeCapped, /no sign of a cap/);
  assert.match(readingOf(ls(60, 1), 500).mayBeCapped, /no sign of a cap/, "a long list is not a capped one");
  assert.match(readingOf(ls(3, 4), 10).twoLabels, /^Yes: the counts add up to 12, more than the 10 albums/);
  assert.match(readingOf(ls(3, 3), 10).twoLabels, /^Not shown: the counts add up to 9 of 10/);
  assert.match(readingOf(ls(2, 5), 10).twoLabels, /^Not shown: the counts add up to 10 of 10/, "as many as the albums proves nothing");
  assert.match(readingOf(ls(3, 3), null).twoLabels, /^Unknown/);
  const r = readingOf([{ name: "", albums: 4 }, { name: "A", albums: 6 }], 10);
  assert.equal(r.emptyValueAlbums, 4);
  assert.equal(r.albumsLabelled, 6);
  assert.equal(r.albumsLabelledWhy, undefined);
  assert.match(readingOf(ls(3, 3), 10).albumsLabelledWhy, /gave no bucket of albums with none/);
  assert.match(readingOf([], 10).mayBeCapped, /^Nothing came/, "an empty answer is not \"no sign of a cap\"");
  assert.match(readingOf(ls(99, 1), 500, 100).mayBeCapped, /100 items came, a round number/, "what came, odd items and the empty bucket too");
});

/**
 * A fake session: the query info arrives pushed with its FilteredTotalCount; GetLabels answers a LengthPrefixed list
 * the fake graph reads back as `items`.
 */
function fakeSession(o = {}) {
  const sent = [];
  const argsOf = [];
  const objects = new Map();
  const forgotten = [];
  const items = o.items || [item("Warp Records", 4), item("ECM", 3)];
  const remoting = {
    defineType: () => 7,
    uncertain: "",
    call: async (oid, sig, args) => {
      sent.push([String(oid), sig]);
      argsOf.push(args);
      if (sig === FOCUS_SIG.queryInfo) {
        if (o.refuse) return { success: false, status: "NotFound" };
        if (o.pushed !== false) objects.set("90", { oid: 90n, typeName: "AlbumQueryInfo", loaded: true, fields: { "int Sooloos.Broker.Api.AlbumQueryInfo::FilteredTotalCount": o.total ?? 9 } });
        return { success: true, payload: new BinaryWriter().long(90).toBuffer() };
      }
      if (sig === FOCUS_SIG.labels) {
        if (o.labelsThrow) throw new Error("unanswered");
        if (o.labelsRefuse) return { success: false, status: "InvalidRequest" };
        if (o.undecodable) return { success: true, payload: Buffer.from([0x7f]) };
        const inner = new BinaryWriter().flexInt(items.length);
        items.forEach((_, i) => inner.flexInt(i));
        const b = inner.toBuffer();
        return { success: true, payload: new BinaryWriter().integer(b.length).bytes(b).toBuffer() };
      }
      throw new Error("unexpected " + sig);
    },
    callNoReply: (oid, sig) => { sent.push([String(oid), sig]); if (o.noReplyThrows) throw new Error("socket gone"); return o.closed ? false : true; },
  };
  const g = guarded(/** @type {any} */ (remoting));
  const graph = { maxObjects: 1e6, objects, get: (oid) => objects.get(String(oid)), forget: (oid) => { forgotten.push(String(oid)); objects.delete(String(oid)); },
    readValue: (r) => items[r.flexInt()] };
  const session = { g, graph, root: { library: { oid: 5n }, profileId: Buffer.from("aa", "hex"), profiles: [] } };
  return { session, sent, forgotten, argsOf };
}

const deps = (s, more = {}) => ({ link: { session: () => s }, inTurn: (fn) => fn(), off: () => null, profile: () => null, settleMs: 200, ...more });
const ROUEN = { groups: [{ key: "warp", name: "Warp", albums: 4 }, { key: "4ad", name: "4AD", albums: 1 }], albums: 9, labelled: 5, scanning: false, notes: [] };

test("a run: query info on the library, its labels, compared; let go once on the server and on this side", async () => {
  const f = fakeSession();
  const out = await createLabelFocusProbe(deps(f.session)).run({ rouen: ROUEN, groupKey: gk });
  assert.equal(out.error, undefined);
  assert.deepEqual(f.sent, [["5", FOCUS_SIG.queryInfo], ["90", FOCUS_SIG.labels], ["90", FOCUS_SIG.dispose]], "on the Library, then the object; Changed never added to");
  assert.deepEqual(f.forgotten, ["90"]);
  assert.equal(out.disposed, "sent");
  // The arguments: the profile's Sooid, then an AlbumQueryCriteria inline struct (no VirtualQueryParameters after it);
  // GetLabels' text filter the empty string.
  const r = new BinaryReader(f.argsOf[0]);
  assert.deepEqual(r.sooid(), Buffer.from("aa", "hex"));
  assert.equal(r.long(), 1n, "an inline struct");
  assert.equal(r.flexInt(), 7, "of the type the connection defined for the criteria");
  const members = ALBUM_QUERY_CRITERIA.members.map(([name]) => name.split("::")[1]);
  assert.deepEqual(r.bytes(r.flexInt()), new BinaryWriter().flexInt(members.indexOf("UiLanguage") + 1).string("en")
    .flexInt(members.indexOf("IncludeHidden") + 1).boolean(true).flexInt(0).toBuffer(), "the language, and hidden albums too (§19.6)");
  assert.equal(r.remaining, 0, "nothing after the criteria");
  assert.deepEqual(f.argsOf[0], queryInfoArgs(f.session.g, Buffer.from("aa", "hex")));
  assert.deepEqual(f.argsOf[1], new BinaryWriter().string("").toBuffer());
  assert.deepEqual(labelsArgs(), new BinaryWriter().string("").toBuffer());
  assert.equal(out.roon.albums, 9);
  assert.equal(out.roon.labels, 2);
  assert.deepEqual(out.roon.object.members, ["FilteredTotalCount"]);
  assert.deepEqual(out.compared.inBoth.sameCount, 1);
  assert.deepEqual(out.compared.onlyRoon.labels, [{ label: "ECM", albums: 3 }]);
  assert.deepEqual(out.compared.onlyRouen.labels, [{ label: "4AD", albums: 1 }]);
  assert.deepEqual(out.rouen, { labels: 2, albums: 9, albumsLabelled: 5 });
  assert.match(out.roon.albumsLabelledWhy || out.reading.albumsLabelledWhy, /no bucket/);
  assert.match(out.reading.twoLabels, /^Not shown: the counts add up to 7 of 9/);
});

test("a run whose labels call fails still lets the query info go; a refused query info opens nothing to let go", async () => {
  const f = fakeSession({ labelsThrow: true });
  await assert.rejects(createLabelFocusProbe(deps(f.session)).run({ rouen: ROUEN, groupKey: gk }), /unanswered/);
  assert.deepEqual(f.sent.at(-1), ["90", FOCUS_SIG.dispose]);
  assert.deepEqual(f.forgotten, ["90"]);
  for (const bad of [{ labelsRefuse: true }, { undecodable: true }]) {
    const b = fakeSession(bad);
    const o = await createLabelFocusProbe(deps(b.session)).run({ rouen: ROUEN, groupKey: gk });
    assert.match(o.error, bad.labelsRefuse ? /refused the labels \("InvalidRequest"\)/ : /labels couldn't be read/);
    assert.deepEqual(b.sent.filter(([, s]) => s === FOCUS_SIG.dispose), [["90", FOCUS_SIG.dispose]], "let go exactly once");
    assert.deepEqual(b.forgotten, ["90"]);
    assert.equal(o.disposed, "sent");
  }
  const t = fakeSession({ noReplyThrows: true });
  const ot = await createLabelFocusProbe(deps(t.session)).run({ rouen: ROUEN, groupKey: gk });
  assert.equal(ot.disposed, "not sent: socket gone", "said, not raised over the answer");
  assert.deepEqual(t.forgotten, ["90"], "this side's copy let go first");
  assert.equal(ot.roon.labels, 2);
  const c = fakeSession({ closed: true });
  assert.equal((await createLabelFocusProbe(deps(c.session)).run({ rouen: ROUEN, groupKey: gk })).disposed, "not sent: the connection had closed");
  const r = fakeSession({ refuse: true });
  const out = await createLabelFocusProbe(deps(r.session)).run({ rouen: ROUEN, groupKey: gk });
  assert.match(out.error, /refused the album query info \("NotFound"\)/);
  assert.deepEqual(r.sent, [["5", FOCUS_SIG.queryInfo]]);
});

test("a query info never pushed: said so, its count unknown, the labels still read, and let go", async () => {
  const f = fakeSession({ pushed: false });
  const out = await createLabelFocusProbe(deps(f.session)).run({ rouen: ROUEN, groupKey: gk });
  assert.deepEqual(out.roon.object, { arrived: false });
  assert.equal(out.roon.albums, null);
  assert.match(out.reading.twoLabels, /^Unknown/);
  assert.deepEqual(f.sent.at(-1), ["90", FOCUS_SIG.dispose]);
});

test("refusals before any call: native mode off, not connected, one run at a time", async () => {
  const f = fakeSession();
  assert.deepEqual(await createLabelFocusProbe(deps(f.session, { off: () => "Native mode is off." })).run({ rouen: ROUEN, groupKey: gk }), { error: "Native mode is off.", status: 503 });
  assert.equal((await createLabelFocusProbe(deps(null)).run({ rouen: ROUEN, groupKey: gk })).status, 503);
  let release;
  const p = createLabelFocusProbe(deps(f.session, { inTurn: (fn) => new Promise((r) => { release = () => r(fn()); }) }));
  const first = p.run({ rouen: ROUEN, groupKey: gk });
  assert.equal((await p.run({ rouen: ROUEN, groupKey: gk })).status, 409);
  release();
  await first;
  assert.deepEqual(f.sent.filter(([, s]) => s === FOCUS_SIG.queryInfo).length, 1);
});

/** A minimal app: the handlers by path, and a response that records what was sent. */
function fakeApp() {
  const routes = {};
  return { routes, get: (p, h) => { routes[p] = h; } };
}
const fakeRes = () => { const r = { code: 200, body: null, headers: {} }; return Object.assign(r, { status: (c) => { r.code = c; return r; }, json: (b) => { r.body = b; return r; }, set: (k, v) => { r.headers[k] = v; } }); };

test("the route: without run=1 it asks nothing; with it, Rouen's labels index goes to the probe", async () => {
  const app = fakeApp();
  let asked = null;
  const map = new Map([["warp", { display: "Warp", albums: [{ offset: 1 }] }]]);
  mountRoonLabelFocus(app, { probe: () => ({ run: async (o) => { asked = o; return { ok: true }; } }), labels: () => ({ map, builtAt: 1 }), albums: () => ({ count: 3 }), groupKey: gk, enabled: () => false });
  const h = app.routes["/api/debug/roon-label-focus"];
  let res = fakeRes();
  await h({ query: {} }, res);
  assert.equal(res.body.ran, false);
  assert.equal(asked, null);
  res = fakeRes();
  await h({ query: { run: "1" } }, res);
  assert.deepEqual(res.body, { ok: true });
  assert.deepEqual({ ...asked.rouen, notes: asked.rouen.notes.length }, { groups: [{ key: "warp", name: "Warp", albums: 1 }], albums: 3, labelled: 1, scanning: false, notes: 1 });
  assert.match(asked.rouen.notes[0], /Labels is off/, "the switch reaches the answer");
  assert.equal(asked.groupKey, gk);
  const none = fakeApp();
  mountRoonLabelFocus(none, { probe: () => null, labels: () => ({ map }), albums: () => ({ count: 3 }), groupKey: gk, enabled: () => true });
  res = fakeRes();
  await none.routes["/api/debug/roon-label-focus"]({ query: { run: "1" } }, res);
  assert.equal(res.code, 503);
});

test("the Labels list (moved out of index.js): the lazy trigger waits while the scan waits for Roon, and Labels off asks nothing", () => {
  const li = { map: new Map([["warp", { display: "Warp", albums: [{}, {}] }]]), building: false, waitingForRoon: false, builtAt: 0, progress: 0, count: 1 };
  let scans = 0, enabled = true;
  const app = fakeApp();
  mountLabelsList(app, { connected: () => ({}), enabled: () => enabled, labels: () => li, albums: () => ({ count: 5 }), seed: () => {}, scan: async () => { scans++; },
    rescanMs: 1000, merges: new Map(), debug: false });
  const h = app.routes["/api/filters/labels"];
  let res = fakeRes();
  h({ query: {} }, res);
  assert.equal(scans, 1, "never built: a scan");
  assert.deepEqual(res.body.labels.map((l) => [l.title, l.subtitle]), [["Warp", "2 albums"]]);
  li.waitingForRoon = true;
  h({ query: {} }, fakeRes());
  assert.equal(scans, 1, "waiting for Roon's labels: no second scan");
  enabled = false;
  li.waitingForRoon = false;
  res = fakeRes();
  h({ query: {} }, res);
  assert.equal(scans, 1);
  assert.deepEqual(res.body, { labels: [], scanning: false, progress: 0 });
});

test("index.js wires the probe with the Labels screen's key, the user's merges followed, and the Labels switch", () => {
  const src = require("../lib/extract").indexSource();
  assert.match(src, /mountRoonLabelFocus\(app, \{ probe: \(\) => roonDirect\.labelFocus, labels: \(\) => labelsIndex, albums: \(\) => albumIndex, groupKey: \(name\) => canonicalLabelGroupKey\(name\) \|\| "", enabled: \(\) => labelsEnabled \}\);/);
  assert.match(src, /function canonicalLabelGroupKey\(labelName\) \{\n  let gk = labelGroupKey\(labelName\);\n  if \(!gk\) return null;\n  const merge = labelMerges\.get\(gk\);\n  return merge \? merge\.targetKey : gk;\n\}/);
});

test("a run with an unlabelled bucket and an odd item: both counted as what came, the bucket shown as (no label)", async () => {
  const odd = { $type: T, [`int ${T}::Count`]: 1, [`System.Object ${T}::Value`]: Buffer.from("x") };
  const f = fakeSession({ items: [item("Warp", 4), item(null, 5), odd], total: 9 });
  const out = await createLabelFocusProbe(deps(f.session)).run({ rouen: ROUEN, groupKey: gk });
  assert.equal(out.reading.items, 3, "every item that came");
  assert.equal(out.roon.labels, 1);
  assert.equal(out.roon.oddItems.count, 1);
  assert.equal(out.roon.albumsLabelled, 4);
  assert.deepEqual(out.roonLabels.map((l) => l.name), ["(no label)", "Warp"]);
});
