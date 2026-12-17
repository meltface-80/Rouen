// @ts-check
/*
 * album-steps.js — the album view's previous / next album (v1.8.66; out of app.js in 2.1.2-t10).
 *
 * Asked for on the Roon forum: "When looking at a detail card, I'd love to be able to swipe left or right to see
 * previous/next." Previous and next are the album tiles either side of the one the card was opened from — the same
 * row, wall, artist page or label page — so a swipe walks the list the user was looking at. A step CLICKS that tile
 * rather than opening the album itself, because each screen opens its albums its own way (Home's tiles insist on
 * full-library offsets, a genre wall's resolve inside the genre) and the tile is the one place that knows which.
 *
 * Two ways to step, one function: a sideways swipe on the card, and the arrow keys. None of them on Now playing (the
 * zone's screen, not a list), during a track selection, or when nothing is there that way. The chevrons that sat on
 * the cover's edges from v1.8.66 are gone since 2.1.2-t10 (the owner: "remove the < & > from the album art … as
 * swiping does the same"; dev/design/album-view-landscape.md §4.1).
 *
 * window.RouenAlbumSteps.install({ modal, from, selecting }): app.js calls it once. `from()` is the tile the open
 * album came from (app.js keeps it, found again by key after a re-read), `selecting()` whether a track selection is
 * being made.
 */
(function () {
  "use strict";

  /**
   * @param {{ modal: HTMLElement, from: () => (Element | null), selecting: () => boolean }} o
   */
  function install(o) {
    const modal = o.modal;
    const modalBodyEl = /** @type {HTMLElement | null} */ (modal.querySelector(".modal-body"));

    // The nearest album tile that way, passing over everything else in the list:
    // section headings, the artist's bio, the "Play something unheard" tile,
    // skeletons.
    /** @param {number} dir */
    function albumNeighbour(dir) {
      let el = o.from();
      while (el && (el = dir > 0 ? el.nextElementSibling : el.previousElementSibling)) {
        if (/** @type {any} */ (el).__albumNav && !el.classList.contains("skeleton")) return el;
      }
      return null;
    }
    function albumStepping() {
      return !modal.classList.contains("hidden") && !modal.classList.contains("np-mode") && !o.selecting();
    }
    // Keep the list under the card on the album being looked at, so closing the
    // card lands on it rather than on the one the walk started from. By hand,
    // not scrollIntoView: that may scroll every ancestor that can be scrolled,
    // and the window must never be (see pinWindow in app.js).
    /** @param {Element} tile */
    function revealTile(tile) {
      const row = tile.parentElement;
      if (row && row.scrollWidth > row.clientWidth + 1) {
        const r = tile.getBoundingClientRect(), c = row.getBoundingClientRect();
        if (r.left < c.left) row.scrollLeft -= (c.left - r.left) + 16;
        else if (r.right > c.right) row.scrollLeft += (r.right - c.right) + 16;
      }
      const main = document.querySelector("main");
      if (main) {
        // Published on the shell (.app), so read where it is inherited: from
        // <html> it is not set at all, and the bar overlays the top of <main>.
        const topbar = parseFloat(getComputedStyle(main).getPropertyValue("--topbar-h")) || 0;
        const r = tile.getBoundingClientRect(), c = main.getBoundingClientRect();
        const top = c.top + topbar + 8, bottom = c.bottom - 120;   // clear of the bar and the transport pill
        if (r.top < top) main.scrollTop -= (top - r.top);
        else if (r.bottom > bottom) main.scrollTop += (r.bottom - bottom);
      }
    }
    function clearAlbumDrag() {
      if (!modalBodyEl) return;
      modalBodyEl.style.transform = "";
      modalBodyEl.style.opacity = "";
    }
    // Play a short animation on the card that NOTHING waits for. The step
    // itself has already happened by the time this runs: a step that waited for
    // `onfinish` would be stranded whenever the animation clock stops — a page
    // put in the background mid-swipe pauses every animation on it. The timer is
    // a safety net for the same case: the card is never left drawn at the
    // animation's first frame.
    /** @param {Keyframe[]} frames @param {number} ms */
    function animateCard(frames, ms) {
      const still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!modalBodyEl || still || typeof modalBodyEl.animate !== "function") return;
      const a = modalBodyEl.animate(frames, { duration: ms, easing: "ease-out" });
      setTimeout(() => {
        try { a.cancel(); } catch (e) { /* already finished and gone — nothing to undo */ }
      }, ms + 400);
    }
    /** @param {number} dir */
    function stepAlbum(dir) {
      if (!albumStepping()) return false;
      const to = albumNeighbour(dir);
      if (!to) return false;
      clearAlbumDrag();
      // The tile's own opener: openAlbum repaints the card synchronously, and the
      // tile becomes the one the NEXT step counts from.
      /** @type {HTMLElement} */ (to).click();
      revealTile(to);
      // The new album arrives from the side the finger came from.
      const w = Math.round(Math.min(90, window.innerWidth * 0.25));
      animateCard([{ transform: "translateX(" + (dir > 0 ? w : -w) + "px)", opacity: 0.4 },
                   { transform: "translateX(0px)", opacity: 1 }], 200);
      return true;
    }
    // Nothing is open over the card. Every sheet, dialog and overlay stacks above
    // the album view, so whatever is hit at the middle of the card's visible part
    // says whether the album view still has the screen — one question that
    // covers them all, including ones added later.
    function albumViewOnTop() {
      if (!modalBodyEl) return false;
      const b = modalBodyEl.getBoundingClientRect();
      const l = Math.max(b.left, 0), r = Math.min(b.right, window.innerWidth);
      const t = Math.max(b.top, 0), btm = Math.min(b.bottom, window.innerHeight);
      if (r <= l || btm <= t) return false;
      const hit = document.elementFromPoint((l + r) / 2, (t + btm) / 2);
      return !!hit && modal.contains(hit);
    }
    // The arrow keys, while the album view itself has the keyboard — not from a
    // text field, and not with a sheet or dialog open over the card: the album
    // would change underneath something that was opened about it. An album tile
    // behind the card counts as the album view's: a mouse click on a tile, or
    // Enter on it, leaves it focused (Chrome, Edge, Firefox), and a step clicks
    // the next tile without moving the focus (2.1.2-t10: with the cover's
    // chevrons gone, the keys are a desktop's only way to step).
    document.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (!albumStepping()) return;
      const t = /** @type {any} */ (e.target);
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (t && t !== document && t !== document.body && !modal.contains(t) && !t.__albumNav) return;
      if (!albumViewOnTop()) return;
      if (stepAlbum(e.key === "ArrowRight" ? +1 : -1)) e.preventDefault();
    });
    // The swipe. Passive listeners, so vertical scrolling of the card is never
    // held up: the gesture is only claimed once it has gone clearly sideways,
    // and then only followed (a third of the distance, as a cue), never
    // prevented. Not from the screen's edges (the system's own back gestures
    // start there), not from a control that drags (a slider), and not from
    // inside something that scrolls sideways itself.
    if (!modalBodyEl) return;
    const body = modalBodyEl;
    const EDGE = 24;
    let sx = 0, sy = 0, axis = /** @type {string | null} */ (null), tracking = false;
    /** @param {Element | null} el */
    const scrollsSideways = (el) => {
      for (; el && el !== body; el = el.parentElement) {
        if (el.scrollWidth > el.clientWidth + 1) {
          const ox = getComputedStyle(el).overflowX;
          if (ox === "auto" || ox === "scroll") return true;
        }
      }
      return false;
    };
    const springBack = () => {
      const from = body.style.transform;
      if (!from) return;
      const fromOpacity = body.style.opacity || "1";
      // Cleared first: the animation draws over the inline style while it
      // runs, and when it ends (or is cut short) the card is where it belongs.
      clearAlbumDrag();
      animateCard([{ transform: from, opacity: fromOpacity },
                   { transform: "translateX(0px)", opacity: 1 }], 160);
    };
    body.addEventListener("touchstart", (e) => {
      // A second finger ends the swipe: put back a card the first one moved.
      if (tracking) springBack();
      tracking = false;
      if (e.touches.length !== 1 || !albumStepping()) return;
      const t = e.touches[0];
      if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) return;
      const target = /** @type {Element | null} */ (e.target);
      const tag = target && target.tagName;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag || "") || scrollsSideways(target)) return;
      sx = t.clientX; sy = t.clientY; axis = null; tracking = true;
    }, { passive: true });
    body.addEventListener("touchmove", (e) => {
      if (!tracking || e.touches.length !== 1) return;
      const t = e.touches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (!axis && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
        axis = Math.abs(dx) > Math.abs(dy) * 1.3 ? "x" : "y";
      }
      if (axis !== "x") return;
      // Followed only towards a neighbour that exists: dragging at an end of the
      // list does nothing, which says so as plainly as a bounce would.
      if (!albumNeighbour(dx < 0 ? +1 : -1)) { clearAlbumDrag(); return; }
      body.style.transform = "translateX(" + Math.round(dx / 3) + "px)";
      body.style.opacity = String(Math.max(0.55, 1 - Math.abs(dx) / 700));
    }, { passive: true });
    body.addEventListener("touchend", (e) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx, dy = t.clientY - sy;
      const far = Math.abs(dx) > Math.max(60, window.innerWidth * 0.18) && Math.abs(dx) > Math.abs(dy) * 1.3;
      if (axis === "x" && far && stepAlbum(dx < 0 ? +1 : -1)) return;
      springBack();
    }, { passive: true });
    body.addEventListener("touchcancel", () => {
      if (!tracking) return;
      tracking = false;
      springBack();
    }, { passive: true });
  }

  /** @type {any} */ (window).RouenAlbumSteps = { install };
})();
