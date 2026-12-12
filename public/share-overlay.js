// @ts-check
/*
 * share-overlay.js — the share card's sheet: the card drawn and shown, its actions, the places to hear and read about
 * the album, and the suggestions under it. Moved out of app.js unchanged in 2.0.9-t7 (CLAUDE.md: a file over 850
 * lines that is touched gives up code); the card's genres reach it there (dev/design/share-card-genres.md).
 *
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 */
/* ------------------------------------------------------------------ */
/*  Share card overlay                                                 */
/* ------------------------------------------------------------------ */
(() => {
  // Bumped by every open() and by close(), so anything still in flight can ask
  // whether it is still wanted. See the note at the top of open().
  let shareSeq = 0;
  // What is currently on screen, so a change of default can repaint both rows
  // without asking the server again.
  /** @type {any} */
  let lastLinks = null;
  /** @type {any[]} */
  let lastActs  = [];
  // The card being made now, so a shut sheet or another album's card ends its timings (share-card-make.js).
  /** @type {any} */
  let liveTiming = null;
  const overlay   = document.getElementById("share-overlay");
  const frame     = document.getElementById("share-frame");
  const actions   = document.getElementById("share-actions");
  const linksEl   = document.getElementById("share-links");
  const similarEl = document.getElementById("share-similar");
  const similarLs = document.getElementById("share-similar-list");
  const hintEl    = document.getElementById("share-hint");
  const errEl     = document.getElementById("share-err");
  const modalBtn  = document.getElementById("modal-share-btn");

  function close() {
    // Anything still in flight for the record that was on screen is no longer
    // wanted: without this a card or a suggestions row can arrive after the
    // sheet has been shut and paint into it.
    shareSeq++;
    RouenShareMake.finish(liveTiming, "closed");
    overlay.classList.add("hidden");
    frame.innerHTML =
      `<div class="share-placeholder"><div class="share-spinner"></div><div>Generating card…</div></div>`;
    actions.innerHTML = "";
    if (linksEl) { linksEl.innerHTML = ""; linksEl.classList.add("hidden"); }
    if (similarEl && similarLs) { similarLs.innerHTML = ""; similarEl.classList.add("hidden"); }
    lastActs = [];
    hintEl.textContent = "";
    errEl.textContent  = "";
  }
  overlay.addEventListener("click", (e) => {
    if (e.target.closest && e.target.closest("[data-share-close]")) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !overlay.classList.contains("hidden")) close();
  });

  // What the card shows, its cover and its logo, the font it waits for and its timings: public/share-card-make.js
  // (v2.0.3-t5). The card being made now, so a shut sheet or another album's card ends its timings.
  const { cardFields, coverUrlOf, prewarmCover, LOGO_URL } = RouenShareMake;
  // Draw the card and put it on screen — as an object URL, with no base64
  // copy of a large PNG to build first. Only while this open is current.
  let cardUrl = null;
  async function paintCard(f, coverUrl, title, artist, seq, timing) {
    const blob = await ShareCard.render({
      // The Rouen tile in the card's bottom-right corner (v1.8.82).
      coverUrl, wordmarkUrl: null, logoUrl: LOGO_URL, title, artist,
      releaseRaw: f.releaseRaw, review: f.reviewText,
      reviewSource: f.reviewSource, score: f.score, bestNewMusic: f.bestNew, genres: f.genres
    }, timing);
    if (seq !== shareSeq) return;
    if (cardUrl) URL.revokeObjectURL(cardUrl);
    cardUrl = URL.createObjectURL(blob);
    frame.innerHTML = "";
    const img = document.createElement("img");
    img.src = cardUrl; img.alt = "Share card";
    frame.appendChild(img);
    window.RouenShareActions.build({ actions, hintEl, errEl }, blob, title, artist);
  }

  /*
   * The pill's room under the sheet (v1.8.82, Mandarin v0.7.9), only while
   * the pill is on screen: it floats over the overlay, so the panel is centred
   * above it. On Now playing it is hidden, and the sheet takes the full
   * height. A desktop's card can be MOVED (v1.8.81): one dragged into the top
   * half of the screen is not under the sheet's foot, and measuring "the room
   * above it" there would squash the sheet to nothing, so it takes none.
   */
  function fitShareReserve() {
    const mt = document.getElementById("mini-transport");
    let reserve = 0;
    if (mt && !mt.classList.contains("hidden")) {
      const r = mt.getBoundingClientRect();
      if (r.height > 0 && r.top < window.innerHeight && r.top >= window.innerHeight / 2) {
        reserve = Math.max(0, Math.ceil(window.innerHeight - r.top - 20 + 8));
      }
    }
    overlay.style.setProperty("--share-reserve", reserve + "px");
  }
  window.addEventListener("resize", () => { if (!overlay.classList.contains("hidden")) fitShareReserve(); });

  // Public entry point — called from album modal share button + mini transport
  async function open(input) {
    const title  = input.title  || "";
    const artist = input.artist || "";
    if (!title) return;

    /*
     * WHICH OPEN THIS IS. Stamped here, at the top, and not where each
     * asynchronous piece is issued — because two opens can finish their awaits
     * OUT OF ORDER and the later stamp then belongs to the earlier record.
     *
     * Found by the test rather than by reading: open, close, open again, and
     * the suggestions row came back showing acts for the first record under
     * the second one's card. The stamp used to be taken where the suggestion
     * fetch was issued (`++similarSeq` at the end of open), so whichever open
     * got there first owned the newest number — and the first open is not
     * always the first to get there. ensureFont() alone is enough to reorder
     * them: it really loads the font once and resolves instantly afterwards.
     *
     * Everything this open paints is now gated on still being the current one,
     * the card included — a superseded open painting its card over the live
     * one is the same bug wearing a different hat.
     */
    const mySeq = ++shareSeq;
    // Its timings, for the server's log; another album's card still being made is given up on.
    RouenShareMake.finish(liveTiming, "replaced");
    const timing = liveTiming = RouenShareMake.begin();

    actions.innerHTML = "";
    if (linksEl) { linksEl.innerHTML = ""; linksEl.classList.add("hidden"); }
    if (similarEl && similarLs) { similarLs.innerHTML = ""; similarEl.classList.add("hidden"); }
    lastActs = [];
    hintEl.textContent = "";
    errEl.textContent  = "";
    frame.innerHTML =
      `<div class="share-placeholder"><div class="share-spinner"></div><div>Generating card…</div></div>`;
    overlay.classList.remove("hidden");
    fitShareReserve();

    try {
      // THE CARD FIRST, THEN THE SUGGESTIONS (v1.8.82, Mandarin v0.7.6). The
      // font, the extras and the cover are all asked for at once rather than
      // one after another, and the cover is the one ALREADY ON SCREEN — the
      // same address as the album view's and Now playing's picture, so it is
      // the browser's copy, not a download or a resize on the server. The
      // three acts (loadSimilar, below) are asked for only once the card is up.
      const coverUrl = coverUrlOf(input.image_key);
      prewarmCover(input.image_key);
      const [, j] = await Promise.all([RouenShareMake.ensureFont(timing), RouenShareMake.extras(title, artist, timing)]);
      if (mySeq !== shareSeq) return;

      const f = cardFields(j);
      await paintCard(f, coverUrl, title, artist, mySeq, timing);
      if (mySeq !== shareSeq) return;
      RouenShareMake.finish(timing, "drawn");
      renderLinks(f.links);
      // The card's own Qobuz chip lands on the download store for exactly the
      // same reason the suggestions did, so it gets the same upgrade.
      upgradeQobuzChip(title, artist, mySeq);
      // AFTER the card, and deliberately not awaited: this costs up to five
      // Deezer calls and the card must not wait behind it. A generation stamp
      // rather than a plain flag, because the sheet can be reopened on another
      // record while this is still out — and three acts for the previous album
      // under the new one's card is worse than none at all.
      loadSimilar(artist, mySeq);
    } catch (e) {
      if (mySeq !== shareSeq) return;   // a superseded open's failure is not news
      RouenShareMake.finish(timing, "failed", e);
      frame.innerHTML = `<div class="share-placeholder">Could not generate the card.</div>`;
      errEl.textContent = (e && e.message) ? e.message : String(e);
    }
  }
  window.__openShareCard = open;
  window.__closeShareCard = close;   // a suggestion's album view (streaming.js find) opens under the card
  // The row builder, published for the Discover screen: one copy of where a suggestion's tap goes.
  window.__goRow = (/** @type {any[]} */ ...a) => window.RouenShareMake.row(...a);   // share-card-make.js (2.0.6-t14)

  /*
   * The services and review sites under the card.
   *
   * Every url is built server-side by lib/share-links.js and arrives on the
   * extras response the card already waits for, so there is no second request
   * and nothing renders twice. The labels are constants from that module —
   * never anything off the record, which is what keeps one six-line chip from
   * setting the height of the whole grid.
   *
   * rel="noreferrer" as well as noopener: these are search pages on other
   * people's sites, and there is no reason to tell them which library sent the
   * visitor.
   */

  /*
   * THE DEFAULT SERVICE — where a suggestion goes when the record is not in
   * the library.
   *
   * PER DEVICE, IN localStorage, which is the Share Card app's choice and the
   * right one: the phone and the tablet across the house can reasonably differ,
   * and a display preference is not worth a server write. Every touch of
   * storage is guarded — it throws outright in a private window — and the
   * fallback is the first service that is switched on rather than a hardcoded
   * name, so a user who has turned Qobuz off is never sent to it.
   *
   * SET BY HOLDING A SERVICE CHIP, the gesture the Share Card app uses, and
   * also from Settings -> Share Card. The gesture is the discoverable one once
   * you know it; the setting is the discoverable one before that.
   */
  const SHARE_PREF_KEY = "musicd-share-service";

  function preferredService(available) {
    const list = available || [];
    let stored = null;
    try { stored = localStorage.getItem(SHARE_PREF_KEY); }
    catch (e) { /* private browsing — the fallback below stands */ }
    // A remembered service that is now switched off (or was removed from the
    // build) must not win: it would send a tap somewhere the user cannot see.
    if (stored && (!list.length || list.indexOf(stored) > -1)) return stored;
    return list.length ? list[0] : "qobuz";
  }

  window.__preferredService = preferredService;

  function setPreferredService(id) {
    if (!id) return;
    try { localStorage.setItem(SHARE_PREF_KEY, id); }
    catch (e) { /* the choice lasts this session, which beats none */ }
    markPreferredChip();
    renderLinks(lastLinks);       // the tick moves
    renderSimilar(lastActs);      // and so does the service a suggestion's search begins from (2.0.6-t12)
    if (window.__showToast) {
      const svc = (lastLinks && lastLinks.services || []).find(x => x.id === id);
      window.__showToast((svc ? svc.name : id) + " is now the default", "ok");
    }
  }

  /** Exactly one chip carries the tick, so the old one has to lose it. */
  function markPreferredChip() {
    if (!linksEl) return;
    const chips = linksEl.querySelectorAll("a[data-service]");
    const ids = Array.prototype.map.call(chips, c => c.dataset.service);
    const chosen = preferredService(ids);
    for (const chip of chips) {
      const mine = chip.dataset.service === chosen;
      chip.classList.toggle("is-default", mine);
      chip.setAttribute("aria-pressed", mine ? "true" : "false");
    }
  }

  /*
   * A HOLD, NOT A TAP, AND THE TAP STILL HAS TO WORK.
   *
   * There is no long-press event, so it is a timer armed on touchstart and
   * cancelled by a move or a lift. When it fires, the click that follows on
   * both platforms has to be swallowed, or choosing a service would also open
   * it. contextmenu covers the desktop right-click and is what iOS raises when
   * the callout is suppressed — preventing it is what stops a held chip
   * showing a link preview instead of choosing.
   */
  const HOLD_MS = 500;
  function holdToPrefer(chip, id) {
    let timer = null, held = false;
    const cancel = () => { if (timer) clearTimeout(timer); timer = null; };
    chip.addEventListener("touchstart", () => {
      held = false; cancel();
      timer = setTimeout(() => { held = true; setPreferredService(id); }, HOLD_MS);
    }, { passive: true });
    chip.addEventListener("touchmove",   cancel, { passive: true });
    chip.addEventListener("touchend",    cancel);
    chip.addEventListener("touchcancel", cancel);
    chip.addEventListener("click", (e) => {
      if (!held) return;
      held = false;
      e.preventDefault();      // the hold already did something
    });
    chip.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      setPreferredService(id);
    });
  }


  /*
   * "If you like this" — three acts, each with one record.
   *
   * Never blocks the card and never reports a failure: a suggestion row is the
   * page's business, and an error message where three names should be is worse
   * than the row simply not being there.
   */
  async function loadSimilar(artist, seq) {
    if (!similarEl || !similarLs || !artist) return;
    let acts = [];
    try {
      const r = await fetch("/api/similar?artist=" + encodeURIComponent(artist));
      if (!r.ok) return;
      const j = await r.json();
      acts = (j && j.acts) || [];
    } catch (e) { return; }      // no row, no message
    if (seq !== shareSeq) return;   // the sheet moved on, or closed
    lastActs = acts;
    renderSimilar(acts);
  }

  /*
   * The card's Qobuz chip: a Qobuz search link lands on their DOWNLOAD STORE
   * and never opens the app; only an album id does (lib/qobuz-deeplink.js).
   * Upgraded after the chip is drawn, never before; a failure leaves the
   * search link. (The suggestions and Discover's releases were upgraded the
   * same way until 2.0.6-t12, when they began to open Roon's search inside
   * Rouen instead of a link.)
   */
  async function upgradeQobuzChip(title, artist, seq) {
    if (!linksEl || !title) return;
    const svc = (lastLinks && lastLinks.services || []).find(x => x.id === "qobuz");
    if (!svc || !svc.url || svc.url.indexOf("open.qobuz.com") === 0) return;
    try {
      const params = new URLSearchParams({ album: title, artist: artist || "" });
      const r = await fetch("/api/qobuz-link?" + params);
      if (!r.ok) return;
      const j = await r.json();
      if (!j || !j.url || seq !== shareSeq) return;
      const before = svc.url;
      svc.url = j.url;
      const chip = linksEl.querySelector('a[href="' + cssEscapeUrl(before) + '"]');
      if (chip) chip.href = j.url;
    } catch (e) { /* the search link is still there */ }
  }

  /** Quotes and backslashes, so a URL can sit inside an attribute selector. */
  function cssEscapeUrl(value) {
    return String(value).replace(/["\\]/g, "\\$&");
  }

  // The suggestions' rows: share-card-make.js (moved out in 2.0.6-t14).
  function renderSimilar(acts) {
    if (!similarEl || !similarLs) return;
    window.RouenShareMake.similar(similarLs, acts);
    similarEl.classList.toggle("hidden", !similarLs.children.length);
  }


  function renderLinks(links) {
    if (!linksEl) return;
    lastLinks = links || null;
    linksEl.innerHTML = "";
    const all = [
      ...((links && links.services) || []).map(l => ({ link: l, review: false })),
      ...((links && links.reviews)  || []).map(l => ({ link: l, review: true  })),
    ];
    for (const { link, review } of all) {
      if (!link || !link.url) continue;
      const a = document.createElement("a");
      a.className = "share-link" + (review ? " is-review" : "");
      a.href = link.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      // textContent, not innerHTML: the label is a constant today, and this is
      // what keeps it harmless if it ever stops being one.
      a.textContent = link.chip || link.name || link.id;
      // Only a SERVICE can be the default — a review site is not somewhere to
      // hear a record, so holding one does nothing.
      if (!review) {
        a.dataset.service = link.id;
        holdToPrefer(a, link.id);
      }
      linksEl.appendChild(a);
    }
    // An empty row is a gap under the card, not a row.
    linksEl.classList.toggle("hidden", !linksEl.children.length);
    markPreferredChip();
  }

  // Wire the share button inside the album modal
  if (modalBtn) {
    modalBtn.addEventListener("click", () => {
      // On the now-playing screen read the live zone state directly via
      // window.__getCurrentNp() (not a mirrored global) so the card always
      // reflects the current track, not the album that was playing when the
      // modal first opened, regardless of which modal tab is active.
      const npModal = document.getElementById("album-modal");
      const isNp = npModal && npModal.classList.contains("np-mode");
      const np = isNp && window.__getCurrentNp && window.__getCurrentNp();
      if (np) {
        open({ title: np.line3 || "", artist: np.line2 || "", image_key: np.image_key });
        return;
      }
      const a = window.__currentAlbum;
      if (!a) return;
      open({ title: a.title || "", artist: a.subtitle || "", image_key: a.image_key });
    });
  }
})();
