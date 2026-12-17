"use strict";
// ---------------------------------------------------------------------------
// v1.8.75: the album view's corner button, Now playing's way back, and the
// reduced Now playing card.
//
//   * From 720px up the album view is a card over the page, and it closes with
//     an × (it was the back chevron of the full-screen phone layout). Its
//     artwork starts below the corner buttons — the × sat on the cover's corner
//     — and the prev/next chevrons stay on the cover's centre line.
//   * Now playing is the SAME modal as the album view, so tapping the mini
//     player over an open album replaced it, and the only way out was Home.
//     Its top-left button is a Back now, which puts back the album it replaced.
//   * On a large screen Now playing can be reduced to the album view's card
//     size and back.
//   * The share card's × is a brass disc like every other corner button.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

const ZONE = {
  zone_id: "z1", display_name: "Living Room", state: "playing",
  is_previous_allowed: true, is_next_allowed: true, is_seek_allowed: true,
  settings: { shuffle: false, loop: "disabled", auto_radio: false },
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false,
              volume: { type: "number", min: 0, max: 100, value: 40, step: 1 } }],
  now_playing: { line1: "Sunday", line2: "David Bowie", line3: "Heathen",
                 image_key: "k", length: 285, seek_position: 34 },
};
const ALBUMS = [
  { offset: 0, title: "Low", subtitle: "David Bowie", image_key: "k0" },
  { offset: 1, title: "Station to Station", subtitle: "David Bowie", image_key: "k1" },
  { offset: 2, title: "Heroes", subtitle: "David Bowie", image_key: "k2" },
];
const DETAIL = {
  title: "Station to Station", subtitle: "David Bowie", image_key: "k1",
  actions: [{ kind: "play_now", title: "Play Now" }, { kind: "queue", title: "Queue" }],
  tracks: [{ title: "Golden Years", subtitle: "David Bowie" }],
};
const NP_DETAIL = {
  album: { title: "Heathen", subtitle: "David Bowie", image_key: "k" },
  tracks: [{ title: "Sunday", subtitle: "David Bowie" }],
};

const STUB = `
window.__zone = ${JSON.stringify(ZONE)};
try { localStorage.setItem("rra-zone", "z1"); localStorage.removeItem("rra-np-reduced"); }
catch (e) { /* storage optional: the zone falls back to the first */ }
window.__installFetch(function (u) {
  if (u.indexOf("/api/user-playlists") > -1) return window.__json({ playlists: [] });
  if (u.indexOf("/api/album/now-playing") > -1) return window.__json(${JSON.stringify(NP_DETAIL)});
  if (u.indexOf("/api/album/extras") > -1)   return window.__json({});
  if (u.indexOf("/api/album") > -1)          return window.__json(${JSON.stringify(DETAIL)});
  if (u.indexOf("/api/random-albums") > -1)
    return window.__json({ albums: ${JSON.stringify(ALBUMS)}, total: 3, filtered: false });
  if (u.indexOf("/api/zone-state") > -1) return window.__json({ zone: window.__zone });
  if (u.indexOf("/api/zones") > -1)      return window.__json({ zones: [window.__zone] });
  if (u.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (u.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (u.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (u.indexOf("/api/settings") > -1)   return window.__json({});
  if (u.indexOf("/api/queue") > -1)      return window.__json({ items: [], history: [] });
  return undefined;
});
`;

const DRIVER = `
  function box(sel) {
    var e = typeof sel === "string" ? document.querySelector(sel) : sel;
    if (!e) return null;
    var b = e.getBoundingClientRect();
    return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: b.width, h: b.height,
             mid: b.top + b.height / 2, shown: getComputedStyle(e).display !== "none" && b.width > 0 };
  }
  function colourOf(v) {
    var p = document.createElement("span"); p.style.color = v;
    document.body.appendChild(p); var c = getComputedStyle(p).color; p.remove(); return c;
  }
  await window.__sleep(700);
  // No unplayed albums yet: the Not-played row is hidden, and Random Album
  // sits in the one-row strip under the greeting.
  var upSec = document.getElementById("home-unplayed").closest(".home-section");
  T("unplayed_hidden", upSec.classList.contains("hidden") || getComputedStyle(upSec).display === "none");
  T("today_rows", getComputedStyle(document.getElementById("home-today")).gridTemplateRows.split(" ").length);
  T("today_has_random", !!document.querySelector("#home-today #home-unheard-tile"));
  document.getElementById("menu-toggle").click();
  await window.__sleep(250);
  document.getElementById("menu-overlay").classList.add("hidden"); window.__applyFilter(null);   // Random albums (a menu item until v1.8.83)
  await window.__sleep(900);

  // The middle tile, so there is a neighbour both ways.
  document.querySelectorAll("#album-grid .album")[1].click();
  await window.__sleep(1100);
  var modal = document.getElementById("album-modal");
  var close = document.getElementById("modal-close-btn");
  T("album_open", !modal.classList.contains("hidden") && !modal.classList.contains("np-mode"));
  T("close", box(close));
  // The album page's button has no × at any size since 2.1.2-t1 (the owner: "< on every album page").
  T("x_shown", !!close.querySelector(".ico-close") && box(close.querySelector(".ico-close")).shown);
  T("back_shown", box(close.querySelector(".ico-back")).shown);
  T("close_label", close.getAttribute("aria-label"));
  T("art", box(".modal:not(.np-mode) .modal-art"));
  T("steps", document.querySelectorAll("#modal-prev, #modal-next, .modal-step").length);
  T("title_before", document.getElementById("modal-title").textContent);

  // The mini player, over the open album.
  document.querySelector("#mini-transport .mt-info").click();
  await window.__sleep(1100);
  T("np_open", modal.classList.contains("np-mode"));
  var home = document.getElementById("modal-home-btn");
  T("np_back_label", home.getAttribute("aria-label"));
  T("np_x_shown", box(home.querySelector(".ico-close")).shown);
  T("np_chevron_shown", box(home.querySelector(".ico-back")).shown);
  T("desktop_pointer", matchMedia("(hover: hover) and (pointer: fine)").matches);
  var size = document.getElementById("modal-np-size-btn");
  T("size_shown", box(size).shown);
  T("np_panel_full", box(".modal-panel"));

  size.click();
  await window.__sleep(300);
  T("reduced", modal.classList.contains("np-reduced"));
  T("size_label_reduced", size.getAttribute("aria-label"));
  T("np_panel_reduced", box(".modal-panel"));
  T("stored", (function () { try { return localStorage.getItem("rra-np-reduced"); } catch (e) { return null; } })());
  size.click();
  await window.__sleep(300);
  T("full_again", !modal.classList.contains("np-reduced"));

  // The backdrop round the reduced card is a way back too, not "close all".
  size.click();
  await window.__sleep(300);
  modal.querySelector(".modal-backdrop").click();
  await window.__sleep(1100);
  T("after_backdrop", { hidden: modal.classList.contains("hidden"), np: modal.classList.contains("np-mode"),
                        title: document.getElementById("modal-title").textContent });
  try { localStorage.setItem("rra-np-reduced", "0"); } catch (e) {}
  document.querySelector("#mini-transport .mt-info").click();
  await window.__sleep(1100);
  if (modal.classList.contains("np-reduced")) size.click();

  home.click();
  await window.__sleep(1100);
  T("after_back", { hidden: modal.classList.contains("hidden"), np: modal.classList.contains("np-mode"),
                    title: document.getElementById("modal-title").textContent,
                    reduced: modal.classList.contains("np-reduced") });
  // The album it returns to still walks the list it came from: the arrow keys, both ways.
  var keyed = [];
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await window.__sleep(600);
  keyed.push(document.getElementById("modal-title").textContent);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await window.__sleep(600);
  keyed.push(document.getElementById("modal-title").textContent);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  await window.__sleep(600);
  keyed.push(document.getElementById("modal-title").textContent);
  T("steps_after_back", keyed);

  // Now playing opened with NOTHING open: Back just closes it.
  close.click();
  await window.__sleep(400);
  document.querySelector("#mini-transport .mt-info").click();
  await window.__sleep(1100);
  home.click();
  await window.__sleep(600);
  T("after_back_plain", { hidden: modal.classList.contains("hidden") });

  // The share card's ×.
  window.__openShareCard && window.__openShareCard({ title: "Low", artist: "David Bowie", image_key: "k0" });
  await window.__sleep(500);
  var sc = document.querySelector(".share-close");
  T("share_close", sc ? { bg: getComputedStyle(sc).backgroundColor, radius: getComputedStyle(sc).borderTopLeftRadius } : null);
  T("accent", colourOf("var(--accent)"));
`;

test("the album page's ‹, Now playing's × and the reduced card (v1.8.75, 2.1.2-t1) — desktop", { concurrency: 1 }, async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ name: "np-back-desktop", windowSize: "1440x900", stub: STUB, driver: DRIVER,
                                 budgetMs: 30000, chromeArgs: harness.MOUSE });
  harness.assertNoPageError(assert, r);

  // An × from 720px up from v1.8.75 until 2.1.2-t1 (the owner, 2026-12-16: "< on every album page").
  await t.test("the album page goes back with ‹ on a desktop too", () => {
    assert.equal(r.album_open, true);
    assert.equal(r.back_shown, true, "the back chevron is not shown on a desktop");
    assert.equal(r.x_shown, false, "the album page still shows an ×");
    assert.equal(r.close_label, "Back");
  });

  await t.test("the artwork starts below the corner button", () => {
    assert.ok(r.art.top >= r.close.bottom + 8,
      `the cover starts at y=${r.art.top}, under Back (which ends at ${r.close.bottom})`);
  });

  await t.test("no previous / next arrows on the cover (2.1.2-t10: the swipe and the keys step)", () => {
    assert.equal(r.steps, 0, "a step arrow is still in the album view");
  });

  await t.test("Not played in 6 months is hidden until it has albums; Random Album is under the greeting", () => {
    assert.equal(r.unplayed_hidden, true, "the empty Not-played row is showing");
    assert.equal(r.today_has_random, true);
    assert.equal(r.today_rows, 1, "the strip lays out in " + r.today_rows + " rows");
  });

  await t.test("on a desktop Now playing closes with an ×, and has a size button", () => {
    assert.equal(r.np_open, true);
    assert.equal(r.desktop_pointer, true, "the page saw no mouse (harness.MOUSE), so this measures nothing");
    assert.equal(r.np_back_label, "Close");
    assert.equal(r.np_x_shown, true);
    assert.equal(r.np_chevron_shown, false);
    assert.equal(r.size_shown, true);
  });

  await t.test("Reduce size makes it the album card's size, and it comes back", () => {
    assert.equal(r.reduced, true);
    assert.equal(r.size_label_reduced, "Full size");
    assert.ok(r.np_panel_reduced.w <= 960.5, "the reduced card is " + r.np_panel_reduced.w + "px wide");
    assert.ok(r.np_panel_reduced.w < r.np_panel_full.w, "the card did not get smaller");
    assert.ok(r.np_panel_reduced.h > 300, "the reduced card collapsed to " + r.np_panel_reduced.h + "px");
    assert.equal(r.stored, "1", "the choice is not remembered on this device");
    assert.equal(r.full_again, true);
  });

  await t.test("THE REPORTED ONE: Back returns to the album the mini player replaced", () => {
    assert.equal(r.after_back.hidden, false, "Back closed everything instead of returning to the album");
    assert.equal(r.after_back.np, false);
    assert.equal(r.after_back.title, r.title_before);
    assert.equal(r.after_back.reduced, false);
  });

  await t.test("a click outside the reduced card also returns to the album", () => {
    assert.equal(r.after_backdrop.hidden, false, "the backdrop closed everything");
    assert.equal(r.after_backdrop.np, false);
    assert.equal(r.after_backdrop.title, r.title_before);
  });

  await t.test("the album it returns to still steps to its neighbours", () => {
    const [next, back, prev] = r.steps_after_back;
    assert.notEqual(next, r.title_before, "the arrow key did not step forward");
    assert.equal(back, r.title_before);
    assert.notEqual(prev, r.title_before, "the arrow key did not step back");
    assert.notEqual(prev, next);
  });

  await t.test("with nothing open underneath, Back just closes Now playing", () => {
    assert.equal(r.after_back_plain.hidden, true);
  });

  await t.test("the share card's × is a brass disc", () => {
    assert.ok(r.share_close, "no share card ×");
    assert.equal(r.share_close.bg, r.accent);
    assert.equal(r.share_close.radius, "50%");
  });
});

test("on a phone held upright the album view keeps its back chevron, and no size button", { concurrency: 1 }, async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ name: "np-back-phone", windowSize: "390x844", stub: STUB, driver: DRIVER,
                                 budgetMs: 30000 });
  harness.assertNoPageError(assert, r);
  assert.equal(r.back_shown, true);
  assert.equal(r.x_shown, false);
  assert.equal(r.close_label, "Back");
  assert.equal(r.size_shown, false, "the size button showed on a phone");
  assert.equal(r.steps, 0, "a step arrow is still on a phone's album page");
  assert.equal(r.np_back_label, "Back", "Now playing on a phone goes back, not closes");
  assert.equal(r.np_chevron_shown, true);
  assert.equal(r.np_x_shown, false);
  assert.equal(r.after_back.title, r.title_before, "Back on a phone did not return to the album either");
});

test("a tablet in landscape — as wide as a laptop, but touch — goes back with ‹", { concurrency: 1 }, async (t) => {
  if (!harness.available) { t.skip("no chromium binary available"); return; }
  const r = harness.renderPage({ name: "np-back-tablet", windowSize: "1180x820", stub: STUB, driver: DRIVER,
                                 budgetMs: 30000 });
  harness.assertNoPageError(assert, r);
  assert.equal(r.desktop_pointer, false, "the page saw a mouse, so this is not the tablet case");
  assert.equal(r.np_back_label, "Back");
  assert.equal(r.np_chevron_shown, true);
  assert.equal(r.np_x_shown, false, "a tablet's Now playing showed the desktop's ×");
  // The album page goes back with ‹ here too (2.1.2-t1; an × until then).
  assert.equal(r.back_shown, true, "a tablet's album page has no back chevron");
  assert.equal(r.x_shown, false, "a tablet's album page still shows an ×");
  assert.equal(r.close_label, "Back");
  assert.equal(r.steps, 0, "a step arrow is still on a tablet's album page");
});
