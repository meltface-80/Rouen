"use strict";
// The review probe's album list (2.0.9, dev/design/native-remote.md §16.8). The owner, 2026-12-12: a run needs the
// album's title and artist as Roon has them, and there was no way to know how Roon lays them out. Opened without a
// run, the probe lists albums of the library exactly as the server named them, each with the link that runs it; with
// &find=…, the albums holding those words. Nothing is sent to the server for the list.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createReviewProbe } = require("../../lib/roon-direct/review-probe");
const { mountRoonReviewProbe, runLink } = require("../../lib/routes/roon-review-probe");

const LIBRARY = [
  { oid: "1", title: "Rumours", artist: "Fleetwood Mac" },
  { oid: "2", title: "Kind of Blue", artist: "Miles Davis" },
  { oid: "3", title: "Bitches Brew", artist: "Miles Davis" },
  { oid: "4", title: "Débâcle", artist: "Les Rita Mitsouko & \"Friends\"" },
  { oid: "5", title: "OK Computer", artist: "Radiohead" },
  { oid: "6", title: "Untitled", artist: "" },
  { oid: "7", title: "Love & Theft? #2", artist: "Bob Dylan" },
];

function probeOf(o = {}) {
  const calls = [];
  const known = new Map((o.library || LIBRARY).map((a) => [a.oid, a]));
  const s = { graph: { objects: new Map(), maxObjects: 200000, watchers: new Set() }, g: { call: async () => { calls.push(1); throw new Error("sent"); } } };
  const probe = createReviewProbe({ link: { session: () => (o.noSession ? null : s) }, inTurn: (fn) => fn(), off: () => o.off || null,
    known: () => (o.unread ? null : known), keyOf: (t, a) => (t ? `${t}||${a}`.toLowerCase() : null) });
  return { probe, calls };
}

/** The route, on a stand-in for express: what one GET answers. */
async function get(probe, query, accept = "application/json") {
  let handler = null;
  mountRoonReviewProbe({ get: (_p, h) => { handler = h; } }, probe);
  const out = { status: 200, headers: {}, body: null, type: null };
  const res = { set: (k, v) => { out.headers[k] = v; return res; }, status: (n) => { out.status = n; return res; },
    json: (b) => { out.body = b; return res; }, type: (t) => { out.type = t; return res; }, send: (b) => { out.body = b; return res; } };
  const req = { query, accepts: (list) => (accept.includes("text/html") && list.includes("html") ? "html" : "json") };
  await handler(req, res);
  return out;
}

test("THE one: each album as the server named it, with the link whose run asks for exactly that album", async () => {
  const { probe, calls } = probeOf();
  const r = await get(probe, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.library, 7);
  const names = r.body.albums.map((a) => a.title);
  assert.deepEqual(names, ["Bitches Brew", "Débâcle", "Kind of Blue", "Love & Theft? #2", "OK Computer", "Rumours", "Untitled"]);
  for (const a of r.body.albums) {
    const u = new URL(a.run, "http://pi:3000");
    assert.equal(u.pathname, "/api/debug/roon-review");
    assert.equal(u.searchParams.get("run"), "1");
    assert.equal(u.searchParams.get("title"), a.title, "the link's title is not the server's");
    assert.equal(u.searchParams.get("artist") || "", a.artist, "the link's artist is not the server's");
  }
  assert.equal(calls.length, 0, "the list asked the server for something");
});

test("&find=: every word in the title or artist, accents and case aside; the count said", async () => {
  const { probe } = probeOf();
  const miles = (await get(probe, { find: "miles  DAVIS" })).body;
  assert.deepEqual(miles.albums.map((a) => a.title), ["Bitches Brew", "Kind of Blue"]);
  assert.equal(miles.matched, 2);
  assert.equal(miles.find, "miles  DAVIS");
  assert.deepEqual((await get(probe, { find: "debacle" })).body.albums.map((a) => a.title), ["Débâcle"]);
  assert.deepEqual((await get(probe, { find: "blue miles" })).body.albums.map((a) => a.title), ["Kind of Blue"]);
  const none = (await get(probe, { find: "zappa" })).body;
  assert.deepEqual([none.matched, none.albums.length], [0, 0]);
});

test("a big library: forty, spread through it in title order, never the first forty only", async () => {
  const library = Array.from({ length: 1000 }, (_, i) => ({ oid: String(i), title: "Album " + String(i).padStart(4, "0"), artist: "A" }));
  const { probe } = probeOf({ library });
  const r = probe.examples({});
  assert.equal(r.albums.length, 40);
  assert.equal(r.albums[0].title, "Album 0000");
  assert.equal(r.albums[39].title, "Album 0975");
  const found = probe.examples({ find: "album" });
  assert.deepEqual([found.matched, found.albums.length, found.albums[39].title], [1000, 40, "Album 0039"]);
});

test("for a browser, a page: a search box and each album a link, every name escaped", async () => {
  const { probe } = probeOf();
  const r = await get(probe, {}, "text/html,application/xhtml+xml");
  assert.equal(r.type, "html");
  assert.match(r.body, /<form method="get" action="\/api\/debug\/roon-review"><input name="find"/);
  assert.ok(r.body.includes(`<a href="${runLink("Kind of Blue", "Miles Davis").replace(/&/g, "&amp;")}">Kind of Blue</a> — Miles Davis`));
  assert.ok(r.body.includes("Les Rita Mitsouko &amp; &quot;Friends&quot;"), "a name went into the page unescaped");
  assert.ok(!r.body.includes('& "Friends"'));
  const json = await get(probe, { format: "json" }, "text/html");
  assert.equal(json.type, null);
  assert.equal(json.body.albums.length, 7);
  const searched = await get(probe, { find: "<b>" }, "text/html");
  assert.ok(searched.body.includes("&lt;b&gt;") && !searched.body.includes("<b>"), "the search words went into the page unescaped");
});

test("no list without native mode, a connection, or a library read on it; nothing sent", async () => {
  for (const [o, want] of [[{ off: "Native mode is off." }, /off/], [{ noSession: true }, /isn't connected/], [{ unread: true }, /hasn't been read/]]) {
    const { probe, calls } = probeOf(o);
    const r = await get(probe, {});
    assert.equal(r.status, 503);
    assert.match(r.body.error, want);
    assert.equal(calls.length, 0);
  }
  assert.equal((await get(null, {})).status, 503);
});
