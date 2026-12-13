// @ts-check
/*
 * row-drag.js — a list's rows dragged by their grips into a new order: Settings → Home Screen's rows, moved out of
 * app.js unchanged in 2.0.9-t2 (dev/quality.md, "Splitting the monoliths"), and Settings → Audio Time Machine's tiles
 * (time-machine-settings.js, dev/design/time-machine.md §6), which drag the same way.
 *
 *   window.RouenRowDrag.attach(list, row, grip, rowSelector, onDrop)  onDrop(rows in their new order), on letting go
 *   window.RouenRowDrag.dragging()                                     whether a drag is under way (no redraw then)
 *
 * One drag at a time, across every list.
 */
(function rowDrag() {
  "use strict";
  let current = null;   // the drag under way, if any — one at a time

  // Hold the grip, then drag. Pointer events so one code path covers touch and
  // mouse. The row FOLLOWS the finger (a transform, so nothing reflows under
  // it), its neighbours reorder as it passes their middles, the page scrolls by
  // itself when the finger nears an edge, and letting go saves — the draft is
  // read back out of the DOM, so the two can never disagree.
  //
  // v1.8.77: the move/up listeners live on the WINDOW for the life of a drag,
  // never on the grip, and the dragged row itself is never moved. They were on
  // the grip, behind setPointerCapture — and the row was moved with
  // insertBefore, which takes the grip out of the document for an instant. A capturing element that leaves the document
  // loses its capture, so after the FIRST swap the grip heard nothing more:
  // the row stopped following, and pointerup (the save) never arrived. A
  // second tap on the grip was what finally fired it, which is why a row only
  // "stuck" when its handle was tapped again, and reverted otherwise.
  function rowScroller(el) {
    for (let p = el && el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight) return p;
    }
    return null;
  }

  function attach(list, li, grip, itemSel, onDrop) {
    grip.addEventListener("pointerdown", (e) => {
      if (!list) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      // A drag whose release never arrived (the app sent to the background
      // with a finger down, and no pointercancel) must not lock every grip
      // for the rest of the session: a new press finishes it first.
      if (current) current.finish();
      e.preventDefault();
      const r = li.getBoundingClientRect();
      const d = current = {
        li, id: e.pointerId, y: e.clientY,
        grabDY: e.clientY - r.top,          // where on the row the finger is
        scroller: rowScroller(list),
        timer: null,
      };
      li.classList.add("is-dragging");

      // Lay the row under the finger: drop the transform, reorder against the
      // neighbours' middles, then offset the row from wherever it now sits to
      // where the finger says it is.
      const place = () => {
        li.style.transform = "";
        const items = [...list.querySelectorAll(itemSel)];
        const y = d.y;
        const mine = items.indexOf(li);
        let to = mine;
        for (let i = 0; i < items.length; i++) {
          if (items[i] === li) continue;
          const o = items[i].getBoundingClientRect();
          const mid = o.top + o.height / 2;
          if (i < mine && y - d.grabDY < mid && to > i) to = i;
          if (i > mine && y - d.grabDY + li.offsetHeight > mid) to = i;
        }
        // The NEIGHBOURS move, never the dragged row: taking the row out of
        // the document, even for the instant insertBefore needs, ends the
        // touch's implicit capture on iOS.
        if (to < mine) {
          const anchor = li.nextSibling;
          for (let k = to; k < mine; k++) list.insertBefore(items[k], anchor);
        } else if (to > mine) {
          for (let k = mine + 1; k <= to; k++) list.insertBefore(items[k], li);
        }
        const top = li.getBoundingClientRect().top;
        li.style.transform = "translateY(" + (y - d.grabDY - top) + "px)";
      };

      // Near an edge of the scroller, keep scrolling for as long as the finger
      // stays there — the drag goes on until it is let go, however long the list.
      const EDGE = 56;
      const autoScroll = () => {
        d.timer = null;
        if (current !== d || !d.scroller) return;
        const box = d.scroller.getBoundingClientRect();
        let step = 0;
        if (d.y < box.top + EDGE) step = -Math.ceil((box.top + EDGE - d.y) / 4);
        else if (d.y > box.bottom - EDGE) step = Math.ceil((d.y - (box.bottom - EDGE)) / 4);
        if (!step) return;
        const before = d.scroller.scrollTop;
        d.scroller.scrollTop = before + step;
        if (d.scroller.scrollTop !== before) place();
        d.timer = setTimeout(autoScroll, 16);
      };

      const move = (ev) => {
        if (ev.pointerId !== d.id) return;
        ev.preventDefault();
        // Settings closed mid-drag (Escape): every rect now reads 0, and
        // placing against them would shove the row to the end. Stop here.
        if (list.offsetParent === null) { d.finish(); return; }
        d.y = ev.clientY;
        place();
        if (!d.timer) autoScroll();
      };
      const end = (ev) => { if (ev.pointerId === d.id) d.finish(); };
      const finish = d.finish = () => {
        if (current !== d) return;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", end);
        window.removeEventListener("blur", finish);
        document.removeEventListener("visibilitychange", finish);
        if (d.timer) clearTimeout(d.timer);
        current = null;
        li.style.transform = "";
        li.classList.remove("is-dragging");
        onDrop([...list.querySelectorAll(itemSel)]);
      };
      window.addEventListener("pointermove", move, { passive: false });
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", end);
      // Losing the window ends the drag where it stands, as letting go would.
      window.addEventListener("blur", finish);
      document.addEventListener("visibilitychange", finish);
    });
  }
  window.RouenRowDrag = { attach, dragging: () => !!current };
})();
