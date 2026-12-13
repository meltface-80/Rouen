"use strict";
// ---------------------------------------------------------------------------
// Home's two switches (dev/design/home-switches.md, 2.0.9-t4): Show greeting and Show album of the day, at the top of
// Settings → Home Screen. Off, the greeting is not shown; off, Album of the day is never asked for and the strip's tiles
// take its width at their height. Turned on from the settings page, it is asked for and drawn at the right again.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = {
  zone_id: "z1", display_name: "Lounge", state: "stopped",
  settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Lounge", is_muted: false, volume: null }],
  now_playing: null,
};
const AOTD = { offset: 99, title: "Today", subtitle: "Tess", image_key: null };
const TILES = [
  { id: "otd", on: true, name: "On This Day", count: 3 }, { id: "turning", on: true, name: "Turning", label: "Turning 40" },
  { id: "drift", on: true, name: "Time Drift" }, { id: "ago", on: true, name: "A Year Ago" }, { id: "spin", on: true, name: "Spin a Year" },
];

const STUB = `
window.__aotdAsks = 0; window.__posts = [];
window.__top = { greeting: false, aotd: false };
try { localStorage.setItem("rra-zone", "z1"); } catch (e) { /* storage optional */ }
window.__installFetch(function (url, opts) {
  if (url.indexOf("/api/settings/home-top") > -1) {
    var body = JSON.parse((opts && opts.body) || "{}");
    window.__posts.push(body);
    if (body.greeting === true && window.__refuseGreeting) return window.__json({ error: "no" }, 400);
    for (var k in body) window.__top[k] = body[k];
    return window.__json({ greeting: window.__top.greeting, aotd: window.__top.aotd });
  }
  if (url.indexOf("/api/settings/home-rows") > -1)
    return window.__json({ rows: [{ id: "random", on: true }], greeting: window.__top.greeting, aotd: window.__top.aotd });
  if (url.indexOf("/api/time-machine") > -1) return window.__json({ day: "2026-12-11", tiles: ${JSON.stringify(TILES)} });
  if (url.indexOf("/api/home/album-of-the-day") > -1) {
    window.__aotdAsks++;
    return window.__json({ album: ${JSON.stringify(AOTD)}, day: "2026-12-11" });
  }
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  return undefined;
});
`;

const DRIVER = `
  await window.__sleep(1200);
  var strip = document.getElementById("home-today");
  var greet = document.getElementById("home-greeting");
  // One source for every position: the boxes as the page lays them out now.
  var r = function (el) { if (!el) return null; var b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
  // The strip's own box less its padding (it runs to the screen's edges, its contents inset from them).
  var inner = function (el) { var b = r(el), cs = getComputedStyle(el);
    return { l: b.l + parseFloat(cs.paddingLeft), r: b.r - parseFloat(cs.paddingRight), t: b.t, b: b.b }; };
  var look = function () {
    var aotd = strip.querySelector(".home-aotd");
    return { greeting: getComputedStyle(greet).display !== "none", noAotd: strip.classList.contains("no-aotd"),
             box: r(strip.querySelector(".tm-tiles")), strip: inner(strip), aotd: r(aotd),
             cover: r(aotd && aotd.querySelector(".album-art-wrap")), asks: window.__aotdAsks };
  };
  T("off", look());

  var pane = document.querySelector('.settings-pane[data-pane="homescreen"]');
  var blocks = pane ? Array.prototype.slice.call(pane.querySelectorAll(".settings-block")) : [];
  var g = document.getElementById("home-greeting-on"), a = document.getElementById("home-aotd-on");
  T("page", { first: blocks[0] ? blocks[0].id : null, rowsAfter: !!(blocks[1] && blocks[1].querySelector("#home-rows-list")),
              g: g ? g.checked : null, a: a ? a.checked : null,
              labels: blocks[0] ? Array.prototype.map.call(blocks[0].querySelectorAll(".settings-label"), function (l) { return l.firstChild.textContent.trim(); }) : [] });

  a.click();
  await window.__sleep(900);
  T("on", look());

  window.__refuseGreeting = true;
  g.click();
  await window.__sleep(600);
  T("refused", { checked: g.checked, greeting: getComputedStyle(greet).display !== "none" });
  window.__refuseGreeting = false;
  g.click();
  await window.__sleep(600);
  T("greeting", { checked: g.checked, shown: getComputedStyle(greet).display !== "none",
                  text: document.getElementById("home-greeting-text").textContent });
  T("posts", window.__posts);
`;

test("Home switches: off, no greeting and no Album of the day asked for, the tiles full width; on again from Settings", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ name: "home-switches", stub: STUB, driver: DRIVER, windowSize: "390x844", budgetMs: 30000 });
  harness.assertNoPageError(assert, r);

  await t.test("THE one (the owner): Album of the day off is never asked for, and the tiles take its width", () => {
    assert.equal(r.off.asks, 0, "Album of the day was asked for while switched off");
    assert.equal(r.off.aotd, null, "Album of the day drawn while switched off");
    assert.equal(r.off.noAotd, true);
    assert.ok(Math.abs(r.off.box.l - r.off.strip.l) <= 1 && Math.abs(r.off.box.r - r.off.strip.r) <= 1,
      "the tiles do not fill the strip inside its padding: " + JSON.stringify([r.off.box, r.off.strip]));
  });

  await t.test("the greeting off is not shown", () => {
    assert.equal(r.off.greeting, false);
  });

  await t.test("the two switches head the settings page, above the rows, showing what is kept", () => {
    assert.deepEqual(r.page.labels, ["Show greeting", "Show album of the day"]);
    assert.equal(r.page.first, "home-top-block");
    assert.equal(r.page.rowsAfter, true, "the rows are not below the switches");
    assert.deepEqual([r.page.g, r.page.a], [false, false]);
  });

  await t.test("switched on: asked for, drawn at the right, and the tiles back beside it no lower than the cover", () => {
    assert.ok(r.on.asks >= 1, "not asked for once on");
    assert.equal(r.on.noAotd, false);
    assert.ok(r.on.cover, "Album of the day not drawn");
    assert.ok(r.on.box.r <= r.on.cover.l, "the tiles run under Album of the day");
    assert.ok(Math.abs(r.off.box.b - r.on.cover.b) <= 1 && Math.abs(r.off.box.t - r.on.box.t) <= 1,
      "full width, the tiles went lower than Album of the day's cover: " + JSON.stringify([r.off.box, r.on.cover]));
  });

  await t.test("a refused switch goes back; a kept one shows the greeting", () => {
    assert.deepEqual(r.refused, { checked: false, greeting: false });
    assert.equal(r.greeting.checked, true);
    assert.equal(r.greeting.shown, true);
    assert.match(r.greeting.text, /^Good (morning|afternoon|evening)$/);
    assert.deepEqual(r.posts, [{ aotd: true }, { greeting: true }, { greeting: true }]);
  });
});

// On a tablet the strip is wider than the tiles' 480px: switched off they take it all. And an Album of the day kept on
// the device from before it was switched off is never drawn, not even for a moment before the server answers.
const TABLET_STUB = STUB + `
window.__aotdSeen = false;
(function () {
  var p = function (n) { return (n < 10 ? "0" : "") + n; };
  var d = new Date(Date.now() - 60 * 1000);
  var day = d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  try {
    localStorage.setItem("rra-home-top", JSON.stringify({ greeting: false, aotd: false }));
    localStorage.setItem("rra-home-cache-v1", JSON.stringify({ today: { aotd: ${JSON.stringify(AOTD)}, day: day } }));
  } catch (e) { /* storage optional */ }
  new MutationObserver(function () { if (document.querySelector("#home-today .home-aotd")) window.__aotdSeen = true; })
    .observe(document.documentElement, { childList: true, subtree: true });
})();
`;
const TABLET_DRIVER = `
  await window.__sleep(1200);
  var strip = document.getElementById("home-today");
  var b = strip.getBoundingClientRect(), cs = getComputedStyle(strip), box = strip.querySelector(".tm-tiles").getBoundingClientRect();
  T("tablet", { inner: b.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), box: box.width,
                seen: window.__aotdSeen, asks: window.__aotdAsks });
`;

test("Home switches on a tablet: the tiles past their 480px; a kept Album of the day never drawn while off", async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ name: "home-switches-tablet", stub: TABLET_STUB, driver: TABLET_DRIVER, windowSize: "820x1180", budgetMs: 30000 });
  harness.assertNoPageError(assert, r);
  assert.ok(r.tablet.inner > 600, "the strip is too narrow to tell: " + r.tablet.inner);
  assert.ok(Math.abs(r.tablet.box - r.tablet.inner) <= 1, "the tiles stopped short of the strip: " + JSON.stringify(r.tablet));
  assert.equal(r.tablet.seen, false, "the device's kept Album of the day was drawn while switched off");
  assert.equal(r.tablet.asks, 0);
});
