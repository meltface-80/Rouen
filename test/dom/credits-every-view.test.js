"use strict";
// ---------------------------------------------------------------------------
// v1.9.71-t1 (the owner, 2026-10-28: "Also verify credits (artists for that album) show on all album screens for all
// screen types and orientations"). The remote's album view (public/album-credits.js since v1.9.70-t1) is drawn on a
// phone upright and on its side, a tablet upright and on its side, a desktop and a TV, and its credits must be there,
// scrolled to, on screen and the topmost thing where they are — not under the mini player, the bar or anything else.
// It is every album screen since 2.1.2-t2: the Shelf's own view (shelf-back.js, tested here until then) went, and a
// Shelf album opens on this one (shelf-handoff.test.js).
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const TOUCH = ["--blink-settings=primaryPointerType=2,availablePointerTypes=2,primaryHoverType=1,availableHoverTypes=1"];
const REMOTE = ["--blink-settings=primaryPointerType=1,availablePointerTypes=1,primaryHoverType=1,availableHoverTypes=1"];
const SCREENS = [["phone upright", "390x844", TOUCH], ["phone on its side", "844x390", TOUCH], ["tablet upright", "820x1180", TOUCH],
  ["tablet on its side", "1180x820", TOUCH], ["desktop", "1440x900", harness.MOUSE], ["TV", "1920x1080", REMOTE]];

const CREDITS = ["Donald Fagen|Vocals, Keyboards", "Wayne Krantz|Guitar", "Keith Carlock|Drums", "Freddie Washington|Bass",
  "Walt Weiskopf|Tenor saxophone", "Ken Wessel|Guitar", "Elliott Scheiner|Engineer", "Hugh Padgham|Mixing", "Ted Baker|Piano", "Marvin Stamm|Trumpet"]
  .map((x) => { const [name, role] = x.split("|"); return { name, key: name.toLowerCase(), roles: [role], tracks: [] }; });
const TITLES = ["Morph the Cat", "H Gang", "What I Do", "Brite Nitegown", "The Great Pagoda of Funn", "Security Joan"];

// What is on screen at the first credit, once scrolled to: [shown, count, first name, on screen, topmost there].
const PROBE = `
  async function creditsIn(sel) {
    var sec = document.querySelector(sel);
    if (!sec) return { there: false };
    var first = sec.querySelector(".credit");
    var out = { there: true, hidden: sec.classList.contains("hidden") || getComputedStyle(sec).display === "none",
                rows: sec.querySelectorAll(".credit").length, shown: Array.prototype.filter.call(sec.querySelectorAll(".credit"), function (c) { return c.getClientRects().length > 0; }).length,
                first: first ? first.querySelector(".credit-name").textContent : null };
    if (!first) return out;
    first.scrollIntoView({ block: "center" });
    await window.__sleep(200);
    var b = first.getBoundingClientRect(), hit = document.elementFromPoint(b.left + Math.min(16, b.width / 2), b.top + b.height / 2);
    out.onScreen = b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth;
    out.topmost = !!hit && first.contains(hit);
    return out;
  }
`;

// ---- the remote's album view ------------------------------------------------------------------------------------
const ALBUM = { offset: 0, title: "Morph the Cat", subtitle: "Donald Fagen", image_key: "k" };
const remoteStub = `
window.__installFetch(function (url) {
  if (url.indexOf("/api/album/track-times") > -1) return window.__json({ tracks: [], status: "none" });
  if (url.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (url.indexOf("/api/album/extras") > -1)  return window.__json({ album: { description: "A review. ".repeat(30), source: "wikipedia", url: "https://en.wikipedia.org/wiki/x" } });
  if (url.indexOf("/api/album/credits") > -1) return window.__json({ credits: ${JSON.stringify(CREDITS)}, status: "ok" });
  if (url.indexOf("/api/album/more") > -1)    return window.__json({ artist: "Donald Fagen", by: [], appears: [] });
  if (url.indexOf("/api/lastfm/") > -1)       return window.__json({ enabled: false });
  if (url.indexOf("/api/album") > -1)
    return window.__json(${JSON.stringify({ title: "Morph the Cat", subtitle: "Donald Fagen", image_key: "k", actions: [{ kind: "play_now", title: "Play Now" }], tracks: TITLES.map((title) => ({ title, subtitle: "Donald Fagen" })) })});
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [${JSON.stringify(ALBUM)}], total: 1, filtered: false });
  return undefined;
});`;

for (const [name, size, args] of SCREENS) {
  test(`v1.9.71-t1 (${name}, ${size}): the remote's album view shows the album's credits`, { skip: !harness.available }, async (t) => {
    const r = harness.renderPage({ name: "credits-remote-" + size, windowSize: size, chromeArgs: args, budgetMs: 20000, stub: remoteStub, driver: PROBE + `
      await window.__sleep(700);
      window.__openAlbum(${JSON.stringify(ALBUM)}, { source: "search" });
      await window.__sleep(1800);
      // A phone held upright has them on the Credits tab (v2.0.3-t13, dev/design/album-phone.md): tapped first.
      var tab = document.querySelector('#album-tabs [data-tab="credits"]');
      if (tab && tab.getClientRects().length) { tab.click(); await window.__sleep(300); }
      T("c", await creditsIn("#album-credits"));
    ` });
    harness.assertNoPageError(assert, r);
    await t.test("there, eight shown of ten, the first on screen and nothing over it", () => {
      assert.deepEqual(r.c, { there: true, hidden: false, rows: 10, shown: 8, first: "Donald Fagen", onScreen: true, topmost: true });
    });
  });
}
