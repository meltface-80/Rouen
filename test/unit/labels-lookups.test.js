"use strict";
// lib/labels/lookups.js (2.0.9-t28, dev/design/labels.md §7): the scan's iTunes, TheAudioDB and MusicBrainz lookups,
// out of index.js. A request that fails is thrown, never null: null is the answer "this service knows no label", and
// only that answer may be remembered as a miss for 30 days. The review found the old ones turned every failure into
// null; the last test runs the real lookups inside the real scan with the network down, and no album is remembered.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createLabelLookups, ITUNES_BLOCKED } = require("../../lib/labels/lookups");
const { createLabelScan } = require("../../lib/labels");
const { quietly, deps, album } = require("../lib/labels-scan-deps");

const norm = (s) => String(s || "").toLowerCase().trim();
/** The lookups over a fake http: `answer(url)` returns the JSON or throws as httpJson does. */
function make(answer, over = {}) {
  const urls = [], years = [];
  const l = createLabelLookups({ http: async (url) => { urls.push(url); return answer(url); }, userAgent: "test", normalize: norm,
    isLikelyNotALabel: (n) => /^not a label$/i.test(n), rememberScanYear: (t, a, d) => years.push([t, a, d]),
    mbWait: async () => {}, mbQuote: (s) => s, sleep: async () => {}, ...over });
  return { ...l, urls, years };
}
const down = () => { throw new Error("getaddrinfo ENOTFOUND"); };

test("a failed request is thrown by each lookup, never answered as null", async () => {
  for (const [name, fail] of [["no network", down], ["HTTP 503", () => { throw new Error("HTTP 503"); }],
    ["a timeout", () => { throw new Error("timeout after 6000ms"); }]]) {
    const l = make(fail);
    await assert.rejects(l.fetchLabelFromiTunes("Kid A", "Radiohead"), /./, "iTunes, " + name);
    await assert.rejects(l.fetchLabelFromTheAudioDB("Kid A", "Radiohead"), /./, "TheAudioDB, " + name);
    await assert.rejects(l.fetchLabelFromMusicBrainz("Kid A", "Radiohead"), /./, "MusicBrainz, " + name);
  }
});

test("iTunes refusing (429 or 403) is still ITUNES_BLOCKED, which stops its pass", async () => {
  for (const code of ["429", "403"]) {
    const l = make(() => { throw new Error("HTTP " + code); });
    assert.equal(await l.fetchLabelFromiTunes("Kid A", "Radiohead"), ITUNES_BLOCKED, code);
  }
});

test("an answer with no label is null: the one answer a miss is made of", async () => {
  const l = make((url) => (/itunes/.test(url) ? { results: [] } : /theaudiodb/.test(url) ? { album: null } : { releases: [] }));
  assert.equal(await l.fetchLabelFromiTunes("Kid A", "Radiohead"), null);
  assert.equal(await l.fetchLabelFromTheAudioDB("Kid A", "Radiohead"), null);
  assert.equal(await l.fetchLabelFromMusicBrainz("Kid A", "Radiohead"), null);
  const empty = make(() => null);   // a 200 with an empty body
  assert.equal(await empty.fetchLabelFromMusicBrainz("Kid A", "Radiohead"), null, "no body: no label, not an error");
  const noArtist = make(down);
  assert.equal(await noArtist.fetchLabelFromTheAudioDB("Kid A", ""), null, "no artist: TheAudioDB cannot be asked");
  assert.equal(noArtist.urls.length, 0);
});

test("what they find is as before: the matching album's label, its year only from a checked match", async () => {
  const l = make((url) => {
    if (/itunes/.test(url)) return { results: [{ collectionName: "Other", artistName: "X", recordLabel: "Wrong" },
      { collectionName: "Kid A", artistName: "Radiohead", recordLabel: "Parlophone", releaseDate: "2000-10-02" }] };
    if (/theaudiodb/.test(url)) return { album: [{ strAlbum: "Kid A", strLabel: "Not a label", intYearReleased: "2000" }] };
    return { releases: [{ "label-info": [] }, { date: "2000-10-02", "label-info": [{ label: { name: "XL", id: "m1" } }] }] };
  });
  assert.equal(await l.fetchLabelFromiTunes("Kid A", "Radiohead"), "Parlophone");
  assert.deepEqual(l.years, [["Kid A", "Radiohead", "2000-10-02"]]);
  assert.equal(await l.fetchLabelFromTheAudioDB("Kid A", "Radiohead"), null, "not a label: dropped");
  assert.deepEqual(await l.fetchLabelFromMusicBrainz("Kid A", "Radiohead"), { label: "XL", mbid: "m1", year: "2000" });
  assert.match(l.urls[0], /^https:\/\/itunes\.apple\.com\/search\?term=Kid%20A%20Radiohead&entity=album/);
});

test("iTunes: another artist's album of that title gives its label but never its year; a not-a-label answer is null", async () => {
  const l = make(() => ({ results: [{ collectionName: "Greatest Hits", artistName: "Someone Else", recordLabel: "Theirs", releaseDate: "1971-01-01" }] }));
  assert.equal(await l.fetchLabelFromiTunes("Greatest Hits", "Me"), "Theirs");
  assert.deepEqual(l.years, [], "a stranger's year filed under this album");
  const no = make(() => ({ results: [{ collectionName: "Kid A", artistName: "Radiohead", recordLabel: "Not a label" }] }));
  assert.equal(await no.fetchLabelFromiTunes("Kid A", "Radiohead"), null);
});

test("the waits: iTunes batches 500 ms apart, TheAudioDB requests 1.1 s apart", async () => {
  const t = { now: 10000 }, slept = [];
  const l = make(() => ({ album: [] }), { now: () => t.now, sleep: async (ms) => { slept.push(ms); t.now += ms; } });
  await l.itunesBatchWait();
  t.now += 200;
  await l.itunesBatchWait();
  await l.fetchLabelFromTheAudioDB("A", "B");
  t.now += 100;
  await l.fetchLabelFromTheAudioDB("C", "D");
  assert.deepEqual(slept, [300, 1000]);
});

test("the network down for a whole scan, through the real lookups: no album is remembered as a miss", async () => {
  const albums = [album("T0", "S"), album("T1", "S")];
  const l = make(down);
  const d = deps({ musicDirMounted: () => false, albumIndex: { albums, count: 2, building: null }, fetchQobuz: async () => { throw new Error("down"); },
    itunesBatchWait: l.itunesBatchWait, fetchLabelFromiTunes: l.fetchLabelFromiTunes, ITUNES_BLOCKED,
    fetchLabelFromTheAudioDB: l.fetchLabelFromTheAudioDB, fetchLabelFromMusicBrainz: l.fetchLabelFromMusicBrainz });
  await quietly(() => createLabelScan(d).runLabelsIndexScan());
  assert.ok(l.urls.some((u) => /musicbrainz/.test(u)), "the scan reached MusicBrainz");
  assert.equal(d.labelMisses.size(), 0, "a failed request was taken for an answer");
});
