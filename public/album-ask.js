// @ts-check
/*
 * album-ask.js — an album's page asked for, and asked again while your server says "not yet" (#134, 2.1.2).
 *
 * /api/album answers 503 with `pending` while Rouen hasn't reached your server yet, or native mode can't read the page
 * yet, for a reason that passes, and the official way can't give it either (a library read holding the turn, the connection being checked: the
 * owner's log of 2026-12-16, with no extension). Until then the page said the official way's error, "Not paired with
 * a Roon Core yet", and showed no tracks. Now it stays on Loading… and asks again every 4 seconds, four times in all,
 * while the album is still the one open; then it says the server's own words (lib/album-page.js).
 *
 * Loaded before app.js (index.html), which calls it directly.
 *
 *   window.RouenAlbumAsk(url, still)  the Response: the first that isn't a pending 503, or the last one asked
 *   window.RouenAlbumAsk.failed(view, album, err)  why the album view couldn't open, said where its actions go (moved
 *     out of app.js's showOpenError unchanged in 2.1.2): a suggestion Roon's search can't name (a 409, 2.0.6-t14) says
 *     so and offers the search; the rows kept on the device never stay up for it (device-cache.md §3.1)
 */
(function () {
  "use strict";
  /** Asked again this often, this many times in all, while the album is open. */
  const AGAIN_MS = 4000, TRIES = 4;

  /** @param {Response} r @returns {Promise<boolean>} */
  async function pending(r) {
    if (r.status !== 503) return false;
    try { return !!(await r.clone().json()).pending; } catch (e) {
      // A 503 that isn't JSON (a proxy's): not Rouen's "not yet", so said as it came, never asked again.
      return false;
    }
  }

  /** @param {string} url @param {() => boolean} still  whether the album asked for is still the one open */
  async function ask(url, still) {
    for (let i = 1; ; i++) {
      const r = await fetch(url);
      if (i >= TRIES || !(await pending(r))) return r;
      await new Promise((done) => { setTimeout(done, AGAIN_MS); });
      if (!still()) return r;
    }
  }

  const W = /** @type {any} */ (window);
  /**
   * @param {{ tracks: HTMLElement, acts: HTMLElement, hooks: any }} view  the album view's track list and actions, and
   *   its rows' hooks (app.js)
   * @param {any} album @param {any} err
   */
  function failed(view, album, err) {
    W.RouenAlbumTracks.failed(view.tracks, album, view.hooks);
    const said = album.suggested && err.status === 409 ? "Roon's search didn't find this album by its title and artist." : err.message;
    const div = document.createElement("div");
    div.className = "modal-error";
    div.textContent = said;
    view.acts.replaceChildren(div);
    if (album.suggested && W.RouenStreaming) W.RouenStreaming.offerSearch(view.acts, album);
  }

  W.RouenAlbumAsk = Object.assign(ask, { failed });
})();
