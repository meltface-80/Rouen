"use strict";
// ---------------------------------------------------------------------------
// Audio Time Machine's routes (lib/time-machine/routes.js, dev/design/time-machine.md §5, 2.0.9-t1): the tiles' answer
// and a pick, Mandarin's TimeMachineTests.cs ported, on the library as index.js hands it (each album's stored release
// date, Roon's genres, its key in the plays) and a fixed day.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { mountTimeMachine } = require("../../lib/time-machine/routes");

const TODAY = "2026-12-11";
const LIB = [
  { offset: 0, title: "Album One", subtitle: "Artist A", date: "1997" },
  { offset: 1, title: "Hi Res", subtitle: "Artist B", date: "2020" },
  { offset: 2, title: "Best Of", subtitle: "Artist C", date: null },
  { offset: 3, title: "Today Album", subtitle: "Artist T", date: "1996-12-11" },
  { offset: 4, title: "Carols", subtitle: "Artist C", date: "2006-12-11", genres: ["Christmas"] },
  { offset: 5, title: "Forty", subtitle: "Artist F", date: "1986-12-14" },
  { offset: 6, title: "Drift Sixty-Five", subtitle: "Artist D", date: "1965-02-01" },
  { offset: 7, title: "Drift Sixty-Six", subtitle: "Artist D", date: "1966-06-15" },
];

function world(o = {}) {
  /** @type {Record<string, Function>} */
  const routes = {};
  const app = { get: (p, h) => { routes["GET " + p] = h; }, post: (p, h) => { routes["POST " + p] = h; } };
  const settings = Object.assign({}, o.settings || {});
  const asked = [];
  mountTimeMachine(app, {
    connected: () => (o.core === false ? null : {}), albums: () => LIB,
    dateOf: (al) => al.date, genresOf: (al) => al.genres || ["Rock"], listenKey: (al) => al.title.toLowerCase(),
    today: () => TODAY, settings: () => settings, save: (p) => Object.assign(settings, p),
    playsAround: (windows, who) => { asked.push({ windows, who }); return new Map(o.plays || []); },
    firstPlay: () => (o.plays && o.plays.length ? new Date(2025, 0, 1).getTime() : null), who: () => ({ id: "2", legacy: false }),
    rnd: () => 0, ...(o.parentOf ? { parentOf: o.parentOf } : {}),
  });
  const call = (path, query = {}) => {
    let out = null, status = 200;
    const res = { status: (s) => { status = s; return res; }, json: (j) => { out = j; return res; } };
    routes["GET " + path]({ query }, res);
    return { status, body: out };
  };
  const post = (path, body) => {
    let out = null, status = 200;
    const res = { status: (s) => { status = s; return res; }, json: (j) => { out = j; return res; } };
    routes["POST " + path]({ body }, res);
    return { status, body: out };
  };
  return { call, post, settings, asked, routes };
}

test("THE one for the owner: the tiles in their first order, each counted, and each one's album and why", () => {
  const w = world();
  const tiles = w.call("/api/time-machine").body;
  assert.equal(tiles.day, TODAY);
  assert.deepEqual(tiles.tiles.map((t) => [t.id, t.on]), [["otd", true], ["turning", true], ["drift", true], ["ago", true], ["spin", true]]);
  const by = Object.fromEntries(tiles.tiles.map((t) => [t.id, t]));
  assert.deepEqual([by.otd.count, by.otd.line, by.turning.label, by.turning.count, by.drift.line, by.ago.count, by.spin.count],
    [1, "11 Dec", "Turning 40", 1, "Jan 1965", 0, 6]);
  assert.deepEqual(w.call("/api/time-machine/pick", { tile: "otd" }).body,
    { tile: "otd", line: "Released 11 December 1996", album: { offset: 3, title: "Today Album", subtitle: "Artist T", image_key: null } });
  assert.equal(w.call("/api/time-machine/pick", { tile: "turning" }).body.line, "Turns 40 on Monday 14 December");
  assert.equal(w.call("/api/time-machine/pick", { tile: "spin" }).body.line, "1965");
});

test("Time Drift moves its clock with each album, kept in settings.json; a new start year starts it again", () => {
  const w = world();
  const d1 = w.call("/api/time-machine/pick", { tile: "drift" }).body;
  assert.deepEqual([d1.album.title, d1.line], ["Drift Sixty-Five", "Time Drift · February 1965"]);
  assert.deepEqual(w.settings.timeMachineDrift, { at: "1965-05-01", from: 1965 });
  assert.equal(w.call("/api/time-machine").body.tiles.find((t) => t.id === "drift").line, "May 1965");
  assert.equal(w.call("/api/time-machine/pick", { tile: "drift" }).body.album.title, "Drift Sixty-Six");
  w.settings.timeMachine = { driftFrom: 2019 };
  const d3 = w.call("/api/time-machine/pick", { tile: "drift" }).body;
  assert.deepEqual([d3.album.title, d3.line], ["Hi Res", "Time Drift · 2020"]);
  assert.equal(w.call("/api/time-machine/pick", { tile: "drift" }).body.line, "Back to the start · 2020");
});

test("A Year Ago: the device's profile's plays, last year's day; nothing played says so", () => {
  const none = world().call("/api/time-machine/pick", { tile: "ago" }).body;
  assert.deepEqual(none, { tile: "ago", album: null, said: "Nothing was played on 11 Dec in the years before" });
  const w = world({ plays: [["album one", new Date(2025, 11, 11, 12).getTime()]] });
  const ago = w.call("/api/time-machine/pick", { tile: "ago" }).body;
  assert.deepEqual([ago.album.title, ago.line], ["Album One", "You played it on 11 December 2025"]);
  const win = w.asked[w.asked.length - 1];
  assert.deepEqual(win.who, { id: "2", legacy: false }, "another profile's plays read");
  assert.deepEqual(win.windows, [{ from: new Date(2025, 11, 11).getTime(), to: new Date(2025, 11, 12).getTime() }], "not last year's day, midnight to midnight");
});

test("the genres let in, a tap again another album; the years kept to; a bad tile refused; not paired, 503", () => {
  const w = world({ settings: { timeMachine: { leaveOut: [] } } });
  assert.equal(w.call("/api/time-machine").body.tiles[0].count, 2);
  const a = w.call("/api/time-machine/pick", { tile: "otd" }).body.album.title;
  const b = w.call("/api/time-machine/pick", { tile: "otd" }).body.album.title;
  assert.notEqual(a, b, "the same album again with another to offer");
  const sixties = world({ settings: { timeMachine: { from: 1960, to: 1969 } } });
  const none = sixties.call("/api/time-machine/pick", { tile: "otd" }).body;
  assert.deepEqual([none.album, none.said], [null, "No album came out on 11 Dec in any year"]);
  assert.equal(sixties.call("/api/time-machine").body.tiles.find((t) => t.id === "spin").count, 2);
  assert.equal(w.call("/api/time-machine/pick", { tile: "random" }).status, 400);
  assert.equal(world({ core: false }).call("/api/time-machine").status, 503);
});

// Settings → Audio Time Machine (§6, 2.0.9-t2).
test("Settings: the page's state — the settings, the library's genres most albums first, the albums that know their day", () => {
  const w = world();
  const p = w.call("/api/settings/time-machine").body;
  assert.deepEqual(p.settings.tiles.map((t) => t.id), ["otd", "turning", "drift", "ago", "spin"]);
  assert.deepEqual(p.genres, [{ name: "Rock", count: 7, parent: null }, { name: "Christmas", count: 1, parent: null }]);
  assert.deepEqual(p.days, { known: 5, total: 8 }, "an album with a day is one dated YYYY-MM-DD");
  assert.deepEqual(p.drift, { at: "1965-01-01", line: "January 1965" });
  assert.equal("lookingUp" in p, false, "no Look up (the owner, 2026-12-11): Roon's dates come first");
});

test("Settings: THE one — a change kept in settings.json and the tiles follow; a refusal says why and keeps nothing", () => {
  const w = world();
  const order = [{ id: "spin", on: true }, { id: "otd", on: true }, { id: "turning", on: false }, { id: "drift", on: true }, { id: "ago", on: true }];
  const r = w.post("/api/settings/time-machine", { tiles: order, from: 1990, leaveOut: ["Christmas", "christmas", "Comedy"] });
  assert.equal(r.status, 200);
  assert.deepEqual(w.settings.timeMachine.tiles, order);
  assert.deepEqual([w.settings.timeMachine.from, w.settings.timeMachine.leaveOut], [1990, ["Christmas", "Comedy"]]);
  assert.deepEqual(w.call("/api/time-machine").body.tiles.map((t) => [t.id, t.on]),
    [["spin", true], ["otd", true], ["turning", false], ["drift", true], ["ago", true]]);
  const kept = JSON.stringify(w.settings);
  for (const [bad, said] of [
    [{ to: 1980 }, "From the year can't be after To the year"],
    [{ marks: [] }, "Turning needs one birthday at least"],
    [{ marks: [101] }, "each birthday must be 1 to 100 years"],
    [{ driftStep: "2m" }, "Time Drift moves on 1 month, 3 months or 1 year"],
    [{ driftFrom: 1899 }, "Time Drift must start in a year from 1900 to 2100"],
    [{ tiles: order.slice(1) }, "the tiles must list each of the five once, each on or off"],
    [{ leaveOut: Array.from({ length: 501 }, (_, i) => "G" + i) }, "at most 500 genres can be left out"],
    [{ services: true }, "no such setting: services"],
  ]) {
    const no = w.post("/api/settings/time-machine", bad);
    assert.deepEqual([no.status, no.body.error], [400, said], JSON.stringify(bad));
  }
  assert.equal(JSON.stringify(w.settings), kept, "a refused change kept something");
});

test("Settings: Start again puts Time Drift back at its start year; there is no Look up", () => {
  const w = world();
  w.call("/api/time-machine/pick", { tile: "drift" });
  assert.equal(w.call("/api/settings/time-machine").body.drift.line, "May 1965");
  assert.deepEqual(w.post("/api/time-machine/drift/restart").body.drift, { at: "1965-01-01", line: "January 1965" });
  assert.equal(w.call("/api/time-machine/pick", { tile: "drift" }).body.album.title, "Drift Sixty-Five");
  assert.deepEqual(Object.keys(w.routes).filter((k) => /look-?up/i.test(k)), [], "Look up was dropped (the owner, 2026-12-11)");
});

// The presets (§7, 2.0.9-t3), Mandarin's TimeMachinePresetsTests.cs ported: the settings kept under a number and a name,
// loaded again with one tap, Time Drift's place left where it was; the one in use told; backed up.
test("Presets: THE one — kept and loaded again, Time Drift left where it was, the one in use told", () => {
  const w = world();
  const names = (p) => p.presets.map((x) => (x ? x.name || "(no name)" : "(empty)"));
  // Six empty boxes, none in use.
  let p = w.call("/api/settings/time-machine").body;
  assert.deepEqual(p.presets, [null, null, null, null, null, null]);
  assert.equal(p.preset, null);

  // The 1990s, Christmas let in, Time Drift from 1990: kept in 2 as "Nineties", in 5 with no name.
  w.post("/api/settings/time-machine", { from: 1990, to: 1999, leaveOut: ["Comedy", "Holiday"], driftFrom: 1990, marks: [20] });
  p = w.post("/api/settings/time-machine/preset", { slot: 2, save: true, name: "  Nineties " }).body;
  assert.deepEqual(names(p), ["(empty)", "Nineties", "(empty)", "(empty)", "(empty)", "(empty)"]);
  assert.equal(p.preset, 2);
  p = w.post("/api/settings/time-machine/preset", { slot: 5, save: true, name: "" }).body;
  assert.deepEqual(p.presets[4], { name: null });
  assert.equal(p.preset, 2, "the first that matches");

  // Other settings: none in use.
  p = w.post("/api/settings/time-machine", { from: 2000, to: null, leaveOut: ["Holiday"], driftFrom: 2015, driftStep: "1y", marks: [10, 50] }).body;
  assert.equal(p.preset, null);
  assert.equal(p.drift.at, "2015-01-01");

  // Loaded: every setting back, Time Drift's place where it was although the preset's starts in 1990.
  p = w.post("/api/settings/time-machine/preset", { slot: 2 }).body;
  assert.equal(p.preset, 2);
  assert.deepEqual([p.settings.from, p.settings.to, p.settings.driftFrom, p.settings.driftStep, p.settings.marks],
    [1990, 1999, 1990, "3m", [20]]);
  assert.equal(p.drift.at, "2015-01-01", "loading moved Time Drift's place");
  assert.equal(w.call("/api/settings/time-machine").body.drift.at, "2015-01-01");
  assert.equal(w.settings.timeMachine.from, 1990, "the loaded settings are the settings now");

  // The same genres left out in another order: 2 again.
  p = w.post("/api/settings/time-machine", { leaveOut: ["Holiday", "Comedy"] }).body;
  assert.equal(p.preset, 2);

  // Kept as a setting the backup carries.
  assert.equal(w.settings.timeMachinePresets[1].name, "Nineties");
  assert.equal(w.settings.timeMachinePresets[1].settings.from, 1990);
  assert.equal(require("../../lib/backup").classify("timeMachinePresets"), "settings");
});

test("Presets: asked wrongly, told why, and nothing changed", () => {
  const w = world();
  const ask = (body) => w.post("/api/settings/time-machine/preset", body);
  const cases = [
    [{ slot: 3 }, 404, "Preset 3 holds no settings"],
    [{ slot: 7, save: true }, 400, "slot must be 1 to 6"],
    [{ slot: 0, save: true }, 400, "slot must be 1 to 6"],
    [{ slot: 1.5 }, 400, "slot must be 1 to 6"],
    [{ slot: "1", save: true }, 400, "slot must be 1 to 6"],
    [null, 400, "slot must be 1 to 6"],
    [{ slot: 1, save: true, name: "x".repeat(25) }, 400, "a preset's name is 24 letters at most"],
    [{ slot: 1, save: true, name: 5 }, 400, "a preset's name must be words"],
  ];
  for (const [body, status, error] of cases) {
    const r = ask(body);
    assert.deepEqual([r.status, r.body], [status, { error }], JSON.stringify(body));
  }
  assert.equal("timeMachinePresets" in w.settings, false, "a refusal kept something");
  assert.equal("timeMachine" in w.settings, false, "a refusal changed the settings");
  // A 24-letter name is kept whole.
  assert.equal(ask({ slot: 1, save: true, name: "y".repeat(24) }).body.presets[0].name, "y".repeat(24));
});

test("Presets: a kept preset unreadable in part is read as the settings it can give; junk boxes are empty", () => {
  const w = world({ settings: { timeMachinePresets: [{ name: "Odd", settings: { from: 1980, marks: "x", tiles: 3 } }, 7, { name: "No settings" }] } });
  const p = w.call("/api/settings/time-machine").body;
  assert.deepEqual(p.presets, [{ name: "Odd" }, null, null, null, null, null]);
  const loaded = w.post("/api/settings/time-machine/preset", { slot: 1 }).body.settings;
  assert.equal(loaded.from, 1980);
  assert.deepEqual(loaded.marks, [10, 25, 40, 50], "an unreadable setting is its default");
  assert.equal(loaded.tiles.length, 5);
  assert.equal(w.post("/api/settings/time-machine/preset", { slot: 3 }).status, 404);
});

// Roon's genre tree (§6, 2.0.9): each genre with its parent, a parent no album carries listed with none, so the page can
// show the parents and their subgenres under them; a genre named its own parent, or one unknown, stays at the top.
test("Settings: each genre with its parent in Roon's tree, a parent the library lacks listed with no albums", () => {
  const PARENTS = { rock: "Pop/Rock", christmas: "Holiday", holiday: "Seasonal", "pop/rock": null, seasonal: "Seasonal" };
  const w = world({ parentOf: (g) => PARENTS[g.toLowerCase()] });
  const p = w.call("/api/settings/time-machine").body;
  assert.deepEqual(p.genres, [{ name: "Rock", count: 7, parent: "Pop/Rock" }, { name: "Christmas", count: 1, parent: "Holiday" },
    { name: "Holiday", count: 0, parent: "Seasonal" }, { name: "Pop/Rock", count: 0, parent: null }, { name: "Seasonal", count: 0, parent: null }]);
});
