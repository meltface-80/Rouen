"use strict";
// ---------------------------------------------------------------------------
// 2.1.1-t17 (#679): Settings → Record labels' controls moved out of public/app.js into public/labels-settings.js with
// their behaviour unchanged. The label album order and the minimum per label read and kept in the browser; the folder
// depth read, saved and read again; Force rescan started and said; the switch's note from the server's answer.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { harness, STUB, HELPERS } = require("./playlist-head-kit");

const STUB_LABELS = `
try { localStorage.setItem("rra-label-order", "random"); localStorage.setItem("rra-label-min", "5"); } catch (e) { /* storage optional */ }
window.__posts = [];
window.__depth = 2;
(function () {
  var install = window.__installFetch;
  window.__installFetch = function (routes) {
    install(function (url, opts) {
      var post = opts && opts.method === "POST";
      if (post) window.__posts.push([url, opts.body]);
      if (url.indexOf("/api/settings/label-folder-depth") > -1) {
        if (post) { window.__depth = JSON.parse(opts.body).depth; return window.__json({ ok: true, rescanning: true }); }
        return window.__json({ depth: window.__depth });
      }
      if (url.indexOf("/api/labels/rescan-force") > -1) return window.__json({ ok: true });
      if (url.indexOf("/api/settings/labels") > -1) return window.__json({ enabled: true, count: 2, scanning: false });
      if (url.indexOf("/api/labels-scan-status") > -1) return window.__json({ scanning: false, builtAt: null, waiting: null });
      return routes(url, opts);
    });
  };
})();
`;

const DRIVER = HELPERS + `
  var $ = function (id) { return document.getElementById(id); };
  var nav = async function (name) { document.querySelector('.settings-nav-item[data-pane="' + name + '"]').click(); await window.__sleep(500); };
  var store = function (k) { try { return localStorage.getItem(k); } catch (e) { return "no storage"; } };
  $("settings-toggle").click();
  await window.__sleep(600);
  await nav("setup"); await nav("labels");
  T("read", { order: $("label-order-select").value, min: $("label-min-select").value, depth: $("label-folder-depth-input").value,
    depthSays: $("label-folder-depth-status").textContent, note: $("labels-enabled-note").textContent, on: $("labels-enabled").checked });

  $("label-order-select").value = "alpha"; $("label-order-select").dispatchEvent(new Event("change"));
  $("label-min-select").value = "10"; $("label-min-select").dispatchEvent(new Event("change"));
  T("kept", { order: store("rra-label-order"), min: store("rra-label-min") });

  $("label-folder-depth-input").value = "3";
  $("label-folder-depth-save").click();
  await window.__sleep(500);
  T("depth", { posted: window.__posts.filter(function (p) { return p[0].indexOf("label-folder-depth") > -1; }).map(function (p) { return p[1]; }),
    says: $("label-folder-depth-status").textContent, toast: $("toast").textContent });

  $("force-rescan-btn").click();
  await window.__sleep(400);
  T("rescan", { posted: window.__posts.some(function (p) { return p[0].indexOf("/api/labels/rescan-force") > -1; }),
    button: $("force-rescan-btn").textContent, disabled: $("force-rescan-btn").disabled,
    note: $("force-rescan-status").classList.contains("hidden") ? null : $("force-rescan-status").textContent });
`;

test("Settings → Record labels' controls, moved out of app.js unchanged (2.1.1-t17)", { skip: !harness.available && "no chromium" }, async (t) => {
  const R = harness.renderPage({ stub: STUB_LABELS + STUB, driver: DRIVER, name: "labels-settings", windowSize: "390x844", budgetMs: 30000 });
  harness.assertNoPageError(assert, R);
  await t.test("read as Settings opens: the order and minimum kept, the folder depth, the switch and its note", () => {
    assert.deepEqual(R.read, { order: "random", min: "5", depth: "2", depthSays: "Using folder depth 2", note: "2 labels found.", on: true });
  });
  await t.test("the order and the minimum kept as they change", () => {
    assert.deepEqual(R.kept, { order: "alpha", min: "10" });
  });
  await t.test("the folder depth saved, said, and read again", () => {
    assert.deepEqual(R.depth, { posted: ['{"depth":3}'], says: "Using folder depth 3", toast: "Saved — re-scanning labels…" });
  });
  await t.test("Force rescan started and said", () => {
    assert.deepEqual(R.rescan, { posted: true, button: "Rescan started", disabled: true,
      note: "Full rescan started — this may take several minutes. Label data will update as results come in." });
  });
});
