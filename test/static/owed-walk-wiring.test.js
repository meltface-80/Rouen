"use strict";
/*
 * owed-walk-wiring.test.js — index.js hands the walk owed at start to lib/labels/owed-walk.js (2.1.4-t2), whose rules
 * test/unit/owed-walk.test.js proves. What that cannot show is index.js's side: that the record is read with the
 * record's own version, that the walk it calls for is armed, that it waits on the pairing, a label scan and the album
 * list, and that no one-try timer of its own is left beside it. A grep, because none of it runs without a Roon Core.
 * Comment lines are skipped so the explanations cannot satisfy the checks by themselves.
 */
const test = require("node:test");
const assert = require("node:assert");
// indexSource(), so MUSICD_INDEX_JS points this file at a mutated copy.
const { indexSource } = require("../lib/extract");

const isComment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);
const CODE = indexSource().split("\n").filter((l) => !isComment(l)).join("\n");

test("index.js reads the walk's record with its version, and keys and folders start from it", () => {
  assert.match(CODE, /const _localAtStart = readRecord\(LOCAL_ALBUMS_FILE, \{ version: SOURCE_KEY_VERSION, musicDir: MUSIC_DIR, debug: DEBUG \}\);/);
  assert.match(CODE, /let localAlbumKeys = _localAtStart\.keys;/);
  assert.match(CODE, /let localAlbumDirs = _localAtStart\.dirs;/);
});

test("the walk it calls for is armed, run by the walk job, and waits on Roon, a label scan, the album list and the folder", () => {
  const at = CODE.indexOf("if (_localAtStart.owed) {");
  assert.ok(at > 0, "the walk the record calls for is never armed");
  const arm = CODE.slice(at, CODE.indexOf("\n}\n", at));
  assert.match(arm, /createOwedWalk\(\{ run: runFileMetadataScan,/);
  assert.match(arm, /\.owe\(_localAtStart\.owed\)/);
  assert.match(arm, /!connection\.connected\(\) \? "Roon"/, "the walk does not wait for Roon");
  assert.match(arm, /labelsIndex\.building \? "the label scan"/, "the walk does not wait out a label scan");
  assert.match(arm, /!albumIndex\.count \? "Roon's album list"/, "the walk does not wait for the album list");
  assert.match(arm, /MUSIC\.from !== "default" && !\(await folderThere\(MUSIC_DIR\)\) \? MUSIC_DIR/,
    "the walk does not wait for a music folder given (a share not up yet), or waits for one not given");
});

test("no walk of index.js's own is timed after start any more: one try, given up unpaired, was the bug", () => {
  assert.doesNotMatch(CODE, /runFileMetadataScan\("local (keys absent|keys missing|dirs missing)"\)/);
  assert.doesNotMatch(CODE, /function loadLocalAlbumKeys\(/);
});
