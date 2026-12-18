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
 * The box's own list is split by disc, as Roon's is (§3, the owner's option 2, 2026-12-17): a line before each disc's
 * tracks, which number from 1 again (album-discs.css), with the disc's cover (a tap: its page, on its Extra; Back, the
 * box's list where it was), its name, "Disc 1 · 8 tracks · 35 min" and a play button sending its tracks. Drawn over the
 * kept rows at once (track-cache.js keeps a box's discs), else once the answer says it is a box; only when the discs'
 * tracks lie in disc order, else the list stays one.
 *
 *   RouenAlbumDiscs.answer(album, j)   /api/album answered (app.js): the Discs drawn, and a disc's page given its tracks
 *   RouenAlbumDiscs.open(n)            a Discs row's tap: disc n's page
 *   RouenAlbumDiscs.index(album, i)    a disc's page's row i: its track's place in the box's list (plays, playlists)
 *   RouenAlbumDiscs.rows(album)        a disc's page's tracks as album-play.js sends them, or null before they are known
 *   RouenAlbumDiscs.files(album)       the part of the album's files Extra shows (box=1, disc=N), or {} for all of them
 *   RouenAlbumDiscs.times(album, t)    a disc's page's lengths, matched in the box's whole list (album-view.js), or null
 *   RouenAlbumDiscs.count(album, n)    the box's track count on a disc's page (Credits, app.js), else n
 *   RouenAlbumDiscs.review(album)      a disc's page's own title, for its own review (§4.1, app.js's extras), else ""
 *   RouenAlbumDiscs.kept(album, rows, box)  a box's kept rows and discs (album-tracks.js), its lines drawn before its answer
 */
(function albumDiscs() {
  "use strict";
  const W = /** @type {any} */ (window);
  const modal = document.getElementById("album-modal");
  const aside = document.getElementById("modal-aside");
  const title = document.getElementById("modal-title");
  const sub = document.getElementById("modal-subtitle");
  const img = /** @type {HTMLImageElement | null} */ (document.getElementById("modal-img"));
  const trackList = document.getElementById("modal-tracks");
  if (!modal || !aside || !title || !sub || !img || !trackList) return;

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
  /** A box's discs as its kept rows had them, before its answer (track-cache.js). @type {WeakMap<object, Disc[]>} */
  const keptOf = new WeakMap();
  /** A disc's page opened from its line: "extra" until its Extra is shown. Not on the page's album, which app.js keeps for
   *  a reload (rra-modal): reloaded, it opens as any disc's page. @type {WeakMap<object, string>} */
  const wayIn = new WeakMap();
  /** Each box's discs' lengths in seconds, once its tracks' have come: disc number → seconds. @type {WeakMap<object, Map<number, number>>} */
  const totalsOf = new WeakMap();
  /** Each box's discs' covers from their folders (§5.3), one ask a box: disc number → its file's id. @type {WeakMap<object, Promise<any>>} */
  const coverAsk = new WeakMap();
  /** @param {any} box @returns {Promise<Record<string, string> | null>} */
  function coversOf(box) {
    let p = coverAsk.get(box);
    if (!p) {
      p = fetch("/api/album/files?" + filesQ(box, { box: "1" }), { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
        .then((j) => (j && j.discs && typeof j.discs === "object" ? j.discs : null))
        .catch(() => { coverAsk.delete(box); return null; });   // a cover is extra: Roon's box cover stays; asked again next time
      coverAsk.set(box, p);
    }
    return p;
  }
  /** Disc n's cover's thumbnail, or "" for none. @param {any} box @param {Record<string, string> | null} ids @param {number} n */
  function thumbOf(box, ids, n) {
    const id = ids ? ids[String(n)] : null;
    return typeof id === "string" && id ? "/api/album/file/thumb?" + filesQ(box, { disc: String(n), id }) : "";
  }
  let seq = 0;
  /** No Discs (none, or not yet). @param {string} state */
  function none(state) {
    seq++;
    list.textContent = "";
    sec.classList.add("hidden");
    modal.dataset.discs = state;
  }

  /** "Disc 1 · 10 tracks · 41 min", the length once known, in whole minutes as Roon gives it (35:48 is 35 min). @param {Disc} d @param {number | null | undefined} secs */
  function lineOf(d, secs) {
    const count = `${d.at.length} track${d.at.length === 1 ? "" : "s"}`;
    return ["Disc " + d.n, count, secs ? Math.floor(secs / 60) + " min" : null].filter(Boolean).join(" · ");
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
    void coversOf(box).then((ids) => {
      if (mine !== seq) return;
      // Each swapped in once it has loaded: one that can't be shown (a .heic, a damaged file) leaves Roon's.
      for (const [n, pic] of covers) {
        const url = thumbOf(box, ids, n);
        if (!url) continue;
        const pre = new Image();
        pre.onload = () => { if (mine === seq) pic.src = url; };
        pre.src = url;
      }
    });
    // The lengths, once the box's tracks' have come (album-view.js asks for them as for any album); its list's lines too.
    const T = W.RouenTrackTimes, titles = titlesOf.get(box);
    if (T && titles) T.want(box.title, box.subtitle || "", (/** @type {any[]} */ tracks) => {
      if (mine !== seq) return;
      const secs = T.match(titles, tracks), totals = new Map();
      for (const d of discs) {
        const all = d.at.map((i) => secs[i]);
        if (all.length && all.every((s) => s > 0)) totals.set(d.n, all.reduce((x, y) => x + y, 0));
        const line = lines.get(d.n);
        if (line && totals.has(d.n)) line.textContent = lineOf(d, totals.get(d.n));
      }
      totalsOf.set(box, totals);
      relabel();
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
    keptOf.delete(album);   // the answer's discs, or none, over the kept ones: a list it says is no box's has no lines
    if (!box) { album.box = null; none("none"); }
    else {
      /** @type {Disc[]} */
      const discs = box.map((/** @type {any} */ d, /** @type {number} */ i) => ({ n: Number(d.n), title: d.title ? String(d.title) : null, idx: i + 1, at: /** @type {number[]} */ ([]) }));
      tracks.forEach((/** @type {any} */ t, /** @type {number} */ i) => { const d = discs[Number(t.disc) - 1]; if (d) d.at.push(i); });
      album.box = discs;
      titlesOf.set(boxOf(album), tracks.map((/** @type {any} */ t) => String(t.title || "")));
      draw(album, discs);
    }
    soon();   // its list's lines, whether or not its rows are drawn again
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

  /**
   * Disc n's page, over the page open now; from its line on the box's list (`to` "extra"), on its Extra, and Back puts
   * the box's list back where it was.
   * @param {number} n @param {string} [to]
   */
  function openDisc(n, to) {
    const a = W.__currentAlbum;
    const discs = a ? a.box || (!a.disc && keptOf.get(a)) : null;
    if (!discs || !W.__openAlbum) return;
    const d = discs.find((/** @type {Disc} */ x) => x.n === n);
    if (!d) return;
    const box = Object.assign({}, boxOf(a));
    delete box.disc;
    delete box.returnAt;
    if (to && !a.disc && W.RouenAlbumView) a.returnAt = W.RouenAlbumView.scrollOf(modal);
    // The list the box was opened from (its source, zone and filter: app.js's opened()), kept to open it again in.
    const from = a.disc ? a.disc.opts : W.__openAlbum.opened ? W.__openAlbum.opened() : { filter: null };
    const opts = { source: from.source === "now-playing" ? "random" : from.source, zoneId: from.zoneId || null, filter: from.filter || null };
    // Back: to the box, from its page or from another disc's.
    const back = a.disc ? { album: box, opts: Object.assign({}, opts) } : true;
    const page = { offset: box.offset, title: box.title, subtitle: box.subtitle || "", image_key: box.image_key || null,
      disc: { n: d.n, title: d.title, idx: d.idx, at: d.at.slice(), of: String(box.title || ""), box, opts } };
    if (to) wayIn.set(page, to);
    W.__openAlbum(page, Object.assign({}, opts, { back }));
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
  /** The title a disc's page asks the review of (§4.1, /api/album/extras's disc): its own, or "" (unnamed, or a box). @param {any} album */
  const review = (album) => (album && album.disc && album.disc.title ? String(album.disc.title) : "");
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

  // ── The box's own list, split by disc (§3) ─────────────────────────────────────────────────────────────────────────
  /** Each disc's line: the disc as now known, and the box whose list it is on. @type {WeakMap<Element, { d: Disc, a: any }>} */
  const lineData = new WeakMap();
  const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 5.5v13l11-6.5z"/></svg>';

  /**
   * A box's kept rows with their discs (album-tracks.js, before they are drawn): its lines over them at once.
   * @param {any} album @param {Array<{ disc?: number }> | null} rows @param {Array<{ n: number, title: string | null }> | null} box
   */
  function kept(album, rows, box) {
    if (!album) return;
    keptOf.delete(album);
    if (album.disc || album.version || !Array.isArray(rows) || !Array.isArray(box) || box.length < 2) return;
    /** @type {Disc[]} */
    const discs = box.map((d, i) => ({ n: Number(d.n), title: d.title ? String(d.title) : null, idx: i + 1, at: /** @type {number[]} */ ([]) }));
    for (let i = 0; i < rows.length; i++) { const d = discs[Number(rows[i].disc) - 1]; if (!d) return; d.at.push(i); }
    keptOf.set(album, discs);
  }

  /** Whether the discs' tracks lie in disc order and are the whole list: else the list stays one. @param {Disc[]} discs @param {number} count */
  function inOrder(discs, count) {
    let next = 0;
    for (const d of discs) for (const i of d.at) if (i !== next++) return false;
    return count > 0 && next === count;
  }

  /** The disc's tracks as album-play.js sends picks: their places in the box's list and their titles. @param {Disc} d */
  function picksOf(d) {
    const rowsNow = [...trackList.querySelectorAll(":scope > li.t-row")];
    return d.at.map((i) => { const t = rowsNow[i] && rowsNow[i].querySelector(".t-title"); return { index: i, title: t ? t.textContent || "" : "" }; });
  }

  /** A line's cover: the disc's folder's once it has loaded, else Roon's box cover. @param {any} a @param {number} n @param {HTMLImageElement} pic */
  function coverFor(a, n, pic) {
    const roon = a.image_key ? `/api/image/${encodeURIComponent(a.image_key)}?size=160` : "";
    void coversOf(a).then((ids) => {
      const url = thumbOf(a, ids, n);
      if (!pic.isConnected) return;
      if (!url) { if (roon) pic.src = roon; return; }
      const pre = new Image();
      pre.onload = () => { if (pic.isConnected) pic.src = url; };
      pre.onerror = () => { if (pic.isConnected && roon) pic.src = roon; };
      pre.src = url;
    });
  }

  /** A disc's line (§3): its cover, its name over its line, its play. @param {any} a @param {Disc} d */
  function lineFor(a, d) {
    const li = el("li", "t-disc");
    li.dataset.n = String(d.n);
    const cover = /** @type {HTMLButtonElement} */ (el("button", "t-disc-cover"));
    cover.type = "button";
    cover.setAttribute("aria-label", `${nameOf(d)}: its pictures and booklet`);
    const pic = /** @type {HTMLImageElement} */ (el("img"));
    pic.alt = "";
    pic.decoding = "async";
    cover.appendChild(pic);
    cover.addEventListener("click", () => { const at = lineData.get(li); if (at) openDisc(at.d.n, "extra"); });
    const words = el("div", "t-disc-words");
    words.append(el("div", "t-disc-name", nameOf(d)), el("div", "t-disc-line", ""));
    const play = /** @type {HTMLButtonElement} */ (el("button", "t-disc-play"));
    play.type = "button";
    play.setAttribute("aria-label", "Play " + nameOf(d));
    play.innerHTML = PLAY;
    play.addEventListener("click", () => { const at = lineData.get(li); if (at && W.RouenAlbumPlay) void W.RouenAlbumPlay.disc(picksOf(at.d), play); });
    li.append(cover, words, play);
    lineData.set(li, { d, a });
    coverFor(a, d.n, pic);   // its answer comes after the line is placed (a promise's turn), so a line taken away asks nothing more
    return li;
  }

  /** The lines' "Disc 1 · 8 tracks · 35 min", the length once the box's tracks' have come. */
  function relabel() {
    for (const li of trackList.querySelectorAll(":scope > li.t-disc")) {
      const at = lineData.get(li), line = li.querySelector(".t-disc-line");
      if (!at || !line) continue;
      const totals = totalsOf.get(at.a), text = lineOf(at.d, totals ? totals.get(at.d.n) : null);
      if (line.textContent !== text) line.textContent = text;
      // Its name as the answer has it: a line drawn over the kept rows has the kept name, which Roon may since have changed.
      const name = nameOf(at.d), nm = li.querySelector(".t-disc-name");
      const cover = li.querySelector(".t-disc-cover"), play = li.querySelector(".t-disc-play");
      if (nm && nm.textContent !== name) nm.textContent = name;
      if (cover) cover.setAttribute("aria-label", `${name}: its pictures and booklet`);
      if (play) play.setAttribute("aria-label", "Play " + name);
    }
  }

  /** The box's own list split by disc: a line before each disc's first track, when its discs' tracks lie in order. */
  function mark() {
    const a = W.__currentAlbum;
    const layout = open() && a && !a.disc && !a.version ? a.box || keptOf.get(a) || null : null;
    const rowsNow = /** @type {HTMLElement[]} */ ([...trackList.querySelectorAll(":scope > li.t-row")]);
    const lines = /** @type {HTMLElement[]} */ ([...trackList.querySelectorAll(":scope > li.t-disc")]);
    const discs = layout && inOrder(layout, rowsNow.length) ? layout.filter((/** @type {Disc} */ d) => d.at.length) : [];
    const keep = new Set();
    for (const d of discs) {
      const first = rowsNow[d.at[0]];
      let li = lines.find((x) => x.dataset.n === String(d.n) && (lineData.get(x) || { a: null }).a === a);
      if (li) /** @type {{ d: Disc }} */ (lineData.get(li)).d = d;   // the answer's discs over the kept ones
      else li = lineFor(a, d);
      if (first.previousElementSibling !== li) first.before(li);
      keep.add(li);
    }
    for (const li of lines) if (!keep.has(li)) li.remove();
    if (!discs.length) return;
    relabel();
    // Back from a disc opened from its line: the list where it was.
    if (a.returnAt && W.RouenAlbumView) { const at = a.returnAt; delete a.returnAt; W.RouenAlbumView.restoreScroll(modal, at, () => W.__currentAlbum === a && open()); }
  }
  let queued = false;
  /** Marked after the changes in hand (a timer, not a frame: a frame waits while the page isn't drawn). */
  function soon() { if (queued) return; queued = true; setTimeout(() => { queued = false; mark(); }, 0); }
  // Its lines move with its rows (drawn, drawn again, emptied); moving them is a change too, which finds them in place.
  new MutationObserver(() => { mark(); extraNow(); }).observe(trackList, { childList: true });

  /** A disc's page opened from its line, upright from 720px: scrolled to its Extra once its tracks are drawn. @type {any} */
  let toExtra = null;
  function extraNow() {
    const a = toExtra, x = document.getElementById("album-extra");
    if (!a) return;
    if (W.__currentAlbum !== a || !open() || !x || !x.getClientRects().length) { toExtra = null; return; }
    // Extra's answer comes before the tracks' as often as not: scrolled to now, the tracks drawn above would push it down.
    if (!trackList.querySelector(":scope > li.t-row")) return;
    toExtra = null;
    x.scrollIntoView({ block: "start" });
  }

  // A disc opened from its line: its page on Extra once Extra has something: a phone's EXTRA tab; from 720px up upright,
  // its section scrolled to; on its side, where Extra is a button beside Share (album-extra.css), its viewer.
  const phone = W.matchMedia ? W.matchMedia("(max-width: 719px)") : null;
  new MutationObserver(() => {
    const a = W.__currentAlbum, state = modal.dataset.extra || "";
    if (!a || !a.disc || !open() || wayIn.get(a) !== "extra" || !state) return;
    // The music folder's first walk not at the disc's folder yet (album-extra.md §4): kept for when Extra has something.
    if (state === "reading") return;
    wayIn.delete(a);
    if (state !== "some") return;
    if (phone && phone.matches) { if (W.RouenAlbumHead) W.RouenAlbumHead.tab("extra"); return; }
    const x = document.getElementById("album-extra");
    if (x && x.getClientRects().length) { toExtra = a; extraNow(); }
    else if (W.RouenAlbumExtra) W.RouenAlbumExtra.view(0, document.getElementById("modal-extra-btn"));
  }).observe(modal, { attributes: true, attributeFilter: ["data-extra"] });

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
    soon();
  }).observe(modal, { attributes: true, attributeFilter: ["class"] });
  // A new album opened: no Discs until its answer says it is a box.
  new MutationObserver(() => { const a = W.__currentAlbum; if (open() && a && !a.box && !a.disc) none(""); }).observe(title, { childList: true });
  // The credits' section made later: the Discs kept after it.
  new MutationObserver(() => { if (document.getElementById("album-credits") && !sec.classList.contains("hidden")) place(); }).observe(aside, { childList: true });

  W.RouenAlbumDiscs = { answer, open: openDisc, index, rows, files, times, count, kept, review };
})();
