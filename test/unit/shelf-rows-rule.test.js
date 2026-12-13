"use strict";
// The Shelf as rows on a phone or a tablet held upright (dev/design/shelf-rows.md, 2.0.9-t6; Mandarin's item 569): the
// rule, by the window's size alone, and where the list stands while a spin turns the shelf. The table is Mandarin's
// ShelfRowsTest's, so the page here and Mandarin's agree; the page carries the rows, their stylesheet, and the script
// before shelf.js, which makes it.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", "..", "public", f), "utf8");
function rows() {
  const sandbox = { window: {} };
  vm.runInNewContext(read("shelf-rows.js"), sandbox);
  return sandbox.window.ShelfRows;
}

// [width, height, a phone upright, rows]
const SCREENS = [
  [390, 844, true, true], [360, 800, true, true], [412, 915, true, true], [375, 667, true, true], [320, 568, true, true],
  [599, 900, true, true], [820, 1180, false, true], [768, 1024, false, true], [800, 1280, false, true], [1024, 1366, false, true],
  [600, 750, false, true], [844, 390, false, false], [915, 412, false, false], [1180, 820, false, false], [1366, 1024, false, false],
  [1920, 1080, false, false], [1440, 900, false, false], [673, 841, false, false], [884, 1104, false, false], [512, 600, false, false],
  [400, 590, false, false], [600, 749, false, false], [0, 800, false, false],
];

test("THE one: a phone upright and a tablet upright are rows; on its side, an opened fold and a desktop the shelf", () => {
  const R = rows();
  assert.ok(R, "shelf-rows.js loads on its own");
  for (const [w, h, phone, page] of SCREENS) {
    assert.equal(R.on(w, h), phone, `${w}×${h}: ${phone ? "a phone upright" : "not a phone upright"}`);
    assert.equal(R.page(w, h), page, `${w}×${h}: ${page ? "rows" : "the shelf"}`);
  }
  assert.equal(R.PHONE, 600);
});

test("where the list stands: the album in front, and the list about it", () => {
  const R = rows();
  for (const [p, n, f] of [[0, 10, 0], [3.4, 10, 3], [3.6, 10, 4], [-1, 10, 9], [10, 10, 0], [5, 0, 0]]) {
    assert.equal(R.front(p, n), f, `place ${p} of ${n}: album ${f} in front`);
  }
  for (const [f, n, shown, top] of [[0, 50, 10, 0], [25, 50, 10, 20], [48, 50, 10, 40], [3, 5, 10, 0]]) {
    assert.equal(R.topFor(f, n, shown), top, `album ${f} of ${n}, ${shown} rows shown: the list from row ${top}`);
  }
});

test("the page: the rows after the stage, their stylesheet, the script before shelf.js, made with the hub", () => {
  const html = read("shelf.html");
  assert.ok(html.indexOf('id="rows"') > html.indexOf('id="stage"') && html.indexOf('id="stage"') > 0, "#rows after #stage");
  assert.ok(html.includes('href="/shelf-rows.css"'), "its stylesheet linked");
  assert.ok(html.indexOf('src="/shelf-rows.js"') > 0 && html.indexOf('src="/shelf-rows.js"') < html.indexOf('src="/shelf.js"'), "its script before shelf.js");
  assert.match(read("shelf.js"), /window\.ShelfRows\.create\(hub\)/, "made with the hub");
  assert.match(read("shelf-rows.css"), /^\.rows\s*\{\s*display:\s*none/m, "the rows hidden but upright");
});
