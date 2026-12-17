"use strict";
// What the album-steps tests share (album-steps.test.js, album-steps-desktop.test.js): the fake server, and the
// driver's helpers (the title, a tile by its name, a swipe on the card, an arrow key, what is on the cover's edges).
// Not a test file: test/run.sh takes *.test.js only.

const tile = (offset, title, subtitle) => ({ offset, title, subtitle, image_key: "k" + offset });
const LIB = [tile(10, "Alpha", "Ann"), tile(11, "Bravo", "Bob"), tile(12, "Charlie", "Cy"), tile(13, "Delta", "Di")];
const GENRE = [tile(70, "Kind of Blue", "Miles Davis"), tile(71, "Blue Train", "John Coltrane"), tile(72, "Moanin'", "Art Blakey")];
const ZONE = {
  zone_id: "z1", display_name: "Living Room", state: "playing",
  settings: { shuffle: false, loop: "disabled", auto_radio: false }, queue_items_remaining: 1,
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }],
  now_playing: { line1: "So What", line2: "Miles Davis", line3: "Kind of Blue", artists: [], length: 300, seek_position: 3 },
};

const STUB = `
window.__albumAsks = [];
window.__lib = window.__libOverride || ${JSON.stringify(LIB)};
window.__rev = { snapshot: "1", library: "1", dates: "1", plays: "1", settings: "1",
                 labels: "1", picks: "1", discover: "1", day: "1" };
try {
  localStorage.setItem("rra-zone", "z1");
  localStorage.removeItem("rra-home-cache-v1");
  localStorage.removeItem("rra-library-view");
  localStorage.removeItem("rra-filter");
} catch (e) { /* storage optional here */ }
window.__installFetch(function (url) {
  var q = new URLSearchParams(url.split("?")[1] || "");
  if (url.indexOf("/api/library/facets") > -1)
    return window.__json({ total: 4, dated: 0, decades: [], sources: [], hasPlays: false });
  // Live answers only where a test asks for them (window.__liveOn).
  if (window.__liveOn && url.indexOf("/api/live") > -1)
    return window.__json({ rev: JSON.parse(JSON.stringify(window.__rev)) });
  if (window.__later && url.indexOf("/api/listen-later") > -1) return window.__json({ albums: window.__later });
  if (url.indexOf("/api/library/albums") > -1)
    return window.__json({ albums: window.__lib, offset: 0, total: window.__lib.length });
  if (url.indexOf("/api/random-albums") > -1)
    return window.__json({ albums: q.get("filter_type") ? ${JSON.stringify(GENRE)} : ${JSON.stringify(LIB)},
                           total: 4, filtered: !!q.get("filter_type"), whole: !!window.__whole });
  if (url.indexOf("/api/home/unplayed") > -1)
    return window.__json({ albums: ${JSON.stringify(LIB.slice(0, 2))}, total: 2 });
  if (url.indexOf("/api/home/album-of-the-day") > -1) return window.__json({ album: ${JSON.stringify(tile(99, "Today", "Tess"))} });
  if (url.indexOf("/api/album/extras") > -1) return window.__json({ year: 2001 });
  if (url.indexOf("/api/album/release-date") > -1) return window.__json({ release_date: null });
  if (url.indexOf("/api/album?") > -1) {
    window.__albumAsks.push({ offset: q.get("offset"), title: q.get("title"), filter: q.get("filter_type") || null });
    return window.__json({ title: q.get("title"), subtitle: q.get("subtitle"), image_key: "k",
      actions: [{ kind: "play_now", title: "Play Now" }], tracks: [{ title: "One", subtitle: "x" }] });
  }
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1)      return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/queue") > -1)      return window.__json({ items: [], history: [] });
  if (url.indexOf("/api/filters") > -1)    return window.__json({ genres: [] });
  if (url.indexOf("/api/home/") > -1)      return window.__json({ albums: [], label: null });
  if (url.indexOf("/api/status") > -1)     return window.__json({ paired: true });
  if (url.indexOf("/api/settings") > -1)   return window.__json({});
  return undefined;
});
`;

const HELPERS = `
  var modal = document.getElementById("album-modal");
  function title() { return document.getElementById("modal-title").textContent; }
  // What a finger 30px in from the cover's left and right edges, half way
  // down, would press: the cover itself, or a control drawn over it. Plus any
  // step control in the page at all, drawn or not.
  function coverEdges() {
    var b = modal.querySelector(".modal-art").getBoundingClientRect(), y = b.top + b.height / 2;
    var at = [b.left + 30, b.right - 30].map(function (x) {
      var hit = document.elementFromPoint(x, y);
      return !hit ? "nothing" : hit.closest("button, a, [role=button]") ? "control" : "cover";
    });
    return { at: at, steps: document.querySelectorAll("#modal-prev, #modal-next, .modal-step").length };
  }
  function key(k) {
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  }
  function open() { return !modal.classList.contains("hidden"); }
  function tileIn(rowId, name) {
    var tiles = document.querySelectorAll("#" + rowId + " .album");
    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i].querySelector(".album-title");
      if (t && t.textContent === name) return tiles[i];
    }
    return null;
  }
  // A one-finger drag on the card, from (x0, y) to (x1, y + dy). drag() keeps
  // the finger down and reports what the card looks like mid-gesture; the
  // caller then lifts it with the lift function it returns.
  function touch(type, x, yy) {
    var body = modal.querySelector(".modal-body");
    var t = new Touch({ identifier: 1, target: body, clientX: x, clientY: yy });
    var list = type === "touchend" ? [] : [t];
    body.dispatchEvent(new TouchEvent(type, { touches: list, targetTouches: list, changedTouches: [t],
                                              bubbles: true, cancelable: true }));
  }
  function drag(x0, x1, dy) {
    var y = 420, steps = 6;
    touch("touchstart", x0, y);
    for (var i = 1; i <= steps; i++) touch("touchmove", x0 + (x1 - x0) * i / steps, y + (dy || 0) * i / steps);
    return {
      cardShift: modal.querySelector(".modal-body").style.transform || "",
      lift: function () { touch("touchend", x1, y + (dy || 0)); },
    };
  }
  function swipe(x0, x1, dy) { drag(x0, x1, dy).lift(); }
`;

module.exports = { tile, LIB, GENRE, STUB, HELPERS };
