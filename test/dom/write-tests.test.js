"use strict";
// ---------------------------------------------------------------------------
// 2.1.1-t9 (gap 8 of the review of what Rouen writes, the owner, 2026-12-15: "Switch, off after 1 h";
// dev/design/roon-native.md §3): Settings → Updates → Allow write tests (public/write-tests.js). The page reads the
// switch when it opens, sends {on} when it is flipped and shows until when it is on; a send that fails puts it back
// and says so; a server without the switch shows no block. The hour itself is the server's (its unit test).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const stub = (o) => `
window.__sent = [];
window.__state = { on: false, until: null };
window.__installFetch(function (u, opts) {
  if (u.indexOf("/api/write-tests") > -1) {
    if (${o.missing ? "true" : "false"}) return window.__json({ error: "not found" }, 404);
    if (${o.readFails ? "true" : "false"} && !(opts && opts.method === "POST")) return Promise.reject(new TypeError("Failed to fetch"));
    if (opts && opts.method === "POST") {
      var b = JSON.parse(opts.body);
      window.__sent.push(b);
      if (${o.failPost ? "true" : "false"}) return window.__json({ error: "nope" }, 500);
      if (${o.netFail ? "true" : "false"}) return Promise.reject(new TypeError("Failed to fetch"));
      window.__state = b.on ? { on: true, until: "2026-12-15T21:05:00.000Z" } : { on: false, until: null };
    }
    return window.__json(window.__state);
  }
  if (u.indexOf("/api/choices") > -1) return window.__json({ made: true, accounts: false, native: true });
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: true });
  return undefined;
});`;

const DRIVER = `
  var st = document.createElement("style"); st.textContent = ".settings-sheet { animation: none !important; }";
  document.head.appendChild(st);
  document.getElementById("settings-toggle").click();
  await window.__sleep(300);
  document.querySelector('.settings-nav-item[data-pane="system"]').click();
  await window.__sleep(500);
  var block = document.getElementById("write-tests-block");
  var box = document.getElementById("write-tests-on");
  var state = document.getElementById("write-tests-state");
  var seen = function () {
    return { shown: !!block && !block.closest(".hidden"), on: !!box && box.checked, disabled: !!box && box.disabled,
      state: state && !state.classList.contains("hidden") ? state.textContent : null };
  };
  T("opened", seen());
  if (box) { box.click(); await window.__sleep(400); }
  T("flipped", seen());
  T("sent", window.__sent.slice());
  if (box && box.checked) { box.click(); await window.__sleep(400); }
  T("back", seen());
  T("sentAll", window.__sent);
`;

test("2.1.1-t9: Allow write tests on the Updates page — read on opening, sent when flipped, until when it is on", { skip: !harness.available }, async (t) => {
  const r = harness.renderPage({ name: "write-tests", windowSize: "390x844", budgetMs: 20000, stub: stub({}), driver: DRIVER });
  harness.assertNoPageError(assert, r);
  await t.test("off at first, as the server says", () => assert.deepEqual(r.opened, { shown: true, on: false, disabled: false, state: null }));
  await t.test("THE one: flipped on, it sends on and says until when", () => {
    assert.deepEqual(r.sent, [{ on: true }]);
    assert.equal(r.flipped.on, true);
    assert.match(r.flipped.state, /^On until \d{1,2}:\d{2}( ?[AP]M)?\.$/);
  });
  await t.test("flipped off, it sends off and the line goes", () => {
    assert.deepEqual(r.sentAll, [{ on: true }, { on: false }]);
    assert.deepEqual(r.back, { shown: true, on: false, disabled: false, state: null });
  });
});

test("2.1.1-t9: a send refused, or not reached, puts the switch back and says which", { skip: !harness.available }, async () => {
  const refused = harness.renderPage({ name: "write-tests-fail", windowSize: "390x844", budgetMs: 20000, stub: stub({ failPost: true }), driver: DRIVER });
  harness.assertNoPageError(assert, refused);
  assert.deepEqual(refused.sent, [{ on: true }]);
  assert.deepEqual(refused.flipped, { shown: true, on: false, disabled: false, state: "Rouen refused that (nope); nothing was changed." });
  const lost = harness.renderPage({ name: "write-tests-lost", windowSize: "390x844", budgetMs: 20000, stub: stub({ netFail: true }), driver: DRIVER });
  harness.assertNoPageError(assert, lost);
  assert.deepEqual(lost.flipped, { shown: true, on: false, disabled: false, state: "Rouen could not be reached; nothing was changed." });
});

test("2.1.1-t9 (the review): a read that fails says the switch isn't known, and it can't be flipped", { skip: !harness.available }, async () => {
  const r = harness.renderPage({ name: "write-tests-unread", windowSize: "390x844", budgetMs: 20000, stub: stub({ readFails: true }), driver: DRIVER });
  harness.assertNoPageError(assert, r);
  assert.deepEqual(r.opened, { shown: true, on: false, disabled: true, state: "Rouen could not be reached, so whether write tests are allowed isn't known." });
  assert.deepEqual(r.sent, [], "a disabled switch sends nothing");
});

test("2.1.1-t9: a server without the switch shows no block", { skip: !harness.available }, async () => {
  const r = harness.renderPage({ name: "write-tests-missing", windowSize: "390x844", budgetMs: 20000, stub: stub({ missing: true }), driver: DRIVER });
  harness.assertNoPageError(assert, r);
  assert.equal(r.opened.shown, false);
});
