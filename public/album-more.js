// @ts-check
/*
 * album-more.js — below an album's review (v1.9.3; moved out of app.js in 2.1.2, behaviour unchanged): the library's
 * other albums by this album's artist and the albums they appear on (/api/album/more — the snapshot, no Core calls),
 * then Last.fm's similar artists and similar albums. Three of each; More shows the rest. A section stays hidden until
 * it has something to show, and an answer for an album that is no longer open is dropped.
 *
 * What a tile does is visible before it is tapped: one in the library looks like every other album or artist here and
 * opens in Rouen; one only Last.fm knows carries "Last.fm ↗" and opens its Last.fm page.
 *
 * Loaded after album-view.js, whose markup holds the four sections, and before app.js, which calls:
 *   RouenAlbumMore.reset()                as each album opens (and the album's credits with it)
 *   RouenAlbumMore.fetch(album, hooks)    for an album (not Now playing); hooks are app.js's own:
 *     tile(a, onClick, opts)  the album tile      open(a, opts)    the album view
 *     art(el, key, size)      a library cover     size()           a tile's image size
 *     external(el, url)       a cover off the web artist(name)     the artist page
 *     mine()                  this album still open
 */
(function albumMore() {
  "use strict";
  const SHOWN = 3;
  const IDS = ["album-more-by", "album-more-appears", "album-lastfm-artists", "album-lastfm-albums"];

  /**
   * @typedef {{
   *   tile: (a: any, onClick: () => void, opts: { selectable: boolean }) => HTMLElement,
   *   open: (a: any, opts: { filter: null }) => void,
   *   art: (el: HTMLElement, key: string, size: number) => void,
   *   size: () => number,
   *   external: (el: Element | null, url: string) => void,
   *   artist: (name: string) => void,
   *   mine: () => boolean
   * }} Hooks
   */

  // The album view's requests below the review, abandoned when it shows another album: the server stops asking
  // Last.fm for an answer nobody will read.
  /** @type {AbortController | null} */
  let abort = null;

  function reset() {
    if (abort) { try { abort.abort(); } catch (e) { /* already done */ } abort = null; }
    window.RouenAlbumCredits.reset();   // and its credits (public/album-credits.js)
    for (const id of IDS) {
      const sec = document.getElementById(id);
      if (!sec) continue;
      sec.classList.add("hidden");
      const grid = sec.querySelector(".more-grid");
      if (grid) grid.textContent = "";
      const note = sec.querySelector(".more-note");
      if (note) note.remove();
      const toggle = sec.querySelector(".more-toggle");
      if (toggle) { toggle.classList.add("hidden"); toggle.setAttribute("aria-expanded", "false"); toggle.textContent = "More"; }
      const site = sec.querySelector(".more-site");
      if (site) { site.classList.add("hidden"); site.removeAttribute("href"); }
    }
  }

  /**
   * Fill one section: the first three shown, the rest behind More.
   * @param {string} id @param {any} items @param {(it: any) => HTMLElement} build @param {string} [title]
   */
  function fill(id, items, build, title) {
    const sec = document.getElementById(id);
    if (!sec) return;
    const grid = /** @type {HTMLElement} */ (sec.querySelector(".more-grid"));
    const toggle = /** @type {HTMLElement} */ (sec.querySelector(".more-toggle"));
    if (title) { const t = sec.querySelector(".more-title"); if (t) t.textContent = title; }
    grid.textContent = "";
    if (!Array.isArray(items) || !items.length) { sec.classList.add("hidden"); return; }
    items.forEach((it, i) => {
      const el = build(it);
      if (i >= SHOWN) el.classList.add("more-extra", "hidden");
      grid.appendChild(el);
    });
    toggle.classList.toggle("hidden", items.length <= SHOWN);
    toggle.setAttribute("aria-expanded", "false");
    toggle.textContent = "More";
    sec.classList.remove("hidden");
  }

  /**
   * A Last.fm section that cannot answer because of the key says so — the one failure the user can fix. Anything else
   * (Last.fm slow, an artist it does not know) leaves the section out.
   * @param {string} id @param {string} text
   */
  function note(id, text) {
    const sec = document.getElementById(id);
    if (!sec) return;
    const p = document.createElement("p");
    p.className = "more-note";
    p.textContent = text;
    /** @type {HTMLElement} */ (sec.querySelector(".more-grid")).after(p);
    sec.classList.remove("hidden");
  }

  for (const id of IDS) {
    const sec = document.getElementById(id);
    const toggle = sec && sec.querySelector(".more-toggle");
    if (!sec || !toggle) continue;
    toggle.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      for (const el of sec.querySelectorAll(".more-extra")) el.classList.toggle("hidden", !open);
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.textContent = open ? "Less" : "More";
    });
  }

  /** @param {string} url */
  function openLastfm(url) {
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  }
  function lastfmTag() {
    const tag = document.createElement("div");
    tag.className = "more-ext";
    tag.textContent = "Last.fm \u2197";
    return tag;
  }

  /** @param {Hooks} h */
  function builders(h) {
    // An album in the library: the album view, in the whole library (v1.9.2).
    /** @param {any} a */
    const albumTile = (a) => h.tile(a, () => h.open(a, { filter: null }), { selectable: false });
    // A Last.fm album: the library's own when Roon has it, else its Last.fm page.
    /** @param {any} al */
    const lastfmAlbum = (al) => {
      if (al.album) return albumTile(al.album);
      const tile = h.tile({ title: al.title, subtitle: al.artist }, () => openLastfm(al.url), { selectable: false });
      tile.classList.add("is-external");
      if (al.image) h.external(tile.querySelector(".album-art-wrap"), al.image);
      (tile.querySelector(".album-meta") || tile).appendChild(lastfmTag());
      return tile;
    };
    // A similar artist: their page in Rouen when the library has them (with one of their covers to stand for them),
    // else their Last.fm page.
    /** @param {any} a */
    const lastfmArtist = (a) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "more-artist" + (a.in_library ? "" : " is-external");
      btn.setAttribute("aria-label", a.in_library ? a.name : a.name + " on Last.fm");
      const pic = document.createElement("div");
      pic.className = "more-artist-pic";
      const initial = document.createElement("span");
      initial.className = "more-artist-initial";
      initial.textContent = (String(a.name || "").trim().charAt(0) || "?").toUpperCase();
      pic.appendChild(initial);
      if (a.image_key) h.art(pic, a.image_key, h.size());
      else if (a.image) h.external(pic, a.image);
      const name = document.createElement("div");
      name.className = "more-artist-name";
      name.textContent = a.name;
      btn.append(pic, name);
      if (!a.in_library) btn.appendChild(lastfmTag());
      btn.addEventListener("click", () => {
        if (a.in_library) h.artist(a.name);
        else openLastfm(a.url);
      });
      return btn;
    };
    return { albumTile, lastfmAlbum, lastfmArtist };
  }

  /** @param {any} album @param {Hooks} h */
  async function fetchMore(album, h) {
    const artist = String(album.subtitle || "").trim();
    if (!artist) return;
    const b = builders(h);
    /** @param {Response} r */
    const json = (r) => (r.ok ? r.json() : null);
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    abort = ctl;
    const opt = ctl ? { signal: ctl.signal } : {};
    const library = fetch("/api/album/more?" + new URLSearchParams({ title: album.title || "", artist }), opt)
      .then(json).then((j) => {
        if (!j || !h.mine()) return;
        fill("album-more-by", j.by, b.albumTile, "More by " + j.artist);
        fill("album-more-appears", j.appears, b.albumTile, j.artist + " appears on");
      });
    const q = new URLSearchParams({ artist });
    const lastfm = fetch("/api/lastfm/similar-artists?" + q, opt).then(json).then((j) => {
      // No key: Last.fm is simply not here, and the albums are not asked for.
      if (!j || !j.enabled || !h.mine()) return;
      if (j.error) { if (/key/i.test(j.error)) note("album-lastfm-artists", j.error + " — Settings → Setup → API Keys."); return; }
      fill("album-lastfm-artists", j.artists, b.lastfmArtist);
      const site = /** @type {HTMLAnchorElement | null} */ (document.querySelector("#album-lastfm-artists .more-site"));
      if (site && j.url && j.artists && j.artists.length) { site.href = j.url; site.classList.remove("hidden"); }
      return fetch("/api/lastfm/similar-albums?" + q, opt).then(json).then((k) => {
        if (!k || !k.enabled || k.error || !h.mine()) return;
        fill("album-lastfm-albums", k.albums, b.lastfmAlbum);
      });
    });
    await Promise.allSettled([library, lastfm]);
  }

  window.RouenAlbumMore = { reset, fetch: fetchMore };
})();
