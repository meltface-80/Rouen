// @ts-check
/*
 * random-pick-sheet.js — the Random Album sheet (v1.9.3): the album the button
 * chose, and what to do with it. Its markup moved out of index.html in v1.9.14,
 * unchanged, to make room there for the touch layout without raising the
 * page's length baseline (the owner's choice); its code out of app.js in
 * 2.0.9-t1, unchanged but for the line saying why (dev/design/time-machine.md
 * §3), for Audio Time Machine's tiles open their albums in it too.
 *
 * The markup is inserted where this script's tag stands, which is where it
 * stood in index.html — beside the confirm dialog and outside the app shell,
 * for the reason the side menu is (v1.8.59): inside it, no z-index could lift
 * it over the now-playing pill.
 *
 *   window.RouenPick.show(album, line?)  album: { offset, title, subtitle,
 *                                        image_key }, as a pick route answers;
 *                                        line: why this one, or none
 */
(function randomPickSheet() {
  "use strict";
  const here = document.currentScript;
  if (!here) return;
  here.insertAdjacentHTML("beforebegin", `
  <div id="random-pick-overlay" class="confirm-overlay random-pick hidden" role="dialog" aria-modal="true" aria-labelledby="random-pick-title">
    <div class="confirm-backdrop"></div>
    <div class="confirm-box random-pick-box">
      <button class="random-pick-close" id="random-pick-close" type="button" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
      <div class="random-pick-art" id="random-pick-art"></div>
      <p class="random-pick-title" id="random-pick-title"></p>
      <p class="random-pick-artist" id="random-pick-artist"></p>
      <p class="random-pick-line hidden" id="random-pick-line"></p>
      <div class="random-pick-actions">
        <button class="confirm-btn confirm-primary" type="button" data-kind="play_now">Play now</button>
        <button class="confirm-btn" type="button" data-kind="play_next">Play next</button>
        <!-- The end of the queue: a list, and an arrow down to its last line. -->
        <button class="confirm-btn" type="button" data-kind="queue" aria-label="Queue — add to the end">
          <svg class="random-pick-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h11M3 10h11M3 15h7"/><path d="M18 5v12"/><path d="M14.5 13.5L18 17l3.5-3.5"/><path d="M3 20h18"/></svg>
          Queue
        </button>
      </div>
    </div>
  </div>
`);

  // ----- The chosen album, and what to do with it (v1.9.3) ---------------
  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const pickOv     = $("random-pick-overlay");
  const pickArt    = $("random-pick-art");
  const pickTitle  = $("random-pick-title");
  const pickArtist = $("random-pick-artist");
  const pickLine   = $("random-pick-line");
  /** @param {string} text @param {string} [kind] */
  const toast = (text, kind) => { const w = /** @type {any} */ (window); if (w.__showToast) w.__showToast(text, kind); };
  const kinds = () => /** @type {NodeListOf<HTMLButtonElement>} */ (pickOv.querySelectorAll("[data-kind]"));
  /** @type {any} */
  let picked = null;
  /** @param {any} album @param {string} [line] */
  function showPick(album, line) {
    if (!pickOv) return;
    picked = album;
    pickTitle.textContent = album.title || "Untitled";
    pickArtist.textContent = album.subtitle || "";
    pickLine.textContent = line || "";
    pickLine.classList.toggle("hidden", !line);
    pickArt.textContent = "";
    pickArt.classList.toggle("no-image", !album.image_key);
    if (album.image_key) {
      const img = document.createElement("img");
      img.alt = "";
      img.addEventListener("error", () => { img.remove(); pickArt.classList.add("no-image"); });
      img.src = "/api/image/" + encodeURIComponent(album.image_key) + "?size=600";
      pickArt.appendChild(img);
    }
    for (const b of kinds()) b.disabled = false;
    pickOv.classList.remove("hidden");
  }
  function closePick() {
    if (!pickOv) return;
    pickOv.classList.add("hidden");
    picked = null;
  }
  /** @param {string} kind */
  async function sendPick(kind) {
    const album = picked;
    if (!album) return;
    const zoneSelect = /** @type {HTMLSelectElement | null} */ (document.getElementById("zone-select"));
    const zone = zoneSelect && zoneSelect.value;
    if (!zone) { toast("Select a zone first"); return; }
    // One send per choice: a second tap while the first is on its way would
    // add the album twice.
    for (const b of kinds()) b.disabled = true;
    try {
      const r = await fetch("/api/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Identity travels with the offset, so a library change since the
        // pick is relocated or refused, never played blind.
        body: JSON.stringify({ offset: album.offset, title: album.title || "", subtitle: album.subtitle || "",
                               image_key: album.image_key || null, zone_or_output_id: zone, kind })
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ("HTTP " + r.status));
      const said = /** @type {Record<string, string>} */ ({ play_now: "Playing", play_next: "Playing next", queue: "Queued" })[kind];
      toast(said + ": " + (album.title || "random album"));
      if (picked === album) closePick();
    } catch (e) {
      toast(/** @type {Error} */ (e).message || "Could not start playback", "error");
      for (const b of kinds()) b.disabled = false;
    }
  }
  if (pickOv) {
    for (const b of kinds()) {
      b.addEventListener("click", () => sendPick(b.dataset.kind || ""));
    }
    const close = document.getElementById("random-pick-close");
    if (close) close.addEventListener("click", closePick);
    pickOv.addEventListener("click", (e) => {
      const t = /** @type {HTMLElement} */ (e.target);
      if (t.classList && t.classList.contains("confirm-backdrop")) closePick();
    });
    // Captured on the window, ahead of the album view's and the side menu's own
    // Escape handlers on the document: one Escape closes the popup on top and
    // nothing under it.
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || pickOv.classList.contains("hidden")) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      closePick();
    }, true);
  }
  /** @type {any} */ (window).RouenPick = { show: showPick };
})();
