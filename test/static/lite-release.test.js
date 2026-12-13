"use strict";
// Rouen Lite on each Rouen release (dev/design/rouen-lite.md §2.3; the owner, 2026-12-11: "There's no mention of Rouen
// Lite within the readme.md or GitHub.io with links to download it"). The README and the site link
// releases/latest/download/rouen-lite.apk, never a test build (the owner, 2026-11-26), so the release has to carry it:
// release.yml calls lite.yml with release: true, which attaches rouen-lite.apk and rouen-lite.json as android.yml
// attaches Rouen for Android's. Read from the workflows and the pages themselves.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const read = (/** @type {string} */ p) => fs.readFileSync(path.join(root, p), "utf8");
const LINK = "https://github.com/meltface-80/Rouen/releases/latest/download/rouen-lite.apk";

test("THE one: every release carries Rouen Lite, at the name the README and the site link", () => {
  const release = read(".github/workflows/release.yml");
  const job = /\n  lite:\n([\s\S]*?)\n\n/.exec(release);
  assert.ok(job, "release.yml has no lite job");
  assert.match(job[1], /needs: release/);
  assert.match(job[1], /uses: \.\/\.github\/workflows\/lite\.yml/);
  assert.match(job[1], /release: true/);
  const lite = read(".github/workflows/lite.yml");
  assert.match(lite, /workflow_call:\n    inputs:\n      release:/, "lite.yml can't be called with release");
  const step = /- name: Attach the APK to this version's release\n([\s\S]*)$/.exec(lite);
  assert.ok(step, "lite.yml has no step attaching the APK to the release");
  assert.match(step[1], /if: inputs\.release/);
  assert.match(step[1], /gh release upload "\$TAG" "rouen-lite\.apk#\$APK"/);
  assert.match(step[1], /gh release upload "\$TAG" rouen-lite\.json/);
  assert.match(step[1], /grep -qx rouen-lite\.json/, "a re-run would attach it twice");
});

test("the README and the site link the release's Rouen Lite, and no test build", () => {
  for (const f of ["README.md", "docs/lite.html"]) {
    const s = read(f);
    assert.ok(s.includes(LINK), f + " doesn't link the release's Rouen Lite");
    assert.ok(!/test-lite|rouen-lite-test/.test(s), f + " links a test build");
  }
  assert.match(read("docs/index.html"), /<a class="toc-card" href="lite\.html">/, "the site's contents have no Rouen Lite");
  assert.match(read("README.md"), /meltface-80\.github\.io\/Rouen\/lite\.html/, "the README doesn't point to the site's Rouen Lite page");
});

// Audio Time Machine is Rouen Lite's as much as Rouen's (the owner, 2026-12-11: "This will be for both Rouen and Rouen
// Lite"; dev/design/time-machine.md §8). Lite's APK carries Rouen's server and page whole, so the tiles, their routes and
// their stylesheet go with it; a file list in their place would leave them out of Lite and nothing else would say so.
test("Rouen Lite carries Audio Time Machine: lib/ and public/ whole in its APK, and a change to them builds it", () => {
  const lite = read(".github/workflows/lite.yml");
  assert.match(lite, /\n\s+cp -r lib public "\$stage\/"\n/, "lite.yml no longer copies lib/ and public/ whole");
  assert.match(lite, /- "lib\/\*\*"\n\s+- "public\/\*\*"/, "a change to lib/ or public/ no longer builds Lite's test APK");
  for (const f of ["lib/time-machine/routes.js", "lib/time-machine/rules.js", "lib/time-machine/settings.js",
    "public/time-machine.js", "public/time-machine.css", "public/random-pick-sheet.js"]) {
    assert.ok(fs.existsSync(path.join(root, f)), f + " is not where lib/ and public/ carry it");
  }
  assert.match(read("index.js"), /mountTimeMachine\(app, \{/, "index.js, which Lite starts, doesn't mount the routes");
});
