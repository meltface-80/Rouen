"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t15: the Shelf asks whose hearts once per answer (lib/shelf-routes.js `heartsOf`, test/unit/shelf-native-facts
// .test.js). index.js hands it stage1's heartsFor. A name typed wrong there is no error: the Shelf would quietly show
// the server's first profile's hearts to every device.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", "..", f), "utf8");

test("index.js hands the Shelf stage1's heartsFor, and stage1 gives it", () => {
  assert.match(read("index.js"), /heartsOf: \(\) => roonDirect\.heartsFor\(\),/, "the Shelf not handed whose hearts");
  assert.doesNotMatch(read("index.js"), /heartOf: \(a\) => roonDirect\.heartOf/, "the per-album heart still handed to the Shelf");
  assert.match(read("lib/roon-direct/stage1.js"), /heartOf: \(a\) => heartsFor\(\)\(a\), heartsFor,/, "stage1 doesn't give heartsFor");
});
