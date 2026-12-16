"use strict";
// ---------------------------------------------------------------------------
// 2.1.2-t2 (the owner, 2026-12-16: "All albums viewed from the shelf must share the look of albums views from anywhere
// else in Rouen. This is a must"; dev/design/album-view.md §7): a Shelf album opens the remote's own album page.
//
//   * The Shelf: the case in front turns over, and once it has turned the album goes to the remote (sessionStorage
//     rra-modal, source "shelf"; the Shelf's place in rra-shelf-return; its zone as the remote's) and the remote loads.
//     Turned back before then, nothing opens.
//   * The remote: that album opens before the server has even answered (Home does not show first), and its ‹ goes
//     back to the Shelf — back in the tab's history when the Shelf is the page behind, else the Shelf loaded.
//   * The Shelf again: brought back by the ‹, it starts at the album it left, the remote again the page behind it.
//     Loaded any other way, a place left from before is forgotten.
// Where a page would go is read from the Navigation API's navigate event, cancelled, so the page stays.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");
const { buildShelf, shelfSignature } = require("../../lib/shelf");

const RECORDS = Array.from({ length: 24 }, (_, i) => ["Band " + String(i).padStart(2, "0"), "Record " + i, ["Jazz"]]);
RECORDS.push(["Miles Davis", "Kind of Blue", ["Jazz"]]);
const SHELF = buildShelf(
  RECORDS.map(([artist, title, g], i) => ({ offset: 100 + i, title, subtitle: artist, image_key: "k" + i, g, f: artist.toLowerCase() })),
  { genresOf: (al) => al.g, firstOf: (al) => al.f });
const ANSWER = Object.assign({ total: SHELF.albums.length, rev: "1", sig: shelfSignature(SHELF) }, SHELF);
// The zone plays another album: a Shelf loaded afresh would put it in front, but not over the album it came back to.
const ZONE = { zone_id: "z2", display_name: "Kitchen", state: "playing",
  now_playing: { line1: "One", line2: "Band 03", line3: "Record 3", image_key: "k3", length: 200, seek_position: 10 } };

const WATCH = `
window.__went = [];
navigation.addEventListener("navigate", function (e) { window.__went.push(new URL(e.destination.url).pathname); if (e.cancelable) e.preventDefault(); });`;

const shelfStub = (session) => `
window.requestAnimationFrame = function (cb) { return setTimeout(function () { cb(performance.now()); }, 16); };
window.cancelAnimationFrame = function (id) { clearTimeout(id); };
${WATCH}
try {
  localStorage.clear(); localStorage.setItem("rra-zone", "z1"); localStorage.setItem("rra-shelf-zone", "z2");
  localStorage.setItem("rra-shelf-help", JSON.stringify({ seen: "9.9.9", never: true }));
  sessionStorage.clear();
  var kept = ${JSON.stringify(session || {})};
  for (var k in kept) sessionStorage.setItem(k, kept[k]);
} catch (e) { /* storage is always there here */ }
window.__installFetch(function (u) {
  if (u.indexOf("/api/shelf/albums") > -1) return window.__json(${JSON.stringify(ANSWER)});
  if (u.indexOf("/api/live") > -1) return window.__json({ rev: { library: "1", settings: "1" } });
  if (u.indexOf("/api/settings/display") > -1) return window.__json({ enabled: false, seconds: 10, shelf: true });
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (u.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  return undefined;
});`;

const SHELF_HELPERS = `
  var __st = document.createElement("style"); __st.textContent = "*, *::before, *::after { transition: none !important; }"; document.head.appendChild(__st);
  var S = function () { return window.__shelfState(); };
  for (var i = 0; i < 80 && !(S() && S().N); i++) await window.__sleep(100);
  await window.__sleep(600);
  var $ = function (s) { return document.querySelector(s); };
  var stage = $("#stage"), pid = 30;
  function mid(el) { var r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  function front() { return $('.it[data-v="' + Math.round(S().p) + '"]'); }
  function pe(type, x, y, id) { stage.dispatchEvent(new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, pointerType: "touch", isPrimary: true })); }
  function tapFront() { var c = mid(front()), id = ++pid; pe("pointerdown", c.x, c.y, id); pe("pointerup", c.x, c.y, id); }
  function kept(k) { var v = sessionStorage.getItem(k); try { return JSON.parse(v); } catch (e) { return v; } }
`;

test("the Shelf hands the album in front to the remote's album page once its case has turned", { skip: !harness.available }, async (t) => {
  const r = harness.renderPage({
    name: "shelf-handoff-go", page: "shelf", windowSize: "1440x900", budgetMs: 30000,
    stub: shelfStub({ "rra-display-from-remote": "1" }),
    driver: SHELF_HELPERS + `
      var title = S().title;
      tapFront();
      await window.__sleep(300);
      T("turning", { flipped: S().flipped !== null, went: window.__went.slice(), modal: kept("rra-modal") });
      await window.__sleep(700);
      T("went", { went: window.__went.slice(), title: title, modal: kept("rra-modal"), ret: kept("rra-shelf-return"),
        zone: localStorage.getItem("rra-zone") });
      // turned back before the turn is seen: nothing opens
      window.__went.length = 0; sessionStorage.clear();
      S(); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await window.__sleep(100);
      tapFront(); await window.__sleep(300);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await window.__sleep(1200);
      T("cancelled", { went: window.__went.slice(), flipped: S().flipped, modal: kept("rra-modal") });
      // a tap on the front cover that drifts down is still a tap (v1.9.4)
      var f = mid(front()), id = ++pid;
      pe("pointerdown", f.x, f.y, id); pe("pointermove", f.x, f.y + 20, id); pe("pointerup", f.x, f.y + 20, id);
      await window.__sleep(300);
      T("drift", S().flipped !== null);
      // an arrow key while it is turned moves the shelf, and nothing opens (album-view.md §7: moving stops it)
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await window.__sleep(100);
      window.__went.length = 0; sessionStorage.clear();
      tapFront(); await window.__sleep(300);
      stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));   // the Shelf's keys are the stage's
      await window.__sleep(1500);
      T("arrow", { went: window.__went.slice(), flipped: S().flipped, modal: kept("rra-modal") });
      // a browser that keeps no session storage: the album cannot be handed over, and the Shelf says so
      var setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) { if (this === window.sessionStorage) throw new Error("blocked"); return setItem.call(this, k, v); };
      window.__went.length = 0;
      tapFront(); await window.__sleep(1100);
      T("blocked", { went: window.__went.slice(), flipped: S().flipped, toast: document.getElementById("toast").classList.contains("on"),
        said: document.getElementById("toast").textContent });
      Storage.prototype.setItem = setItem;
    `,
  });
  harness.assertNoPageError(assert, r);
  const a = SHELF.albums.find((x) => x.t === r.went.title);
  await t.test("the case turns over first: nothing has opened a moment into the turn", () => {
    assert.equal(r.turning.flipped, true);
    assert.deepEqual(r.turning.went, []);
    assert.equal(r.turning.modal, null);
  });
  await t.test("THE one (the owner): once turned, the remote loads with that album, from the Shelf, in the Shelf's zone", () => {
    assert.ok(a, "the album in front is on the shelf: " + r.went.title);
    assert.deepEqual(r.went.went, ["/"]);
    assert.deepEqual(r.went.modal, { album: { offset: a.o, title: a.t, subtitle: a.a, image_key: a.k }, source: "shelf", zoneId: "z2", filter: null });
    assert.deepEqual(r.went.ret, { o: a.o, t: a.t, a: a.a, from: true });
    assert.equal(r.went.zone, "z2", "the album page plays where the Shelf did");
  });
  await t.test("turned back before then (Escape), nothing opens", () => {
    assert.deepEqual(r.cancelled, { went: [], flipped: null, modal: null });
  });
  await t.test("a tap on the front that drifts a little still turns the case over", () => assert.equal(r.drift, true));
  await t.test("an arrow key while the case is turned moves the shelf, and no album opens", () => {
    assert.deepEqual(r.arrow, { went: [], flipped: null, modal: null });
  });
  await t.test("with no session storage, the case turns back and a message says why", () => {
    assert.deepEqual([r.blocked.went, r.blocked.flipped, r.blocked.toast], [[], null, true]);
    assert.match(r.blocked.said, /couldn.t open/i);
  });
});

test("brought back by the album page's ‹, the Shelf starts at the album it left; loaded otherwise, it forgets it", { skip: !harness.available }, async (t) => {
  const ret = JSON.stringify({ o: 124, t: "Kind of Blue", a: "Miles Davis", from: true });
  const driver = SHELF_HELPERS + `
    await window.__sleep(1500);   // the zone's answer, which would put the playing record in front on a first opening
    T("start", { title: S().title, from: sessionStorage.getItem("rra-display-from-remote"), ret: kept("rra-shelf-return"),
      back: kept("rra-shelf-back") });
  `;
  const back = harness.renderPage({ name: "shelf-handoff-back", page: "shelf", windowSize: "1440x900", budgetMs: 30000,
    stub: shelfStub({ "rra-shelf-return": ret, "rra-shelf-back": "1" }), driver });
  harness.assertNoPageError(assert, back);
  // the album page left by the browser's own Back, not its ‹: the hand-off is still in session storage
  const modal = JSON.stringify({ album: { offset: 124, title: "Kind of Blue", subtitle: "Miles Davis", image_key: "k24" }, source: "shelf", zoneId: "z2", filter: null });
  const other = harness.renderPage({ name: "shelf-handoff-other", page: "shelf", windowSize: "1440x900", budgetMs: 30000,
    stub: shelfStub({ "rra-shelf-return": ret, "rra-modal": modal }), driver: driver.replace('T("start", {', 'T("start", { modal: kept("rra-modal"),') });
  harness.assertNoPageError(assert, other);
  await t.test("THE one: at the album it left, not the playing record, and the remote again the page behind it", () => {
    assert.deepEqual(back.start, { title: "Kind of Blue", from: "1", ret: null, back: null });
  });
  await t.test("loaded from its menu entry or a bookmark: the place is forgotten, and the playing record comes to the front", () => {
    assert.deepEqual(other.start, { modal: null, title: "Record 3", from: null, ret: null, back: null },
      "a hand-off left behind would open that album again the next time the remote loads");
  });
});

// ---- The remote ---------------------------------------------------------------------------------------------------
const DETAIL = {
  title: "Kind of Blue", subtitle: "Miles Davis", image_key: "k24",
  actions: [{ kind: "play_now", title: "Play Now" }, { kind: "queue", title: "Queue" }],
  tracks: [{ title: "So What", subtitle: "Miles Davis" }, { title: "Freddie Freeloader", subtitle: "Miles Davis" }],
};
const remoteStub = (session, paired) => `
${WATCH}
try {
  localStorage.clear(); localStorage.setItem("rra-zone", "z2"); sessionStorage.clear();
  var kept = ${JSON.stringify(session)};
  for (var k in kept) sessionStorage.setItem(k, kept[k]);
} catch (e) { /* storage is always there here */ }
window.__installFetch(function (u) {
  if (u.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (u.indexOf("/api/album/extras") > -1) return window.__json({});
  if (u.indexOf("/api/album") > -1) return window.__json(${JSON.stringify(DETAIL)});
  if (u.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (u.indexOf("/api/zones") > -1) return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (u.indexOf("/api/filters") > -1) return window.__json({ genres: [] });
  if (u.indexOf("/api/home/") > -1) return window.__json({ albums: [], label: null });
  if (u.indexOf("/api/status") > -1) return window.__json({ paired: ${paired ? "true" : "false"} });
  if (u.indexOf("/api/settings") > -1) return window.__json({});
  if (u.indexOf("/api/queue") > -1) return window.__json({ items: [], history: [] });
  return undefined;
});`;
const MODAL = JSON.stringify({ album: { offset: 124, title: "Kind of Blue", subtitle: "Miles Davis", image_key: "k24" }, source: "shelf", zoneId: "z2", filter: null });
const RET = JSON.stringify({ o: 124, t: "Kind of Blue", a: "Miles Davis", from: true });

test("the remote opens the Shelf's album at once, and its ‹ goes back to the Shelf", { skip: !harness.available }, async (t) => {
  const REMOTE = `
    var $ = function (s) { return document.querySelector(s); };
    await window.__sleep(900);
    var modal = $("#album-modal");
    T("open", { shown: !modal.classList.contains("hidden"), np: modal.classList.contains("np-mode"), title: $("#modal-title").textContent,
      tracks: document.querySelectorAll("#modal-tracks .track, #modal-tracks li").length > 0, back: $("#modal-close-btn").getAttribute("aria-label") });
    window.__backs = 0;
    history.back = function () { window.__backs++; };
    history.pushState({ t: 1 }, "");   // a page behind this one in the tab
    window.__went.length = 0;   // that entry's own navigate event
    $("#modal-close-btn").click();
    await window.__sleep(50);
    T("back", { backs: window.__backs, went: window.__went.slice(), modal: sessionStorage.getItem("rra-modal"), flag: sessionStorage.getItem("rra-shelf-back"),
      stillShown: !modal.classList.contains("hidden") });
    await window.__sleep(3200);
    T("fallback", window.__went.slice());
  `;
  // The server not reached yet (paired false): the album opens all the same, before anything else is painted.
  const early = harness.renderPage({ name: "shelf-handoff-remote", windowSize: "1180x820", budgetMs: 30000,
    stub: remoteStub({ "rra-modal": MODAL, "rra-shelf-return": RET }, false), driver: REMOTE });
  harness.assertNoPageError(assert, early);
  await t.test("THE one (the owner): the remote's own album page, open before the server has answered", () => {
    assert.deepEqual(early.open, { shown: true, np: false, title: "Kind of Blue", tracks: true, back: "Back" });
  });
  await t.test("its ‹ goes back in the tab to the Shelf behind it; the page stays as it is meanwhile, and loads the Shelf should that go nowhere", () => {
    assert.deepEqual(early.back, { backs: 1, went: [], modal: null, flag: "1", stillShown: true });
    assert.deepEqual(early.fallback, ["/shelf"]);
  });

  // Reloaded, or in a tab the Shelf did not hand it to (no rra-shelf-return): the Shelf is loaded.
  const fresh = harness.renderPage({ name: "shelf-handoff-remote-fresh", windowSize: "390x844", budgetMs: 30000,
    stub: remoteStub({ "rra-modal": MODAL }, true), driver: `
      var $ = function (s) { return document.querySelector(s); };
      await window.__sleep(1200);
      window.__backs = 0; history.back = function () { window.__backs++; };
      T("open", !$("#album-modal").classList.contains("hidden"));
      $("#modal-close-btn").click();
      await window.__sleep(50);
      T("back", { backs: window.__backs, went: window.__went.slice() });
    ` });
  harness.assertNoPageError(assert, fresh);
  await t.test("with no Shelf behind it, its ‹ loads the Shelf", () => {
    assert.equal(fresh.open, true);
    assert.deepEqual(fresh.back, { backs: 0, went: ["/shelf"] });
  });
});
