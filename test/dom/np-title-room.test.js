"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t18: Now playing's cover keeps its size whatever the track's title (public/album-view.css). The owner,
// 2026-12-12, two screenshots on the phone: "Pandora" with its "(For Cindy)" line under it had a smaller cover than
// "Amelia" on one line. "Depending on number of track text lines the album cover changes size. This must never happen.
// Allow for two lines of text for track names and fix the album cover to that size. … If a track name exceeds two
// lines of text, make the second line run out with ...". The cause: the cover is the flexible piece of the screen (it
// takes the height the title block, seek and transport leave), and the title block took the height of its lines.
// Every size and place here is read the same way (getBoundingClientRect) in the same page.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = {
  zone_id: "z1", display_name: "Rouen A142", state: "playing", outputs: [],
  now_playing: { line1: "Amelia", line2: "Cocteau Twins", line3: "Treasure",
    artists: [{ name: "Cocteau Twins", linkable: false }], image_key: "k", length: 211, seek_position: 1 },
};

const STUB = `
window.__zone = ${JSON.stringify(ZONE)};
window.__installFetch(function (url) {
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: window.__zone });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [window.__zone] });
  if (url.indexOf("/api/queue") > -1)      return window.__json({ items: [] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  if (url.indexOf("/api/random-albums") > -1) return window.__json({ albums: [], total: 0, filtered: false });
  return undefined;
});
`;

const TITLES = {
  one: "Amelia",
  sub: "Pandora (For Cindy)",
  long: "Persephone and the Spangle Maker Who Walked Beyond Every Reasonable Length for the Title of a Song",
  longSub: "Persephone and the Spangle Maker Who Walked Beyond Every Reasonable Length (Remastered Deluxe Anniversary Edition With Words Enough to Run Well Past the Edge)",
};

const DRIVER = `
  var st = document.createElement("style"); st.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
  document.head.appendChild(st);
  await window.__sleep(400);
  var bar = document.getElementById("mini-transport");
  for (var w = 0; w < 40 && bar.classList.contains("hidden"); w++) await window.__sleep(100);
  document.querySelector(".mt-info").click();
  await window.__sleep(600);
  var titles = ${JSON.stringify(TITLES)};
  function box(e) { var r = e.getBoundingClientRect(); return { top: Math.round(r.top * 10) / 10, height: Math.round(r.height * 10) / 10 }; }
  /** Lines a box shows: the height of its content (inside its padding) over its line height. */
  function lines(e) {
    if (!e) return 0;
    var cs = getComputedStyle(e);
    return Math.round((e.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight));
  }
  function look() {
    var t = document.getElementById("np-track"), main = t.querySelector(".np-track-main"), sub = t.querySelector(".np-track-sub");
    var mcs = main ? getComputedStyle(main) : null;
    return { art: box(document.querySelector(".modal.np-mode .modal-art")), track: box(t), artist: box(document.getElementById("np-artist")),
      seek: box(document.querySelector(".np-progress")), text: t.textContent,
      gaps: main ? [Math.round(main.getBoundingClientRect().top - t.getBoundingClientRect().top), Math.round(t.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom)] : null,
      mainLines: lines(main), subLines: lines(sub), mainLineHeight: mcs ? parseFloat(mcs.lineHeight) : 0,
      mainPadding: mcs ? parseFloat(mcs.paddingTop) + parseFloat(mcs.paddingBottom) : 0,
      // The clip (the padding box) reaches past the lines above and below, by a share of the title's size.
      mainReach: mcs ? [parseFloat(mcs.paddingTop) / parseFloat(mcs.fontSize), parseFloat(mcs.paddingBottom) / parseFloat(mcs.fontSize)] : null,
      mainClipped: !!main && main.scrollHeight > main.clientHeight + 1, subClipped: !!sub && sub.scrollWidth > sub.clientWidth + 1,
      mainEllipsis: !!mcs && mcs.webkitLineClamp !== "none" && mcs.overflow === "hidden",
      subEllipsis: !!sub && getComputedStyle(sub).textOverflow === "ellipsis" };
  }
  for (var k in titles) {
    window.__zone.now_playing = Object.assign({}, window.__zone.now_playing, { line1: titles[k] });
    var want = titles[k].replace(/\\s*\\(/, "(");
    for (var i = 0; i < 60 && document.getElementById("np-track").textContent.replace(/\\s*\\(/, "(") !== want; i++) await window.__sleep(100);
    await window.__sleep(300);
    T(k, look());
  }
`;

/** Every check, for one window. @param {any} r @param {string} at */
function holds(r, at) {
  harness.assertNoPageError(assert, r);
  for (const k of Object.keys(TITLES)) assert.ok(r[k] && r[k].art.height > 100, at + " " + k + ": the cover shows (" + JSON.stringify(r[k] && r[k].art) + ")");

  // THE one: the owner's two screenshots, Amelia on one line and Pandora over (For Cindy).
  assert.deepEqual(r.sub.art, r.one.art, at + ": Pandora (For Cindy)'s cover the size and place of Amelia's");
  assert.deepEqual(r.long.art, r.one.art, at + ": a title of many lines: the cover as before");
  assert.deepEqual(r.longSub.art, r.one.art, at + ": a long title with a long detail: likewise");

  for (const k of Object.keys(TITLES)) {
    assert.deepEqual(r[k].track, r.one.track, at + " " + k + ": the title's room the same");
    assert.deepEqual(r[k].artist, r.one.artist, at + " " + k + ": the artist where it was");
    assert.deepEqual(r[k].seek, r.one.seek, at + " " + k + ": the seek bar where it was");
  }

  // Two lines for the title: a title alone has both; a title with its detail, one each.
  assert.equal(r.one.mainLines, 1, at);
  assert.ok(Math.abs(r.one.gaps[0] - r.one.gaps[1]) <= 1 && r.one.gaps[0] > 10, at + ": a title of one line in the middle of its room: " + r.one.gaps);
  assert.deepEqual([r.sub.mainLines, r.sub.subLines], [1, 1], at + ": Pandora, then (For Cindy)");
  assert.equal(r.long.mainLines, 2, at + ": a long title shows two lines");
  assert.ok(r.long.mainClipped && r.long.mainEllipsis, at + ": and the rest runs out in an ellipsis on the second");
  assert.deepEqual([r.longSub.mainLines, r.longSub.subLines], [1, 1], at + ": a long title with its detail: one line each");
  assert.ok(r.longSub.mainClipped && r.longSub.mainEllipsis && r.longSub.subClipped && r.longSub.subEllipsis, at + ": each ending in an ellipsis");
  assert.ok(r.one.track.height >= 2 * r.one.mainLineHeight + r.one.mainPadding - 0.5, at + ": two title lines, and the clip's reach, of room kept for Amelia's one");
  // An accent over a capital (Å, É) rises past the line box at a line height of 1.15: the clip leaves it room.
  assert.ok(r.one.mainReach[0] >= 0.05 && r.one.mainReach[1] >= 0.05, at + ": the clip reaches past the lines, " + r.one.mainReach);
}

test("Now playing: the cover keeps its size whatever the title, two lines kept for it, more ending in an ellipsis", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  holds(harness.renderPage({ stub: STUB, driver: DRIVER, name: "np-title-room", windowSize: "412x915", budgetMs: 40000 }), "phone");
  // A landscape tablet or desktop: the cover and the controls side by side (style.css's grid), the title the same.
  holds(harness.renderPage({ stub: STUB, driver: DRIVER, name: "np-title-room-wide", windowSize: "1280x800", budgetMs: 40000 }), "landscape");
});
