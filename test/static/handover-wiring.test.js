"use strict";
// 2.0.9-t12: the wiring of the queue following the phone (dev/design/queue-transfer.md §2). The handover itself is
// tested in test/unit/phone-handover.test.js and the page in test/dom/transfer-prefs.test.js; this pins that the server
// mounts it with Roon's own move and that the phone app starts what asks for it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../lib/extract");

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

test("the server mounts the handover beside the phones, with Roon's transfer as the move (native first, 2.0.10-t9)", () => {
  const mount = read("lib/tailscale/mount.js");
  assert.match(mount, /mountHandover\(app, createHandover\(\{ zones: o\.zones, devices, control: o\.control, transfer: o\.transfer, settings: o\.settings \}\)\);/,
    "the handover is not mounted with the phones' devices and the move");
  const index = read("index.js");
  const away = index.slice(index.indexOf("const away = mountAway(app, {"));
  // The devices' native-first transport (lib/routes/devices-first.js, native-remote.md §19.8): Transport::Transfer through
  // your server, the official transfer_zone otherwise.
  assert.match(away.slice(0, 1500), /transfer: \(from, to, done\) => devicesFirst\.transfer_zone\(from, to, \(err\) => done\(err\)\)/,
    "mountAway is not given Roon's transfer through the devices' native-first transport");
});

test("Rouen for Android starts the handover with the way to Rouen", () => {
  const service = read("android/app/src/main/java/app/rouen/android/PlayerService.kt");
  assert.match(service, /Away\.start\(this\)[\s\S]{0,200}HomeAway\.start\(this\)/, "PlayerService does not start HomeAway after Away");
  const homeAway = read("android/app/src/main/java/app/rouen/android/HomeAway.kt");
  assert.match(homeAway, /"\/api\/phone\/take"|Handover\.TAKE/, "the app does not ask for the queue leaving home");
  assert.match(homeAway, /"\/api\/phone\/give"|Handover\.GIVE/, "the app does not give the queue back coming home");
  assert.match(homeAway, /private fun stillHome\(\) \{\n\s+val c = app \?: return\n\s+Away\.settled\(c\)/,
    "still at home is noted from a way that may be stale (Away.active), not one that has settled");
  assert.match(homeAway, /Intent\.ACTION_SCREEN_ON/, "the phone picked up is not noted at home");
  const away = read("android/app/src/main/java/app/rouen/android/Away.kt");
  assert.match(away, /private fun look\(c: Context, soon: Boolean = false\) \{\n\s+val a = c\.applicationContext\n\s+asked\.incrementAndGet\(\)/,
    "a look asked for is not counted, so a way about to change reads as settled");
  assert.match(away, /current = a\n\s+settledAt = looking/, "a settled look is not counted");
});
