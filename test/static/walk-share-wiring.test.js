"use strict";
/*
 * walk-share-wiring.test.js — 2.1.4-t3, the music folder's walk on a network share (dev/design/music-folder.md). The
 * unit tests prove the parts: the reads several at once (walk-reads.test.js), a running walk's folders
 * (labels-scan.test.js), the lookup and the route (local-dirs.test.js). What they can't show is index.js's side, which
 * doesn't run without a Roon Core: that the album lookup asks the running walk, that Extra's route is told how far a
 * first walk has got only while no record is there, and that nothing in the walk is the kind of read that holds up the
 * server. Comment lines are skipped so the explanations cannot satisfy the checks by themselves.
 */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
// indexSource(), so MUSICD_INDEX_JS points this file at a mutated copy.
const { indexSource } = require("../lib/extract");

const isComment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);
const code = (/** @type {string} */ src) => src.split("\n").filter((l) => !isComment(l)).join("\n");
const CODE = code(indexSource());
const ROOT = path.join(__dirname, "..", "..");

test("an album's folder is looked for in the record, then in a running walk's folders", () => {
  assert.match(CODE, /const localDirs = createLocalDirs\(\{ dirs: \(\) => localAlbumDirs, soFar: labelScan\.dirSoFar, albumKeys, canonArtist, AK \}\);/);
  assert.match(CODE, /const wfAlbumKey = localDirs\.keyOf;/);
  assert.match(CODE, /const albumDirOf = localDirs\.dirOf;/, "Extra, the credits and the downloads ask another lookup");
  assert.doesNotMatch(CODE, /function wfAlbumKey\(/, "a second wfAlbumKey left in index.js");
});

test("Extra's route is told how far a first walk has got, only while no record of a walk is there", () => {
  const at = CODE.indexOf("mountAlbumFiles(app, {");
  assert.ok(at > 0);
  const call = CODE.slice(at, CODE.indexOf("});", at));
  assert.match(call, /dirOf: albumDirOf/);
  assert.match(call, /reading: \(\) => \(localAlbumDirs\.size \? null : labelScan\.walkSoFar\(\)\)/);
});

test("nothing in the walk holds up the server: no read of the kind that waits for the disk", () => {
  for (const f of ["lib/labels/file-walk.js", "lib/labels/walk-reads.js"]) {
    const src = code(fs.readFileSync(path.join(ROOT, f), "utf8"));
    assert.doesNotMatch(src, /\b\w+Sync\(/, f + " reads the disk the way that holds up every other request");
  }
});
