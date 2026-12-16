"use strict";
/*
 * splash.test.js — Rouen's logo while the apps aren't connected (2.1.1-t21, #687, dev/design/android-app.md §4.15 and
 * rouen-lite.md §3). The owner, 2026-12-16: "Opening the apps from the background shows server connection lost. Not all
 * the time. … Show Rouen logo for longer until connection established", choosing "Not connected, 10 s max".
 *
 * How long is SplashTime's, under SplashTimeTest on the JVM. This checks what no JVM test can reach: that each app puts
 * the logo up whenever it comes on screen (a restore too, which until t21 had none), and takes it down only once
 * connected, and that both apps run the same two files.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ANDROID = path.join(__dirname, "..", "..", "android");
const APP = "app/src/main/java/app/rouen/android/";
const LITE = "lite/src/main/java/app/rouen/lite/";
const read = (p) => fs.readFileSync(path.join(ANDROID, p), "utf8");

/** A Kotlin function's body, from its signature to the closing brace at its own indent. */
function body(src, signature) {
  const at = src.indexOf(signature);
  assert.ok(at >= 0, "found: " + signature);
  const indent = src.slice(src.lastIndexOf("\n", at) + 1, at);
  const end = src.indexOf("\n" + indent + "}", at);
  return src.slice(at, end < 0 ? undefined : end);
}

test("2.1.1-t21: Rouen for Android and Rouen Lite show the logo alike: one Splash and one SplashTime, twice", () => {
  const strip = (s) => s.replace(/^package .*$/m, "");
  for (const f of ["Splash.kt", "SplashTime.kt"]) {
    assert.equal(strip(read(LITE + f)), strip(read(APP + f)), `android/lite's ${f} is android/app's, its package aside`);
  }
});

test("2.1.1-t21: THE one: Rouen for Android puts the logo up each time it comes on screen, a restore too", () => {
  const main = read(APP + "MainActivity.kt");
  const create = body(main, "override fun onCreate(savedInstanceState: Bundle?)");
  assert.match(create, /\n\s*splash = Splash\(this, root, Bars\.COLOR\)/, "made on every creation");
  assert.doesNotMatch(create, /if \(savedInstanceState == null\)\s*splash/, "not on an opening alone: a restore had no logo");
  const start = body(main, "override fun onStart()");
  const way = start.indexOf("Away.start(this)"), up = start.indexOf("splash?.onScreen(connected())"), follow = start.indexOf("follow(a)");
  assert.ok(up > 0, "onStart puts the logo up unless connected");
  assert.ok(way >= 0 && way < up, "after Away.start: a way looked at afresh is not yet a connection");
  assert.ok(up < follow, "before the way is followed, so the time counts from now");
});

test("2.1.1-t21: Rouen for Android takes the logo down only once connected, and brings it back if lost in time", () => {
  const main = read(APP + "MainActivity.kt");
  const connected = body(main, "private fun connected()");
  for (const part of ["pageShown", "!covered", "!failed", "!PageRelay.offline", "Away.active(this)?.reach == Way.Reach.YES"]) {
    assert.ok(connected.includes(part), "connected() needs " + part);
  }
  const uncover = body(main, "private fun uncover()");
  assert.match(uncover, /splash\?\.follow\(connected\(\)\)/, "the page uncovered: the logo goes only if connected");
  assert.doesNotMatch(uncover, /splash\?\.done\(\)/, "not taken down whatever the way says (an offline page is not connected)");
  const follow = body(main, "private fun follow(a: Away.Active)");
  assert.match(follow, /\n\s*splash\?\.follow\(connected\(\)\)\s*(\/\/.*)?$/, "the way told: the logo follows, last");
  // Every screen put over the page within the time (a load, a look, a failure) is under the logo (the review: a page
  // copy loaded again on return showed "Connecting to Rouen…" bare).
  for (const sig of ["private fun showWaiting(text: String)", "private fun showFailure(reason: String?, why: String? = null)"]) {
    assert.match(body(main, sig).split("\n")[1], /^\s*splash\?\.follow\(connected\(\)\)/, sig + ": the logo follows, first");
  }
  assert.equal(main.split("splash?.done()").length - 1, 1, "taken down outright in one place only");
  assert.match(body(main, "override fun onDestroy()"), /splash\?\.done\(\)/, "that place: the activity ending");
});

test("2.1.1-t21: Rouen Lite puts the logo up each time it comes on screen, and takes it down at the page's first paint", () => {
  const main = read(LITE + "MainActivity.kt");
  assert.match(body(main, "override fun onCreate(savedInstanceState: Bundle?)"), /splash = Splash\(this, root, Color\.parseColor\("#0E1012"\)\)/);
  assert.match(body(main, "override fun onStart()"), /splash\.onScreen\(painted\)/);
  const paint = body(main, "override fun onPageCommitVisible(view: WebView, url: String?)");
  assert.match(paint, /painted = true/);
  assert.match(paint, /splash\.follow\(true\)/);
  // The page goes under the logo: setContentView(web) would put it in the logo's place.
  assert.doesNotMatch(main, /setContentView\(web\)/);
  assert.match(main, /root\.addView\(web, 0,/);
});
