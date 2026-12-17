// @ts-check
/*
 * album-tracks.js — the album view's track rows (moved out of app.js, dev/quality.md's order, item 6), and the kept
 * list drawn at once while the live one is asked for (2.0.10-t41, dev/design/device-cache.md §3.1).
 *
 *   open()   the album is opened: its kept list (track-cache.js) drawn straight away, or the list emptied. Kept by
 *            the album as opened: title, artist, and cover's key when it has one.
 *   live()   /api/album answered: its rows drawn, unless the rows on screen are the same ones (then they stay, so
 *            nothing flickers and an open row stays open); rows drawn again, or taken away, end a selection made on
 *            them. The answer is then kept for next time (track-cache.js decides whether it is whole).
 *   failed() the answer did not come: kept rows are taken away (never left up for an album the server could not
 *            open), ending a selection made on them; live rows stay.
 *   forget() a 404 or 409 (gone, or not what was asked for): the list forgotten, whichever album is open by then.
 *   clear()  the list emptied for anything else (Now playing).
 *
 * Kept rows are real rows: a track tapped before the live answer plays by its place and title, which the server
 * checks against the album as it is (/api/play-track). What a row does is app.js's, through the hooks it passes.
 *
 * Loaded before app.js.
 */
(function albumTracks() {
  "use strict";
  const W = /** @type {any} */ (window);

  /**
   * @typedef {{ title?: string, subtitle?: string }} Track
   * @typedef {{ title?: string, subtitle?: string, image_key?: string | null, version?: { id: string }, disc?: { n: number } }} Album
   * @typedef {{
   *   selecting: () => boolean,
   *   select: (li: HTMLElement, t: Track, idx: number) => void,
   *   toggle: (li: HTMLElement, t: Track, idx: number) => void,
   *   longPress: (li: HTMLElement, t: Track, idx: number) => void,
   *   redraw: () => void,
   * }} Hooks
   */

  /** The album whose rows on screen are its kept ones, not yet answered live (the view has one list). */
  let keptFor = /** @type {object | null} */ (null);
  /** Each album as it was opened (idOf). @type {WeakMap<object, Album>} */
  const ids = new WeakMap();

  /**
   * The rows, drawn afresh.
   * @param {HTMLElement} list @param {Track[]} tracks @param {Hooks} on
   */
  function draw(list, tracks, on) {
    list.innerHTML = "";
    tracks.forEach((t, idx) => {
      const li = document.createElement("li");
      li.className = "t-row";
      // Two lines in .t-text — the .t-actions row stays a SIBLING of .t-text so the is-open flex-wrap still drops it
      // onto its own full-width line.
      const tx = document.createElement("div"); tx.className = "t-text";
      const ti = document.createElement("span"); ti.className = "t-title";
      ti.textContent = t.title || "";
      const su = document.createElement("span"); su.className = "t-sub";
      su.textContent = t.subtitle || "";
      tx.appendChild(ti); tx.appendChild(su);
      li.appendChild(tx);

      // The select target, on the right. Present from the start but hidden until select mode is armed, so arming it
      // doesn't reflow every row. A real element rather than a ::after: .album-art-wrap's ♪ placeholder already taught
      // us what happens when two states share one pseudo. It stays a sibling BEFORE .t-actions so is-open's flex-wrap
      // still drops the action row onto its own full-width line beneath it.
      const mark = document.createElement("button");
      mark.type = "button";
      mark.className = "t-mark";
      mark.setAttribute("aria-label", "Select this track");
      mark.setAttribute("aria-pressed", "false");
      mark.addEventListener("click", (e) => {
        // Selecting must never also expand or collapse the row's actions.
        e.stopPropagation();
        on.select(li, t, idx);
      });
      li.appendChild(mark);

      li.addEventListener("click", (e) => {
        const at = /** @type {Element} */ (e.target);
        if (at.closest(".t-actions")) return;   // taps on the buttons themselves
        if (at.closest(".t-mark")) return;      // handled above
        // Once the mode is armed the whole row selects. Making the user hunt for a small circle is the wrong
        // ergonomics for a list you are deliberately working through.
        if (on.selecting()) { on.select(li, t, idx); return; }
        on.toggle(li, t, idx);
      });

      // A long press starts selecting with this track picked — same rule as the album grid (Mandarin v0.7.0).
      on.longPress(li, t, idx);
      list.appendChild(li);
    });
  }

  /** Whether the rows on screen are these tracks, in order. @param {HTMLElement} list @param {Track[]} tracks */
  function same(list, tracks) {
    const rows = [...list.querySelectorAll("li.t-row")];
    if (rows.length !== tracks.length) return false;
    const text = (/** @type {Element} */ li, /** @type {string} */ sel) => { const e = li.querySelector(sel); return e ? e.textContent || "" : ""; };
    return rows.every((li, i) => text(li, ".t-title") === (tracks[i].title || "") && text(li, ".t-sub") === (tracks[i].subtitle || ""));
  }

  /**
   * The album as it was opened, which its list is kept by: a suggestion's cover's key, learnt from the answer, does not
   * change which list is its own.
   * @param {Album} album @returns {Album}
   */
  function idOf(album) {
    let id = ids.get(album);
    // A version's page (2.1.2-t11) and a box set's disc's (box-sets.md §4) keep their own lists, never the album's of the same title and artist.
    if (!id) { id = { title: album.title || "", subtitle: album.subtitle || "", image_key: album.image_key || "", version: album.version ? String(album.version.id) : "", disc: album.disc ? Number(album.disc.n) || 0 : 0 }; ids.set(album, id); }
    return id;
  }

  /** The list emptied, whatever was on it (an album, Now playing). @param {HTMLElement} list */
  function clear(list) {
    list.innerHTML = "";
    keptFor = null;
  }

  /**
   * The album is opened: its kept list at once, or none.
   * @param {HTMLElement} list @param {Album} album @param {Hooks} on
   */
  function open(list, album, on) {
    const wrap = list.closest(".track-list-wrap");
    clear(list);
    const kept = W.RouenTrackCache ? W.RouenTrackCache.read(idOf(album)) : null;
    if (!kept) return false;
    // A box set's kept rows under their discs' lines, as its answer will draw them (album-discs.js, box-sets.md §3).
    if (W.RouenAlbumDiscs && W.RouenTrackCache.box) W.RouenAlbumDiscs.kept(album, kept, W.RouenTrackCache.box(idOf(album)));
    draw(list, kept, on);
    keptFor = album;
    if (wrap) wrap.classList.remove("hidden");
    return true;
  }

  /**
   * The live answer: drawn unless the same rows are up, then kept. Returns whether the rows were drawn again.
   * @param {HTMLElement} list @param {Album} album
   * @param {{ tracks?: Track[], partial?: boolean, library_moved?: boolean }} answer @param {Hooks} on
   */
  function live(list, album, answer, on) {
    const wrap = list.closest(".track-list-wrap"), tracks = answer.tracks || [];
    keptFor = null;
    let drawn = false;
    if (!tracks.length) {
      if (list.querySelector("li.t-row")) on.redraw();
      list.innerHTML = "";
      if (wrap) wrap.classList.add("hidden");
    } else {
      if (wrap) wrap.classList.remove("hidden");
      if (!same(list, tracks)) { on.redraw(); draw(list, tracks, on); drawn = true; }
    }
    if (W.RouenTrackCache) W.RouenTrackCache.keep(idOf(album), answer);
    return drawn;
  }

  /**
   * The live answer did not come: kept rows taken away, and a selection made on them ended.
   * @param {HTMLElement} list @param {Album} album @param {Hooks} on
   */
  function failed(list, album, on) {
    if (keptFor !== album) return false;
    const wrap = list.closest(".track-list-wrap");
    on.redraw();
    clear(list);
    if (wrap) wrap.classList.add("hidden");
    return true;
  }

  /** The album is gone, or not what was asked for (a 404, a 409): its list forgotten. @param {Album} album */
  function forget(album) {
    if (W.RouenTrackCache) W.RouenTrackCache.forget(idOf(album));
  }

  W.RouenAlbumTracks = { open, live, failed, forget, clear, draw, same };
})();
