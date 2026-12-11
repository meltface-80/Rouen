"use strict";
// ---------------------------------------------------------------------------
// Audio Time Machine's rules (lib/time-machine/rules.js, dev/design/time-machine.md §3, 2.0.9-t1). The owner,
// 2026-12-11: "My project Mandarin has a new feature called Audio Time Machine … how it can be added to Rouen." Mandarin's
// own tests (TimeMachineTests.cs) ported, on a fixed day, and the edges the design names.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../../lib/time-machine/rules");

const TODAY = { y: 2026, m: 12, d: 11 };
const iso = (/** @type {any} */ d) => R.dayText(d);
const CFG = { from: null, to: null, leaveOut: ["Christmas", "Holiday", "Spoken Word", "Comedy"] };
const A = (title, date, genres = ["Rock"]) => ({ title, date, genres });
// Mandarin's fixture library and its five more: one out on this day 30 years ago, a Christmas album out on this day too,
// one turning 40 in three days, two from the 1960s, and one with no date.
const LIB = [
  A("Album One", "1997"), A("Hi Res", "2020"), A("Best Of", null),
  A("Today Album", iso(R.addYears(TODAY, -30))), A("Carols", iso(R.addYears(TODAY, -20)), ["Christmas"]),
  A("Forty", iso(R.addYears(R.addDays(TODAY, 3), -40)), ["Pop"]),
  A("Drift Sixty-Five", "1965-02-01", ["Pop"]), A("Drift Sixty-Six", "1966-06-15", ["Pop"]),
];
const seq = (...xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test("THE one for the owner: each tile chooses by its rule, in Mandarin's words, with the genres left out", () => {
  const pool = R.pool(LIB, CFG);
  assert.equal(pool.length, 6, "Best Of (no date) and Carols (Christmas) are left out");
  const otd = R.onThisDay(pool, TODAY, true);
  assert.deepEqual(otd.albums.map((x) => x.al.title), ["Today Album"]);
  assert.equal(R.released(otd.albums[0].al.date), "Released 11 December 1996");
  assert.equal(R.said(TODAY, false), "11 Dec");
  const t = R.turningNow(pool, TODAY, [10, 25, 40, 50]);
  assert.deepEqual(t.map((x) => [x.al.title, x.age]), [["Forty", 40]]);
  assert.equal(R.turningMark(t), 40);
  assert.equal(R.turns(40, t[0].on, TODAY), "Turns 40 on Monday 14 December");
  assert.equal(R.years(pool).size, 6);
});

test("Time Drift walks the albums in order from its year, a step at a time, and goes back to the start", () => {
  const pool = R.pool(LIB, CFG);
  const d1 = R.drift(pool, { y: 1965, m: 1, d: 1 }, "3m", 1965, seq(0));
  assert.equal(d1.al.title, "Drift Sixty-Five");
  assert.equal(R.month(d1.next, true), "May 1965");
  const d2 = R.drift(pool, d1.next, "3m", 1965, seq(0));
  assert.equal(d2.al.title, "Drift Sixty-Six", "none in the quarter: the first out after the clock");
  assert.equal(R.month(d2.next, true), "Sep 1966");
  const d3 = R.drift(pool, { y: 2019, m: 1, d: 1 }, "3m", 2019, seq(0));
  assert.equal(d3.al.title, "Hi Res");
  assert.equal(d3.again, false);
  const d4 = R.drift(pool, d3.next, "3m", 2019, seq(0));
  assert.equal(d4.again, true, "nothing after 2020: back to the start");
  assert.equal(d4.al.title, "Hi Res");
  assert.equal(R.drift([], { y: 1965, m: 1, d: 1 }, "3m", 1965, seq(0)).al, null);
});

test("On This Day: a day not yet reached is left out; widened 1, 2 then 3 days, the year's end beside its start", () => {
  const future = R.pool([A("Next Year", "2027-12-11"), A("Tomorrow", iso(R.addDays(TODAY, 1)))], CFG);
  assert.equal(R.onThisDay(future, TODAY, false).albums.length, 0, "a release day not reached counted");
  const w = R.onThisDay(R.pool([A("Two Days", "1980-12-13"), A("Three Days", "1981-12-08")], CFG), TODAY, true);
  assert.deepEqual([w.albums.map((x) => x.al.title), w.widened], [["Two Days"], true]);
  assert.equal(R.onThisDay(R.pool([A("Two Days", "1980-12-13")], CFG), TODAY, false).albums.length, 0, "widened with widening off");
  const ny = R.onThisDay(R.pool([A("New Year", "1990-01-01")], CFG), { y: 2026, m: 12, d: 31 }, true);
  assert.deepEqual([ny.albums.length, ny.widened], [1, true], "31 December not a day from 1 January");
  const leap = R.onThisDay(R.pool([A("Leap", "1988-02-29")], CFG), { y: 2024, m: 2, d: 29 }, false);
  assert.equal(leap.albums.length, 1, "29 February not found on a 29 February");
});

test("Turning: a 29 February birthday falls on the 28th; the month when the week has none; plain Turning with none", () => {
  const leap = R.turning(R.pool([A("Leap", "1976-02-29")], CFG), { y: 2026, m: 2, d: 27 }, [50], 7);
  assert.deepEqual(leap.map((x) => iso(x.on)), ["2026-02-28"]);
  const month = R.turningNow(R.pool([A("Later", iso(R.addYears(R.addDays(TODAY, 20), -25)))], CFG), TODAY, [25]);
  assert.equal(month.length, 1, "the month not looked at when the week has none");
  assert.equal(R.turningMark([]), null);
  const tie = [{ age: 25, on: { y: 2026, m: 12, d: 20 } }, { age: 40, on: { y: 2026, m: 12, d: 12 } }];
  assert.equal(R.turningMark(tie), 40, "a tie not to the soonest birthday");
  assert.equal(R.turns(40, TODAY, TODAY), "Turns 40 today");
  assert.equal(R.turns(40, R.addDays(TODAY, 1), TODAY), "Turns 40 tomorrow");
});

test("the years kept to; A Year Ago's pool needs no date; its windows each year back, widened", () => {
  const sixties = R.pool(LIB, Object.assign({}, CFG, { from: 1960, to: 1969 }));
  assert.deepEqual(sixties.map((x) => x.title), ["Drift Sixty-Five", "Drift Sixty-Six"]);
  assert.equal(R.pool(LIB, CFG, false).length, 7, "A Year Ago's pool lost an album with no date");
  assert.deepEqual(R.agoWindows(TODAY, 2024, 0).map((w) => [iso(w.from), iso(w.to)]), [["2025-12-11", "2025-12-11"], ["2024-12-11", "2024-12-11"]]);
  assert.deepEqual(R.agoWindows(TODAY, 2025, 3).map((w) => [iso(w.from), iso(w.to)]), [["2025-12-08", "2025-12-14"]]);
  assert.deepEqual(R.agoWindows(TODAY, 2026, 0), [], "this year counted");
});

test("dates: what is known of each; the lines for a month or a year alone", () => {
  assert.deepEqual(R.dateOf("1973-12-11"), { year: 1973, month: 12, day: 11 });
  assert.deepEqual(R.dateOf("1973-12"), { year: 1973, month: 12, day: null });
  assert.deepEqual(R.dateOf("1973-02-30"), { year: 1973, month: 2, day: null }, "a day the month hasn't");
  assert.equal(R.dateOf(null), null);
  assert.equal(R.dayOf("1973"), null);
  assert.equal(R.released("1973-12"), "Released December 1973");
  assert.equal(R.released("1973"), "Released 1973");
  assert.deepEqual(R.driftDay("1973"), { y: 1973, m: 1, d: 1 });
});

test("a tile tapped again offers another while there is one; up to six kept; one choice always that one", () => {
  const lately = new Map();
  const two = ["a", "b"];
  const first = R.fresh(lately, "otd", two, (x) => x, seq(0));
  const second = R.fresh(lately, "otd", two, (x) => x, seq(0));
  assert.notEqual(first, second, "THE one: the same album again with another to offer");
  assert.equal(R.fresh(lately, "spin", ["only"], (x) => x, seq(0.9)), "only");
  const many = Array.from({ length: 20 }, (_, i) => "k" + i);
  for (let i = 0; i < 10; i++) R.fresh(lately, "turning", many, (x) => x, Math.random);
  assert.equal(lately.get("turning").length, 6);
});
