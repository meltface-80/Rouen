"use strict";
/*
 * app-back.test.js — the back button's steps name what is really in the page (2.0.9-t21,
 * dev/design/android-app.md §4.25).
 *
 * public/app-back.js finds each layer by its id. A layer renamed or removed would leave its step asking for an
 * element that is never there: the step is passed over in silence, and back closes what is under it instead, or leaves
 * the app. The DOM test opens a handful of the layers; this checks every id the steps name against the page's own
 * markup and scripts, and that the three pages a press can land on load the module.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PUBLIC = path.join(__dirname, "..", "..", "public");
const SRC = fs.readFileSync(path.join(PUBLIC, "app-back.js"), "utf8");

/** Every file the page is built from: its markup and the scripts that write markup. */
function pageSources() {
  const out = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) { if (f.name !== "vendor") walk(p); continue; }
      if (p === path.join(PUBLIC, "app-back.js")) continue;
      if (/\.(html|js)$/.test(f.name)) out.push(fs.readFileSync(p, "utf8"));
    }
  };
  walk(PUBLIC);
  return out.join("\n");
}

test("2.0.9-t21: every id the back button's steps name is one the page has", () => {
  const ids = [...new Set([...SRC.matchAll(/#([a-z][a-z0-9-]*)/g)].map((m) => m[1]))];
  assert.ok(ids.length >= 30, "the steps name their layers by id (" + ids.length + " found)");
  const page = pageSources();
  const missing = ids.filter((id) => !new RegExp(`id=\\\\?["']${id}\\\\?["']|getElementById\\(["']${id}["']\\)|\\.id = ["']${id}["']`).test(page));
  assert.deepEqual(missing, [], "ids named by public/app-back.js that no page markup or script makes");
});

test("2.0.9-t21: every class and attribute the steps name is one the page has", () => {
  // The selectors: the quoted strings the steps hand to $, shown, tap, shut, open and querySelectorAll.
  const sels = [...SRC.matchAll(/"([#.[][^"]*)"|'([#.[][^']*)'/g)].map((m) => m[1] || m[2]);
  const classes = [...new Set(sels.flatMap((x) => [...x.matchAll(/\.([a-z][a-z0-9-]*)/g)].map((m) => m[1])))];
  const attrs = [...new Set(sels.flatMap((x) => [...x.matchAll(/\[([a-z][a-z0-9-]*)/g)].map((m) => m[1])))];
  assert.ok(classes.length >= 15 && attrs.length >= 5, classes.length + " classes, " + attrs.length + " attributes found");
  const page = pageSources();
  const missingClasses = classes.filter((c) => !new RegExp(`[\\s"'.]${c}[\\s"'.:)]|classList\\.(add|toggle)\\(["']${c}["']`).test(page));
  // Written as itself in markup or a selector, or set through dataset (data-sel-act as dataset.selAct).
  const camel = (a) => "dataset." + a.slice(5).replace(/-([a-z])/g, (_, l) => l.toUpperCase());
  const missingAttrs = attrs.filter((a) => !page.includes(a) && !(a.startsWith("data-") && page.includes(camel(a))));
  assert.deepEqual(missingClasses, [], "classes named by public/app-back.js that no page markup or script uses");
  assert.deepEqual(missingAttrs, [], "attributes named by public/app-back.js that no page markup or script uses");
});

test("2.0.9-t21: Rouen for Android and Rouen Lite decide a press alike: one BackStep, twice", () => {
  const body = (p) => fs.readFileSync(path.join(__dirname, "..", "..", "android", p), "utf8").replace(/^package .*$/m, "");
  assert.equal(body("lite/src/main/java/app/rouen/lite/BackStep.kt"), body("app/src/main/java/app/rouen/android/BackStep.kt"),
    "android/lite's BackStep.kt is android/app's, its package aside (only android/app's runs under BackStepTest)");
});

test("2.0.9-t21: the remote, the Shelf and the wall display load the back button's module", () => {
  for (const page of ["index.html", "shelf.html", "display.html"]) {
    assert.match(fs.readFileSync(path.join(PUBLIC, page), "utf8"), /<script src="\/app-back\.js"><\/script>/, page);
  }
});
