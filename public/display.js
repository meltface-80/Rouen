/*
 * display.js — the /display wall screen.
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 *
 * Read-only kiosk page:
 *  - follows the playing zone (?zone=<id or name> pins one; otherwise the
 *    first zone that is actually playing, re-scanned when it stops),
 *  - rotates between album art / artist photos / review card / artist bio
 *    (whatever /api/display/content found for the current album),
 *  - Nest-Hub-style progress strip along the bottom,
 *  - honours the Settings toggle: when off it fetches nothing and shows a
 *    "turned off" note (re-checked every 30s so flipping the toggle works
 *    without touching the wall device).
 */

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const backdrop = $("backdrop");
  const slideA   = $("slide-a");
  const slideB   = $("slide-b");
  const idleEl   = $("idle");
  const offEl    = $("off");
  const barEl    = $("bottombar");
  const bbTitle  = $("bb-title");
  const bbArtist = $("bb-artist");
  const bbCur    = $("bb-cur");
  const bbTot    = $("bb-tot");
  const bbFill   = $("bb-fill");

  const ZONE_PARAM = new URLSearchParams(location.search).get("zone");

  let enabled       = false;
  let rotateSecs    = 10;
  let zoneId        = null;
  let zoneStoppedAt = 0;        // when the pinned-less zone stopped playing
  let np            = null;     // current now_playing
  let albumKey      = "";       // artist||album of the loaded content
  let slides        = [];       // [{kind, ...}]
  let slideIdx      = -1;       // index into effectiveSlides()
  let mode          = "auto";   // "auto" rotates everything; a slide kind pins that screen
  let userMode      = "auto";   // the user's chosen mode — survives album changes
  let bioCycle      = 0;        // which credited artist's bio shows next (see buildSlide)
  let frontIsA      = false;    // which layer is currently visible
  let rotateTimer   = null;
  let seekBase      = 0;        // last known seek position (s)
  let seekBaseAt    = 0;        // Date.now() when seekBase was taken
  let trackLen      = 0;        // length of the track seekBase belongs to
  let wasPlaying    = false;    // play state over the interval just elapsed
  let playing       = false;

  const fmt = (s) => {
    s = Math.max(0, Math.round(s || 0));
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };

  async function jget(url) {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // ---- Settings gate ----------------------------------------------------
  async function checkSettings() {
    try {
      const j = await jget("/api/settings/display");
      enabled = !!j.enabled; const sb = document.getElementById("to-shelf"); if (sb) sb.classList.toggle("hidden", j.shelf === false);   // shelf-switch.md §2
      const s = parseInt(j.seconds, 10);
      if (Number.isFinite(s) && s >= 5 && s <= 60 && s !== rotateSecs) {
        rotateSecs = s;
        if (rotateTimer) startRotation();   // apply the new interval live
      }
    } catch (e) {
      // Server unreachable (restart, wifi blip) — keep the current state
      // rather than flashing "turned off" at the wall; only an explicit
      // enabled:false from the server disables the display.
      return;
    }
    offEl.classList.toggle("hidden", enabled);
    if (!enabled) {
      stopRotation();
      idleEl.classList.add("hidden");
      barEl.classList.add("hidden");
      backdrop.classList.remove("visible");
      slideA.classList.remove("visible");
      slideB.classList.remove("visible");
      // Forget the loaded album so re-enabling reloads content mid-album —
      // without this, toggling off→on left the stage black until the album
      // changed (tick's key check saw "nothing changed").
      slides = []; albumKey = "";
    }
  }

  // ---- Zone selection ---------------------------------------------------
  async function pickZone() {
    const j = await jget("/api/zones").catch(() => ({ zones: [] }));
    const zones = j.zones || [];
    if (!zones.length) return null;
    if (ZONE_PARAM) {
      const hit = zones.find(z => z.zone_id === ZONE_PARAM ||
        (z.display_name || "").toLowerCase() === ZONE_PARAM.toLowerCase());
      return hit ? hit.zone_id : null;
    }
    const active = zones.find(z => z.state === "playing" || z.state === "loading");
    return (active || zones[0]).zone_id;
  }

  // ---- Poll loop ----------------------------------------------------------
  async function tick() {
    if (!enabled) return;
    try {
      if (!zoneId) zoneId = await pickZone();
      if (!zoneId) { showIdle(); return; }
      const j = await jget("/api/zone-state?zone=" + encodeURIComponent(zoneId));
      const zone = j && j.zone;
      if (!zone) { zoneId = null; showIdle(); return; }
      playing = zone.state === "playing" || zone.state === "loading";
      np = zone.now_playing || null;
      // Cheap on every poll: returns immediately unless the track key changed.
      loadWaveform();

      // Unpinned displays follow the music: if this zone has been quiet for
      // 30s, look for another zone that IS playing.
      if (!ZONE_PARAM) {
        if (playing) zoneStoppedAt = 0;
        else if (!zoneStoppedAt) zoneStoppedAt = Date.now();
        else if (Date.now() - zoneStoppedAt > 30000) {
          const next = await pickZone();
          if (next && next !== zoneId) { zoneId = next; zoneStoppedAt = 0; return; }
        }
      }

      if (!np) { showIdle(); return; }
      idleEl.classList.add("hidden");
      barEl.classList.remove("hidden");

      bbTitle.textContent  = np.line1 || "—";
      bbArtist.textContent = [np.line2, np.line3].filter(Boolean).join(" · ");
      bbTot.textContent    = fmt(np.length);

      // Reconcile, do not snap — the same fix app.js carries, for the same
      // reason. Roon quantises the position to whole seconds and emits on its
      // own ~1Hz cadence, so what arrives here is up to ~2s behind what the
      // local clock has already painted. Assigning it every poll dragged the
      // strip backwards on each tick. Re-baseline on a real event only: a track
      // change (the length moves), a pause/resume, or a gap too big to be
      // ordinary staleness.
      const srvPos  = np.seek_position || 0;
      const prevLen = trackLen;
      trackLen = np.length || 0;
      const localPos = seekBase + (wasPlaying ? (Date.now() - seekBaseAt) / 1000 : 0);
      if (trackLen !== prevLen || playing !== wasPlaying || Math.abs(srvPos - localPos) > 3) {
        seekBase = srvPos;
      } else {
        seekBase = localPos;      // carry forward, so paused time is not counted
      }
      seekBaseAt = Date.now();
      wasPlaying = playing;

      // Keyed per TRACK (line1), not just per album, so a skip within an
      // album still re-evaluates. Album-level parts (photos/review/bio/
      // library grids) are cached server-side, so refetches are cheap.
      const key = (np.line1 || "") + "||" + (np.line2 || "") + "||" + (np.line3 || "") + "||" + (np.image_key || "");
      if (key !== albumKey) {
        albumKey = key;
        await loadContent();
      }
    } catch (e) { /* poll blip — next tick retries */ }
  }

  /* ---------------- Waveform ---------------- */
  /*
   * The same shape the Now playing screen draws, on the bottom strip. Local
   * files only — Roon streams Qobuz and TIDAL to the endpoint and never to an
   * extension, so those tracks keep the plain fill.
   *
   * The canvas sits INSIDE .bb-track, over the existing fill rather than
   * instead of it: if there is no waveform, or the setting is off, or anything
   * here throws, the strip is exactly the bar it has always been.
   */
  const bbWave = $("bb-wave");
  const bbTrack = document.querySelector(".bb-track");
  let wavePeaks = null;
  let waveKey = "";
  let waveReq = 0;
  let waveFlag;               // undefined until the first read

  function waveIdentity() {
    if (!np) return null;
    const t3 = np.three_line || {};
    const track = t3.line1 || np.line1 || "";
    const album = t3.line3 || np.line3 || "";
    return track ? { track, album, artist: t3.line2 || np.line2 || "",
                     key: track + " " + album } : null;
  }

  function drawWave(frac) {
    if (!bbWave || !bbTrack) return;
    if (!wavePeaks || !wavePeaks.length) {
      bbWave.classList.add("hidden");
      bbTrack.classList.remove("has-wave");
      return;
    }
    bbWave.classList.remove("hidden");
    bbTrack.classList.add("has-wave");

    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(bbWave.clientWidth));
    const h = Math.max(1, Math.round(bbWave.clientHeight));
    if (bbWave.width !== w * dpr || bbWave.height !== h * dpr) {
      bbWave.width = w * dpr; bbWave.height = h * dpr;
    }
    const ctx = bbWave.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    /*
     * A wall display is watched from across a room, so the bars stay wider than
     * the phone's — thin bars mush together at distance, and a TV is almost
     * always 1x, where the phone's two-device-pixel bar would be a hairline.
     * 3+1 draws 480 of the stored 4000 values on a 1920px screen; the fold
     * below is what makes those 480 an honest picture of all 4000 rather than a
     * sample of them.
     *
     * Drawn in DEVICE pixels so the bars land on whole ones and stay separate
     * instead of blurring into a band — the transform is dropped here and put
     * back at the end.
     */
    const inkCss = 3, gapCss = 1;
    const ink = Math.max(1, Math.round(inkCss * dpr));
    const pitch = ink + Math.max(1, Math.round(gapCss * dpr));
    const devW = w * dpr;
    const bars = Math.max(1, Math.floor(devW / pitch));
    // Fractional so the bars fill the strip exactly; the LEFT EDGE of each is
    // rounded, which is what keeps them crisp.
    const step = devW / bars;
    const mid = Math.round((h / 2) * dpr);
    const height = (h - 2) * dpr;
    const f = Math.max(0, Math.min(1, frac || 0));
    const head = f * devW;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let i = 0; i < bars; i++) {
      /*
       * Folded by RMS, exactly as the server folds and for the same reason:
       * these are RMS levels, so the RMS of them IS the level of the whole
       * span — a bar built from eight stored values is the height it would have
       * been had the track been analysed straight into this many buckets. A
       * maximum here would flatten the picture back out, because the loudest
       * bucket in a bar of a limited record is the same number in every bar.
       */
      const a = Math.floor(i * wavePeaks.length / bars);
      const b = Math.min(wavePeaks.length,
                         Math.max(a + 1, Math.floor((i + 1) * wavePeaks.length / bars)));
      let sum = 0;
      for (let j = a; j < b; j++) sum += wavePeaks[j] * wavePeaks[j];
      const v = Math.sqrt(sum / (b - a));
      // NOT rounded to a whole pixel: everything up to here is exact, and
      // snapping the height throws away more than the stored byte ever had. A
      // fractional height antialiases the two end caps and nothing else. The
      // floor stays, so silence is a line rather than a gap — a gap reads as
      // "the waveform stopped loading".
      const barH = Math.max(1, (v / 255) * height);
      const x = Math.round(i * step);
      // A bar counts as played once its MIDDLE is behind the playhead, so the
      // boundary lands on the position rather than a bar's width either side.
      const done = (x + ink / 2) <= head;
      // The track ahead was barely there at .34 — it is the shape of the music,
      // not a background rule, and it should read as such from across the room.
      ctx.fillStyle = done ? "#ffffff" : "rgba(255,255,255,.70)";
      ctx.fillRect(x, mid - barH / 2, ink, barH);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  async function waveformOn() {
    if (waveFlag !== undefined) return waveFlag;
    try {
      const j = await jget("/api/settings/waveform");
      waveFlag = !!(j && j.enabled);
    } catch (e) { waveFlag = false; }
    return waveFlag;
  }

  async function loadWaveform() {
    if (!bbWave) return;
    const on = await waveformOn();
    const id = waveIdentity();
    if (!id || !on) { wavePeaks = null; waveKey = ""; drawWave(0); return; }
    if (id.key === waveKey) return;
    waveKey = id.key;
    wavePeaks = null;
    drawWave(0);
    const mine = ++waveReq;
    try {
      // The LENGTH goes with it. For a streaming track the server has no file
      // and matches the track on the service by title AND duration — without
      // this it cannot tell a song from a remaster of it that shares the title,
      // so it declines rather than guessing and nothing is ever drawn.
      const q = "track=" + encodeURIComponent(id.track) +
                "&album=" + encodeURIComponent(id.album) +
                "&artist=" + encodeURIComponent(id.artist) +
                "&length=" + encodeURIComponent((np && np.length) || 0);
      const j = await jget("/api/waveform?" + q);
      // The display polls continuously and tracks change under it. A waveform
      // that arrives after the song has moved on is the wrong shape for what is
      // playing, which is worse than none.
      if (mine !== waveReq || waveKey !== id.key) return;
      // See app.js: "busy" is another track decoding, not an answer about this
      // one. Drop the key so the next poll asks again rather than latching the
      // track to a plain bar for its whole length.
      if (j && j.reason === "busy") { waveKey = ""; return; }
      if (!j || !j.peaks) return;
      const bin = atob(j.peaks);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      wavePeaks = u8;
      drawWave(0);
    } catch (e) {
      /* A streaming track, an undecodable file, or the server busy. The plain
         fill is already showing. */
    }
  }

  // Smooth progress between polls.
  function paintProgress() {
    if (!np || !np.length) { bbFill.style.width = "0%"; bbCur.textContent = "0:00"; return; }
    const pos = Math.min(np.length,
      seekBase + (playing ? (Date.now() - seekBaseAt) / 1000 : 0));
    bbFill.style.width = ((pos / np.length) * 100).toFixed(2) + "%";
    bbCur.textContent = fmt(pos);
    // Same number as the fill, so the two can never disagree about where the
    // track is.
    drawWave(pos / np.length);
  }

  function showIdle() {
    idleEl.classList.remove("hidden");
    barEl.classList.add("hidden");
    backdrop.classList.remove("visible");
    slideA.classList.remove("visible");
    slideB.classList.remove("visible");
    stopRotation();
    slides = []; albumKey = ""; np = null;
  }

  // ---- Content + rotation -------------------------------------------------
  async function loadContent() {
    // Supersede token: a cold content fetch can take seconds (MusicBrainz is
    // rate-limited server-side), and tick() fires every 2s — if the album
    // changes again mid-fetch, the stale result must be discarded or the
    // previous album's photos/review would be woven into the new rotation.
    const myKey = albumKey;
    stopRotation();
    closePlayPanel();   // a track change invalidates any pending pick
    const base = [];
    if (np && np.image_key) {
      base.push({ kind: "art", url: "/api/image/" + encodeURIComponent(np.image_key) + "?size=800" });
      backdrop.src = "/api/image/" + encodeURIComponent(np.image_key) + "?size=96";
      backdrop.classList.add("visible");
    } else {
      backdrop.classList.remove("visible");
    }
    slides = base;
    slideIdx = -1;
    // While the content fetch runs the pinned kind may not exist yet — show
    // the art regardless so the new album is on screen immediately. userMode
    // remembers the user's pick and is restored below once extras arrive.
    mode = "auto";
    if (base.length) {
      nextSlide();   // show the art immediately — extras join when they arrive
    } else {
      // Art-less album: clear the previous album's slide rather than leave it
      // up under the new track's title.
      slideA.classList.remove("visible");
      slideB.classList.remove("visible");
    }
    buildControls();
    // Ask the server what else it can find (photos / review / bio).
    try {
      const j = await jget("/api/display/content?zone=" + encodeURIComponent(zoneId));
      if (albumKey !== myKey) return;   // album changed while fetching — result is stale
      const extras = [];
      // Through this server (v1.8.87), so the Remote button can read the
      // photo behind it — see remoteTone(). Only https: the server fetches
      // nothing else. `direct` is the way back if the server won't pass it
      // (after a restart it no longer knows the address): the photo still
      // shows, and the button just can't read it.
      for (const u of (j.artistPhotos || []).slice(0, 4)) {
        const proxied = /^https:\/\//i.test(u);
        extras.push({ kind: "photo", url: proxied ? "/api/display/photo?u=" + encodeURIComponent(u) : u,
                      direct: proxied ? u : null });
      }
      if (j.review && j.review.text) extras.push({ kind: "review", review: j.review });
      // One bio slide for however many credited artists have a bio; the card
      // advances to the next member each time the slide comes around.
      const bios = (j.bios && j.bios.length) ? j.bios : (j.bio && j.bio.text ? [j.bio] : []);
      if (bios.length) { bioCycle = 0; extras.push({ kind: "bio", bios }); }
      const more = j.moreAlbums || {};
      if (more.artist && more.artist.albums && more.artist.albums.length) {
        extras.push({ kind: "more", heading: "More from " + more.artist.name,
                      sub: "From your library", albums: more.artist.albums });
      }
      if (more.label && more.label.albums && more.label.albums.length) {
        extras.push({ kind: "more", heading: "More on " + more.label.name,
                      sub: "From your library", albums: more.label.albums });
      }
      slides = base.concat(extras);
      if (!base.length && extras.length) { slideIdx = -1; nextSlide(); }   // no art: first visual is an extra
    } catch (e) { /* content is best-effort — art-only rotation is fine */ }
    if (albumKey !== myKey) return;
    // Restore the user's pinned mode if the new track can honour it;
    // otherwise everything rotates as usual.
    if (userMode !== "auto" && slides.some(s => s.kind === userMode)) {
      setMode(userMode);
    } else {
      mode = "auto";
      buildControls();
      startRotation();
    }
  }

  function buildSlide(s) {
    const el = document.createElement("div");
    if (s.kind === "art") {
      const img = document.createElement("img");
      img.className = "art"; img.alt = "";
      img.src = s.url;
      el.appendChild(img);
      return { node: el, full: false };
    }
    if (s.kind === "photo") {
      const img = document.createElement("img");
      img.className = "photo"; img.alt = "";
      if (s.direct) {
        img.addEventListener("error", () => { if (img.src !== s.direct) img.src = s.direct; }, { once: true });
      }
      img.src = s.url;
      return { node: img, full: true };
    }
    if (s.kind === "review" || s.kind === "bio") {
      // Bio cards alternate between the credited artists on successive
      // rotations (band of two → member A this pass, member B the next).
      const src = s.kind === "bio" ? s.bios[bioCycle++ % s.bios.length] : s.review;
      const card = document.createElement("div");
      card.className = "review-card";
      const h = document.createElement("h2");
      h.textContent = s.kind === "bio"
        ? (src.name || (np && np.line2) || "")
        : (np ? (np.line3 || np.line1 || "") : "");
      const p = document.createElement("div");
      p.className = "review-text";
      p.textContent = src.text;
      const a = document.createElement("div");
      a.className = "review-attrib";
      a.textContent = src.attribution || "";
      card.append(h, p, a);
      return { node: card, full: false };
    }
    if (s.kind === "more") {
      const card = document.createElement("div");
      card.className = "more-card";
      const h = document.createElement("h2");
      h.textContent = s.heading;
      const sub = document.createElement("div");
      sub.className = "more-sub";
      sub.textContent = s.sub || "";
      const grid = document.createElement("div");
      grid.className = "more-grid";
      for (const al of s.albums.slice(0, 8)) {
        const cell = document.createElement("div");
        cell.className = "more-cell";
        if (al.image_key) {
          const img = document.createElement("img");
          img.alt = ""; img.loading = "lazy";
          img.src = "/api/image/" + encodeURIComponent(al.image_key) + "?size=300";
          cell.appendChild(img);
        }
        const t = document.createElement("div");
        t.className = "more-title";
        t.textContent = al.title;
        cell.appendChild(t);
        cell.addEventListener("click", (e) => { e.stopPropagation(); openPlayPanel(al); });
        grid.appendChild(cell);
      }
      card.append(h, sub, grid);
      return { node: card, full: false };
    }
    return { node: el, full: false };
  }


  // The slides the current mode rotates through: everything on "auto",
  // only the pinned kind otherwise (photos cycle within themselves).
  function effectiveSlides() {
    return mode === "auto" ? slides : slides.filter(s => s.kind === mode);
  }

  function nextSlide() {
    const eff = effectiveSlides();
    if (!eff.length) return;
    slideIdx = (slideIdx + 1) % eff.length;
    const { node, full } = buildSlide(eff[slideIdx]);
    const front = frontIsA ? slideA : slideB;
    const back  = frontIsA ? slideB : slideA;
    back.innerHTML = "";
    back.classList.toggle("full", full);
    back.classList.toggle("photo-slide", eff[slideIdx].kind === "photo");
    back.appendChild(node);
    // Crossfade, then empty the hidden layer so nothing keeps rendering
    // behind the visible slide.
    back.classList.add("visible");
    front.classList.remove("visible");
    frontIsA = !frontIsA;
    // The Remote button's tone follows what is now behind it: the class
    // change above is seen by the watch on the layers, and a photo still
    // loading is read again when it lands.
    const pic = back.querySelector("img.photo");
    if (pic && !pic.complete) pic.addEventListener("load", remoteTone, { once: true });
    setTimeout(() => {
      if (front.classList.contains("visible")) return;
      front.innerHTML = "";
    }, 1200);
  }

  function startRotation() {
    stopRotation();
    // Rotates whenever there's more than one slide to rotate — or a single
    // bio card with several credited artists, which advances to the next
    // member each tick (rebuilding it steps bioCycle).
    const eff = effectiveSlides();
    const multi = eff.length > 1 ||
      (eff.length === 1 && eff[0].kind === "bio" && eff[0].bios.length > 1);
    if (multi) rotateTimer = setInterval(nextSlide, rotateSecs * 1000);
  }
  function stopRotation() {
    if (rotateTimer) { clearInterval(rotateTimer); rotateTimer = null; }
  }

  // ---- Mode controls (tap to reveal, auto-hide) ---------------------------
  const controlsEl = $("controls");
  const MODE_LABELS = [
    ["auto",   "Auto"],
    ["art",    "Art"],
    ["photo",  "Photos"],
    ["bio",    "Bio"],
    ["review", "Review"],
    ["more",   "Library"]
  ];
  function setMode(m) {
    userMode = m;
    mode = m;
    slideIdx = -1;
    nextSlide();
    startRotation();
    buildControls();
  }
  function buildControls() {
    if (!controlsEl) return;
    controlsEl.innerHTML = "";
    const kinds = new Set(slides.map(s => s.kind));
    for (const [m, label] of MODE_LABELS) {
      if (m !== "auto" && !kinds.has(m)) continue;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ctl-btn" + (mode === m ? " active" : "");
      b.textContent = label;
      b.addEventListener("click", (e) => { e.stopPropagation(); setMode(m); showUI(); });
      controlsEl.appendChild(b);
    }
  }
  let uiTimer = null;
  function showUI() {
    document.body.classList.add("show-ui");
    clearTimeout(uiTimer);
    uiTimer = setTimeout(() => document.body.classList.remove("show-ui"), 5000);
  }
  document.addEventListener("pointerdown", showUI);
  document.addEventListener("pointermove", showUI);

  // ---- Back to the remote (v1.8.66) ---------------------------------------
  // The remote marks the tab when it opens this page (sessionStorage) and is
  // then the page right behind this one, so going BACK returns it as it was
  // left — and keeps the history at two entries however often the two are
  // flipped. Opened any other way (a kiosk's start page, a bookmark) there is
  // no remote behind this page, so it loads one. The timer catches a back that
  // goes nowhere: a browser that dropped the entry, a kiosk that blocks it.
  const toRemote = $("to-remote");
  let backTimer = null;
  function goRemote() {
    let fromRemote = false;
    try { fromRemote = sessionStorage.getItem("rra-display-from-remote") === "1"; }
    catch (e) { /* storage blocked — load the remote, which always works */ }
    if (fromRemote && history.length > 1) {
      clearTimeout(backTimer);
      backTimer = setTimeout(() => location.assign("/"), 3000);
      history.back();
      return;
    }
    location.assign("/");
  }
  if (toRemote) toRemote.addEventListener("click", (e) => { e.stopPropagation(); goRemote(); });
  // On to Shelf (v1.9.1). It REPLACES this page, as Shelf's Wall Display
  // button replaces Shelf, so flipping between the two never grows the history
  // and the remote stays the page behind whichever is showing. Only a zone this
  // page was GIVEN goes along: one it merely found playing would come back
  // pinned, and an unpinned display must keep following the music.
  const toShelf = $("to-shelf");
  if (toShelf) toShelf.addEventListener("click", (e) => {
    e.stopPropagation();
    location.replace("/shelf" + (ZONE_PARAM ? "?zone=" + encodeURIComponent(ZONE_PARAM) : ""));
  });

  // ---- The Remote button's tone (v1.8.87) -----------------------------------
  // Always on screen, and faint: off-white over a dark screen, grey over a
  // light one. Every slide but an artist photo leaves the top-left corner to
  // the dimmed, blurred cover or to black, which is dark; a photo can be any
  // brightness there, so the part of it under the button is read — the photo
  // comes through this server for exactly that reason (a picture from another
  // host cannot be read). What the button covers outside the picture is the
  // dark letterbox, and counts as dark.
  // Function declarations only, reading nothing declared with const/let below
  // them: nextSlide() calls remoteTone(), and a slide must never be able to
  // turn before this part of the file has run (the temporal-dead-zone class
  // of crash).
  function lumaUnder(img, b) {
    const box = img.getBoundingClientRect();
    const nw = img.naturalWidth, nh = img.naturalHeight;
    if (!nw || !nh || !b.width || !b.height) return null;
    // Where object-fit: contain drew the picture inside its box.
    const scale = Math.min(box.width / nw, box.height / nh);
    const dw = nw * scale, dh = nh * scale;
    const dx = box.left + (box.width - dw) / 2, dy = box.top + (box.height - dh) / 2;
    const x0 = Math.max(b.left, dx), y0 = Math.max(b.top, dy);
    const x1 = Math.min(b.right, dx + dw), y1 = Math.min(b.bottom, dy + dh);
    if (x1 <= x0 || y1 <= y0) return 0;
    const share = ((x1 - x0) * (y1 - y0)) / (b.width * b.height);
    const W = 24, H = 8;
    const canvas = lumaUnder.canvas || (lumaUnder.canvas = document.createElement("canvas"));
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    try {
      ctx.drawImage(img, (x0 - dx) / scale, (y0 - dy) / scale, (x1 - x0) / scale, (y1 - y0) / scale, 0, 0, W, H);
      const d = ctx.getImageData(0, 0, W, H).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      return (sum / (W * H)) * share;
    } catch (e) {
      return null;   // a picture this page may not read: the button stays as over dark, off-white
    }
  }
  // Both corner pills (Shelf's since v1.9.1), each read under its own box: a
  // photo can be light in one corner and dark in the other.
  function remoteTone() {
    const shown = document.querySelector(".slide.visible");
    const pic = shown && shown.querySelector("img.photo");
    for (const id of ["to-remote", "to-shelf"]) {
      const btn = document.getElementById(id);
      if (!btn) continue;
      let light = false;
      if (pic && pic.complete) {
        const y = lumaUnder(pic, btn.getBoundingClientRect());
        light = y !== null && y >= 150;   // mean 0–255 luma at which the screen counts as light
      }
      btn.classList.toggle("on-light", light);
    }
  }
  // Whenever a slide is shown or taken away — by the rotation, the idle
  // screen, the display being switched off, an album with no art — the tone
  // is worked out again. Watching the two layers covers every one of those
  // paths, and any added later: a grey button left over a black screen was
  // the first version's bug.
  if (window.MutationObserver) {
    const toneWatch = new MutationObserver(remoteTone);
    for (const layer of [slideA, slideB]) if (layer) toneWatch.observe(layer, { attributes: true, attributeFilter: ["class"] });
  }
  window.addEventListener("resize", remoteTone);
  // Gone by any route: a page the browser keeps would otherwise fire the
  // fallback the moment it was shown again.
  window.addEventListener("pagehide", () => { clearTimeout(backTimer); backTimer = null; });

  // ---- Tap-to-play panel (library grids) ----------------------------------
  const playPanel = $("playpanel");
  const ppTitle   = $("pp-title");
  const ppPlay    = $("pp-play");
  const ppQueue   = $("pp-queue");
  const ppClose   = $("pp-close");
  let ppAlbum     = null;
  let ppTimer     = null;
  function openPlayPanel(al) {
    if (!playPanel || al.offset == null) return;
    ppAlbum = al;
    ppTitle.textContent = al.title + (al.subtitle ? " — " + al.subtitle : "");
    ppPlay.textContent  = "▶ Play now";
    ppQueue.textContent = "+ Queue";
    ppPlay.disabled = ppQueue.disabled = false;
    playPanel.classList.remove("hidden");
    clearTimeout(ppTimer);
    ppTimer = setTimeout(closePlayPanel, 8000);   // auto-dismiss if untouched
  }
  function closePlayPanel() {
    if (playPanel) playPanel.classList.add("hidden");
    ppAlbum = null;
    clearTimeout(ppTimer);
  }
  async function ppAction(kind, btn) {
    if (!ppAlbum || !zoneId) return;
    ppPlay.disabled = ppQueue.disabled = true;
    btn.textContent = kind === "queue" ? "Queueing…" : "Starting…";
    try {
      // Same request the album modal sends; grid offsets are full-library,
      // so the filter fields stay empty (see /api/play).
      const r = await fetch("/api/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          offset: ppAlbum.offset,
          // Identity travels with the play (stale-offset defense; see /api/play).
          title:    ppAlbum.title    || "",
          subtitle: ppAlbum.subtitle || "",
          zone_or_output_id: zoneId,
          kind,
          filter_type: "", filter_value: "", filter_parent: ""
        })
      });
      btn.textContent = r.ok ? (kind === "queue" ? "Queued ✓" : "Playing ✓") : "Failed";
    } catch (e) {
      btn.textContent = "Failed";
    }
    ppTimer = setTimeout(closePlayPanel, 1200);
  }
  if (ppPlay)  ppPlay.addEventListener("click",  () => ppAction("play_now", ppPlay));
  if (ppQueue) ppQueue.addEventListener("click", () => ppAction("queue", ppQueue));
  if (ppClose) ppClose.addEventListener("click", closePlayPanel);

  // ---- Boot ---------------------------------------------------------------
  // The settings check is the wake mechanism while the display is toggled off —
  // it's the ONLY request made in that state (tick() bails when !enabled, so no
  // zone/content polling happens). Self-scheduling: 30s while on, 60s while off.
  function scheduleSettingsCheck() {
    setTimeout(() => {
      checkSettings().finally(scheduleSettingsCheck);
    }, enabled ? 30000 : 60000);
  }
  checkSettings().then(() => { if (enabled) tick(); }).finally(scheduleSettingsCheck);
  setInterval(() => { if (enabled) tick(); }, 2000);
  setInterval(paintProgress, 250);
})();
