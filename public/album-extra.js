// @ts-check
/*
 * album-extra.js — an album page's Extra (2.1.2-t4 and t5, dev/design/album-extra.md §4–§6): the artwork and booklets
 * in the album's folder in /music beyond its front cover, from /api/album/files (lib/routes/album-files.js), and a
 * viewer to swipe through them. Its look is album-extra.css, loaded beside it; a booklet opens in album-booklet.js.
 *
 * Where it shows (album-extra.css says which, by the screen):
 *   * a phone upright: the EXTRA tab, last (album-phone.js shows the tab once this says there is some:
 *     #album-modal[data-extra="some"]); the tab is the grid;
 *   * portrait from 720px (a tablet upright): a section under the tracks, its heading and the grid;
 *   * landscape from 720px (the three columns, a phone on its side, a desktop): a button beside Share, which opens the
 *     viewer at the first.
 * Nothing at all when the album has none: no /music, an album not there (a streaming one), or nothing but the cover.
 * A booklet's tile is the booklet symbol over its name, and opens the booklet itself.
 *
 * The viewer: black, every item a slide as big as it fits, booklets first (the server's order): a booklet's slide is
 * its symbol, its name and Open booklet, the way to it on a screen on its side, where no grid shows (the owner,
 * 2026-12-16). A swipe, or the arrow keys, to the next; "3 of 12" at the foot; ‹ at the top left, Escape and Android's
 * back (app-back.js) close it. The thumbnail stands in until the full file has come, for the picture shown and the
 * ones either side.
 *
 *   RouenAlbumExtra.load()             read the open album's Extra again (tests)
 *   RouenAlbumExtra.view(i)            the viewer, at item i (tests)
 *   RouenAlbumExtra.pager(wrap, ctl)   a finger's drag through a strip of slides (the booklet's viewer's too)
 */
(function albumExtra() {
  "use strict";
  const W = /** @type {any} */ (window);
  const modal = document.getElementById("album-modal");
  const title = document.getElementById("modal-title");
  const share = document.getElementById("modal-share-btn");
  const tracksWrap = modal && modal.querySelector(".track-list-wrap");
  if (!modal || !title || !share || !tracksWrap) return;
  const here = document.currentScript && /** @type {HTMLScriptElement} */ (document.currentScript).src;
  document.body.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: here ? new URL("album-extra.css", here).href : "/album-extra.css" }));

  const SVG = "http://www.w3.org/2000/svg";
  /** @param {string} tag @param {string} [cls] @param {string} [text] */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  /** A line icon of the page's kind: 24×24, drawn in the text's colour. @param {number} size @param {Array<[string, Record<string, string>]>} parts */
  function icon(size, parts) {
    const s = document.createElementNS(SVG, "svg");
    for (const [k, v] of Object.entries({ width: String(size), height: String(size), viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
      "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
    for (const [tag, attrs] of parts) {
      const p = document.createElementNS(SVG, tag);
      for (const [k, v] of Object.entries(attrs)) p.setAttribute(k, v);
      s.appendChild(p);
    }
    return s;
  }
  /** An open book, the booklet's symbol. @param {number} size */
  const bookIcon = (size) => icon(size, [["path", { d: "M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z" }], ["path", { d: "M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z" }]]);

  // ── The section (under the tracks; the phone's EXTRA tab) and the button beside Share ─────────────────────────────
  const sec = el("div", "more-section extra-section");
  sec.id = "album-extra";
  sec.appendChild(el("h3", "section-label", "Extra"));
  const grid = el("div", "extra-grid");
  sec.appendChild(grid);
  tracksWrap.after(sec);

  const btn = /** @type {HTMLButtonElement} */ (el("button", "modal-extra icon-btn"));
  btn.id = "modal-extra-btn";
  btn.type = "button";
  btn.setAttribute("aria-label", "Extra artwork");
  btn.title = "Extra";
  // Two pictures, one behind the other.
  btn.appendChild(icon(20, [["rect", { x: "7", y: "3", width: "14", height: "14", rx: "2" }], ["path", { d: "M3 7v12a2 2 0 0 0 2 2h12" }],
    ["polyline", { points: "21 13 16.5 9 9 15.5" }], ["circle", { cx: "11.5", cy: "7.5", r: "1.2" }]]));
  btn.addEventListener("click", () => { view(0, btn); });
  share.after(btn);

  /** The album open: its title and artist, as the page asks every album read. */
  function albumNow() {
    const a = W.__currentAlbum;
    return a && a.title ? { title: String(a.title), artist: String(a.subtitle || "").trim() } : null;
  }
  const open = () => !modal.classList.contains("hidden") && !modal.classList.contains("np-mode");
  /** @typedef {{ id: string, name: string, kind: string }} Item */
  /** @type {Item[]} */
  let items = [];
  /** @type {{ title: string, artist: string } | null} */
  let album = null;
  let seq = 0, shownFor = "";
  /** @param {Item} it @param {boolean} small */
  const urlOf = (it, small) => (small ? "/api/album/file/thumb?" : "/api/album/file?")
    + new URLSearchParams({ title: album ? album.title : "", artist: album ? album.artist : "", id: it.id });

  /** Nothing to show (none, or not yet). @param {string} state */
  function none(state) {
    items = [];
    grid.textContent = "";
    modal.dataset.extra = state;
  }
  /** The tiles. @param {Item[]} list */
  function render(list) {
    items = list;
    grid.textContent = "";
    list.forEach((it, k) => {
      const tile = /** @type {HTMLButtonElement} */ (el("button", "extra-tile"));
      tile.type = "button";
      if (it.kind === "pdf") {
        // No thumbnail: the booklet's symbol, and the booklet itself on a tap.
        tile.classList.add("extra-booklet");
        tile.setAttribute("aria-label", `${it.name}, booklet`);
        const book = el("span", "extra-book");
        book.appendChild(bookIcon(40));
        tile.append(book, el("span", "extra-name", it.name));
        tile.addEventListener("click", () => { booklet(k, tile); });
      } else {
        tile.setAttribute("aria-label", it.name);
        const img = /** @type {HTMLImageElement} */ (el("img", "extra-thumb"));
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        img.src = urlOf(it, true);
        tile.append(img, el("span", "extra-name", it.name));
        tile.addEventListener("click", () => { view(k, tile); });
      }
      grid.appendChild(tile);
    });
    modal.dataset.extra = "some";
  }

  /** Read the open album's Extra. */
  async function load() {
    if (!open()) return;
    const a = albumNow();
    const key = a ? JSON.stringify([a.title, a.artist]) : "";
    if (key === shownFor) return;
    shownFor = key;
    album = a;
    const mine = ++seq;
    shut();
    none("");
    if (!a) return;
    /** @type {any} */
    let j = null;
    try { const r = await fetch("/api/album/files?" + new URLSearchParams(a), { cache: "no-store" }); j = r.ok ? await r.json() : null; }
    catch (e) { j = null; }   // Extra is extra: the page stands without it, and the album opened again asks again
    if (mine !== seq) return;
    const list = (j && Array.isArray(j.items) ? j.items : [])
      .filter((/** @type {any} */ it) => it && typeof it.id === "string" && it.id && (it.kind === "image" || it.kind === "pdf"))
      .map((/** @type {any} */ it) => ({ id: it.id, name: String(it.name || it.id), kind: String(it.kind) }));
    if (list.length) render(list); else none("none");
  }

  // ── The viewer ──────────────────────────────────────────────────────────────────────────────────────────────────
  /** @type {{ wrap: HTMLElement, strip: HTMLElement, imgs: Array<HTMLImageElement | null>, count: HTMLElement, x: HTMLButtonElement, at: number } | null} */
  let v = null;
  /** @type {HTMLElement | null} */
  let from = null;
  const zoomed = () => !!W.visualViewport && W.visualViewport.scale > 1.01;

  /**
   * The viewer, at item i.
   * @param {number} i @param {HTMLElement} [opener]  the tile or button it was opened from, focused again when it closes
   *   (a tap focuses no button on every browser)
   */
  function view(i, opener) {
    if (!items.length || !open()) return;
    close();
    from = opener || null;
    const wrap = el("div", "xv-wrap");
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "Extra artwork");
    const strip = el("div", "xv-strip");
    const imgs = items.map((it, k) => {
      const slide = el("div", "xv-slide");
      strip.appendChild(slide);
      if (it.kind === "pdf") {
        const book = el("div", "xv-book");
        const opens = /** @type {HTMLButtonElement} */ (el("button", "xv-open", "Open booklet"));
        opens.type = "button";
        opens.addEventListener("click", () => { booklet(k, opens); });
        const sym = bookIcon(72);
        sym.classList.add("xv-book-sym");
        book.append(sym, el("div", "xv-book-name", it.name), opens);
        slide.appendChild(book);
        return null;
      }
      const img = /** @type {HTMLImageElement} */ (el("img", "xv-img"));
      img.alt = it.name;
      img.draggable = false;
      slide.appendChild(img);
      return img;
    });
    const x = /** @type {HTMLButtonElement} */ (el("button", "xv-close icon-btn"));
    x.type = "button";
    x.setAttribute("aria-label", "Back");
    x.title = "Back";
    x.appendChild(icon(22, [["polyline", { points: "15 18 9 12 15 6" }]]));
    x.addEventListener("click", close);
    const count = el("div", "xv-count");
    count.setAttribute("aria-live", "polite");
    wrap.append(strip, x, count);
    document.body.appendChild(wrap);
    const mine = v = { wrap, strip, imgs, count, x, at: 0 };
    pager(wrap, { strip, at: () => mine.at, n: () => items.length, go, live: () => v === mine });
    go(i, false);
    x.focus({ preventScroll: true });
  }

  /** The picture at k: its thumbnail now, the full file once it has come. @param {number} k */
  function fill(k) {
    if (!v || k < 0 || k >= items.length) return;
    const img = v.imgs[k];
    if (!img || img.dataset.asked) return;
    img.dataset.asked = "1";
    img.src = urlOf(items[k], true);
    const full = new Image();
    const want = urlOf(items[k], false);
    full.onload = () => { if (img.isConnected) img.src = want; };
    full.src = want;
  }

  /** To item i, sliding there or not. @param {number} i @param {boolean} slide */
  function go(i, slide) {
    if (!v) return;
    v.at = Math.max(0, Math.min(items.length - 1, i));
    v.strip.style.transition = slide ? "transform .25s ease" : "none";
    v.strip.style.transform = `translateX(${-v.at * 100}%)`;
    v.count.textContent = `${v.at + 1} of ${items.length}`;
    for (const k of [v.at, v.at + 1, v.at - 1]) fill(k);
  }

  /** The booklet at k, in album-booklet.js's viewer. @param {number} k @param {HTMLElement} opener */
  function booklet(k, opener) {
    const b = W.RouenAlbumBooklet;
    if (b && items[k] && open()) b.open({ url: urlOf(items[k], false), name: items[k].name, opener });
  }

  /** The booklet's viewer, then the artwork's: what an album changed or closed leaves open. */
  function shut() {
    if (W.RouenAlbumBooklet) W.RouenAlbumBooklet.close();
    close();
  }

  function close() {
    if (!v) return;
    v.wrap.remove();
    v = null;
    const back = from;
    from = null;
    if (back && document.contains(back) && open()) back.focus({ preventScroll: true });
  }

  /**
   * A finger's drag through a strip of slides: past a quarter of the width, or a flick, to the next; past either end it
   * gives a little and comes back. Zoomed in by the browser's pinch, a finger pans and turns no page. A press on a
   * button is that button's.
   * @param {HTMLElement} wrap
   * @param {{ strip: HTMLElement, at: () => number, n: () => number, go: (i: number, slide: boolean) => void, live: () => boolean }} c
   */
  function pager(wrap, c) {
    /** @type {{ id: number, x: number, y: number, t: number, dx: number, dragging: boolean } | null} */
    let p = null;
    const vv = W.visualViewport;
    const touch = () => { wrap.style.touchAction = zoomed() ? "manipulation" : "pinch-zoom"; };
    touch();
    if (vv) vv.addEventListener("resize", touch);
    wrap.addEventListener("pointerdown", (e) => {
      const on = /** @type {Element | null} */ (e.target);
      if (!c.live() || zoomed() || !e.isPrimary || (on && on.closest && on.closest("button"))) return;
      p = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, dragging: false };
    });
    wrap.addEventListener("pointermove", (e) => {
      if (!c.live() || !p || e.pointerId !== p.id) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (!p.dragging) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { p = null; return; }
        if (Math.abs(dx) < 8) return;
        p.dragging = true;
        try { wrap.setPointerCapture(e.pointerId); } catch (err) { /* the pointer already gone: the drag ends on its own up */ }
      }
      const at = c.at(), end = (dx > 0 && at === 0) || (dx < 0 && at === c.n() - 1);
      p.dx = end ? dx / 3 : dx;
      c.strip.style.transition = "none";
      c.strip.style.transform = `translateX(calc(${-at * 100}% + ${p.dx}px))`;
    });
    const up = (/** @type {PointerEvent} */ e) => {
      if (!c.live() || !p || e.pointerId !== p.id) return;
      const was = p;
      p = null;
      if (!was.dragging) return;
      const w = wrap.clientWidth || 1, fast = Math.abs(was.dx) / Math.max(1, performance.now() - was.t) > 0.5;
      if (e.type === "pointerup" && (was.dx < -w / 4 || (fast && was.dx < -20))) c.go(c.at() + 1, true);
      else if (e.type === "pointerup" && (was.dx > w / 4 || (fast && was.dx > 20))) c.go(c.at() - 1, true);
      else c.go(c.at(), true);
    };
    wrap.addEventListener("pointerup", up);
    wrap.addEventListener("pointercancel", up);
    const gone = new MutationObserver(() => {
      if (wrap.isConnected) return;
      if (vv) vv.removeEventListener("resize", touch);
      gone.disconnect();
    });
    gone.observe(document.body, { childList: true });
  }

  // The viewer's keys, before the album page hears them: Escape closes it (not the page), the arrows turn, and Tab
  // goes between its buttons.
  document.addEventListener("keydown", (e) => {
    if (!v) return;
    if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); return; }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.stopPropagation(); e.preventDefault(); go(v.at + (e.key === "ArrowRight" ? 1 : -1), true); return; }
    // Tab: between ‹ and a booklet's Open booklet, on the slide shown (two at most, so Shift+Tab is the same way).
    if (e.key === "Tab") {
      e.preventDefault();
      const stops = [v.x, ...Array.from(v.strip.children[v.at].querySelectorAll("button"))];
      stops[(stops.indexOf(/** @type {any} */ (document.activeElement)) + 1) % stops.length].focus();
    }
  }, true);

  // An album opened (its title drawn), Now playing over it and back, the page closed: read again when it is shown.
  // Closed: its read stops, and nothing is left saying it has some; Now playing over it keeps them, the viewer shut.
  const changed = () => {
    if (!open()) { shut(); if (modal.classList.contains("hidden")) { shownFor = ""; seq++; none(""); } return; }
    void load();
  };
  new MutationObserver(changed).observe(title, { childList: true, characterData: true, subtree: true });
  new MutationObserver(changed).observe(modal, { attributes: true, attributeFilter: ["class"] });
  W.RouenAlbumExtra = { load: () => { shownFor = ""; return load(); }, view, pager };
})();
