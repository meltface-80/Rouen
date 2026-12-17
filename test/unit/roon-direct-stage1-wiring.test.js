"use strict";
// ---------------------------------------------------------------------------
// Every native service route.js mounts is one stage1.js hands it (2.1.2-t11). services.js builds a service, stage1.js
// takes it from createServices and returns it, and route.js mounts it as stage1.X: a service built but left out of
// either of stage1.js's lists reaches its routes as undefined, and every one of them answers 500. The version page
// shipped that way in review (dev/design/album-versions.md §4); this reads route.js's own uses, so a new service
// can't repeat it. Broken on purpose once (versionPage taken out of stage1.js's return) and failed.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createStage1 } = require("../../lib/roon-direct/stage1");

const link = { start() {}, stop() {}, refresh() {}, cycle() {}, session: () => null, status: () => ({ up: false }) };
const keyOf = (title, artist) => (title ? `${title.toLowerCase()}||${artist.toLowerCase()}` : null);

test("each stage1.X route.js mounts is defined on a real stage1", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../lib/roon-direct/route.js"), "utf8");
  const used = [...new Set([...src.matchAll(/\bstage1\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]))];
  assert.ok(used.length >= 30 && used.includes("versionPage"), "route.js's uses were read: " + used.join(", "));
  const stage1 = createStage1({
    settings: { load: () => undefined, save() {} }, cache: { read: () => null, write() {}, remove() {} },
    core: () => null, rouenVersion: "2.1.2-t11", records: () => [], keyOf, link, minGapMs: 0, now: () => 0, view: () => null,
    read: async () => ({ ok: false }),
  });
  const missing = used.filter((k) => stage1[k] === undefined);
  assert.deepEqual(missing, [], "stage1.js does not hand route.js these");
});

test("the version page reaches its routes with read, play and track", () => {
  const stage1 = createStage1({
    settings: { load: () => undefined, save() {} }, cache: { read: () => null, write() {}, remove() {} },
    core: () => null, rouenVersion: "2.1.2-t11", records: () => [], keyOf, link, minGapMs: 0, now: () => 0, view: () => null,
    read: async () => ({ ok: false }),
  });
  for (const k of ["read", "play", "track"]) assert.equal(typeof stage1.versionPage[k], "function", k);
});
