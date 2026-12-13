"use strict";
// ---------------------------------------------------------------------------
// 2.0.9-t11: opening an album after another showed the one before for a moment (the owner, 2026-12-11).
//
// The title, artist and tracks are replaced as the view opens, but the cover was only given a new src. An <img> given a new src keeps painting its old picture until the new one has loaded (the HTML spec's
// pending request): 330 ms to over a second for an 800px cover from the owner's server. So album A's cover stayed
// under album B's title. (The ambient glow behind it is display:none on every screen since the flat look.) A cover not yet loaded is now hidden until it has; one the browser already holds shows at
// once, so reopening an album does not blink.
//
// Under file:// an /api/image cover never loads, so the covers here are data: URLs, and B's answers never come.
// What is on screen is read synchronously, straight after B opens, before any picture could have loaded.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const harness = require("./harness");

// Two 1x1 PNGs, red and blue.
const RED = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const BLUE = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const ZONE = {
  zone_id: "z1", display_name: "Living Room", state: "paused",
  settings: { shuffle: false, loop: "disabled", auto_radio: false }, queue_items_remaining: 0,
  outputs: [{ output_id: "o1", display_name: "Living Room", is_muted: false, volume: null }], now_playing: null,
};

const STUB = `
try { localStorage.setItem("rra-zone", "z1"); localStorage.removeItem("rra-home-cache-v1"); } catch (e) { /* storage optional here */ }
window.__installFetch(function (url) {
  var q = new URLSearchParams(url.split("?")[1] || "");
  // Album B's answers never come: what shows is only what opening it put there.
  if (url.indexOf("/api/album") > -1 && (q.get("title") === "Bravo" || q.get("offset") === "11")) return new Promise(function () {});
  if (url.indexOf("/api/album/extras") > -1) return window.__json({ year: 1959 });
  if (url.indexOf("/api/album/release-date") > -1) return window.__json({ release_date: null });
  if (url.indexOf("/api/album?") > -1)
    return window.__json({ title: "Alpha", subtitle: "Ann Artist", actions: [{ kind: "play_now", title: "Play Now" }],
      tracks: [{ title: "Alpha Track One", subtitle: "Ann Artist" }, { title: "Alpha Track Two", subtitle: "Ann Artist" }] });
  if (url.indexOf("/api/zone-state") > -1) return window.__json({ zone: ${JSON.stringify(ZONE)} });
  if (url.indexOf("/api/zones") > -1) return window.__json({ zones: [${JSON.stringify(ZONE)}] });
  if (url.indexOf("/api/queue") > -1) return window.__json({ items: [], history: [] });
  if (url.indexOf("/api/status") > -1) return window.__json({ paired: true });
  return undefined;
});
`;

const DRIVER = `
  var img = document.getElementById("modal-img");
  var modal = document.getElementById("album-modal");
  function shown(el) { var cs = getComputedStyle(el); return cs.display !== "none" && cs.visibility !== "hidden" && !el.classList.contains("hidden"); }
  // What is painted is the image's current request (currentSrc, naturalWidth): while a new src is pending, complete is
  // false but the old picture is still on screen.
  function painted(el) { return shown(el) && el.naturalWidth > 0 ? el.currentSrc.slice(-20) : null; }
  await window.__sleep(600);
  window.__openAlbum({ offset: 10, title: "Alpha", subtitle: "Ann Artist", image_url: ${JSON.stringify(RED)} }, {});
  await window.__sleep(900);
  T("a_cover", painted(img));
  T("a_text", /Alpha Track One/.test(modal.innerText));

  window.__openAlbum({ offset: 11, title: "Bravo", subtitle: "Bob Builder", image_url: ${JSON.stringify(BLUE)} }, {});
  // Synchronously: nothing could have loaded yet.
  T("b_cover_now", painted(img));
  T("b_title_now", document.getElementById("modal-title").textContent);
  await window.__sleep(900);
  T("b_cover", painted(img));
  T("b_stale_text", ["Alpha", "Ann Artist", "1959"].filter(function (w) { return modal.innerText.indexOf(w) > -1; }));

  // A cover the browser already holds shows at once: reopening A does not blink.
  window.__openAlbum({ offset: 10, title: "Alpha", subtitle: "Ann Artist", image_url: ${JSON.stringify(RED)} }, {});
  T("a_again_now", painted(img));
  // An album with no cover: none shows.
  window.__openAlbum({ offset: 12, title: "Charlie", subtitle: "Cy" }, {});
  T("none_display", getComputedStyle(img).display);
`;

test("opening an album after another never shows the one before: its cover is hidden until the new one has loaded (2.0.9-t11)",
  { skip: !harness.available && "no chromium" }, () => {
    const r = harness.renderPage({ name: "album-cover-flash", stub: STUB, driver: DRIVER, windowSize: "1200x900" });
    harness.assertNoPageError(assert, r);
    const red = RED.slice(-20), blue = BLUE.slice(-20);
    assert.equal(r.a_cover, red, "A's cover shows once loaded");
    assert.equal(r.a_text, true);
    assert.equal(r.b_title_now, "Bravo");
    assert.equal(r.b_cover_now, null, "A's cover is not painted under B's title");
    assert.equal(r.b_cover, blue, "B's cover shows once it has loaded");
    assert.deepEqual(r.b_stale_text, [], "nothing of A's is left as text while B's answers are awaited");
    assert.equal(r.a_again_now, red, "a cover already held shows at once");
    assert.equal(r.none_display, "none");
  });
