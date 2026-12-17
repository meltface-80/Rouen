"use strict";
// ---------------------------------------------------------------------------
// The kept track lists (public/track-cache.js, 2.0.10-t41, dev/design/device-cache.md §3.1): an album's track list as
// last read whole, by the album as it was opened (title, artist, cover's key); room for 300 and 1,000,000 characters,
// the one opened longest ago out first; a list over 50,000 characters never kept; the page's storage full: lost
// entries, then the oldest, dropped, but no more than the new list needs, and nothing kept (no throw) when it still
// won't fit; short, empty and mid-change answers never kept; a forgotten album reads as none. A box set's own list
// (2.1.2-t16) keeps each row's disc and the box's discs, read back only when whole.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "../../public/track-cache.js"), "utf8");

/** A localStorage of `quota` characters (keys and values), throwing as a browser's does when full (the old value stays). */
function storage(quota = Infinity) {
  const m = new Map();
  const used = () => [...m].reduce((n, [k, v]) => n + k.length + v.length, 0);
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem(k, v) {
      const was = m.get(k);
      m.set(k, String(v));
      if (used() > quota) {
        if (was === undefined) m.delete(k); else m.set(k, was);
        throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
      }
    },
    removeItem: (k) => { m.delete(k); },
    used,
    map: m,
  };
}

/** @param {any} store @param {{ offline?: boolean }} [html] offline.js's "rouen-offline": the app answering from the phone */
function load(store, html = {}) {
  const window = { localStorage: store };
  const document = { documentElement: { classList: { contains: (c) => c === "rouen-offline" && !!html.offline } } };
  vm.runInNewContext(SRC, { window, document, JSON, Set, Array, String });
  const C = window.RouenTrackCache;
  // what it reads back, as plain objects of this realm (the module runs in its own)
  return Object.assign({}, C, { read: (at) => JSON.parse(JSON.stringify(C.read(at))) });
}

const id = (title, subtitle = "Joni Mitchell", image_key) => ({ title, subtitle, image_key });
const answer = (...titles) => ({ tracks: titles.map((t) => ({ title: t, subtitle: "Joni Mitchell", seconds: 200 })) });
const names = (s) => JSON.parse(s.getItem("rra-tracks-index")).map((e) => JSON.parse(e[0])[0]);
const ours = (s) => [...s.map.keys()].filter((k) => k.startsWith("rra-tracks:"));

test("THE one: an album's list as last read whole, read back by the album as it was opened", () => {
  const s = storage(), C = load(s);
  assert.equal(C.read(id("Blue")), null, "nothing kept yet");
  assert.equal(C.keep(id("Blue"), answer("All I Want", "My Old Man")), true);
  assert.deepEqual(C.read(id("Blue")), [{ title: "All I Want", subtitle: "Joni Mitchell" }, { title: "My Old Man", subtitle: "Joni Mitchell" }],
    "titles and second lines only");
  assert.equal(C.read(id("Blue", "Joni Mitchel")), null, "another artist is another album");
  assert.equal(C.read(id("Blue", "")), null);
  assert.equal(C.keep(id("Blue"), answer("All I Want")), true, "kept again, the newer list");
  assert.deepEqual(C.read(id("Blue")).map((t) => t.title), ["All I Want"]);
  assert.deepEqual(names(s), ["Blue"], "named once");
  assert.equal(C.keep(id(""), answer("x")), false, "no title, nothing to key it by");
  assert.equal(C.read(id("")), null);
});

test("albums of one title by one artist, told apart by their covers (a self-titled run)", () => {
  const s = storage(), C = load(s);
  C.keep(id("Peter Gabriel", "Peter Gabriel", "car"), answer("Moribund the Burgermeister"));
  C.keep(id("Peter Gabriel", "Peter Gabriel", "scratch"), answer("On the Air"));
  assert.deepEqual(C.read(id("Peter Gabriel", "Peter Gabriel", "car")).map((t) => t.title), ["Moribund the Burgermeister"]);
  assert.deepEqual(C.read(id("Peter Gabriel", "Peter Gabriel", "scratch")).map((t) => t.title), ["On the Air"]);
  assert.equal(C.read(id("Peter Gabriel", "Peter Gabriel")), null, "opened with no cover: neither one's");
});

test("never kept: a short answer, an empty one, one read while the library was changing, none at all", () => {
  const s = storage(), C = load(s);
  assert.equal(C.keep(id("Blue"), Object.assign(answer("a"), { partial: true })), false);
  assert.equal(C.keep(id("Blue"), Object.assign(answer("a"), { library_moved: true })), false);
  assert.equal(C.keep(id("Blue"), answer()), false);
  assert.equal(C.keep(id("Blue"), {}), false);
  assert.equal(C.keep(id("Blue"), null), false);
  assert.equal(s.map.size, 0, "nothing written");
  assert.equal(C.read(id("Blue")), null);
});

test("2.0.10-t44: never kept while the Android app answers from the phone (offline.js): a download's list is not Rouen's", () => {
  const s = storage(), html = { offline: false };
  const C = load(s, html);
  assert.equal(C.keep(id("Blue"), answer("All I Want", "My Old Man")), true);
  html.offline = true;
  assert.equal(C.keep(id("Blue"), answer("All I Want")), false);
  assert.equal(C.keep(id("Court and Spark"), answer("Help Me")), false);
  assert.deepEqual(C.read(id("Blue")).map((t) => t.title), ["All I Want", "My Old Man"], "Rouen's list stays");
  assert.equal(C.read(id("Court and Spark")), null);
  html.offline = false;
  assert.equal(C.keep(id("Court and Spark"), answer("Help Me")), true, "Rouen back: kept as before");
});

test("the room: 300 albums; the 301st pushes out the one opened longest ago, and one kept again moves to the front", () => {
  const s = storage(), C = load(s);
  assert.equal(C.ROOM, 300);
  for (let i = 0; i < 300; i++) C.keep(id("A" + i), answer("t" + i));
  C.keep(id("A0"), answer("t0"));                     // A0 opened again: now the newest
  C.keep(id("A300"), answer("t300"));                 // one over the room
  assert.equal(C.read(id("A1")), null, "the one opened longest ago is gone");
  assert.ok(C.read(id("A0")), "the one opened again stays");
  assert.ok(C.read(id("A2")) && C.read(id("A300")));
  assert.equal(ours(s).length, 300, "never more than the room");
});

test("the budget: 1,000,000 characters between them, the oldest out first; a list over 50,000 never kept", () => {
  const s = storage(), C = load(s);
  assert.deepEqual([C.BUDGET, C.MAX_ONE], [1000000, 50000]);
  for (let i = 0; i < 25; i++) assert.equal(C.keep(id("Box" + i), answer("x".repeat(40000))), true);
  assert.equal(C.read(id("Box0")), null, "25 of about 40,000 are over the budget: the first went");
  assert.ok(C.read(id("Box1")) && C.read(id("Box24")));
  const total = ours(s).reduce((n, k) => n + k.length + s.getItem(k).length, 0);
  assert.ok(total <= 1000000, "within the budget: " + total);
  assert.equal(JSON.parse(s.getItem("rra-tracks-index")).reduce((n, e) => n + e[1], 0), total, "the index's sizes are the entries'");

  assert.equal(C.keep(id("Huge"), answer("short")), true);
  assert.equal(C.keep(id("Huge"), answer("y".repeat(60000))), false, "too big");
  assert.equal(C.read(id("Huge")), null, "nor its older list, no longer the album's");
  assert.ok(!names(s).includes("Huge"));
  assert.ok(C.read(id("Box1")) && C.read(id("Box24")), "nothing else dropped for it");
});

test("the page's storage full: the oldest dropped, and only as many as the new list needs", () => {
  const s = storage(900), C = load(s);
  s.setItem("rra-home-cache-v1", "h".repeat(100));      // someone else's entry, never dropped
  for (const [n, c] of [["Old", "a"], ["Mid", "b"], ["Late", "c"]]) assert.equal(C.keep(id(n), answer(c.repeat(100))), true);
  assert.equal(C.keep(id("New"), answer("d".repeat(150))), true, "fits once the oldest goes");
  assert.equal(C.read(id("Old")), null, "the oldest dropped");
  assert.ok(C.read(id("Mid")) && C.read(id("Late")) && C.read(id("New")), "and only it");
  assert.deepEqual(names(s), ["New", "Late", "Mid"]);
  assert.equal(s.getItem("rra-home-cache-v1"), "h".repeat(100), "only its own entries dropped");
});

test("a list that won't fit even with every older one gone: not kept, no throw, the index names only what is there", () => {
  const s = storage(900), C = load(s);
  s.setItem("rra-home-cache-v1", "h".repeat(100));
  for (const [n, c] of [["Old", "a"], ["Mid", "b"]]) C.keep(id(n), answer(c.repeat(100)));
  s.setItem("other", "o".repeat(900 - s.used() - "other".length));   // the page's storage now exactly full
  C.keep(id("Huge"), answer("y"));                                     // a short list of it, kept before
  assert.doesNotThrow(() => assert.equal(C.keep(id("Huge"), answer("z".repeat(600))), false));
  assert.equal(C.read(id("Huge")), null, "not kept: not even its older list");
  for (const n of names(s)) assert.ok(C.read(id(n)), n + " is named and there");
  assert.equal(s.getItem("rra-home-cache-v1"), "h".repeat(100));
});

test("room for one: the one kept before goes so the new one fits", () => {
  const s = storage(300), C = load(s);
  assert.equal(C.keep(id("First"), answer("a".repeat(100))), true);
  assert.equal(C.keep(id("Second"), answer("b".repeat(100))), true);
  assert.equal(C.read(id("First")), null);
  assert.ok(C.read(id("Second")));
});

test("entries no index names (the index lost) are swept first to make room", () => {
  const s = storage(500), C = load(s);
  C.keep(id("Lost"), answer("a".repeat(150)));
  s.removeItem("rra-tracks-index");                     // its index gone: the entry is no longer named
  assert.equal(C.keep(id("Mine"), answer("b".repeat(60))), true);
  assert.equal(C.keep(id("New"), answer("c".repeat(150))), true, "fits once the lost entry is swept");
  assert.equal(C.read(id("Lost")), null);
  assert.ok(C.read(id("Mine")), "a named entry is not dropped while a lost one could go");
});

test("forget: the album reads as none, the others stay; corrupt entries and storage that throws read as none", () => {
  const s = storage(), C = load(s);
  C.keep(id("Blue"), answer("a"));
  C.keep(id("Hejira"), answer("b"));
  C.forget(id("Blue"));
  assert.equal(C.read(id("Blue")), null);
  assert.ok(C.read(id("Hejira")));
  assert.deepEqual(names(s), ["Hejira"]);
  const keyOf = (t) => "rra-tracks:" + JSON.stringify([t, "Joni Mitchell", ""]);
  s.setItem(keyOf("Bad"), "{not json");
  assert.equal(C.read(id("Bad")), null);
  s.setItem(keyOf("Odd"), JSON.stringify({ tracks: [["a", 1]] }));
  assert.equal(C.read(id("Odd")), null, "a row that is not two strings");
  s.setItem("rra-tracks-index", "{not json");
  assert.equal(C.keep(id("Court"), answer("c")), true, "a corrupt index starts again");
  s.setItem("rra-tracks-index", JSON.stringify([42, null, ["x"], [JSON.stringify(["Court", "Joni Mitchell", ""]), 60]]));
  assert.equal(C.keep(id("Blue"), answer("a")), true);
  assert.deepEqual(names(s), ["Blue", "Court"], "what is not a name and a size is left out");

  const blocked = {};
  Object.defineProperty(blocked, "localStorage", { get() { throw new Error("SecurityError"); } });
  vm.runInNewContext(SRC, { window: blocked, JSON, Set, Array, String });
  assert.equal(blocked.RouenTrackCache.read(id("Blue")), null);
  assert.equal(blocked.RouenTrackCache.keep(id("Blue"), answer("a")), false);
  assert.doesNotThrow(() => blocked.RouenTrackCache.forget(id("Blue")));
});

// A box set's own list (2.1.2-t16, dev/design/box-sets.md §3): each row's disc and the box's discs kept with it, so its
// rows show under their discs' lines at once; read back only when every row's disc is one of the box's.
const boxAnswer = () => ({
  tracks: [{ title: "One", subtitle: "Deep Purple", disc: 1 }, { title: "Two", subtitle: "Deep Purple", disc: 1 }, { title: "Three", subtitle: "Deep Purple", disc: 2 }],
  box: [{ n: 1, title: "Fireball" }, { n: 3, title: null }],
});
const plain = (v) => (v === null ? null : JSON.parse(JSON.stringify(v)));

test("THE box: a box set's rows kept with their discs, and its discs (Roon's number, the title or none)", () => {
  const s = storage(), C = load(s);
  assert.equal(C.keep(id("Box of Fire", "Deep Purple"), boxAnswer()), true);
  assert.deepEqual(C.read(id("Box of Fire", "Deep Purple")), [
    { title: "One", subtitle: "Deep Purple", disc: 1 }, { title: "Two", subtitle: "Deep Purple", disc: 1 }, { title: "Three", subtitle: "Deep Purple", disc: 2 },
  ]);
  assert.deepEqual(plain(C.box(id("Box of Fire", "Deep Purple"))), [{ n: 1, title: "Fireball" }, { n: 3, title: null }]);
  C.keep(id("Blue"), answer("All I Want"));
  assert.equal(C.box(id("Blue")), null, "any other album: none");
  assert.equal(C.box(id("Hejira")), null, "nothing kept: none");
});

test("a box set's discs not kept: a disc's own page, one disc, a row with no disc or one past the box's", () => {
  const s = storage(), C = load(s);
  const dp = (t) => id(t, "Deep Purple");
  assert.equal(C.keep(Object.assign(dp("Disc page"), { disc: 2 }), boxAnswer()), true);
  assert.deepEqual(C.read(Object.assign(dp("Disc page"), { disc: 2 })).map((r) => r.disc), [undefined, undefined, undefined], "a disc's page keeps its own rows");
  assert.equal(C.box(Object.assign(dp("Disc page"), { disc: 2 })), null);
  for (const [name, change] of [
    ["One disc", (a) => { a.box = a.box.slice(0, 1); a.tracks[2].disc = 1; }],
    ["No box", (a) => { delete a.box; }],
    ["No disc", (a) => { delete a.tracks[2].disc; }],
    ["Past it", (a) => { a.tracks[2].disc = 3; }],
    ["Disc nought", (a) => { a.tracks[0].disc = 0; }],
  ]) {
    const a = boxAnswer();
    change(a);
    assert.equal(C.keep(dp(name), a), true, name);
    assert.deepEqual(C.read(dp(name)).map((r) => Object.keys(r).length), [2, 2, 2], name + ": the rows only");
    assert.equal(C.box(dp(name)), null, name);
    assert.equal(JSON.parse(s.getItem("rra-tracks:" + JSON.stringify([name, "Deep Purple", ""]))).box, undefined, name + ": no discs stored");
  }
});

test("a box set's kept discs read as none unless whole: too few, not number and title, a row past them or with none", () => {
  const s = storage(), C = load(s);
  const keyOf = (t) => "rra-tracks:" + JSON.stringify([t, "Deep Purple", ""]);
  const put = (t, v) => s.setItem(keyOf(t), JSON.stringify(v));
  const rows = [["One", "Deep Purple", 1], ["Three", "Deep Purple", 2]];
  put("Good", { tracks: rows, box: [[1, "Fireball"], [3, null]] });
  assert.deepEqual(plain(C.box(id("Good", "Deep Purple"))), [{ n: 1, title: "Fireball" }, { n: 3, title: null }], "the one that reads");
  put("Short", { tracks: [["One", "Deep Purple", 1]], box: [[1, "Fireball"]] });
  put("Number", { tracks: rows, box: [[1, "Fireball"], ["3", null]] });
  put("Title", { tracks: rows, box: [[1, "Fireball"], [3, 7]] });
  put("Row", { tracks: rows, box: [[1, "Fireball"], null] });
  put("Past", { tracks: [["One", "Deep Purple", 1], ["Three", "Deep Purple", 3]], box: [[1, "Fireball"], [3, null]] });
  put("None", { tracks: [["One", "Deep Purple", 1], ["Three", "Deep Purple"]], box: [[1, "Fireball"], [3, null]] });
  put("Not a box", { tracks: rows, box: "two" });
  for (const t of ["Short", "Number", "Title", "Row", "Past", "None", "Not a box"]) assert.equal(C.box(id(t, "Deep Purple")), null, t);
  assert.deepEqual(C.read(id("None", "Deep Purple")).map((r) => r.disc), [1, undefined], "its rows still read");
  put("Nought", { tracks: [["One", "Deep Purple", 0]], box: [[1, "Fireball"], [3, null]] });
  assert.equal(C.read(id("Nought", "Deep Purple")), null, "a row whose disc is not one up: the entry reads as none");
  put("Half", { tracks: [["One", "Deep Purple", 1.5]] });
  assert.equal(C.read(id("Half", "Deep Purple")), null);
});
