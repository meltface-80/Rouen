// @ts-check
/*
 * shelf-back.js — the back of a case, and the album it opens. A tap on the case in front turns it over (v1.9.1): its
 * back shows the album's name, its facts and a barcode while it turns, then the remote's own album page opens, the
 * page every other screen opens (2.1.2-t2, dev/design/album-view.md §7; public/shelf-handoff.js). From v1.9.67-t5 to
 * 2.1.2-t1 the turn unfolded into the Shelf's own album view, made here.
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 *
 * Loaded before shelf.js, which creates it with the page's hub (h):
 *
 *   const back = ShelfBack.create(h);
 *   back.backHTML(a)    the back of album a's case
 *   back.setOpen(a)     the album turned over at the front, or null (shelf.js render, every frame): opened once turned
 *   back.resume(list)   where in list the album is that the Shelf left for the album page, when its ‹ brought it
 *                       back (asked once, at the first read), or -1; back.resumed() says whether it was found
 */
(() => {
  "use strict";
  // From the tap to the album page: the case's turn (shelf.css .box, 0.65 s) seen whole, and a moment on its back.
  const TURN = 800;

  /** @param {any} h */
  function create(h) {
    const { esc, hash, rng } = h;
    const W = /** @type {any} */ (window);
    const reduced = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    function barcode(seed) {
      const r = rng(seed); const stops = []; let x = 0, k = 0;
      while (x < 100) { const w = 0.8 + r() * 2.6; stops.push(`${k++ % 2 ? "#fff" : "#111"} ${x.toFixed(1)}% ${(x + w).toFixed(1)}%`); x += w; }
      return `linear-gradient(90deg, ${stops.join(",")})`;
    }
    // its label, catalogue number and kinds (v1.9.67), and its year (v1.9.67-t5)
    const lineOf = (a) => [h.pick ? h.pick.lineOf(a) : "", a.y].filter(Boolean).join(" · ");

    // The back of the case: the album's name, its facts and a barcode — what the turn shows for a moment.
    function backHTML(a) {
      const line = lineOf(a);
      return `<div class="bk"><div class="bk-ar">${esc(a.a)}</div><div class="bk-ti">${esc(a.t)}</div>${line ? `<div class="bk-lab">${esc(line)}</div>` : ""}
        <div class="bk-foot"><span class="bk-bar" style="background:${barcode(hash(a.t + a.a))}"></span><span class="bk-cat">Opening the album…</span></div></div>`;
    }

    // ---- The album page (2.1.2-t2) -------------------------------------------------
    // The album turned over at the front, every frame: once it has stayed turned for the turn, its page opens. Turned
    // back, or the shelf moved off it, before then: nothing opens. The rows have no case to turn, so theirs opens at
    // once, as it does with reduced motion.
    /** @type {any} */
    let turned = null;
    let timer = 0;
    function setOpen(a) {
      if (a === turned) return;
      clearTimeout(timer);
      turned = a;
      if (!a) return;
      const now = reduced() || !!(h.rows && h.rows.active());
      timer = setTimeout(() => {
        if (turned !== a) return;
        const zone = h.player && h.player.zoneKnown() ? h.player.zoneId() : null;
        // false: the tab can't hold the album (its storage blocked), and the remote would open at Home; the case
        // turns back rather than standing turned over a page that never comes, and says why.
        if (!W.RouenShelfHandoff.go(a, zone)) {
          h.flippedV = null; h.kick();
          h.toast("Couldn’t open the album: this browser is blocking the site’s storage");
        }
      }, now ? 0 : TURN);
    }

    // Back from the album page (its ‹): kept by the browser, the Shelf turns the case back and the remote is again the
    // page behind it; loaded afresh, it starts at the album it left (resume, from shelf-pick.js's first read), and the
    // playing record is not put in front over it (shelf-player.js).
    let left = W.RouenShelfHandoff.returned(false), found = false;
    window.addEventListener("pageshow", (e) => {
      if (!e.persisted) return;
      W.RouenShelfHandoff.returned(true);
      turned = null;
      if (h.flippedV !== null) { h.flippedV = null; h.kick(); }
    });
    /** @param {any[]} list */
    function resume(list) {
      const a = left;
      left = null;
      if (!a) return -1;
      let i = list.findIndex((x) => x.o === a.o && x.t === a.t && x.a === a.a);
      if (i < 0) i = list.findIndex((x) => x.t === a.t && x.a === a.a);   // read again since: the same album by its names
      found = i > -1;
      return i;
    }

    return { backHTML, setOpen, resume, resumed: () => found };
  }

  window.ShelfBack = { create };
})();
