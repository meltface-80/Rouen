// @ts-check
/*
 * album-cover.js — the album view's cover, and the glow layer behind it (2.0.9-t11).
 *
 * Opening an album after another showed the one before for a moment (the owner, 2026-12-11). The title, artist and
 * tracks were replaced as the view opened, but the cover was only given a new src, and an <img> given a new src keeps
 * painting its old picture until the new one has loaded (the HTML spec's pending request): 330 ms to over a second
 * for an 800px cover from the owner's server. A cover not yet loaded is now hidden until it has loaded or failed; one
 * the browser already holds is complete at once and never hidden, so reopening an album does not blink.
 *
 * window.RouenAlbumCover: show(img, url) and ambient(img, url). app.js calls both.
 */
(function () {
  "use strict";

  /** Each image's pending handler, so a newer cover replaces it rather than stacking. */
  const pending = new WeakMap();

  /**
   * Point an <img> at a picture, hidden until that picture is the one painted. Display is the caller's.
   * @param {HTMLImageElement} img
   * @param {string | null} url  null clears it
   */
  function show(img, url) {
    const prev = pending.get(img);
    if (prev) { img.removeEventListener("load", prev); img.removeEventListener("error", prev); pending.delete(img); }
    if (!url) { img.removeAttribute("src"); img.style.visibility = ""; return; }
    const done = () => {
      img.removeEventListener("load", done);
      img.removeEventListener("error", done);
      pending.delete(img);
      img.style.visibility = "";
    };
    pending.set(img, done);
    img.style.visibility = "hidden";
    img.addEventListener("load", done);
    // A cover that fails shows nothing, as before: the failed request is the one painted, not the old picture.
    img.addEventListener("error", done);
    img.src = url;
    // Already held (the same album reopened): complete now, with no pending request to wait for.
    if (img.complete && img.naturalWidth > 0) done();
  }

  /**
   * The ambient glow behind the album view: a tiny 96px cover, since it is blurred anyway (Safari otherwise keeps a
   * full-size blurred layer composited behind the scrolling body). Only /api/image URLs carry a size; anything else
   * passes through. style.css has it display:none on every screen since the flat look; restoring it is one line there.
   * @param {HTMLImageElement | null} img
   * @param {string | null} url
   */
  function ambient(img, url) {
    if (!img) return;
    if (url) {
      img.src = url.includes("/api/image/") ? url.replace(/([?&])size=\d+/, "$1size=96") : url;
      img.classList.remove("hidden");
    } else {
      img.removeAttribute("src");
      img.classList.add("hidden");
    }
  }

  /** @type {any} */ (window).RouenAlbumCover = { show, ambient };
})();
