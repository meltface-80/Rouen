"use strict";
// 2.0.9: the label scan's Bandcamp label and year (lib/labels/bandcamp.js), moved out of index.js unchanged.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createBandcampLabel } = require("../../lib/labels/bandcamp");

const ld = (o) => `<script type="application/ld+json">${typeof o === "string" ? o : JSON.stringify(o)}</script>`;
const page = (...blocks) => `<html><head>${blocks.join("")}</head></html>`;
const normalize = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

test("the MusicAlbum block's publisher and year, a broken block skipped; the page asked as a browser would", async () => {
  const asked = [];
  const f = createBandcampLabel({ normalize, userAgent: "UA", httpText: async (url, headers, ms) => {
    asked.push([url, headers, ms]);
    return page(ld("{not json"), ld({ "@type": "WebPage" }), ld({ "@type": "MusicAlbum", publisher: { name: " Warp Records " }, datePublished: "12 Mar 2001 00:00:00 GMT" }));
  } });
  assert.deepEqual(await f("https://a.bandcamp.com/album/x", "Boards of Canada"), { label: "Warp Records", year: "2001" });
  assert.deepEqual(asked, [["https://a.bandcamp.com/album/x", { "User-Agent": "UA", "Accept-Language": "en-US,en;q=0.9" }, 10000]]);
});

test("self-released is no label; no year, no publisher, or no MusicAlbum at all; a failed fetch throws", async () => {
  const of = (html) => createBandcampLabel({ normalize, userAgent: "UA", httpText: async () => html });
  assert.deepEqual(await of(page(ld({ "@type": "MusicAlbum", publisher: { name: "The Artist" }, datePublished: "1999" })))("u", "the artist"),
    { label: null, year: "1999" });
  assert.deepEqual(await of(page(ld({ "@type": "MusicAlbum" })))("u", "x"), { label: null, year: null });
  assert.equal(await of(page(ld({ "@type": "WebPage" })))("u", "x"), null);
  const failing = createBandcampLabel({ normalize, userAgent: "UA", httpText: async () => { throw new Error("HTTP 404"); } });
  await assert.rejects(failing("u", "x"), /HTTP 404/);
});
