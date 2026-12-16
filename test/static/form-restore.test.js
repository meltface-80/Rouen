"use strict";
// ---------------------------------------------------------------------------
// #678 (2.1.1-t19): no page's controls take the browser's restored state.
//
// Chromium puts a page's saved control states back right after its load event when the page is brought back through
// its history (the Rouen app restores its page so when Android has recreated the app). Rouen paints every control from
// its own truth before then, and the restore overwrote it silently: the Shelf's switch said off while the Shelf was on.
// public/form-restore.js opts every control there at load out of that restore, and only works when its load listener
// runs after every other script has made its controls: so each page that has a control, in its HTML or in a script it
// loads, loads it, last. (test/dom/form-restore.test.js shows the restore itself, on the app's page.)
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../lib/extract");

// A copy of public/ for a mutation run, as pwa-icons.test.js reads it.
const PUBLIC = process.env.MUSICD_PUBLIC_DIR ? path.resolve(process.env.MUSICD_PUBLIC_DIR) : path.join(REPO_ROOT, "public");
const CONTROL = /<input\b|<select\b|createElement\(\s*["'](?:input|select)["']\s*\)/;

/** The scripts a page loads from public/, in order. @param {string} html */
const scriptsOf = (html) => [...html.matchAll(/<script\b[^>]*\bsrc="\/?([^"?#]+)"/g)].map((m) => m[1]);

/** Does the page have a control, in its HTML or in a script of its own? @param {string} html */
function hasControls(html) {
  if (CONTROL.test(html.replace(/<script\b[\s\S]*?<\/script>/g, ""))) return true;
  return scriptsOf(html).some((s) => {
    const f = path.join(PUBLIC, s);
    return fs.existsSync(f) && CONTROL.test(fs.readFileSync(f, "utf8"));
  });
}

const PAGES = fs.readdirSync(PUBLIC).filter((f) => f.endsWith(".html"));

test("the pages with controls are known: the app's, the Shelf's and the wall display's (its sign-in)", () => {
  const withControls = PAGES.filter((p) => hasControls(fs.readFileSync(path.join(PUBLIC, p), "utf8"))).sort();
  assert.deepEqual(withControls, ["display.html", "index.html", "shelf.html"]);
});

for (const page of PAGES) {
  const html = fs.readFileSync(path.join(PUBLIC, page), "utf8");
  if (!hasControls(html)) continue;
  test(page + ": form-restore.js is its last script, so its controls never take a restored state", () => {
    const scripts = scriptsOf(html);
    assert.equal(scripts[scripts.length - 1], "form-restore.js", page + " ends with " + scripts[scripts.length - 1]);
    assert.equal(scripts.filter((s) => s === "form-restore.js").length, 1);
  });
}

test("form-restore.js marks the controls that show a setting, on load, and leaves a control's own autocomplete", () => {
  const src = fs.readFileSync(path.join(PUBLIC, "form-restore.js"), "utf8");
  assert.match(src, /window\.addEventListener\("load", optOut\)/);
  for (const sel of ['input[type="checkbox"]', 'input[type="radio"]', 'input[type="range"]', "select"]) {
    assert.ok(src.includes(sel), "not marked: " + sel);
  }
  assert.match(src, /if \(!el\.hasAttribute\("autocomplete"\)\) el\.setAttribute\("autocomplete", "off"\)/);
});
