"use strict";
// No bounce and no stretch at the top or bottom of any screen (the owner, 2026-12-14; dev/design/android-app.md §4.26):
// every page loads public/no-overscroll.css after its own stylesheets, the rule reaches every scroller over the
// `contain` the panels say, and both Android apps turn off the WebView's own edge effect. How a device draws an edge
// is not testable here (test/README.md); what is pinned is that each piece is in place.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

test("every page loads no-overscroll.css, after every other stylesheet", () => {
  const pages = fs.readdirSync(path.join(ROOT, "public")).filter((f) => f.endsWith(".html"));
  assert.ok(pages.length >= 3, "the pages: " + pages.join(", "));
  for (const p of pages) {
    const sheets = [...read("public/" + p).matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
    if (!sheets.length) continue;
    assert.equal(sheets[sheets.length - 1], "/no-overscroll.css", p + ": not loaded last (" + sheets.join(", ") + ")");
  }
});

test("the rule: none on every element, over a panel's own contain", () => {
  const css = read("public/no-overscroll.css");
  assert.match(css, /^\*, \*::before, \*::after \{ overscroll-behavior: none !important; \}$/m);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /contain|auto/, "nothing in it lets an edge bounce");
});

test("both Android apps: the WebView's own edge effect off", () => {
  const app = read("android/app/src/main/java/app/rouen/android/PageView.kt");
  assert.match(app, /fun configure\(web: WebView\) \{[\s\S]*?web\.overScrollMode = View\.OVER_SCROLL_NEVER/);
  assert.match(app, /^import android\.view\.View$/m);
  const lite = read("android/lite/src/main/java/app/rouen/lite/MainActivity.kt");
  assert.match(lite, /web = WebView\(this\)\.apply \{[\s\S]*?overScrollMode = View\.OVER_SCROLL_NEVER/);
  assert.match(lite, /^import android\.view\.View$/m);
});
