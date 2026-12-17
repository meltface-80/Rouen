// @ts-check
/*
 * album-versions.js — an album's other versions on its page (v2.0.3-t16, dev/design/album-versions.md): the library's
 * copies grouped as the album, its other releases in the library and the streaming services' releases, from
 * /api/album/versions (your server, through native mode). A row a version: its name, its format, track count and where
 * it is; the one open marked "This version" (2.0.3-t21: a duplicate unmarked, the owner). A tap on another opens its own
 * album page (album-version-page.js, 2.1.2-t11: the sheet before it never opened "the proper album view screens", the
 * owner); on a version's page, the album's own row opens the album again. Its look is album-versions.css.
 *
 * The section is made here, in the album page's side column after the credits. On a phone it is the VERSIONS tab
 * (album-phone.js shows the tab once this says there are versions: #album-modal[data-versions="some"]); from 720px up,
 * a section of the side column. None, or native mode off: no section and no tab. Asked when an album opens, and again
 * after 5 seconds while the server says it is still loading them (three times at most); an answer for an album no
 * longer open is dropped.
 *
 *   RouenAlbumVersions.load()   read the open album's versions again (tests)
 */
(function albumVersions() {
  "use strict";
  const W = /** @type {any} */ (window);
  const AGAIN_MS = 5000, AGAIN_MAX = 3;
  const modal = document.getElementById("album-modal");
  const aside = document.getElementById("modal-aside");
  const title = document.getElementById("modal-title");
  if (!modal || !aside || !title) return;

  const here = document.currentScript && /** @type {HTMLScriptElement} */ (document.currentScript).src;
  document.body.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: here ? new URL("album-versions.css", here).href : "/album-versions.css" }));

  /** @param {string} tag @param {string} [cls] @param {string} [text] */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  const sleep = (/** @type {number} */ ms) => new Promise((r) => { setTimeout(r, ms); });

  const sec = el("div", "more-section versions-section hidden");
  sec.id = "album-versions";
  sec.appendChild(el("h3", "section-label", "Versions"));
  const list = el("div", "versions-list");
  sec.appendChild(list);
  /** Placed after a box set's Discs (album-discs.js), else after the credits (made by album-credits.js when first needed), else at the column's head. */
  function place() {
    const discs = document.getElementById("album-discs");
    const credits = discs && discs.parentNode === aside ? discs : document.getElementById("album-credits");
    if (credits && credits.parentNode === aside) { if (credits.nextSibling !== sec) credits.after(sec); }
    else if (sec.parentNode !== aside) aside.insertBefore(sec, aside.firstChild);
  }
  place();

  /** The album open: its title and artist, as the page asks every album read, and the version open, if one is. */
  function albumNow() {
    const a = W.__currentAlbum;
    return a && a.title ? { title: String(a.title), artist: String(a.subtitle || "").trim(), version: a.version ? String(a.version.id) : "" } : null;
  }
  const open = () => !modal.classList.contains("hidden") && !modal.classList.contains("np-mode");

  let seq = 0, shownFor = "";
  /** @type {{ title: string, artist: string, version: string } | null} */
  let album = null;

  /** No versions to show (none, or not yet). @param {string} state */
  function none(state) {
    list.textContent = "";
    sec.classList.add("hidden");
    modal.dataset.versions = state;
  }

  /** Its format, track count and where it is. @param {any} v */
  const lineOf = (v) => [v.format, typeof v.tracks === "number" ? `${v.tracks} track${v.tracks === 1 ? "" : "s"}` : null, v.where].filter(Boolean).join(" · ");

  /** The rows. @param {any[]} versions */
  function render(versions) {
    list.textContent = "";
    if (!versions.length) { none("none"); return; }
    const P = W.RouenVersionPage, on = album ? album.version : "";
    for (const v of versions) {
      // This version: the one whose page is open, else the album's own (the server's current).
      const here = on ? v.id === on : !!v.current;
      const row = el(here ? "div" : "button", "version-row" + (here ? " is-current" : ""));
      if (row instanceof HTMLButtonElement) {
        row.type = "button";
        row.addEventListener("click", () => { if (P) { if (v.current) P.openMain(); else P.open(v); } });
      }
      const words = el("div", "version-words");
      words.appendChild(el("div", "version-name", v.name));
      const line = lineOf(v);
      if (line) words.appendChild(el("div", "version-line", line));
      row.appendChild(words);
      if (here) row.appendChild(el("span", "version-mark", "This version"));
      list.appendChild(row);
    }
    place();
    sec.classList.remove("hidden");
    modal.dataset.versions = "some";
  }

  /** Read the open album's versions; again while the server is still loading them. */
  async function load() {
    if (!open()) return;
    const a = albumNow();
    const key = a ? JSON.stringify([a.title, a.artist, a.version]) : "";
    if (key === shownFor) return;
    shownFor = key;
    album = a;
    const mine = ++seq;
    none("");
    if (!a) return;
    const q = new URLSearchParams({ title: a.title, artist: a.artist });
    for (let tries = 0; ; tries++) {
      /** @type {any} */
      let j = null;
      try { const r = await fetch("/api/album/versions?" + q, { cache: "no-store" }); j = r.ok ? await r.json() : null; }
      catch (e) { j = null; }   // the versions are extra: the page stands without them, and the album opened again asks again
      if (mine !== seq) return;
      if (!j) { none("none"); return; }
      if (j.status === "ok") render(Array.isArray(j.versions) ? j.versions : []);
      else if (j.status !== "pending") { none("none"); return; }
      if ((j.status === "ok" && j.complete !== false) || tries >= AGAIN_MAX) { if (j.status !== "ok") none("none"); return; }
      await sleep(AGAIN_MS);
      if (mine !== seq) return;
    }
  }

  // An album opened (its title drawn), Now playing over it and back, the page closed: read again when it is shown.
  // Closed: its read stops (seq), and nothing is left saying it has versions (the review); Now playing over it keeps them.
  const changed = () => {
    if (!open()) { if (modal.classList.contains("hidden")) { shownFor = ""; seq++; none(""); } return; }
    void load();
  };
  new MutationObserver(changed).observe(title, { childList: true, characterData: true, subtree: true });
  new MutationObserver(changed).observe(modal, { attributes: true, attributeFilter: ["class"] });
  // The credits' section made later: the versions kept after it.
  new MutationObserver(() => { if (document.getElementById("album-credits") && !sec.classList.contains("hidden")) place(); }).observe(aside, { childList: true });
  W.RouenAlbumVersions = { load: () => { shownFor = ""; return load(); } };
})();
