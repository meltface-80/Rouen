// @ts-check
/*
 * album-discs.js — a box set's Discs and each disc's own page (2.1.2, dev/design/box-sets.md; the owner, 2026-12-17:
 * "The box set is the main album. It'll list on the tabs Disc and it'll act like versions"). Native mode only: the box
 * is known by /api/album's `box` (lib/roon-direct/album-page.js), two or more discs, one at least named.
 *
 * The Discs section is made here, in the album page's side column after the credits: on a phone it is the DISCS tab
 * after Tracks (album-phone.js shows the tab once this says there are discs: #album-modal[data-discs="some"]); from
 * 720px up, a section of the side column, before Versions. A row a disc: its cover (its folder's, else the box's from
 * Roon), its title ("Disc 3" for one Roon names none), "Disc 1 · 10 tracks · 41 min" (the length once the box's track
 * lengths have come). A tap opens the disc's page.
 *
 * A disc's page is the box's album (its title and artist: Credits, About, Versions, the heart, Listen later and Radio
 * are the box's) with `disc`: its number, its title, its place among the box's discs, its tracks' places in the box's
 * list (`at`), the box as it was opened and the list it was opened from. Its page is the box's /api/album answer, its
 * tracks the disc's (answer); its title the disc's, "Disc 1 of Box of Fire" under the artist (#modal-subtitle's
 * data-disc), its cover its folder's (§5.3). Back goes to the box; from another disc's page, to the box too.
 *
 *   RouenAlbumDiscs.answer(album, j)   /api/album answered (app.js): the Discs drawn, and a disc's page given its tracks
 *   RouenAlbumDiscs.open(n)            a Discs row's tap: disc n's page
 *   RouenAlbumDiscs.index(album, i)    a disc's page's row i: its track's place in the box's list (plays, playlists)
 *   RouenAlbumDiscs.rows(album)        a disc's page's tracks as album-play.js sends them, or null before they are known
 *   RouenAlbumDiscs.files(album)       the part of the album's files Extra shows (box=1, disc=N), or {} for all of them
 *   RouenAlbumDiscs.times(album, t)    a disc's page's lengths, matched in the box's whole list (album-view.js), or null
 *   RouenAlbumDiscs.count(album, n)    the box's track count on a disc's page (Credits, app.js), else n
 */
(function albumDiscs() {
  "use strict";
  const W = /** @type {any} */ (window);
  const modal = document.getElementById("album-modal");
  const aside = document.getElementById("modal-aside");
  const title = document.getElementById("modal-title");
  const sub = document.getElementById("modal-subtitle");
  const img = /** @type {HTMLImageElement | null} */ (document.getElementById("modal-img"));
  if (!modal || !aside || !title || !sub || !img) return;

  const here = document.currentScript && /** @type {HTMLScriptElement} */ (document.currentScript).src;
  document.body.appendChild(Object.assign(document.createElement("link"), { rel: "stylesheet", href: here ? new URL("album-discs.css", here).href : "/album-discs.css" }));

  /** @param {string} tag @param {string} [cls] @param {string} [text] */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /**
   * @typedef {{ n: number, title: string | null, idx: number, at: number[] }} Disc
   *   n: Roon's number for it; idx: its place among the box's discs (a track's `disc`); at: its tracks' places in the box's list
   */

  const sec = el("div", "more-section discs-section hidden");
  sec.id = "album-discs";
  sec.appendChild(el("h3", "section-label", "Discs"));
  const list = el("div", "discs-list");
  sec.appendChild(list);
  /** Placed after the credits (made by album-credits.js when first needed), else at the column's head; Versions follow it. */
  function place() {
    const credits = document.getElementById("album-credits");
    if (credits && credits.parentNode === aside) { if (credits.nextSibling !== sec) credits.after(sec); }
    else if (sec.parentNode !== aside) aside.insertBefore(sec, aside.firstChild);
  }
  place();

  const open = () => !modal.classList.contains("hidden") && !modal.classList.contains("np-mode");
  /** A disc's name: its own, or "Disc 3". @param {{ n: number, title: string | null }} d */
  const nameOf = (d) => d.title || "Disc " + d.n;
  /** The box an album is, or the one its disc's page is of. @param {any} a */
  const boxOf = (a) => (a && a.disc ? a.disc.box : a);
  /** The query naming the album's files, as Extra's. @param {any} a @param {Record<string, string>} part */
  const filesQ = (a, part) => new URLSearchParams(Object.assign({ title: String(a.title || ""), artist: String(a.subtitle || "").trim() }, part));

  /** Each box's track titles, in its order, for the lengths on its rows (a disc's page's box the same object). @type {WeakMap<object, string[]>} */
  const titlesOf = new WeakMap();
  let seq = 0;
  /** No Discs (none, or not yet). @param {string} state */
  function none(state) {
    seq++;
    list.textContent = "";
    sec.classList.add("hidden");
    modal.dataset.discs = state;
  }

  /** "Disc 1 · 10 tracks · 41 min", the length once known. @param {Disc} d @param {number | null} secs */
  function lineOf(d, secs) {
    const count = `${d.at.length} track${d.at.length === 1 ? "" : "s"}`;
    return ["Disc " + d.n, count, secs ? Math.round(secs / 60) + " min" : null].filter(Boolean).join(" · ");
  }

  /** The rows, the disc whose page is open marked. @param {any} album @param {Disc[]} discs */
  function draw(album, discs) {
    const mine = ++seq;
    list.textContent = "";
    const on = album.disc ? album.disc.n : 0, box = boxOf(album);
    const roon = box.image_key ? `/api/image/${encodeURIComponent(box.image_key)}?size=160` : "";
    /** @type {Map<number, HTMLElement>} */
    const lines = new Map();
    /** @type {Map<number, HTMLImageElement>} */
    const covers = new Map();
    for (const d of discs) {
      const here = d.n === on;
      const row = el(here ? "div" : "button", "disc-row" + (here ? " is-current" : ""));
      if (row instanceof HTMLButtonElement) { row.type = "button"; row.addEventListener("click", () => { openDisc(d.n); }); }
      const pic = /** @type {HTMLImageElement} */ (el("img", "disc-cover"));
      pic.alt = "";
      pic.loading = "lazy";
      pic.decoding = "async";
      if (roon) pic.src = roon;
      covers.set(d.n, pic);
      const words = el("div", "disc-words");
      words.appendChild(el("div", "disc-name", nameOf(d)));
      const line = el("div", "disc-line", lineOf(d, null));
      lines.set(d.n, line);
      words.appendChild(line);
      row.append(pic, words);
      if (here) row.appendChild(el("span", "disc-mark", "This disc"));
      list.appendChild(row);
    }
    place();
    sec.classList.remove("hidden");
    modal.dataset.discs = "some";
    // Each disc's cover from its folder, one ask for them all (box-sets.md §5.3); none, the box's from Roon stays.
    fetch("/api/album/files?" + filesQ(box, { box: "1" }), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (mine !== seq || !j || !j.discs) return;
        // Each swapped in once it has loaded: one that can't be shown (a .heic, a damaged file) leaves Roon's.
        for (const [n, pic] of covers) {
          const id = j.discs[String(n)];
          if (typeof id !== "string" || !id) continue;
          const url = "/api/album/file/thumb?" + filesQ(box, { disc: String(n), id }), pre = new Image();
          pre.onload = () => { if (mine === seq) pic.src = url; };
          pre.src = url;
        }
      })
      .catch(() => { /* a cover is extra: the box's from Roon stays */ });
    // The lengths, once the box's tracks' have come (album-view.js asks for them as for any album).
    const T = W.RouenTrackTimes, titles = titlesOf.get(box);
    if (T && titles) T.want(box.title, box.subtitle || "", (/** @type {any[]} */ tracks) => {
      if (mine !== seq) return;
      const secs = T.match(titles, tracks);
      for (const d of discs) {
        const all = d.at.map((i) => secs[i]);
        const line = lines.get(d.n);
        if (line && all.every((s) => s > 0)) line.textContent = lineOf(d, all.reduce((x, y) => x + y, 0));
      }
    }, () => mine === seq);
  }

  /**
   * /api/album answered: a box set's discs drawn; on a disc's page, its tracks are the disc's. Anything else: no Discs.
   * @param {any} album @param {any} j  the answer, whose tracks a disc's page narrows to its own
   */
  function answer(album, j) {
    const box = Array.isArray(j.box) && j.box.length > 1 ? j.box : null;
    const tracks = Array.isArray(j.tracks) ? j.tracks : [];
    const was = !!album.box;
    if (!box) { album.box = null; none("none"); }
    else {
      /** @type {Disc[]} */
      const discs = box.map((/** @type {any} */ d, /** @type {number} */ i) => ({ n: Number(d.n), title: d.title ? String(d.title) : null, idx: i + 1, at: /** @type {number[]} */ ([]) }));
      tracks.forEach((/** @type {any} */ t, /** @type {number} */ i) => { const d = discs[Number(t.disc) - 1]; if (d) d.at.push(i); });
      album.box = discs;
      titlesOf.set(boxOf(album), tracks.map((/** @type {any} */ t) => String(t.title || "")));
      draw(album, discs);
    }
    if (album.disc) {
      const d = box ? (album.box || []).find((/** @type {Disc} */ x) => x.n === album.disc.n) : null;
      // No discs in this answer (the official way, native mode off for now): the places it was opened with, if still there.
      const at = d ? d.at : (Array.isArray(album.disc.at) ? album.disc.at : []).filter((i) => i < tracks.length);
      album.disc.at = at;
      if (!box) titlesOf.set(boxOf(album), tracks.map((/** @type {any} */ t) => String(t.title || "")));
      // The box's whole list and the disc's places in it, for what names the box's tracks by place (album-actions.js hearts).
      j.whole = { titles: titlesOf.get(boxOf(album)) || [], at: at.slice() };
      j.tracks = at.map((i) => ({ title: tracks[i].title, subtitle: tracks[i].subtitle }));
      j.discs = null;
    } else if (!!album.box !== was && W.RouenAlbumExtra) {
      W.RouenAlbumExtra.load();   // Extra is the box's own files now it is known to be a box (§5.2)
    }
  }

  /** Disc n's page, over the page open now. @param {number} n */
  function openDisc(n) {
    const a = W.__currentAlbum;
    if (!a || !a.box || !W.__openAlbum) return;
    const d = a.box.find((/** @type {Disc} */ x) => x.n === n);
    if (!d) return;
    const box = Object.assign({}, boxOf(a));
    delete box.disc;
    // The list the box was opened from (its source, zone and filter: app.js's opened()), kept to open it again in.
    const from = a.disc ? a.disc.opts : W.__openAlbum.opened ? W.__openAlbum.opened() : { filter: null };
    const opts = { source: from.source === "now-playing" ? "random" : from.source, zoneId: from.zoneId || null, filter: from.filter || null };
    // Back: to the box, from its page or from another disc's.
    const back = a.disc ? { album: box, opts: Object.assign({}, opts) } : true;
    W.__openAlbum({ offset: box.offset, title: box.title, subtitle: box.subtitle || "", image_key: box.image_key || null,
      disc: { n: d.n, title: d.title, idx: d.idx, at: d.at.slice(), of: String(box.title || ""), box, opts } }, Object.assign({}, opts, { back }));
  }

  /**
   * A disc's page's lengths, matched against the box's whole list (a title on two discs is each disc's own), or null.
   * @param {any} album @param {Array<{ title: string, seconds: number }>} tracks @returns {number[] | null}
   */
  function times(album, tracks) {
    const all = album && album.disc ? titlesOf.get(boxOf(album)) : null;
    if (!all || !Array.isArray(album.disc.at) || !W.RouenTrackTimes) return null;
    const secs = W.RouenTrackTimes.match(all, tracks);
    return album.disc.at.map((/** @type {number} */ i) => secs[i] || 0);
  }
  /** The box's track count on a disc's page (Credits are the box's), else n. @param {any} album @param {number} n */
  const count = (album, n) => (album && album.disc && titlesOf.get(boxOf(album)) ? /** @type {string[]} */ (titlesOf.get(boxOf(album))).length : n);

  /** A disc's page's row i: its track's place in the box's list. @param {any} album @param {number} i */
  const index = (album, i) => (album && album.disc && Array.isArray(album.disc.at) ? album.disc.at[i] : i);

  /** A disc's page's tracks, in order, as album-play.js sends picks; null before they are known. @param {any} album */
  function rows(album) {
    if (!album || !album.disc || !Array.isArray(album.disc.at) || !album.disc.at.length) return null;
    const shown = [...document.querySelectorAll("#modal-tracks li.t-row .t-title")];
    if (shown.length !== album.disc.at.length) return null;
    return shown.map((t, i) => ({ index: i, title: t.textContent || "" }));
  }

  /** The part of the album's files Extra shows: a disc's, a box's own, or all of them. @param {any} album @returns {Record<string, string>} */
  const files = (album) => (album && album.disc ? { disc: String(album.disc.n) } : album && album.box ? { box: "1" } : {});

  // ── A disc's page: its title, the line under the artist, its cover ────────────────────────────────────────────────
  /** Each disc page's cover from its folder, once asked: its address, or "" for none. @type {WeakMap<object, string>} */
  const coverOf = new WeakMap();
  /** @param {any} a @param {string} url */
  function showCover(a, url) {
    if (!url) return;
    const pre = new Image();
    pre.onload = () => { if (W.__currentAlbum === a && open()) { W.RouenAlbumCover.show(img, url); img.style.display = ""; } };
    pre.src = url;
  }
  function paint() {
    const a = W.__currentAlbum, d = a && a.disc && open() ? a.disc : null;
    if (!d) { delete sub.dataset.disc; return; }
    const name = nameOf(d);
    // The page drawn again (app.js's openAlbum, Now playing and back: the box's title, then Roon's cover): the disc's put back.
    const again = title.textContent !== name;
    if (again) title.textContent = name;
    sub.dataset.disc = `Disc ${d.n} of ${d.of}`;
    if (coverOf.has(a)) { if (again) showCover(a, /** @type {string} */ (coverOf.get(a))); return; }
    coverOf.set(a, "");
    // Its folder's cover (§5.3), shown once it has loaded; none, or one that fails, the box's from Roon stays.
    fetch("/api/album/files?" + filesQ(a, { disc: String(d.n) }), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const id = j && typeof j.cover === "string" ? j.cover : "";
        const it = id && Array.isArray(j.items) ? j.items.find((/** @type {any} */ x) => x && x.id === id) : null;
        if (!it) return;
        coverOf.set(a, (it.show === "jpeg" ? "/api/album/file/view?" : "/api/album/file?") + filesQ(a, { disc: String(d.n), id }));
        if (W.__currentAlbum === a) showCover(a, /** @type {string} */ (coverOf.get(a)));
      })
      .catch(() => { coverOf.delete(a); /* the box's cover from Roon stays; asked again when the page is drawn again */ });
  }
  new MutationObserver(paint).observe(title, { childList: true, characterData: true, subtree: true });
  new MutationObserver(() => {
    if (modal.classList.contains("hidden")) none("");
    paint();
  }).observe(modal, { attributes: true, attributeFilter: ["class"] });
  // A new album opened: no Discs until its answer says it is a box.
  new MutationObserver(() => { const a = W.__currentAlbum; if (open() && a && !a.box && !a.disc) none(""); }).observe(title, { childList: true });
  // The credits' section made later: the Discs kept after it.
  new MutationObserver(() => { if (document.getElementById("album-credits") && !sec.classList.contains("hidden")) place(); }).observe(aside, { childList: true });

  W.RouenAlbumDiscs = { answer, open: openDisc, index, rows, files, times, count };
})();
