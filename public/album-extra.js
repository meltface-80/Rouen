// @ts-check
/*
 * album-extra.js — an album page's Extra (2.1.2-t4, t5 and t7, dev/design/album-extra.md §4–§6): the pictures and
 * booklets in the album's folder in /music and every folder inside it, whatever their names and formats, from
 * /api/album/files (lib/routes/album-files.js), and a viewer to swipe through them. Its look is album-extra.css, loaded beside it; a booklet opens in album-booklet.js.
 *
 * Where it shows (album-extra.css says which, by the screen):
 *   * a phone upright: the EXTRA tab, last (album-phone.js shows the tab once this says there is some:
 *     #album-modal[data-extra="some"]); the tab is the grid;
 *   * portrait from 720px (a tablet upright): a section under the tracks, its heading and the grid;
 *   * landscape from 720px (the three columns, a phone on its side, a desktop): a button beside Share, which opens the
 *     viewer at the first.
 * Nothing at all when the album has none: no /music, an album not there (a streaming one), or no picture or booklet.
 * While a first walk of the music folder hasn't reached the album yet (2.1.4-t3, album-extra.md §4), a line saying so
 * and how far it has got, where the grid would be (#album-modal[data-extra="reading"]; no button beside Share), and
 * the album asked again every half minute until the walk reaches it or ends.
 * A booklet's tile is the booklet symbol over its name, and opens the booklet itself; a picture whose thumbnail this
 * device can't show, the picture symbol over its name.
 *
 * The viewer: black, every item a slide as big as it fits, booklets first (the server's order): a booklet's slide is
 * its symbol, its name and Open booklet, the way to it on a screen on its side, where no grid shows (the owner,
 * 2026-12-16). A swipe, the arrow keys, or ‹ › at the sides on anything but a touch screen (2.1.3-t4), to the next;
 * "3 of 12" at the foot; ‹ at the top left, Escape and Android's back (app-back.js) close it. The thumbnail stands in
 * until the full picture has come, for the one shown and the ones either side: the file, then the server's JPEG when
 * the browser can't show the file; or, for a format few browsers show (show "jpeg", §3.1), the other way round.
 * Neither showing, nor the thumbnail, the slide says so.
 *
 *   RouenAlbumExtra.load()             read the open album's Extra again (tests)
 *   RouenAlbumExtra.view(i)            the viewer, at item i (tests)
 *   RouenAlbumExtra.pager(wrap, ctl)   a finger's drag through a strip of slides (the booklet's viewer's too)
 *   RouenAlbumExtra.steps(wrap, ctl)   ‹ › at its sides, and what shows them for where it is (the booklet's too)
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
  /** A frame with a hill and a sun, a picture's symbol where it can't be shown. @param {number} size */
  const pictureIcon = (size) => icon(size, [["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }], ["circle", { cx: "8.5", cy: "8.5", r: "1.5" }],
    ["polyline", { points: "21 15 16 10 5 21" }]]);
  /** The extension an id ends in, as the page says it (".jxl"), or "". @param {string} id */
  const extOf = (id) => { const m = /\.([^./]+)$/.exec(id); return m ? "." + m[1].toLowerCase() : ""; };

  // ── The section (under the tracks; the phone's EXTRA tab) and the button beside Share ─────────────────────────────
  const sec = el("div", "more-section extra-section");
  sec.id = "album-extra";
  sec.appendChild(el("h3", "section-label", "Extra"));
  const line = el("p", "extra-reading");
  sec.appendChild(line);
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

  /**
   * The album open: its title and artist, as the page asks every album read, and on a box set's page or a disc's the
   * part of its files that is theirs (box=1, disc=N: album-discs.js, box-sets.md §5.2). None on a version's page
   * (2.1.2-t11, album-version-page.js): the folder found by its title and artist is the album's, not that copy's.
   * @returns {Record<string, string> | null}
   */
  function albumNow() {
    const a = W.__currentAlbum;
    if (!a || !a.title || a.version) return null;
    return Object.assign({ title: String(a.title), artist: String(a.subtitle || "").trim() }, W.RouenAlbumDiscs ? W.RouenAlbumDiscs.files(a) : {});
  }
  const open = () => !modal.classList.contains("hidden") && !modal.classList.contains("np-mode");
  /** @typedef {{ id: string, name: string, kind: string, show: string }} Item  show: "file" or "jpeg", a picture's (§3.1) */
  /** @type {Item[]} */
  let items = [];
  /** @type {Record<string, string> | null} */
  let album = null;
  let seq = 0, shownFor = "", soon = 0, away = false;
  /** How often an album not found yet is asked again while the music folder's first walk goes on. */
  const AGAIN_MS = 30000;
  const ROUTE = { thumb: "/api/album/file/thumb?", file: "/api/album/file?", view: "/api/album/file/view?" };
  /** Its thumbnail, the file itself, or the server's JPEG of it. @param {Item} it @param {"thumb" | "file" | "view"} as */
  const urlOf = (it, as) => ROUTE[as] + new URLSearchParams(Object.assign({ title: "", artist: "" }, album, { id: it.id }));

  /** Nothing to show (none, or not yet). @param {string} state */
  function none(state) {
    W.clearTimeout(soon);
    items = [];
    grid.textContent = "";
    line.textContent = "";
    modal.dataset.extra = state;
  }
  /**
   * The music folder's first walk hasn't reached the album yet: the line, and the album asked again in a while.
   * @param {any} r  { folders, of }: album folders read so far, of how many (0 while they are still being found)
   * @param {number} mine  the read this answers
   */
  function reading(r, mine) {
    none("reading");
    const n = Number(r && r.folders) || 0, of = Number(r && r.of) || 0;
    line.textContent = "Rouen is still reading your music folder" + (of ? ` (${n.toLocaleString()} of ${of.toLocaleString()} album folders)` : "") +
      ". This album's pictures and booklets show here once its folder is read.";
    soon = W.setTimeout(() => { if (mine === seq) void load(true); }, AGAIN_MS);
  }
  /** The tiles. @param {Item[]} list */
  function render(list) {
    W.clearTimeout(soon);
    items = list;
    grid.textContent = "";
    line.textContent = "";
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
        img.src = urlOf(it, "thumb");
        // A format this device can't show that ffmpeg couldn't make small (§4): the picture's symbol in its place.
        img.addEventListener("error", () => {
          const sym = el("span", "extra-book extra-nopic");
          sym.appendChild(pictureIcon(40));
          img.replaceWith(sym);
        }, { once: true });
        tile.append(img, el("span", "extra-name", it.name));
        tile.addEventListener("click", () => { view(k, tile); });
      }
      grid.appendChild(tile);
    });
    modal.dataset.extra = "some";
  }

  /**
   * Read the open album's Extra.
   * @param {boolean} [again]  asked again while the music folder is still read: the same album is read again, and what
   *   shows stays until the answer comes
   */
  async function load(again) {
    if (!open()) return;
    const a = albumNow();
    const key = a ? JSON.stringify(a) : "";
    const same = key === shownFor;
    if (same && !again) return;
    shownFor = key;
    album = a;
    const mine = ++seq;
    if (!same) { shut(); none(""); }
    if (!a) return;
    /** @type {any} */
    let j = null;
    try { const r = await fetch("/api/album/files?" + new URLSearchParams(a), { cache: "no-store" }); j = r.ok ? await r.json() : null; }
    catch (e) { j = null; }   // Extra is extra: the page stands without it, and the album opened again asks again
    if (mine !== seq) return;
    const list = (j && Array.isArray(j.items) ? j.items : [])
      .filter((/** @type {any} */ it) => it && typeof it.id === "string" && it.id && (it.kind === "image" || it.kind === "pdf"))
      .map((/** @type {any} */ it) => ({ id: it.id, name: String(it.name || it.id), kind: String(it.kind), show: it.show === "jpeg" ? "jpeg" : "file" }));
    if (list.length) render(list);
    else if (j && j.reading) reading(j.reading, mine);
    else none("none");
  }

  // ── The viewer ──────────────────────────────────────────────────────────────────────────────────────────────────
  /** @type {{ wrap: HTMLElement, strip: HTMLElement, imgs: Array<HTMLImageElement | null>, count: HTMLElement, x: HTMLButtonElement, at: number, steps: () => void } | null} */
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
    const mine = v = { wrap, strip, imgs, count, x, at: 0, steps: () => {} };
    const ctl = { strip, at: () => mine.at, n: () => items.length, go, live: () => v === mine };
    pager(wrap, ctl);
    mine.steps = steps(wrap, ctl);
    go(i, false);
    x.focus({ preventScroll: true });
  }

  /**
   * The picture at k: its thumbnail once it has come, the full picture once that has: the file, then the server's JPEG
   * (or, shown "jpeg", the other way round), the next asked when the browser can't show one. None of them showing, the
   * slide says so (§5); a thumbnail that showed stays.
   * @param {number} k
   */
  function fill(k) {
    if (!v || k < 0 || k >= items.length) return;
    const img = v.imgs[k];
    if (!img || img.dataset.asked) return;
    img.dataset.asked = "1";
    const it = items[k];
    let thumb = "", full = "";   // "" while it comes, then "ok" or "no"
    const settle = () => { if (thumb === "no" && full === "no" && img.isConnected) cannot(img, it); };
    const small = new Image(), smallUrl = urlOf(it, "thumb");
    small.onload = () => { thumb = "ok"; if (full !== "ok" && img.isConnected) img.src = smallUrl; };
    small.onerror = () => { thumb = "no"; settle(); };
    small.src = smallUrl;
    /** @type {Array<"file" | "view">} */
    const ways = it.show === "jpeg" ? ["view", "file"] : ["file", "view"];
    /** @param {number} n */
    const next = (n) => {
      if (n >= ways.length) { full = "no"; settle(); return; }
      const big = new Image(), want = urlOf(it, ways[n]);
      big.onload = () => { full = "ok"; if (img.isConnected) img.src = want; };
      big.onerror = () => { next(n + 1); };
      big.src = want;
    };
    next(0);
  }

  /** What a slide says of a picture no way shows here: its symbol, its name, and why. @param {HTMLImageElement} img @param {Item} it */
  function cannot(img, it) {
    const box = el("div", "xv-book xv-cannot");
    const sym = pictureIcon(72);
    sym.classList.add("xv-book-sym");
    box.append(sym, el("div", "xv-book-name", it.name), el("div", "xv-cannot-why", "This picture can't be shown here" + (extOf(it.id) ? " (" + extOf(it.id) + ")" : "")));
    img.replaceWith(box);
  }

  /** To item i, sliding there or not. @param {number} i @param {boolean} slide */
  function go(i, slide) {
    if (!v) return;
    v.at = Math.max(0, Math.min(items.length - 1, i));
    v.strip.style.transition = slide ? "transform .25s ease" : "none";
    v.strip.style.transform = `translateX(${-v.at * 100}%)`;
    v.count.textContent = `${v.at + 1} of ${items.length}`;
    v.steps();
    for (const k of [v.at, v.at + 1, v.at - 1]) fill(k);
  }

  /** The booklet at k, in album-booklet.js's viewer. @param {number} k @param {HTMLElement} opener */
  function booklet(k, opener) {
    const b = W.RouenAlbumBooklet;
    if (b && items[k] && open()) b.open({ url: urlOf(items[k], "file"), name: items[k].name, opener });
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

  /**
   * ‹ › at a viewer's sides (album-extra.css shows them on anything but a touch screen, §5): the previous and the next,
   * none past either end, none with one item. Out of the Tab order, and a press leaves the focus where it was: the arrow
   * keys do the same. Returns what shows them for where the viewer is, called on every turn.
   * @param {HTMLElement} wrap
   * @param {{ at: () => number, n: () => number, go: (i: number, slide: boolean) => void, live: () => boolean }} c
   */
  function steps(wrap, c) {
    /** @param {number} by @param {string} label @param {string} points */
    const one = (by, label, points) => {
      const b = /** @type {HTMLButtonElement} */ (el("button", "xv-step " + (by < 0 ? "xv-prev" : "xv-next")));
      b.type = "button";
      b.tabIndex = -1;
      b.setAttribute("aria-label", label);
      b.title = label;
      b.appendChild(icon(28, [["polyline", { points }]]));
      b.addEventListener("mousedown", (e) => { e.preventDefault(); });   // the focus stays on ‹
      b.addEventListener("click", () => { c.go(c.at() + by, true); });
      wrap.appendChild(b);
      return b;
    };
    const prev = one(-1, "Previous", "15 18 9 12 15 6"), next = one(1, "Next", "9 18 15 12 9 6");
    const show = () => {
      const n = c.live() ? c.n() : 0, at = c.at();
      prev.hidden = !n || at <= 0;   // none over a viewer that isn't showing (a booklet that broke part way)
      next.hidden = at >= n - 1;
    };
    show();
    return show;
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
    if (!open()) { away = true; shut(); if (modal.classList.contains("hidden")) { shownFor = ""; seq++; none(""); } return; }
    // Back from Now playing while the music folder was read: asked again, as its wait may have gone by unasked.
    const back = away;
    away = false;
    void load(back && modal.dataset.extra === "reading");
  };
  new MutationObserver(changed).observe(title, { childList: true, characterData: true, subtree: true });
  new MutationObserver(changed).observe(modal, { attributes: true, attributeFilter: ["class"] });
  W.RouenAlbumExtra = { load: () => { shownFor = ""; return load(); }, view, pager, steps };
})();
