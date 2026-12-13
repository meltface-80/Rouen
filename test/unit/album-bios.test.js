"use strict";
// lib/album-bios.js (2.0.9): an album's review is Roon's own, as Roon shows it, or none (the owner, 2026-12-12:
// native-remote.md §16.8). Reported: album views showed Qobuz's blurb with a link to Qobuz's store where Roon's review
// was asked for. Whatever Qobuz, Wikipedia or Pitchfork answer, no words, score, Best New Music flag or "View on …"
// link of theirs leaves this; the year, the label, the artist bio and the share card's link pages still do.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createAlbumBios } = require("../../lib/album-bios");

const QOBUZ = { description: "Qobuz's own blurb about the record.", year: "1959", label: "Columbia",
  url: "https://www.qobuz.com/gb-en/album/kind-of-blue/123", source: "Qobuz" };
const WIKI = { album: { description: "Kind of Blue is a studio album by Miles Davis.", url: "https://en.wikipedia.org/wiki/Kind_of_Blue" },
  artist: { name: "Miles Davis", description: "Miles Dewey Davis III was a trumpeter.", url: "https://en.wikipedia.org/wiki/Miles_Davis" } };
const PITCHFORK = { description: "Miles Davis made a record.", score: 10, isBestNewMusic: true,
  url: "https://pitchfork.com/reviews/albums/miles-davis-kind-of-blue/", source: "Pitchfork" };

/** @param {Partial<Record<"pitchfork"|"qobuz"|"wikipedia", any>>} answers an Error to throw, else what is answered */
function bios(answers) {
  const steps = [];
  const of = (k) => async () => { const a = answers[k]; if (a instanceof Error) throw a; return a === undefined ? null : a; };
  const fetchAlbumBios = createAlbumBios({
    fetchPitchfork: of("pitchfork"), fetchQobuz: of("qobuz"), fetchWikipedia: of("wikipedia"),
    step: (name, fn) => { steps.push(name); return fn(); },
  });
  return { fetchAlbumBios, steps };
}

test("THE one: Qobuz, Wikipedia and Pitchfork all answering, no review of theirs is given", async () => {
  const { fetchAlbumBios } = bios({ qobuz: QOBUZ, wikipedia: WIKI, pitchfork: PITCHFORK });
  const r = await fetchAlbumBios("Kind of Blue", "Miles Davis");
  assert.deepEqual(r.album, { description: null, description_source: null, description_url: null, year: "1959",
    label: "Columbia", url: null, source: null, score: null, isBestNewMusic: false });
  const out = JSON.stringify(r);
  for (const words of [QOBUZ.description, WIKI.album.description, PITCHFORK.description])
    assert.ok(!out.includes(words), "a review's words left the server: " + words);
  assert.ok(!out.includes("qobuz.com"), "a link to Qobuz left the server");
});

test("each source alone gives no review either", async () => {
  for (const answers of [{ qobuz: QOBUZ }, { wikipedia: WIKI }, { pitchfork: PITCHFORK }]) {
    const r = await bios(answers).fetchAlbumBios("Kind of Blue", "Miles Davis");
    const al = r.album || {};
    assert.equal(al.description || null, null, JSON.stringify(answers));
    assert.equal(al.source || null, null, JSON.stringify(answers));
    assert.equal(al.score == null ? null : al.score, null, JSON.stringify(answers));
  }
});

test("the year and label, the artist bio (under Wikipedia's name for them) and the share card's pages are kept", async () => {
  const r = await bios({ qobuz: QOBUZ, wikipedia: WIKI, pitchfork: PITCHFORK }).fetchAlbumBios("Kind of Blue", "Miles Davis / John Coltrane");
  assert.deepEqual(r.urls, { wikipediaAlbum: WIKI.album.url, wikipediaArtist: WIKI.artist.url, pitchfork: PITCHFORK.url });
  assert.deepEqual(r.artist, { name: "Miles Davis", description: WIKI.artist.description, url: WIKI.artist.url, source: "Wikipedia" });
});

test("no year or label: no album facts; every lookup failing: nothing, and no error", async () => {
  const none = await bios({ wikipedia: WIKI }).fetchAlbumBios("Kind of Blue", "Miles Davis");
  assert.equal(none.album, null);
  const failed = bios({ qobuz: new Error("HTTP 403"), wikipedia: new Error("timeout"), pitchfork: new Error("HTTP 404") });
  assert.deepEqual(await failed.fetchAlbumBios("Kind of Blue", "Miles Davis"),
    { album: null, artist: null, urls: { wikipediaAlbum: null, wikipediaArtist: null, pitchfork: null } });
  assert.deepEqual(failed.steps.sort(), ["pitchfork", "qobuz", "wikipedia"]);
  assert.equal(await bios({ qobuz: QOBUZ }).fetchAlbumBios("", "Miles Davis"), null);
});

test("index.js asks lib/album-bios.js, and keeps no review picker of its own", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "index.js"), "utf8");
  assert.match(src, /const fetchAlbumBios = createAlbumBios\(/);
  assert.ok(!/function fetchAlbumBios\(/.test(src), "index.js has its own fetchAlbumBios again");
  assert.ok(!/description_source:\s*"(Qobuz|Wikipedia)"/.test(src), "index.js names a review source again");
});
