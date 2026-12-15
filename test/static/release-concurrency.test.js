"use strict";
// A release's own builds never share a concurrency group with the push run on main (v2.0.9, 2026-12-13). The merge to
// main starts lite.yml and android.yml on their push, and release.yml calls the same two files (release: true) for the
// APKs it attaches. Both runs had the group "<name>-refs/heads/main" with cancel-in-progress, so whichever started
// second cancelled the other: v2.0.9's Rouen Lite push run on main went red as "cancelled" while the release's own Lite
// build passed. So every workflow release.yml calls that keeps a concurrency group puts inputs.release in it.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const read = (/** @type {string} */ p) => fs.readFileSync(path.join(root, p), "utf8");

test("THE one: a workflow release.yml calls never cancels, or is cancelled by, its own push run", () => {
  const called = [...read(".github/workflows/release.yml").matchAll(/uses: \.\/(\.github\/workflows\/[\w-]+\.yml)/g)]
    .map((m) => m[1]);
  assert.ok(called.includes(".github/workflows/lite.yml") && called.includes(".github/workflows/android.yml"),
    "release.yml no longer calls lite.yml and android.yml; this test reads the wrong file");
  let grouped = 0;
  for (const f of called) {
    const m = /\nconcurrency:\n  group: (.+)\n/.exec(read(f));
    if (!m) continue;
    grouped++;
    assert.match(m[1], /inputs\.release/, f + "'s concurrency group is the same for a release call and a push: " + m[1]);
  }
  assert.ok(grouped >= 2, "lite.yml and android.yml keep no concurrency group; this test checks nothing");
});
