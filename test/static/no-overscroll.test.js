"use strict";
// No bounce and no stretch at the top or bottom of any screen (the owner, 2026-12-14; dev/design/android-app.md §4.26):
// every page loads public/no-overscroll.css after its own stylesheets, it names each panel that says `contain` (and
// nothing else: 2.0.10-t29), and both Android apps turn off the WebView's own edge effect. How a device draws an edge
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

// Each rule that says `overscroll-behavior: <value>`, as [its @media queries joined by " && " (or ""), selector list].
// Comments are dropped first; braces are followed so a media query inside another keeps both.
function declaring(css, value) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [], stack = [];
  let from = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "{") { stack.push({ prelude: src.slice(from, i).trim().replace(/\s+/g, " "), start: i + 1 }); from = i + 1; }
    else if (c === ";" && !stack.length) from = i + 1;
    else if (c === "}") {
      const f = stack.pop();
      from = i + 1;
      if (!f || f.prelude.startsWith("@")) continue;
      if (!new RegExp("overscroll-behavior:\\s*" + value + "\\b").test(src.slice(f.start, i))) continue;
      out.push([stack.filter((o) => o.prelude.startsWith("@media")).map((o) => o.prelude.slice(6).trim()).join(" && "), f.prelude]);
    }
  }
  return out;
}

test("the rule names the panels, never every element (2.0.10-t29: Home scrolled only from its gaps)", () => {
  const css = read("public/no-overscroll.css");
  const named = declaring(css, "none");
  assert.ok(named.length >= 3, "nothing named: " + JSON.stringify(named));
  for (const [, sel] of named) {
    for (const one of sel.split(",")) assert.doesNotMatch(one.trim(), /^\*|^html$|^body$|::?(before|after)$/, "not a panel: " + one);
  }
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /contain|auto/, "nothing in it lets an edge bounce");
});

test("every panel that says contain is named in no-overscroll.css, under the same media query", () => {
  const named = new Set();
  for (const [q, sel] of declaring(read("public/no-overscroll.css"), "none")) for (const one of sel.split(",")) named.add(q + "|" + one.trim());
  const sheets = fs.readdirSync(path.join(ROOT, "public")).filter((f) => f.endsWith(".css") && f !== "no-overscroll.css");
  let seen = 0;
  for (const f of sheets) {
    for (const [q, sel] of declaring(read("public/" + f), "contain")) {
      for (const one of sel.split(",")) {
        seen++;
        assert.ok(named.has(q + "|" + one.trim()), f + ": " + (q ? "@media " + q + " " : "") + one.trim() + " says contain, and is not named");
      }
    }
  }
  // nine since 2.1.2-t2, when the Shelf's own album view (shelf-open.css: its body, review, reading and tracks) went;
  // eight since 2.1.2-t11, when the versions sheet (.vs-card) went
  assert.ok(seen >= 8, "control: the panels that say contain were not found (" + seen + ")");
});

// 2.1.2-t1 (the owner, 2026-12-16): on a tablet the album page's left column bounced and its middle and right did not.
// The left column is the page's own scroller, .modal-body, which said nothing (auto), so the test above never saw it.
test("the album page's own scroller is named: its left column in three columns, every album page elsewhere", () => {
  const named = new Set();
  for (const [q, sel] of declaring(read("public/no-overscroll.css"), "none")) for (const one of sel.split(",")) named.add(q + "|" + one.trim());
  assert.ok(named.has("|.modal-body"), "not named for every screen: " + [...named].join(", "));
  assert.match(read("public/style.css"), /\.modal-body \{[^}]*overflow-y: auto;/, "control: .modal-body is not the album page's scroller");
});

test("both Android apps: the WebView's own edge effect off", () => {
  const app = read("android/app/src/main/java/app/rouen/android/PageView.kt");
  assert.match(app, /fun configure\(web: WebView\) \{[\s\S]*?web\.overScrollMode = View\.OVER_SCROLL_NEVER/);
  assert.match(app, /^import android\.view\.View$/m);
  const lite = read("android/lite/src/main/java/app/rouen/lite/MainActivity.kt");
  assert.match(lite, /web = WebView\(this\)\.apply \{[\s\S]*?overScrollMode = View\.OVER_SCROLL_NEVER/);
  assert.match(lite, /^import android\.view\.View$/m);
});
