"use strict";
// 2.0.9-t14: the Smart Picks covers' two wirings, which the unit and DOM tests' fakes stand in for (as 2.0.9-t13's review
// found a fake hiding a wrong dep): index.js gives resolve.js the official search's cover, and app.js loads the card.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

test("index.js: a Roon-found pick's cover is the official search's image_key, on a browse session of its own", () => {
  const src = read("index.js");
  const at = src.indexOf("const pickAlbums = createPickAlbums({");
  assert.ok(at > 0, "createPickAlbums is no longer built in index.js");
  const block = src.slice(at, src.indexOf("\n});", at));
  assert.match(block, /\n {2}roonCover: async \(title, artist\) => \{ const f = await findAlbumViaSearch\("smart-picks-cover", title, artist, null\); return \(f && f\.item && f\.item\.image_key\) \|\| null; \},/);
});

test("app.js: the card is drawn by smart-picks-card.js, which app.js loads and waits for", () => {
  const app = read("public/app.js");
  assert.ok(app.includes('{ src: "smart-picks-card.js", async: false, onload: done, onerror: done }'), "app.js doesn't load smart-picks-card.js");
  assert.equal(app.split("await pickCardReady;").length - 1, 2, "Home and the Smart Picks screen don't both wait for it");
  assert.ok(app.includes("window.RouenPickCard.create("));
  assert.ok(fs.existsSync(path.join(root, "public", "smart-picks-card.js")));
});
