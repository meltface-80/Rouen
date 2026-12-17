// @ts-check
/*
 * search-bar.js — Home's search field: the glass it opens from, its X, Escape, and a tap away that closes it (moved
 * out of app.js's initSearch in 2.1.2, with #132). What a search finds and how its results are drawn stay app.js's.
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 *
 *   window.RouenSearchBar(o)  wires the field. o.input, o.clear, o.row: the field, its X, its row (index.html);
 *     o.stop(): the results dropped and Home's rows back (app.js stopSearch); o.run(): the field's text searched
 *     (app.js onInput); o.active(): whether results are showing.
 *   window.__runSearch(q), window.__clearSearchIfActive(), window.__searchActive()  as before the move: a search
 *     started for the person; the search ended on leaving Home; whether results are showing.
 *
 * The field is not permanently in the top bar: the glass is the resting state and the field opens from it. This
 * follows the overflow menu's pattern (stopPropagation on the trigger, a `closest()` containment test on the
 * document) rather than a second idiom for the same gesture. Closing always CLEARS: a field that reopens holding last
 * week's query, with the results gone, is a worse state than an empty one.
 *
 * A tap away closes it (v1.7.50), but not a tap on the results, nor one on the album page a result opened (its Back
 * among them) or on what opens over that page while it is up: they are the search's own, so Back from an album opened
 * from the results returns to the results (#132, 2.1.2; the owner, 2026-12-16). Until then the tap on the result
 * closed and cleared the search under the album it opened, and Back showed Home.
 */
(function () {
  "use strict";
  const W = /** @type {any} */ (window);

  /**
   * @param {{ input: HTMLInputElement, clear: HTMLElement | null, row: HTMLElement,
   *           stop: () => void, run: () => void, active: () => boolean }} o
   */
  function wire(o) {
    const { input, clear, row } = o;
    const openBtn = document.getElementById("search-open");
    const searchWrap = document.getElementById("topbar-search");

    function openSearch() {
      row.classList.add("open");
      if (searchWrap) searchWrap.classList.add("is-open");
      if (openBtn) {
        openBtn.classList.add("hidden");
        openBtn.setAttribute("aria-expanded", "true");
      }
      input.focus();
    }
    function closeSearch() {
      if (!row.classList.contains("open")) return;
      input.value = "";
      o.stop();
      input.blur();
      row.classList.remove("open");
      if (searchWrap) searchWrap.classList.remove("is-open");
      if (openBtn) {
        openBtn.classList.remove("hidden");
        openBtn.setAttribute("aria-expanded", "false");
      }
    }

    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeSearch();
    });

    // The X does one of two things, decided by what is in the field. Holding text, it clears the text and keeps the
    // field open, so a retype needs no second tap on the glass. Already empty, it CLOSES the bar: clearing an empty
    // field changes nothing on screen, so an X that only ever cleared was a button that visibly did nothing — which is
    // how it was reported. Empty means what onInput means by it (trimmed), so a stray space is not a query the X has to
    // clear first. Tapping away still closes too.
    if (clear) {
      clear.addEventListener("click", () => {
        if (!input.value.trim()) { closeSearch(); return; }
        input.value = "";
        o.stop();
        input.focus();
      });
    }

    if (openBtn) {
      openBtn.addEventListener("click", (e) => {
        e.stopPropagation();   // must not reach the document listener below
        openSearch();
      });
    }

    /** The results, the album page one opened, and what is up over it (#132). @param {Element} t */
    const ofTheSearch = (t) => {
      if (!o.active()) return false;
      const page = document.getElementById("album-modal");
      return !!t.closest("#album-grid, #album-modal") || (!!page && !page.classList.contains("hidden"));
    };
    // Tap anywhere outside the search container closes it. `closest()` on the container, not `contains()` on the
    // input, so a tap on the X or the status text is inside rather than a dismissal.
    document.addEventListener("click", (e) => {
      if (!row.classList.contains("open")) return;
      const t = /** @type {Element} */ (e.target);
      if (!t || !t.closest) return;
      if (t.closest("#topbar-search") || ofTheSearch(t)) return;
      closeSearch();
    });

    // Seed and open in one step. Used by anything that wants to hand the user a started search rather than an empty box.
    W.__runSearch = (/** @type {string} */ q) => { openSearch(); input.value = q; o.run(); };
    // Called when leaving Home for the wall/labels so stale search results don't linger in the shared grid. Closes the
    // field too: the glass is the resting state, and every one of these call sites is a navigation away from Home.
    W.__clearSearchIfActive = () => {
      if (o.active()) { input.value = ""; o.stop(); }
      closeSearch();
    };
    W.__searchActive = () => o.active();
  }

  W.RouenSearchBar = wire;
})();
