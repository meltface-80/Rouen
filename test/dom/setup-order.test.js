"use strict";
// 2.0.9-t22: Settings → Setup's order (the owner, 2026-12-12: "Move Discover to under Smart Picks"), and Logging no longer
// one of Setup's pages in the app ("Move logging to the Updates settings page and rename it Updates & Logging";
// phone-logging.test.js has the page it moved to).

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const FETCH = `
window.__installFetch(function (u) {
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [] });
  if (u.indexOf("/api/") > -1) return window.__json({});
  return undefined;
});
`;
const BRIDGE = `
window.RouenPhone = {
  settings: function () { return JSON.stringify({ homeQuality: "opus", awayQuality: "opus", network: "home", places: [] }); },
  set: function () { return "{}"; },
  logging: function () { return JSON.stringify({ on: false }); }
};
`;
const DRIVER = `
  T("order", [...document.querySelectorAll('.settings-pane[data-pane="setup"] .settings-nav-item')].map((b) => b.dataset.pane));
  T("desc", document.querySelector('.settings-pane[data-pane="setup"] .settings-pane-desc').textContent);
`;

test("Setup: Discover straight under Smart Picks, and the list's line says them in that order", () => {
  const r = harness.renderPage({ stub: FETCH, driver: DRIVER, name: "setup-order" });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.order.slice(0, 3), ["smartpicks", "discover", "labels"]);
  assert.equal(r.order.filter((p) => p === "discover").length, 1);
  assert.match(r.desc, /^Smart Picks, Discover, record labels/);
});

test("Setup in the app: Downloads & Offline is there, Logging is not", () => {
  const r = harness.renderPage({ stub: FETCH + BRIDGE, driver: DRIVER, name: "setup-order-app" });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.order.slice(0, 2), ["smartpicks", "discover"]);
  assert.ok(r.order.includes("phone-downloads"), "no Downloads & Offline: " + r.order.join(", "));
  assert.equal(r.order.includes("logging"), false, "Logging still in Setup: " + r.order.join(", "));
});
