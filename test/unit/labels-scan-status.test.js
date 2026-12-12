"use strict";
// lib/labels/scan-status.js (2.0.9-t27, dev/design/labels.md §5, L2): what the label scan is doing, said plainly.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createScanStatus, sourceCounts, PACE, DISCOGS_CAP_S, IMPORTING_MS } = require("../../lib/labels/scan-status");

const STREAMING = ["files", "itunes", "qobuz", "theaudiodb", "musicbrainz", "discogs"];

function rig() {
  const t = { now: 1_000_000 };
  return { t, s: createScanStatus({ now: () => t.now }) };
}

test("before any scan: nothing to say", () => {
  const { s } = rig();
  assert.deepEqual(s.snapshot(), { step: null, stepDone: 0, stepTotal: 0, next: null, left: null, waiting: null });
});

test("a step, its albums asked and to ask, as the scan says them", () => {
  const { s } = rig();
  s.begin(STREAMING);
  s.at("musicbrainz", 312, 1140);
  const snap = s.snapshot();
  assert.equal(snap.step, "musicbrainz");
  assert.equal(snap.stepDone, 312);
  assert.equal(snap.stepTotal, 1140);
  assert.equal(snap.next, "discogs", "the step after this one");
  s.at("discogs", 0, 50);
  assert.equal(s.snapshot().next, null, "the last step: none after it");
});

test("left: this step at its usual pace, then each later step on the half not found, Discogs at most five minutes", () => {
  const { s } = rig();
  s.begin(["files", "itunes", "theaudiodb", "musicbrainz"]);
  s.at("theaudiodb", 0, 100);
  // 100 × 1.1 here, then 50 × 1.3 at MusicBrainz
  assert.equal(s.snapshot().left, Math.round(100 * PACE.theaudiodb + 50 * PACE.musicbrainz));
  const big = rig().s;
  big.begin(["files", "itunes", "musicbrainz", "discogs"]);
  big.at("musicbrainz", 0, 10000);
  assert.equal(big.snapshot().left, Math.round(10000 * PACE.musicbrainz + DISCOGS_CAP_S), "Discogs stops itself after five minutes");
});

test("left: the pace seen, once ten albums are in", () => {
  const { t, s } = rig();
  s.begin(["files", "musicbrainz"]);
  s.at("musicbrainz", 0, 100);
  t.now += 5000;
  s.at("musicbrainz", 9, 100);
  assert.equal(s.snapshot().left, Math.round(91 * PACE.musicbrainz), "nine albums: the usual pace still");
  t.now += 15000;   // 20 s for 10 albums: 2 s each
  s.at("musicbrainz", 10, 100);
  assert.equal(s.snapshot().left, 180);
});

test("left: the share not found, as one step hands on to the next", () => {
  const { s } = rig();
  s.begin(STREAMING.slice(0, 5));
  s.at("itunes", 0, 1000);
  s.at("itunes", 1000, 1000);
  s.at("qobuz", 0, 200);   // a fifth handed on
  assert.equal(s.snapshot().left, Math.round(200 * PACE.qobuz + 40 * PACE.theaudiodb + 8 * PACE.musicbrainz));
});

test("left: none while the files are read or Bandcamp asked (what the later steps get is not yet known); Discogs' own clock", () => {
  const { t, s } = rig();
  s.begin(["files", "bandcamp", "itunes", "theaudiodb", "musicbrainz", "discogs"]);
  s.at("files", 10, 500);
  assert.equal(s.snapshot().left, null);
  s.at("bandcamp", 3, 40);
  assert.equal(s.snapshot().left, null);
  s.at("itunes", 0, 400);
  assert.equal(s.snapshot().left, Math.round(400 * PACE.itunes + 200 * PACE.theaudiodb + 100 * PACE.musicbrainz + 50 * PACE.discogs),
    "Bandcamp hands on only its own: no share is read from it");
  s.at("discogs", 0, 1000);
  t.now += 200 * 1000;
  s.at("discogs", 5, 1000);
  assert.equal(s.snapshot().left, 100, "the five minutes, less what Discogs has had");
});

test("waiting: Roon importing, said for half an hour, then left to the next look", () => {
  const { t, s } = rig();
  s.wait("importing");
  assert.equal(s.snapshot().waiting.why, "importing");
  t.now += IMPORTING_MS - 1;
  assert.equal(s.snapshot().waiting.why, "importing");
  t.now += 1;
  assert.equal(s.snapshot().waiting, null);
});

test("an import over another wait: said for its half hour, then the wait it interrupted stands again (the review)", () => {
  const { t, s } = rig();
  s.begin(STREAMING);
  s.wait("roon-walk", { read: 10, of: 100 });
  t.now += 1000;
  s.wait("importing");
  t.now += 60 * 1000;
  s.wait("importing");   // the next trigger, still importing: the walk is still what it interrupted
  assert.equal(s.snapshot().waiting.why, "importing");
  t.now += IMPORTING_MS;
  assert.deepEqual([s.snapshot().waiting.why, s.snapshot().waiting.read], ["roon-walk", 10], "the scan still waits for Roon");
  const b = rig();
  b.s.begin(STREAMING); b.s.stop("MusicBrainz"); b.s.end();
  b.s.wait("importing");
  b.t.now += IMPORTING_MS;
  assert.deepEqual(b.s.snapshot().waiting.services, ["MusicBrainz"], "a stop from the last scan is said again");
  const c = rig();
  c.s.wait("importing");
  c.s.wait("roon-walk", { read: 1, of: 2 });
  c.t.now += IMPORTING_MS;
  assert.equal(c.s.snapshot().waiting.why, "roon-walk", "a wait said after the import is not undone by its half hour");
  c.s.wait("importing");
  c.s.begin(STREAMING);
  c.s.wait("importing");
  c.t.now += IMPORTING_MS;
  assert.equal(c.s.snapshot().waiting, null, "a scan begun since: nothing from before it comes back");
});

test("a step the scan did not list (Discogs with no token): the last, nothing after it (the review)", () => {
  const { s } = rig();
  s.begin(["files", "itunes", "theaudiodb", "musicbrainz"]);
  s.at("discogs", 0, 200);
  const snap = s.snapshot();
  assert.equal(snap.next, null);
  assert.equal(snap.left, Math.round(200 * PACE.discogs));
});

test("waiting: Roon's walk, with how far it has come; the step is over; a new scan ends the wait", () => {
  const { s } = rig();
  s.begin(STREAMING);
  s.at("files", 20, 20);
  s.wait("roon-walk", { read: 6200, of: 13300 });
  const snap = s.snapshot();
  assert.equal(snap.step, null);
  assert.equal(snap.left, null);
  assert.deepEqual({ why: snap.waiting.why, read: snap.waiting.read, of: snap.waiting.of }, { why: "roon-walk", read: 6200, of: 13300 });
  s.wait("roon-walk", {});
  assert.deepEqual([s.snapshot().waiting.read, s.snapshot().waiting.of], [0, 0], "the walk not yet started");
  s.begin(STREAMING);
  assert.equal(s.snapshot().waiting, null);
});

test("stopped: each service named once, said when the scan ends, kept until the next begins", () => {
  const { s } = rig();
  s.begin(STREAMING);
  s.at("musicbrainz", 40, 100);
  s.stop("MusicBrainz");
  s.stop("MusicBrainz");
  assert.equal(s.snapshot().waiting, null, "still running: Discogs next");
  s.stop("Discogs");
  s.end();
  const w = s.snapshot().waiting;
  assert.equal(w.why, "stopped");
  assert.deepEqual(w.services, ["MusicBrainz", "Discogs"]);
  assert.equal(s.snapshot().step, null);
  s.begin(STREAMING);
  assert.equal(s.snapshot().waiting, null);
  s.end();
  assert.equal(s.snapshot().waiting, null, "a scan with nothing stopped ends with nothing to say");
});

test("a snapshot is a copy: changing it changes nothing", () => {
  const { s } = rig();
  s.begin(STREAMING); s.stop("iTunes"); s.end();
  s.snapshot().waiting.services.push("x");
  s.snapshot().waiting.why = "x";
  assert.equal(s.snapshot().waiting.why, "stopped");
  assert.deepEqual(s.snapshot().waiting.services, ["iTunes"]);
});

test("sourceCounts: each album to its layer, the outside services' two together, none counted", () => {
  const src = { a: "edit", b: "file", c: "roon", d: "roon", e: "net", f: "qobuz" };
  const albums = ["a", "b", "c", "d", "e", "f", "g"].map((k) => ({ k }));
  const counts = sourceCounts(albums, (key) => (src[key] ? { src: src[key] } : null), (al) => al.k);
  assert.deepEqual(counts, { albums: 7, yours: 1, files: 1, roon: 2, outside: 2, none: 1 });
  assert.deepEqual(sourceCounts([], () => null, () => ""), { albums: 0, yours: 0, files: 0, roon: 0, outside: 0, none: 0 });
});
