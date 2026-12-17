// @ts-check
/*
 * album-booklet.js — an album's booklet (2.1.2-t5, dev/design/album-extra.md §6): a PDF in the album's folder in
 * /music, opened from its tile in Extra's grid or from its slide in Extra's viewer (album-extra.js), paged one page at
 * a time: each page as big as it fits, swiped like the artwork (album-extra.js's pager), the arrow keys too, and ‹ › at
 * the sides on anything but a touch screen (album-extra.js's steps, 2.1.3-t4), "Page 3 of 24" at the foot, ‹ to close
 * (Escape and Android's back as well, app-back.js), focus back where it was opened from.
 *
 * Drawn by pdf.js (pdfjs-dist's legacy builds), loaded only when a booklet is opened: 6.5 (public/vendor/pdfjs/, Safari
 * 18 and Chrome 125 on) where the browser is one it is made for (BUILDS), else 5.7
 * (public/vendor/pdfjs-5/, Safari 16.4 and Chrome 118 on, which brings its own of those: iPadOS 16.5, 2.1.2-t18). One
 * that can't load or can't open the booklet gives way to the next; where none can, the server's pictures of its pages
 * (pictures(), /api/album/file/pages and /page) are shown in the same viewer, never the device's own. Read in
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
  /** A file of a pdf.js build's, beside this script wherever it was served from. @param {string} dir @param {string} f */
  const vendor = (dir, f) => (here ? new URL(`vendor/${dir}/${f}`, here).href : `/vendor/${dir}/${f}`);
  /**
   * The builds to try, in order: 6.5 only on a browser it is made for, known by URL.parse of its own (Safari 18, Chrome
   * 126 on), and with Promise.withResolvers, AbortSignal.any and ArrayBuffer's transfer, which it calls without bringing
   * its own; then 5.7, which brings them. Read once, before either loads: each adds what it brings where it was missing.
   */
  const G = /** @type {any} */ (globalThis);
  const BUILDS = [...(typeof G.URL.parse === "function" && typeof G.Promise.withResolvers === "function"
    && typeof G.AbortSignal.any === "function" && typeof G.ArrayBuffer.prototype.transfer === "function" ? ["pdfjs"] : []), "pdfjs-5"];
  const FIRST = 1 << 20, CHUNK = 1 << 18, SIDE = 4096;
  const OPENING = "Opening the booklet…", FAILED = "This booklet couldn't be opened", UNDRAWN = "This page couldn't be drawn";
  /** How long before a part that didn't come is asked again, each time (ms). */
  const AGAIN = [500, 2000];
  /**
   * The sides the server draws a page's picture at (lib/album-booklet-pages.js): the room a page has rounds up to one,
   * so a picture made once serves every screen near that size.
   */
  const SIDES = [1024, 1600, 2400, 3200, SIDE];

  /** @param {string} tag @param {string} [cls] @param {string} [text] */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /** Each build, loaded once. @type {Map<string, Promise<any>>} */
  const libs = new Map();
  /** A pdf.js build, once; a load that failed is tried again by the next booklet. @param {string} dir */
  function pdfjs(dir) {
    let p = libs.get(dir);
    if (!p) {
      const q = import(vendor(dir, "pdf.min.mjs")).then((m) => {
        m.GlobalWorkerOptions.workerSrc = vendor(dir, "pdf.worker.min.mjs");
        return m;
      });
      q.catch(() => { if (libs.get(dir) === q) libs.delete(dir); });   // the booklet that asked tries the next (read, below)
      libs.set(dir, q);
      p = q;
    }
    return p;
  }

  /**
   * @typedef {{ slide: HTMLElement, view: HTMLCanvasElement | HTMLImageElement | null, drawn: string, job: any,
   *   ask: AbortController | null, proxy: any, note: HTMLElement | null }} Page
   * @typedef {{ wrap: HTMLElement, strip: HTMLElement, x: HTMLButtonElement, count: HTMLElement, msg: HTMLElement,
   *   at: number, n: number, pdf: any, task: any, pics: string, abort: AbortController, from: HTMLElement | null,
   *   pages: Page[], steps: () => void }} Shown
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
    const s = { wrap, strip, x, count, msg, at: 0, n: 0, pdf: null, task: null, pics: "", abort: new AbortController(), from: o.opener || null,
      pages: [], steps: () => {} };
    b = s;
    const pager = W.RouenAlbumExtra && W.RouenAlbumExtra.pager;
    if (pager) pager(wrap, { strip, at: () => s.at, n: () => s.n, go, live: () => b === s && s.n > 0 });
    // ‹ › only over pages: none while it opens, nor over "couldn't be opened".
    const steps = W.RouenAlbumExtra && W.RouenAlbumExtra.steps;
    if (steps) s.steps = steps(wrap, { at: () => s.at, n: () => s.n, go, live: () => b === s && s.msg.hidden });
    x.focus({ preventScroll: true });
    void read(s, o.url);
  }

  /**
   * The booklet read and its first pages drawn: by the first build that opens it, else as the server's pictures; a
   * failure on the way says so. Its first part is asked once, whichever build reads it.
   * @param {Shown} s @param {string} url
   */
  async function read(s, url) {
    /** @type {{ first: Uint8Array, total: number }} */
    let head;
    try {
      head = await firstPart(url, s);
    } catch (e) {
      fail(s);   // the file itself didn't come: nothing here or on the server could show it
      return;
    }
    for (const dir of BUILDS) {
      if (b !== s) return;
      /** @type {{ from: any, stop: () => void } | null} */
      let src = null;
      try {
        const m = await pdfjs(dir);
        if (b !== s) return;
        src = source(m, url, s, head);
        s.task = m.getDocument(Object.assign(src.from, { wasmUrl: vendor(dir, "wasm/"), disableAutoFetch: true,
          disableStream: true, rangeChunkSize: CHUNK, isEvalSupported: false, enableXfa: false, verbosity: 0 }));
        const pdf = await s.task.promise;
        if (b !== s) return;
        s.pdf = pdf;
        slides(s, pdf.numPages);
        return;
      } catch (e) {
        // This build couldn't load here, or couldn't open this booklet: what it asked for is dropped, and the next one
        // tries, its own copy of the first part.
        if (src) src.stop();
        if (s.task) { s.task.destroy().catch(() => {}); s.task = null; }   // already ending: what it held is let go either way
      }
    }
    if (b !== s) return;
    try {
      await pictures(s, url);
    } catch (e) {
      fail(s);
    }
  }

  /** The booklet's n pages, a slide each, and the first shown. @param {Shown} s @param {number} n */
  function slides(s, n) {
    s.n = n;
    for (let k = 0; k < s.n; k++) {
      const slide = el("div", "bv-slide");
      s.strip.appendChild(slide);
      s.pages.push({ slide, view: null, drawn: "", job: null, ask: null, proxy: null, note: null });
    }
    s.msg.hidden = true;
    go(0, false);
  }

  /**
   * The booklet's first megabyte, and its whole length when the server sends parts (Rouen does:
   * lib/routes/album-files.js); total 0 when it sent the whole file instead.
   * @param {string} url @param {Shown} s @returns {Promise<{ first: Uint8Array, total: number }>}
   */
  async function firstPart(url, s) {
    const r = await fetch(url, { headers: { Range: `bytes=0-${FIRST - 1}` }, signal: s.abort.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const first = new Uint8Array(await r.arrayBuffer());
    const of = /\/(\d+)\s*$/.exec(r.headers.get("Content-Range") || "");
    return { first, total: r.status === 206 && of ? Number(of[1]) : 0 };
  }

  /**
   * Where a build reads the booklet from: the first part (a copy: a build hands what it is given to its worker), and
   * the rest in parts as pages need them, or the whole file when the server sent that. stop() drops what a build given
   * up still has asked for, so a part that doesn't come for it never says the booklet couldn't be opened.
   * @param {any} m @param {string} url @param {Shown} s @param {{ first: Uint8Array, total: number }} head
   */
  function source(m, url, s, head) {
    const signal = s.abort.signal, first = head.first.slice(), total = head.total;
    let live = true;
    const stop = () => { live = false; };
    if (total <= first.length) return { from: { data: first }, stop };
    const t = new m.PDFDataRangeTransport(total, first);
    const on = () => live && b === s;
    /** A part asked, and again after each of AGAIN's waits. @param {number} begin @param {number} end @param {number} tries */
    const ask = (begin, end, tries) => {
      fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` }, signal })
        .then((res) => { if (res.status !== 206) throw new Error(`HTTP ${res.status}`); return res.arrayBuffer(); })
        .then((buf) => { if (on()) t.onDataRange(begin, new Uint8Array(buf)); })
        .catch(() => {
          // A part that didn't come (closed, or its build given up: nothing to do): pdf.js would wait for it for ever,
          // so it is asked again, and when it still doesn't come the viewer says so.
          if (!on()) return;
          if (tries < AGAIN.length) setTimeout(() => { if (on()) ask(begin, end, tries + 1); }, AGAIN[tries]);
          else fail(s);
        });
    };
    t.requestDataRange = (/** @type {number} */ begin, /** @type {number} */ end) => { ask(begin, end, 0); };
    return { from: { range: t }, stop };
  }

  /**
   * Where no build of pdf.js runs here, or none could open this booklet: the server's pictures of its pages (poppler,
   * lib/album-booklet-pages.js), in this same viewer. How many there are first, then each page as it is shown
   * (picture, below). Where the server has none to give (Rouen Lite has no poppler) this fails, and the viewer says so.
   * @param {Shown} s @param {string} url
   */
  async function pictures(s, url) {
    const at = new URL(url, location.href);   // /api/album/file, the booklet's own
    at.pathname += "/pages";
    const r = await fetch(at.href, { signal: s.abort.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const n = Number((await r.json()).pages);
    if (b !== s) return;
    if (!(n >= 1)) throw new Error("no pages");
    at.pathname = at.pathname.replace(/s$/, "");
    s.pics = at.href;
    slides(s, Math.floor(n));
  }

  /** The booklet couldn't be read (or a part of it didn't come at all): said in the viewer, which stays closable. @param {Shown} s */
  function fail(s) {
    if (b !== s) return;
    s.msg.hidden = false;
    s.msg.textContent = FAILED;
    s.count.textContent = "";
    s.steps();
  }

  /** To page i, sliding there or not. @param {number} i @param {boolean} slide */
  function go(i, slide) {
    const s = b;
    if (!s || !s.n) return;
    s.at = Math.max(0, Math.min(s.n - 1, i));
    s.strip.style.transition = slide ? "transform .25s ease" : "none";
    s.strip.style.transform = `translateX(${-s.at * 100}%)`;
    if (s.msg.hidden) s.count.textContent = `Page ${s.at + 1} of ${s.n}`;
    s.steps();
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
    if (!p || !(s.pdf || s.pics)) return;
    const { w, h } = room(p.slide);
    const key = `${w}x${h}`;
    if (w < 1 || h < 1 || p.drawn === key) return;
    p.drawn = key;
    if (p.job) { p.job.cancel(); p.job = null; }
    if (s.pics) { await picture(s, p, k, w, h, key); return; }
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
      show(p, canvas);
    } catch (e) {
      canvas.width = canvas.height = 0;
      // Cancelled (let go, or drawn again for a new size): nothing to say. Anything else: this page couldn't be drawn.
      if (p.drawn === key) p.drawn = "";
      if (!(e && /** @type {any} */ (e).name === "RenderingCancelledException")) sorry(s, p);
    }
  }

  /**
   * Page k as the server's picture of it, at the side its room needs on this screen (rounded up to one of SIDES), sized
   * as a drawn page is. The picture shown before stays until the new one is whole.
   * @param {Shown} s @param {Page} p @param {number} k @param {number} w @param {number} h @param {string} key
   */
  async function picture(s, p, k, w, h, key) {
    const want = Math.max(w, h) * (W.devicePixelRatio || 1);
    const at = new URL(s.pics);
    at.searchParams.set("n", String(k + 1));
    at.searchParams.set("side", String(SIDES.find((x) => x >= want) || SIDE));
    if (p.ask) p.ask.abort();
    const ask = new AbortController();
    p.ask = ask;
    const img = /** @type {HTMLImageElement} */ (el("img", "bv-page"));
    try {
      const r = await fetch(at.href, { signal: ask.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const blob = await r.blob();
      if (b !== s || p.drawn !== key) return;
      img.src = URL.createObjectURL(blob);
      await img.decode();
      if (p.ask === ask) p.ask = null;
      if (b !== s || p.drawn !== key) { URL.revokeObjectURL(img.src); return; }
      const nw = img.naturalWidth, nh = img.naturalHeight, wide = w / nw <= h / nh;   // as wide as the room, or as tall
      img.style.width = `${wide ? w : Math.floor((h * nw) / nh)}px`;
      img.style.height = `${wide ? Math.floor((w * nh) / nw) : h}px`;
      img.alt = `Page ${k + 1}`;
      img.draggable = false;
      show(p, img);
    } catch (e) {
      if (img.src) URL.revokeObjectURL(img.src);
      if (p.ask === ask) p.ask = null;
      // Stopped (let go, or asked again for a new size): nothing to say. Anything else: this page couldn't be drawn.
      if (p.drawn === key) p.drawn = "";
      if (!ask.signal.aborted) sorry(s, p);
    }
  }

  /** A page's new drawing in place of the one before. @param {Page} p @param {HTMLCanvasElement | HTMLImageElement} view */
  function show(p, view) {
    drop(p.view);
    p.view = view;
    p.slide.appendChild(view);
    if (p.note) { p.note.remove(); p.note = null; }
  }

  /** A page's drawing given back: a canvas's pixels, a picture's blob. @param {HTMLCanvasElement | HTMLImageElement | null} view */
  function drop(view) {
    if (!view) return;
    if (view instanceof HTMLCanvasElement) view.width = view.height = 0;
    else URL.revokeObjectURL(view.src);
    view.remove();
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
   * A page out of reach let go: its drawing stopped (or its picture's ask), its pixels given back, and what pdf.js keeps
   * for it (its pictures read, its drawing's steps) let go once nothing draws it (cleanup() waits for a drawing still
   * stopping).
   * @param {Page} p
   */
  function letGo(p) {
    p.drawn = "";
    if (p.job) { p.job.cancel(); p.job = null; }
    if (p.ask) { p.ask.abort(); p.ask = null; }
    drop(p.view);
    p.view = null;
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
