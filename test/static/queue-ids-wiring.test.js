"use strict";
// 2.0.9-t13: the ids trial (dev/design/queue-select.md §2.2) is given the official queue's read. The trial itself is
// tested in test/unit/roon-direct-queue-edit-probe.test.js; without this wiring it answers "can't be read here".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../lib/extract");

test("the queue probe is given the official queue, read through the paired Core", () => {
  const services = fs.readFileSync(path.join(REPO_ROOT, "lib/roon-direct/services.js"), "utf8");
  assert.match(services, /createQueueEditProbe\(\{[^}]*official: \(zoneId\) => readOfficialQueue\(deps\.officialCore \? deps\.officialCore\(\) : null, zoneId\)/,
    "the probe's ids trial has no official queue to compare with");
  // deps.core is roonDirectCore, the Core's address and version only (the review): the official reads need the Core itself.
  const index = fs.readFileSync(path.join(REPO_ROOT, "index.js"), "utf8");
  const stage1 = index.slice(index.indexOf("const roonDirect = createStage1({"));
  assert.match(stage1.slice(0, stage1.indexOf("\n});")), /\n  officialCore: \(\) => core,/, "stage 1 is not given the paired Core itself");
});
