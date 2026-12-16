// @ts-check
/*
 * album-booklet.js — an album's booklet (2.1.2-t5, dev/design/album-extra.md §6): a PDF in the album's folder in
 * /music, opened from its tile in Extra's grid or from its slide in Extra's viewer (album-extra.js), paged one page at
 * a time: each page as big as it fits, swiped like the artwork (album-extra.js's pager), the arrow keys too, "Page 3 of
 * 24" at the foot, ‹ to close (Escape and Android's back as well, app-back.js), focus back where it was opened from.
 *
 * Drawn by pdf.js (public/vendor/pdfjs/, pdfjs-dist's legacy build), loaded only when a booklet is opened. Read in
 * parts through the page's own fetch (HTTP Range, pdf.js's PDFDataRangeTransport): the first megabyte, then only what
 * the pages shown need. A server that sends the whole file answers the first ask whole, and that is used. The page
 * shown and the ones either side are drawn, at the screen's own density (at most SIDE pixels on a side); pages further
 * away are let go, pdf.js's hold on them too, so a long booklet holds three pages' memory. A page that can't be drawn
 * says so on its own slide; a part of the file that doesn't come is asked again (AGAIN) before the booklet gives up.
 *
 *   RouenAlbumBooklet.open({ url, name, opener })   the booklet at url; opener has the focus back when it closes
 *   RouenAlbumBooklet.close()                       closed, if open
 */
(function albumBooklet() {
  "use strict";
  const W = /** @type {any} */ (window);
  const here = document.currentScript && /** @type {HTMLScriptElement} */ (document.currentScript).src;
  /** A file of pdf.js's, beside this script wherever it was served from. @param {string} f */
  const vendor = (f) => (here ? new URL(`vendor/pdfjs/${f}`, here).href : `/vendor/pdfjs/${f}`);
  const FIRST = 1 << 20, CHUNK = 1 << 18, SIDE = 4096;
  const OPENING = "Opening the booklet…", FAILED = "This booklet couldn't be opened", UNDRAWN = "This page couldn't be drawn";
  /** How long before a part that didn't come is asked again, each time (ms). */
  const AGAIN = [500, 2000];

  /** @param {string} tag @param {string} [cls] @param {string} [text] */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /** @type {Promise<any> | null} */
  let lib = null;
  /** pdf.js, once; a load that failed is tried again by the next booklet. */
  function pdfjs() {
    if (!lib) {
      const p = import(vendor("pdf.min.mjs")).then((m) => {
        m.GlobalWorkerOptions.workerSrc = vendor("pdf.worker.min.mjs");
        return m;
      });
      p.catch(() => { if (lib === p) lib = null; });   // the booklet that asked says it couldn't open (read, below)
      lib = p;
    }
    return lib;
  }

  /**
   * @typedef {{ slide: HTMLElement, canvas: HTMLCanvasElement | null, drawn: string, job: any, proxy: any,
   *   note: HTMLElement | null }} Page
   * @typedef {{ wrap: HTMLElement, strip: HTMLElement, x: HTMLButtonElement, count: HTMLElement, msg: HTMLElement,
   *   at: number, n: number, pdf: any, task: any, abort: AbortController, from: HTMLElement | null, pages: Page[] }} Shown
   */
  /** @type {Shown | null} */
  let b = null;

  /** @param {{ url: string, name: string, opener?: HTMLElement | null }} o */
  function open(o) {
    close();
    const wrap = el("div", "bv-wrap");
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", o.name ? `${o.name}, booklet` : "Booklet");
    const strip = el("div", "bv-strip");
    const x = /** @type {HTMLButtonElement} */ (el("button", "bv-close icon-btn"));
    x.type = "button";
    x.setAttribute("aria-label", "Back");
    x.title = "Back";
    x.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
      + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>';
    x.addEventListener("click", close);
    const count = el("div", "bv-count");
    count.setAttribute("aria-live", "polite");
    const msg = el("div", "bv-msg", OPENING);
    msg.setAttribute("role", "status");
    wrap.append(strip, x, count, msg);
    document.body.appendChild(wrap);
    /** @type {Shown} */
    const s = { wrap, strip, x, count, msg, at: 0, n: 0, pdf: null, task: null, abort: new AbortController(), from: o.opener || null, pages: [] };
    b = s;
    const pager = W.RouenAlbumExtra && W.RouenAlbumExtra.pager;
    if (pager) pager(wrap, { strip, at: () => s.at, n: () => s.n, go, live: () => b === s && s.n > 0 });
    x.focus({ preventScroll: true });
    void read(s, o.url);
  }

  /** The booklet read and its first pages drawn; a failure on the way says so. @param {Shown} s @param {string} url */
  async function read(s, url) {
    try {
      const m = await pdfjs();
      if (b !== s) return;
      const src = await source(m, url, s);
      if (b !== s) return;
      s.task = m.getDocument(Object.assign(src, { wasmUrl: vendor("wasm/"), disableAutoFetch: true, disableStream: true,
        rangeChunkSize: CHUNK, isEvalSupported: false, enableXfa: false, verbosity: 0 }));
      const pdf = await s.task.promise;
      if (b !== s) return;
      s.pdf = pdf;
      s.n = pdf.numPages;
      for (let k = 0; k < s.n; k++) {
        const slide = el("div", "bv-slide");
        s.strip.appendChild(slide);
        s.pages.push({ slide, canvas: null, drawn: "", job: null, proxy: null, note: null });
      }
      s.msg.hidden = true;
      go(0, false);
    } catch (e) {
      fail(s);
    }
  }

  /**
   * Where pdf.js reads the booklet from: its first megabyte asked, and the rest in parts as pages need them when the
   * server sends parts (Rouen does: lib/routes/album-files.js), or the whole file when it sent that instead.
   * @param {any} m @param {string} url @param {Shown} s
   */
  async function source(m, url, s) {
    const signal = s.abort.signal;
    const r = await fetch(url, { headers: { Range: `bytes=0-${FIRST - 1}` }, signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const first = new Uint8Array(await r.arrayBuffer());
    const of = /\/(\d+)\s*$/.exec(r.headers.get("Content-Range") || "");
    const total = r.status === 206 && of ? Number(of[1]) : 0;
    if (total <= first.length) return { data: first };
    const t = new m.PDFDataRangeTransport(total, first);
    /** A part asked, and again after each of AGAIN's waits. @param {number} begin @param {number} end @param {number} tries */
    const ask = (begin, end, tries) => {
      fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal })
        .then((res) => { if (res.status !== 206) throw new Error(`HTTP ${res.status}`); return res.arrayBuffer(); })
        .then((buf) => { if (b === s) t.onDataRange(begin, new Uint8Array(buf)); })
        .catch(() => {
          // A part that didn't come (closed: nothing to do): pdf.js would wait for it for ever, so it is asked again,
          // and when it still doesn't come the viewer says so.
          if (b !== s) return;
          if (tries < AGAIN.length) setTimeout(() => { if (b === s) ask(begin, end, tries + 1); }, AGAIN[tries]);
          else fail(s);
        });
    };
    t.requestDataRange = (/** @type {number} */ begin, /** @type {number} */ end) => { ask(begin, end, 0); };
    return { range: t };
  }

  /** The booklet couldn't be read (or a part of it didn't come at all): said in the viewer, which stays closable. @param {Shown} s */
  function fail(s) {
    if (b !== s) return;
    s.msg.hidden = false;
    s.msg.textContent = FAILED;
    s.count.textContent = "";
  }

  /** To page i, sliding there or not. @param {number} i @param {boolean} slide */
  function go(i, slide) {
    const s = b;
    if (!s || !s.n) return;
    s.at = Math.max(0, Math.min(s.n - 1, i));
    s.strip.style.transition = slide ? "transform .25s ease" : "none";
    s.strip.style.transform = `translateX(${-s.at * 100}%)`;
    if (s.msg.hidden) s.count.textContent = `Page ${s.at + 1} of ${s.n}`;
    s.pages.forEach((p, k) => { if (Math.abs(k - s.at) > 1) letGo(p); });
    for (const k of [s.at, s.at + 1, s.at - 1]) void draw(s, k);
  }

  /** The room a page has: its slide less the safe areas. @param {HTMLElement} slide */
  function room(slide) {
    const cs = getComputedStyle(slide);
    const w = slide.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = slide.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    return { w: Math.floor(w), h: Math.floor(h) };
  }

  /**
   * Page k drawn for the room it has now (again when that changed: the screen turned). The page drawn before stays
   * until the new one is whole.
   * @param {Shown} s @param {number} k
   */
  async function draw(s, k) {
    const p = s.pages[k];
    if (!p || !s.pdf) return;
    const { w, h } = room(p.slide);
    const key = `${w}x${h}`;
    if (w < 1 || h < 1 || p.drawn === key) return;
    p.drawn = key;
    if (p.job) { p.job.cancel(); p.job = null; }
    const canvas = /** @type {HTMLCanvasElement} */ (el("canvas", "bv-page"));
    try {
      const page = await s.pdf.getPage(k + 1);
      if (b !== s || p.drawn !== key) return;
      p.proxy = page;
      const one = page.getViewport({ scale: 1 });
      const fit = Math.min(w / one.width, h / one.height);
      const viewport = page.getViewport({ scale: Math.min(fit * (W.devicePixelRatio || 1), SIDE / Math.max(one.width, one.height)) });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${Math.floor(one.width * fit)}px`;
      canvas.style.height = `${Math.floor(one.height * fit)}px`;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Page ${k + 1}`);
      const job = page.render({ canvas, viewport });
      p.job = job;
      await job.promise;
      if (p.job === job) p.job = null;
      if (b !== s || p.drawn !== key) { canvas.width = canvas.height = 0; return; }
      if (p.canvas) { p.canvas.width = p.canvas.height = 0; p.canvas.remove(); }
      p.canvas = canvas;
      p.slide.appendChild(canvas);
      if (p.note) { p.note.remove(); p.note = null; }
    } catch (e) {
      canvas.width = canvas.height = 0;
      // Cancelled (let go, or drawn again for a new size): nothing to say. Anything else: this page couldn't be drawn.
      if (p.drawn === key) p.drawn = "";
      if (!(e && /** @type {any} */ (e).name === "RenderingCancelledException")) sorry(s, p);
    }
  }

  /**
   * A page that couldn't be drawn (a canvas the device wouldn't give, a page pdf.js couldn't read) says so on its own
   * slide; the rest of the booklet carries on, and the page is tried again when it is turned to.
   * @param {Shown} s @param {Page} p
   */
  function sorry(s, p) {
    if (b !== s || p.note) return;
    p.note = el("div", "bv-note", UNDRAWN);
    p.slide.appendChild(p.note);
  }

  /**
   * A page out of reach let go: its drawing stopped, its pixels given back, and what pdf.js keeps for it (its pictures
   * read, its drawing's steps) let go once nothing draws it (cleanup() waits for a drawing still stopping).
   * @param {Page} p
   */
  function letGo(p) {
    p.drawn = "";
    if (p.job) { p.job.cancel(); p.job = null; }
    if (p.canvas) { p.canvas.width = p.canvas.height = 0; p.canvas.remove(); p.canvas = null; }
    if (p.proxy) { p.proxy.cleanup(); p.proxy = null; }
    if (p.note) { p.note.remove(); p.note = null; }
  }

  function close() {
    const s = b;
    if (!s) return;
    b = null;
    s.abort.abort();
    for (const p of s.pages) letGo(p);
    if (s.task) s.task.destroy().catch(() => {});   // already ending: what it held is let go either way
    s.wrap.remove();
    if (s.from && document.contains(s.from)) s.from.focus({ preventScroll: true });
  }

  // Its keys, before anything under it hears them (the artwork viewer, the album page): Escape closes it alone, the
  // arrows turn, and Tab stays on its one button.
  W.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => {
    const s = b;
    if (!s) return;
    if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); return; }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.stopPropagation(); e.preventDefault();
      go(s.at + (e.key === "ArrowRight" ? 1 : -1), true);
      return;
    }
    if (e.key === "Tab") { e.stopPropagation(); e.preventDefault(); s.x.focus(); }
  }, true);
  // The screen turned, or the window changed size: the pages near drawn again for their new room.
  W.addEventListener("resize", () => { const s = b; if (s && s.n) for (const k of [s.at, s.at + 1, s.at - 1]) void draw(s, k); });

  W.RouenAlbumBooklet = { open, close };
})();
