"use strict";
// ---------------------------------------------------------------------------
// 2.1.1-t11: Now playing's cover is one size for every track and never moves (public/np-title.css). The owner,
// 2026-12-15: "when the now playing screen is opened, the album cover is larger because the text under hasn't rendered
// quick enough … the current UI layout and sizing needs to be locked to the final rendered style and size as seen", and
// of the ways offered, "One size, every track": room always kept for the title (two lines), the artist (two lines), the
// album (one line) and the quality badge, more ending in "…", short credits leaving a gap above the seek bar.
// The cause: the cover is the flexible piece of the screen (it takes the height the rows under it leave), and every row
// under the title took the height of what it held. The signal path's button arrives after its own read, so on open the
// cover was a badge row taller than a moment later; at a track change the native feed can name nothing for a moment
// (the title "—", no artist, no album) and the cover grew into the gap; and two lines of credits made it smaller than one.
// Every size and place here is read the same way (getBoundingClientRect) in the same page.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const a = (name, linkable) => ({ name, linkable });
const NP = { line1: "Beyond The Sea", line2: "Django Reinhardt", line3: "The Indispensable Django Reinhardt",
  artists: [a("Django Reinhardt", true)], image_key: "k", length: 259, seek_position: 7 };
const ZONE = { zone_id: "16aa", display_name: "WPP", state: "playing", is_previous_allowed: true, is_next_allowed: true, is_seek_allowed: true,
  settings: { shuffle: false, loop: "disabled", auto_radio: false }, outputs: [{ output_id: "o1", display_name: "WPP", is_muted: false, volume: null }],
  now_playing: NP };
const PATH = { native: true, found: true, zone_id: "16aa", path: { quality: "lossless", speed: 1, format: "FLAC 44.1kHz 16-bit",
  steps: [{ kind: "Source", quality: "lossless", name: "Source", text: "FLAC 44.1kHz 16-bit · Stereo" }, { kind: "Output", quality: "lossless", name: "Output", text: "RAAT" }] } };

// The signal path is held until the driver lets it answer: the screen opens without it, as it does on a phone.
const STUB = `
window.__zone = ${JSON.stringify(ZONE)};
window.__sp = ${JSON.stringify(PATH)};
window.__spHold = new Promise(function (r) { window.__spRelease = r; });
try { localStorage.setItem("rra-zone", "16aa"); } catch (e) {}
window.__installFetch(function (url) {
  if (url.indexOf("/api/roon/signal-path") > -1) return window.__spHold.then(function () { return window.__json(window.__sp); });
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

const MANY = [a("Django Reinhardt", true), a("Stéphane Grappelli", true), a("Quintette du Hot Club de France", false), a("Jack Lawrence", false),
  a("Charles Trenet", false), a("Orchestre Philharmonique de Radio France", false), a("Joseph Reinhardt", false)];
const STEPS = {
  // Nothing named for a moment at a track change (zone-live sends no now_playing): the title "—", no artist, no album.
  blank: { np: null },
  // Everything at its longest: a title with its detail, seven credits, an album name past the width, the lossless badge.
  long: { np: { line1: "Beyond The Sea (La Mer) (Remastered Deluxe Anniversary Edition With Words Enough to Run Past the Edge)",
    line2: MANY.map((x) => x.name).join(" / "), artists: MANY,
    line3: "The Indispensable Django Reinhardt (1949–1950): The Complete Recordings Made in Rome and Paris, Remastered",
    format: { kind: "lossless", text: "Lossless 44.1kHz 16-bit" } }, sp: { native: true, found: false } },
  // A phone's zone: the Opus badge, the tallest a badge row holds, under two lines of credits.
  opus: { np: { line1: "Minor Swing", line2: "Django Reinhardt / Stéphane Grappelli / Quintette du Hot Club de France / Jack Lawrence",
    artists: MANY.slice(0, 4), line3: "Djangology", format: { kind: "opus", text: "256kbps" } }, sp: { native: true, found: false } },
  // Bare: a title, one credit, no album, no badge.
  bare: { np: { line1: "Amelia", line2: "Cocteau Twins", artists: [a("Cocteau Twins", false)], line3: "" }, sp: { native: true, found: false } },
};

const DRIVER = `
  var st = document.createElement("style"); st.textContent = "*, *::before, *::after { animation: none !important; transition: none !important; }";
  document.head.appendChild(st);
  await window.__sleep(400);
  var bar = document.getElementById("mini-transport");
  for (var w = 0; w < 40 && bar.classList.contains("hidden"); w++) await window.__sleep(100);
  function $(s) { return document.querySelector(s); }
  function box(e) { if (!e) return null; var r = e.getBoundingClientRect(); return { top: Math.round(r.top * 10) / 10, bottom: Math.round(r.bottom * 10) / 10, height: Math.round(r.height * 10) / 10, width: Math.round(r.width * 10) / 10 }; }
  function shown(e) { return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden"; }
  /** Lines a box shows: the height of its content (inside its padding) over its line height. */
  function lines(e) {
    if (!shown(e)) return 0;
    var cs = getComputedStyle(e);
    return Math.round((e.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight));
  }
  function look() {
    var artist = $("#np-artist"), album = $("#np-album"), fmt = $("#np-format"), sig = $("#np-signal");
    var acs = getComputedStyle(artist), bcs = getComputedStyle(album);
    // The lowest of the rows under the title: the badge or the signal path's button, else the album, else the artist.
    var rows = [artist, album, fmt, sig].filter(shown), last = rows.length ? rows[rows.length - 1] : null;
    return { art: box($(".modal.np-mode .modal-art")), img: box($(".modal.np-mode .modal-art img")), track: box($("#np-track")),
      progress: box($(".np-progress")), seek: box($("#np-seek")), text: $("#np-track").textContent,
      // Where the rows must end: the seek bar's top less its own margin.
      rowsEnd: Math.round(($(".np-progress").getBoundingClientRect().top - parseFloat(getComputedStyle($(".np-progress")).marginTop)) * 10) / 10,
      artistLines: lines(artist), artistLineHeight: parseFloat(acs.lineHeight),
      artistClipped: shown(artist) && artist.scrollHeight > artist.clientHeight + 1,
      artistEllipsis: acs.webkitLineClamp === "2" && acs.overflow === "hidden",
      albumLines: lines(album), albumClipped: shown(album) && album.scrollWidth > album.clientWidth + 1,
      albumEllipsis: bcs.textOverflow === "ellipsis" && bcs.whiteSpace === "nowrap",
      fmt: shown(fmt) ? fmt.className : null, sig: shown(sig) ? sig.textContent : null,
      last: last ? last.id : null, lastBottom: last ? box(last).bottom : null };
  }
  document.querySelector(".mt-info").click();
  for (var i = 0; i < 40 && !($("#np-track") && $("#np-track").textContent === "Beyond The Sea"); i++) await window.__sleep(100);
  await window.__sleep(300);
  T("open", look());
  window.__spRelease();
  for (var j = 0; j < 60 && !(shown($("#np-signal")) && $("#np-signal").textContent); j++) await window.__sleep(100);
  await window.__sleep(300);
  T("path", look());
  var steps = ${JSON.stringify(STEPS)};
  for (var k in steps) {
    if (steps[k].sp) window.__sp = steps[k].sp;
    window.__zone = Object.assign({}, window.__zone, { now_playing: steps[k].np ? Object.assign({}, ${JSON.stringify(NP)}, steps[k].np) : null });
    var want = steps[k].np ? steps[k].np.line1.replace(/\\s*\\(.*$/, "") : "—";
    for (var n = 0; n < 60 && $("#np-track").textContent.indexOf(want) !== 0; n++) await window.__sleep(100);
    for (var m = 0; m < 30 && steps[k].sp && shown($("#np-signal")); m++) await window.__sleep(100);
    await window.__sleep(400);
    T(k, look());
  }
`;

const ALL = ["open", "path", "blank", "long", "opus", "bare"];

/** Every check, for one window. @param {any} r @param {string} at */
function holds(r, at) {
  harness.assertNoPageError(assert, r);
  for (const k of ALL) assert.ok(r[k] && r[k].img && r[k].img.height > 100, at + " " + k + ": the cover shows (" + JSON.stringify(r[k] && r[k].img) + ")");
  // The steps are what they say they are.
  assert.equal(r.open.sig, null, at + ": opened before the signal path answered");
  assert.ok(r.path.sig && /FLAC/.test(r.path.sig), at + ": then its button under the album: " + r.path.sig);
  assert.equal(r.blank.text, "—", at + ": a moment with nothing named");
  assert.ok(/is-lossless/.test(r.long.fmt) && /is-opus/.test(r.opus.fmt) && r.bare.fmt === null, at + ": the badges: " + [r.long.fmt, r.opus.fmt, r.bare.fmt]);

  // THE one: the owner's report, the cover on open as it is a moment later when the badge row has come.
  assert.deepEqual(r.path.img, r.open.img, at + ": the cover when the signal path's button arrives, as it was on open");
  assert.deepEqual(r.path.art, r.open.art, at + ": its room likewise");
  for (const k of ALL) {
    assert.deepEqual(r[k].img, r.open.img, at + " " + k + ": the cover the size and place it was on open");
    assert.deepEqual(r[k].track, r.open.track, at + " " + k + ": the title where it was");
    assert.deepEqual(r[k].progress, r.open.progress, at + " " + k + ": the seek bar where it was");
    // What the rows hold ends above the seek bar's margin, the opus badge under two lines of credits included.
    assert.ok(r[k].lastBottom === null || r[k].lastBottom <= r[k].rowsEnd + 0.5, at + " " + k + ": " + r[k].last + " ends at " + r[k].lastBottom + ", the rows' room at " + r[k].rowsEnd);
  }

  // Two lines for the artist, more ending in "…"; one line for the album, likewise.
  assert.equal(r.open.artistLines, 1, at + ": one credit, one line");
  assert.equal(r.long.artistLines, 2, at + ": seven credits show two lines");
  assert.ok(r.long.artistClipped && r.long.artistEllipsis, at + ": and the rest runs out in an ellipsis on the second");
  assert.equal(r.opus.artistLines, 2, at + ": four credits, two lines");
  assert.equal(r.long.albumLines, 1, at + ": a long album name shows one line");
  assert.ok(r.long.albumClipped && r.long.albumEllipsis, at + ": ending in an ellipsis");
  assert.equal(r.bare.albumLines, 0, at + ": no album, no album line");
}

test("Now playing: the cover one size for every track, room kept for the artist, album and badge, more ending in an ellipsis", (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  holds(harness.renderPage({ stub: STUB, driver: DRIVER, name: "np-cover-room", windowSize: "412x915", budgetMs: 45000 }), "phone");
  // A landscape tablet or desktop: the cover and the controls side by side (style.css's grid), the same rule.
  holds(harness.renderPage({ stub: STUB, driver: DRIVER, name: "np-cover-room-wide", windowSize: "1280x800", budgetMs: 45000 }), "landscape");
  // A phone on its side: no room kept (it would push the controls off the screen, phone-landscape.test.js), and none
  // needed, the cover being a column of its own there, sized by the screen. It stays as it was on open all the same:
  // the rows decide whether the body scrolls, and in the headless shell CI measures in (test/dom/env/setup-ci.sh) a
  // scrollbar that came only with nothing named narrowed the cover's column, 264px against 257px.
  const side = harness.renderPage({ stub: STUB, driver: DRIVER, name: "np-cover-room-side", windowSize: "844x390", budgetMs: 45000 });
  harness.assertNoPageError(assert, side);
  for (const k of ALL) {
    assert.ok(side[k] && side[k].img && side[k].img.height > 100, "on its side " + k + ": the cover shows (" + JSON.stringify(side[k] && side[k].img) + ")");
    assert.deepEqual(side[k].img, side.open.img, "on its side " + k + ": the cover the size and place it was on open");
  }
});
