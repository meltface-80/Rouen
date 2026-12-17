// @ts-check
/*
 * album-play.js — what the album view's play buttons send (moved out of app.js in 2.1.2-t11, behaviour unchanged for an
 * album of the library or a suggestion): the whole album (Play Now, Queue and the ⋯'s Play Next, Shuffle, Radio), one
 * track (its row's Play now, Play next, Queue), and the tracks picked (the selection menu). An album is played by its
 * place and its identity (/api/play, /api/play-track), so a drifted place is found again or refused, never played blind.
 *
 * A version's page (2.1.2-t11, dev/design/album-versions.md §3.3) plays that version: its copy by Roon's object
 * (album-version-page.js; /api/album/version-play and version-track-play), not the album of the same title and artist.
 *
 * A box set's disc's page (dev/design/box-sets.md §4, album-discs.js) is the box's album: its Play Now, Queue, Play
 * Next and Shuffle send the disc's tracks as tracks picked are sent (Shuffle in a random order), its Radio the box's,
 * and a row's track is the box's track at its place there.
 *
 * A box set's own page has a line over each disc's tracks (box-sets.md §3, album-discs.js): its play button sends that
 * disc's tracks as a disc's page's Play Now does.
 *
 *   RouenAlbumPlay.album(ctx, kind, btn)                       the whole album
 *   RouenAlbumPlay.track(ctx, kind, btn, track, index, done)   one track; done() once it was sent
 *   RouenAlbumPlay.tracks(ctx, kind, picks, done)              the tracks picked, in the album's order; done() once any went
 *   RouenAlbumPlay.row(li, track, index)                       a track's row tapped: its Play now / Play next / Queue
 *                                                              opened, or closed if open; one row open at a time
 *   RouenAlbumPlay.closeRow(li)                                a track's row closed
 *   RouenAlbumPlay.disc(picks, btn)                            a box set's disc from its line: its tracks, from the first
 *
 * ctx is app.js's: { zone(), album(), filter(), toast(msg, kind?, ms?), zoneName(id), reportMs }, also window.__albumPlay
 * for a row's and a disc line's buttons.
 */
(function albumPlay() {
  "use strict";
  const W = /** @type {any} */ (window);

  /**
   * @typedef {{ zone: () => string | null, album: () => any, filter: () => any, zoneName: (id: string) => string,
   *             toast: (msg: string, kind?: string | null, ms?: number) => void, reportMs: number }} Ctx
   */

  /** @param {string} path @param {any} body */
  const post = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  /** The list the album's place is in, as the album route was asked for it. @param {any} f */
  const filterOf = (f) => ({ filter_type: f ? f.type : "", filter_value: f ? f.value : "", filter_parent: f && f.parent ? f.parent : "" });

  /** One track sent: the version's copy's, or the album's by its place and identity. @param {Ctx} ctx @param {any} album */
  function sendTrack(ctx, album, kind, /** @type {number} */ index, /** @type {string} */ title, /** @type {string} */ zone) {
    if (album.version) return W.RouenVersionPage.track(album, kind, index, title, zone);
    const at = album.disc && W.RouenAlbumDiscs ? W.RouenAlbumDiscs.index(album, index) : index;
    if (typeof at !== "number") return Promise.reject(new Error("This disc's tracks are still loading"));
    return post("/api/play-track", Object.assign({
      offset: album.offset, track: at, title, zone_or_output_id: zone, kind,
      // The album's own identity, so a drifted offset is relocated rather than playing whatever record now sits there.
      album_title: album.title || "", album_subtitle: album.subtitle || "",
    }, filterOf(ctx.filter())));
  }

  /** @param {Ctx} ctx @param {string} kind @param {HTMLButtonElement} btn */
  async function album(ctx, kind, btn) {
    const a = ctx.album(), zone = ctx.zone();
    if (!a) return;
    if (!zone) { ctx.toast("Pick a zone first", "error"); return; }
    if (a.disc && kind !== "radio") { await discPage(ctx, a, kind, btn); return; }
    const orig = btn.textContent;
    btn.disabled = true; btn.textContent = "…";
    try {
      const r = a.version ? await W.RouenVersionPage.play(a, kind, zone) : await post("/api/play", Object.assign({
        offset: a.offset,
        // Identity travels with the play so a stale offset is relocated (or refused with a 409) server-side.
        title: a.title || "",
        subtitle: a.subtitle || "", image_key: a.image_key || null, // the cover, for This phone away (t38)
        zone_or_output_id: zone, kind,
      }, filterOf(ctx.filter())));
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (typeof j.offset === "number" && j.offset >= 0) a.offset = j.offset;
      /** @type {Record<string, string>} */
      const words = { play_now: "Playing", play_next: "Playing next", queue: "Queued", shuffle: "Shuffling", radio: "Starting radio" };
      ctx.toast(`${words[kind] || j.action || orig} → ${ctx.zoneName(zone)}`);
      // The album view stays open after playing: the user stays on the album.
    } catch (e) {
      ctx.toast(/** @type {Error} */ (e).message, "error");
    } finally {
      btn.disabled = false; btn.textContent = orig;
    }
  }

  /** @param {Ctx} ctx @param {string} kind @param {HTMLButtonElement} btn @param {any} track @param {number} index @param {() => void} done */
  async function track(ctx, kind, btn, track, index, done) {
    const a = ctx.album(), zone = ctx.zone();
    if (!a) return;
    if (!zone) { ctx.toast("Pick a zone first", "error"); return; }
    const orig = btn.textContent;
    btn.disabled = true; btn.textContent = "…";
    try {
      const r = await sendTrack(ctx, a, kind, index, track.title || "", zone);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      // Said in the app's own words for what was asked (Roon's own titles — "Add Next" — read as another thing).
      /** @type {Record<string, string>} */
      const words = { play_now: "Playing", play_next: "Playing next", queue: "Queued" };
      ctx.toast(`${words[kind] || j.action || orig}: ${track.title} → ${ctx.zoneName(zone)}`);
      done();   // its row closes; the user stays on the album
    } catch (e) {
      ctx.toast(/** @type {Error} */ (e).message, "error");
      btn.disabled = false; btn.textContent = orig;
    }
  }

  /**
   * A disc's page's whole-album plays (box-sets.md §4): the disc's tracks, in order, or for Shuffle in a random one.
   * @param {Ctx} ctx @param {any} a @param {string} kind @param {HTMLButtonElement} btn
   */
  async function discPage(ctx, a, kind, btn) {
    const rows = W.RouenAlbumDiscs ? W.RouenAlbumDiscs.rows(a) : null;
    if (!rows) { ctx.toast("This disc's tracks are still loading", "error"); return; }
    if (kind === "shuffle") {
      for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]]; }
    }
    const orig = btn.textContent;
    btn.disabled = true; btn.textContent = "…";
    try { await send(ctx, kind === "shuffle" ? "play_now" : kind, rows, () => {}); }
    finally { btn.disabled = false; btn.textContent = orig; }
  }

  /**
   * The tracks picked, in the ALBUM's order, not the order they were tapped. One at a time on purpose: there is no batch
   * form, and sent together they would land in any order.
   * @param {Ctx} ctx @param {string} kind @param {Array<{ index: number, title: string }>} picked @param {() => void} done
   */
  async function tracks(ctx, kind, picked, done) {
    await send(ctx, kind, picked.slice().sort((x, y) => x.index - y.index), done);
  }

  /** The latest Play now of several tracks: one still sending when another starts stops, so two never go in turn. */
  let nowRun = 0;
  /**
   * Tracks sent one at a time in the order given: the first as asked, the rest queued after it (Play next: each in
   * turn, so in that order). A Play now started while an earlier one is still sending ends that one, unannounced.
   * @param {Ctx} ctx @param {string} kind @param {Array<{ index: number, title: string }>} picks @param {() => void} done
   */
  async function send(ctx, kind, picks, done) {
    const zone = ctx.zone(), a = ctx.album();
    if (!zone) { ctx.toast("Pick a zone first", "error"); return; }
    if (!a) { ctx.toast("No album open", "error"); return; }
    if (!picks.length) return;
    // Play next, several at once (Mandarin v0.6.22): each goes in straight after the track playing, so in front of the
    // one sent before it. Sent last to first, they end up in album order (lib/queue-history.js playNextSendOrder).
    if (kind === "play_next") picks.reverse();
    const run = kind === "play_now" ? ++nowRun : 0;
    let queued = 0, failed = 0, firstError = "";
    for (let i = 0; i < picks.length; i++) {
      if (run && run !== nowRun) return;
      const p = picks[i];
      if (picks.length > 3) ctx.toast(`Adding track ${i + 1} of ${picks.length}…`);
      try {
        // Only the FIRST honours Play now; the rest queue behind it (each Play now would leave the last alone).
        const r = await sendTrack(ctx, a, kind === "play_next" || i === 0 ? kind : "queue", p.index, p.title, zone);
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { failed++; if (!firstError) firstError = j.error || `HTTP ${r.status}`; }
        else queued++;
      } catch (e) {
        failed++;
        if (!firstError) firstError = "Couldn't reach the extension";
      }
    }
    if (!queued) { ctx.toast(firstError || "Roon refused those tracks", "error", ctx.reportMs); return; }
    const verb = kind === "queue" ? "Queued" : kind === "play_next" ? "Playing next:" : "Playing";
    let msg = `${verb} ${queued} track${queued === 1 ? "" : "s"}`;
    if (failed) msg += ` (${failed} failed: ${firstError})`;
    ctx.toast(msg, failed ? "error" : null, ctx.reportMs);
    done();
  }

  // ── A track's row (moved out of app.js in 2.1.2): Play now, Play next, Queue ─────────────────────────────────────
  /** @param {HTMLElement} li */
  function closeRow(li) {
    li.classList.remove("is-open");
    const row = li.querySelector(".t-actions");
    if (row) row.remove();
  }
  /** Expand or collapse a track's row; only one is open at a time. @param {HTMLElement} li @param {any} t @param {number} index */
  function row(li, t, index) {
    const wasOpen = li.classList.contains("is-open");
    const list = li.parentElement, open = list ? list.querySelector("li.is-open") : null;
    if (open) closeRow(/** @type {HTMLElement} */ (open));
    if (wasOpen) return;
    li.classList.add("is-open");
    const acts = document.createElement("div");
    acts.className = "t-actions";
    /** @param {string} label @param {string} kind @param {boolean} primary */
    const mk = (label, kind, primary) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "action-btn t-act" + (primary ? " primary" : "");
      b.textContent = label;
      b.addEventListener("click", () => track(W.__albumPlay, kind, b, t, index, () => closeRow(li)));
      return b;
    };
    acts.appendChild(mk("Play now", "play_now", true));
    // Play next (Mandarin v0.6.22): straight after the track playing, the rest of the queue moved down behind it.
    acts.appendChild(mk("Play next", "play_next", false));
    acts.appendChild(mk("Queue", "queue", false));
    li.appendChild(acts);
  }

  /**
   * A box set's disc from its line on the box's page (box-sets.md §3): its tracks, in order, the first played now.
   * @param {Array<{ index: number, title: string }>} picks  places in the box's list @param {HTMLButtonElement} btn
   */
  async function disc(picks, btn) {
    const ctx = W.__albumPlay;
    if (!ctx || btn.disabled) return;
    btn.disabled = true;
    try { await send(ctx, "play_now", picks.slice(), () => {}); }
    finally { btn.disabled = false; }
  }

  W.RouenAlbumPlay = { album, track, tracks, row, closeRow, disc };
})();
