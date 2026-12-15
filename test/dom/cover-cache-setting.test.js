"use strict";
// ---------------------------------------------------------------------------
// 2.0.10-t43: Settings → Downloads & Offline → Cover cache, in the Rouen app (public/cover-cache-setting.js;
// dev/design/phone-page.md §3.3, S3; device-cache.md §3.3). The app keeps the images Rouen sends on the phone; the row
// is its room (250 MB, 500 MB, 1 GB, 2 GB), how much it holds, and Clear, through the app's bridge. A browser, and an
// older app without the cache, have no row. The cache itself is android/app/src/test/.../CoverCacheTest.kt.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const BRIDGE = (clear) => `
window.__phone = { homeQuality: "opus", awayQuality: "opus", network: "home", downloadQuality: "original",
  downloadLocation: "phone", downloadWifiOnly: true, downloadLimitGb: 0, coverCacheMb: 500, coverCacheHeld: 400 * 1048576,
  places: [{ id: "phone", label: "Phone storage", free: 1 }], folder: { name: null, access: "none" } };
window.__asked = [];
window.RouenPhone = {
  settings: function () { return JSON.stringify(window.__phone); },
  set: function (k, v) {
    window.__asked.push(["set", k, v]);
    window.__phone[k] = isNaN(+v) ? v : +v;
    if (k === "coverCacheMb") window.__phone.coverCacheHeld = Math.min(window.__phone.coverCacheHeld, +v * 0.9 * 1048576);
    return this.settings();
  },
  albums: function () { return "[]"; },
  albumState: function () { return '{"state":"none"}'; }
};
${clear ? `window.RouenPhone.coverCacheClear = function () {
  window.__asked.push(["clear"]); window.__phone.coverCacheHeld = 0; return JSON.stringify(window.__phone); };` : ""}`;

const STUB = (bridge) => `
${bridge || ""}
window.__installFetch(function (u) {
  if (u.indexOf("/api/zones") > -1)  return window.__json({ zones: [] });
  if (u.indexOf("/api/home/") > -1)  return window.__json({ albums: [], label: null });
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  if (u.indexOf("/api/") > -1)       return window.__json({});
  return undefined;
});`;

const DRIVER = `
  await window.__sleep(500);
  var block = function () { return document.getElementById("cover-cache-block"); };
  T("before", !!block());
  if (!block()) return;
  document.querySelector('.settings-nav-item[data-pane="setup"]').click();
  await window.__sleep(20);
  document.querySelector('.settings-nav-item[data-pane="phone-downloads"]').click();
  await window.__sleep(50);
  var sel = block().querySelector('select[data-phone-set="coverCacheMb"]');
  var held = function () { return document.getElementById("cover-cache-held").textContent; };
  T("open", { inPane: !!block().closest('.settings-pane[data-pane="phone-downloads"]'), last: block() === block().parentNode.lastElementChild,
    title: block().querySelector(".settings-block-title").textContent, value: sel.value,
    options: Array.prototype.map.call(sel.options, function (o) { return o.value + ":" + o.textContent; }), held: held() });
  sel.value = "250";
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  await window.__sleep(50);
  T("smaller", { asked: JSON.parse(JSON.stringify(window.__asked)), value: sel.value, held: held() });
  document.getElementById("cover-cache-clear").click();
  await window.__sleep(50);
  T("cleared", { asked: JSON.parse(JSON.stringify(window.__asked)), held: held() });
`;

test("Settings → Downloads & Offline → Cover cache (phone-page.md §3.3)", async (t) => {
  if (!harness.available) return;
  const app = harness.renderPage({ name: "cover-cache-app", windowSize: "390x844", stub: STUB(BRIDGE(true)), driver: DRIVER });
  harness.assertNoPageError(assert, app);
  const old = harness.renderPage({ name: "cover-cache-old-app", windowSize: "390x844", stub: STUB(BRIDGE(false)), driver: DRIVER });
  harness.assertNoPageError(assert, old);
  const browser = harness.renderPage({ name: "cover-cache-browser", windowSize: "390x844", stub: STUB(""), driver: DRIVER });
  harness.assertNoPageError(assert, browser);

  await t.test("THE one: the row in Downloads & Offline, its room and what it holds", () => {
    assert.equal(app.before, true, "no Cover cache row in the app");
    assert.deepEqual(app.open, { inPane: true, last: true, title: "Cover cache", value: "500",
      options: ["250:250 MB", "500:500 MB", "1000:1 GB", "2000:2 GB"], held: "400 MB" });
  });
  await t.test("a smaller room sent to the app, and what it holds after", () => {
    assert.deepEqual(app.smaller.asked, [["set", "coverCacheMb", "250"]]);
    assert.equal(app.smaller.value, "250");
    assert.equal(app.smaller.held, "225 MB", "what it holds not read again after the room shrank");
  });
  await t.test("Clear empties it", () => {
    assert.deepEqual(app.cleared.asked, [["set", "coverCacheMb", "250"], ["clear"]]);
    assert.equal(app.cleared.held, "0 MB");
  });
  await t.test("no row in a browser, nor in an older app without the cache", () => {
    assert.equal(browser.before, false);
    assert.equal(old.before, false);
  });
});
