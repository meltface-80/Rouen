// @ts-check
/*
 * shelf-rows.js — the Shelf as rows on a phone or a tablet held upright (dev/design/shelf-rows.md, 2.0.9-t6; Mandarin's
 * item 569, as Mallard's items 250, 252 and 256, ported unchanged): the albums run down the screen as spines lying down,
 * and you swipe up and down. Each row: a small cover at the left, the artist over the album, and at the right edge the
 * genre over "quality • year". No big cover in the middle. A tap opens the album view, as a tap on the case in front
 * does.
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 *
 * Where: a phone upright (ShelfRows.on: narrower than 600 and half again as tall as wide; not a phone on its side, an
 * opened fold or a flip phone's outer screen), and a tablet upright (ShelfRows.page: 600 wide or more and a quarter
 * again as tall as wide). Landscape, an opened fold (near square) and a desktop keep the 3D shelf. Rouen for Android and
 * Rouen Lite show this same page, so they follow the same rule (test/unit/shelf-rows-rule.test.js holds its table).
 *
 * <html> is marked shelf-rows: the stage's cases step aside (its note stays, for an empty shelf) and #rows lists the
 * shelf in its order, drawn only where it is on screen. The album in front is marked, and while the shelf moves on its
 * own (the bar's Spin, a key, the playing record brought to the front) the list follows it, the album in front in the
 * middle, until it lands. Entering rows, the album in front is at the top; the gestures' help waits (shelf-rows.css).
 *
 * Loaded before shelf.js, which creates it with the page's hub (h):
 *
 *   ShelfRows.create(h)                 the rows, drawn while the screen is an upright phone or tablet
 *   ShelfRows.on(w, h), .page(w, h)     the rules; .front(p, n), .topFor(front, n, shown) where the list stands
 */
(() => {
  "use strict";
  const PHONE = 600;
  /** A normal phone held upright. @param {number} w @param {number} h */
  const on = (w, h) => w >= 1 && w < PHONE && h * 2 >= w * 3;
  /**
   * A phone upright as [on], or a tablet upright: 600 wide or more and a quarter again as tall as wide, so an opened
   * fold (nearly square) and anything on its side keep the shelf. @param {number} w @param {number} h
   */
  const page = (w, h) => on(w, h) || (w >= PHONE && h * 4 >= w * 5);
  const mod = (/** @type {number} */ a, /** @type {number} */ n) => ((a % n) + n) % n;
  /** The album in front of a shelf of n at place p. @param {number} p @param {number} n */
  const front = (p, n) => (n <= 0 ? 0 : mod(Math.round(p), n));
  /** The first row to show so that row f is in the middle of `shown` rows of n. @param {number} f @param {number} n @param {number} shown */
  const topFor = (f, n, shown) => Math.max(0, Math.min(f - Math.floor(shown / 2), n - shown));

  const ROW = 68;            // px a row takes, its gap included (shelf-rows.css: 60 tall)

  /** @param {any} h */
  function create(h) {
    const { $, esc, imageUrl } = h;
    const root = document.documentElement, rowsEl = /** @type {HTMLElement} */ ($("#rows")), ov = $("#open");
    const spacer = document.createElement("div");
    spacer.className = "rows-spacer";
    rowsEl.appendChild(spacer);
    /** @type {Map<number, HTMLElement>} */
    const shown = new Map();
    /** @type {HTMLElement[]} */
    const pool = [];
    /** @type {any[]|null} */
    let drawnList = null;
    let drawnN = -1;
    let marked = -1;            // the row marked as the album in front
    let active = false;

    // The genre a spine would show: the album's commonest (its genres' places in the library's, commonest first).
    const genreOf = (/** @type {any} */ a) => {
      if (!a.g || !a.g.length || !h.pick) return "";
      const g = h.pick.labelOf("genre", Math.min(...a.g));
      return g === "?" ? "" : g;
    };

    /** @param {HTMLElement} el @param {any} a @param {number} i */
    function fill(el, a, i) {
      const title = a.v ? a.v[0] : a.t;
      el.dataset.i = String(i);
      el.setAttribute("aria-label", `${title} by ${a.a}`);
      el.innerHTML =
        `<span class="row-cover">${a.k ? `<img src="${esc(imageUrl(a.k, 120))}" alt="" loading="lazy" decoding="async" draggable="false">` : ""}</span>` +
        `<span class="row-names"><span class="row-artist">${esc(a.a || "")}</span><span class="row-album">${esc(title || "")}</span></span>` +
        `<span class="row-right"><span class="row-genre">${esc(genreOf(a))}</span><span class="row-facts">` +
        (a.fm ? `<span class="row-quality">${esc(a.fm)}</span>` : "") + (a.fm && a.y ? `<span class="row-dot"> • </span>` : "") +
        (a.y ? `<span class="row-year">${esc(String(a.y))}</span>` : "") + `</span></span>`;
    }

    /** Row f at the top of the list. @param {number} f */
    const toTop = (f) => { rowsEl.scrollTop = f * ROW; };
    /** Whether row f is wholly on screen. @param {number} f */
    const inView = (f) => f * ROW >= rowsEl.scrollTop - 1 && (f + 1) * ROW - 8 <= rowsEl.scrollTop + rowsEl.clientHeight + 1;

    // Only the rows on screen (and a few either side) are drawn; the rest is the spacer's height.
    function draw() {
      if (!active) return;
      const list = h.list || [], n = list.length;
      if (list !== drawnList) {
        for (const [, el] of shown) { el.remove(); pool.push(el); }
        shown.clear();
        drawnList = list;
        spacer.style.height = n * ROW + "px";
        // a new shelf (the choices changed): from the album in front; the same one read again stays where it was
        if (n !== drawnN) toTop(front(h.p, n));
        drawnN = n;
      }
      const from = Math.max(0, Math.floor(rowsEl.scrollTop / ROW) - 6);
      const to = Math.min(n, Math.ceil((rowsEl.scrollTop + rowsEl.clientHeight) / ROW) + 6);
      for (const [i, el] of shown) if (i < from || i >= to) { el.remove(); pool.push(el); shown.delete(i); }
      mark(front(h.p, n));
      for (let i = from; i < to; i++) {
        if (shown.has(i)) continue;
        const el = pool.pop() || Object.assign(document.createElement("button"), { type: "button", className: "row" });
        el.dataset.parity = "shelf.row";
        fill(el, list[i], i);
        el.classList.toggle("is-front", i === marked);
        el.style.transform = `translateY(${i * ROW}px)`;
        rowsEl.appendChild(el);
        shown.set(i, el);
      }
    }

    /** Mark row f as the album in front. @param {number} f */
    function mark(f) {
      if (f === marked) return;
      shown.get(marked)?.classList.remove("is-front");
      marked = f;
      shown.get(marked)?.classList.add("is-front");
    }

    // While the shelf moves on its own, the list follows it frame by frame: the album in front in the middle, until it
    // comes to rest.
    let following = 0;
    const moving = () => h.mode === "spin" || h.mode === "spring";
    function follow() {
      following = 0;
      if (!active || !h.N) return;
      const rows = Math.max(1, Math.floor(rowsEl.clientHeight / ROW));
      const t = topFor(front(h.p, h.N), h.N, rows);
      // between albums the list glides by the part of the turn made, except held at either end of the list
      const glide = t > 0 && t < h.N - rows ? (h.p - Math.round(h.p)) * ROW : 0;
      rowsEl.scrollTop = Math.max(0, t * ROW + glide);
      draw();
      if (moving()) following = requestAnimationFrame(follow);
    }
    const startFollow = () => { if (!following) following = requestAnimationFrame(follow); };
    $("#spin-btn").addEventListener("click", () => setTimeout(startFollow, 0));

    // A tap: the album view, as a tap on the case in front opens it — the shelf at that album, turned over.
    rowsEl.addEventListener("click", (e) => {
      const row = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest(".row"));
      if (!row || !h.N) return;
      const i = Number(row.dataset.i), n = h.N;
      const v = h.wrap() ? i + n * Math.round((h.p - i) / n) : i;   // the nearest place that album is at
      h.stopSpin();
      h.mode = "idle"; h.vp = 0; h.p = v; h.target = v; h.flippedV = v;
      h.kick();
      mark(i);
      // the view grows out of the row (shelf-back.js set it from the case, which isn't drawn), before its unfolding starts
      requestAnimationFrame(() => {
        const o = ov.getBoundingClientRect(), r = row.getBoundingClientRect();
        ov.style.transformOrigin = `${(r.left + r.width / 2 - o.left).toFixed(1)}px ${(r.top + r.height / 2 - o.top).toFixed(1)}px`;
      });
    });

    // Rows while the screen is an upright phone or tablet; the shelf as it was otherwise. Entering, the album in front
    // is at the top.
    function look() {
      const now = page(window.innerWidth, window.innerHeight);
      if (now === active) return;
      active = now;
      root.classList.toggle("shelf-rows", now);
      if (now) { drawnList = null; drawnN = -1; }
      else h.layout();
      draw();
    }
    rowsEl.addEventListener("scroll", draw, { passive: true });
    window.addEventListener("resize", look);
    // The list is made again whenever an order or a choice changes (shelf.js refresh): drawn again when it is a new one.
    // The shelf moving on its own is followed; put somewhere at once (the playing record, at the start), the album in
    // front is brought to the top if it is off the screen, and kept marked.
    setInterval(() => {
      if (!active) return;
      if (moving()) { startFollow(); return; }
      const f = front(h.p, h.N);
      if (h.list === drawnList && f !== marked && h.N && !inView(f)) toTop(f);
      if (h.list !== drawnList || f !== marked) draw();
    }, 300);
    look();
    return { active: () => active };
  }

  /** @type {any} */ (window).ShelfRows = { create, on, page, front, topFor, PHONE, ROW };
})();
