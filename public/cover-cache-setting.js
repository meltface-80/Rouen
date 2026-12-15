// @ts-check
/*
 * cover-cache-setting.js — Settings → Downloads & Offline → Cover cache, in the Rouen app only (dev/design/phone-page.md
 * §3.3, S3; device-cache.md §3.3; 2.0.10-t43). The app keeps the images Rouen sends on the phone (PageImages.kt); this
 * is its room, 250 MB, 500 MB (the default), 1 GB or 2 GB, with how much it holds and Clear.
 *
 * The room is one of the phone's settings like the others: its select carries data-phone-set="coverCacheMb", so
 * phone-settings.js's own handler on the pane sends it (RouenPhone.set) and shows what the app kept. What it holds comes
 * with the settings (coverCacheHeld, in bytes), read when the pane opens, after the room changes, and after Clear
 * (RouenPhone.coverCacheClear). A browser has no bridge, and no row.
 *
 * Loaded after phone-settings.js, whose pane it adds to.
 */
(function coverCacheSetting() {
  "use strict";
  const bridge = /** @type {any} */ (window).RouenPhone;
  const pane = document.querySelector('.settings-pane[data-pane="phone-downloads"]');
  if (!bridge || typeof bridge.coverCacheClear !== "function" || !pane) return;

  const ROOMS = [["250", "250 MB"], ["500", "500 MB"], ["1000", "1 GB"], ["2000", "2 GB"]];
  pane.insertAdjacentHTML("beforeend", `
        <div class="settings-divider"></div>
        <div class="settings-block" id="cover-cache-block">
          <div class="settings-block-title">Cover cache</div>
          <div class="settings-note">Album covers and artist photos kept on this phone, so each is fetched from Rouen once, on Wi-Fi or mobile data. Android may empty it when the phone is short of room; they are fetched again as they are shown.</div>
          <div class="settings-row">
            <span class="settings-label">Size</span>
            <div class="settings-select-wrap">
              <select class="settings-select" data-phone-set="coverCacheMb" aria-label="Cover cache size">${ROOMS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>
              <svg class="settings-caret" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
            </div>
          </div>
          <div class="settings-row">
            <span class="settings-label">Holds <span id="cover-cache-held"></span></span>
            <button id="cover-cache-clear" class="settings-update-btn" type="button">Clear</button>
          </div>
        </div>`);
  const held = /** @type {HTMLElement} */ (document.getElementById("cover-cache-held"));

  /** @param {number} b */
  const size = (b) => (b >= 1 << 30 ? (b / (1 << 30)).toFixed(1) + " GB" : Math.round(b / (1 << 20)) + " MB");

  /** What the cache holds, as the app says. @param {any} [s] the settings, when already asked */
  function paint(s) {
    let v = s;
    if (!v) {
      try { v = JSON.parse(bridge.settings()); } catch (e) { v = null; }   // the app could not be asked: the line says so
    }
    held.textContent = v && typeof v.coverCacheHeld === "number" ? size(v.coverCacheHeld) : "(not known)";
  }

  /** @type {HTMLButtonElement} */ (document.getElementById("cover-cache-clear")).addEventListener("click", () => {
    let s = null;
    try { s = JSON.parse(bridge.coverCacheClear()); } catch (e) { s = null; }   // not answered: read again below
    paint(s && !s.error ? s : undefined);
  });
  // After phone-settings.js's own handler (added before this one) has sent the new room.
  pane.addEventListener("change", (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (t && t.dataset && t.dataset.phoneSet === "coverCacheMb") paint();
  });
  document.addEventListener("click", (e) => {
    const t = /** @type {Element | null} */ (e.target);
    if (t && t.closest && t.closest('.settings-nav-item[data-pane="phone-downloads"]')) paint();
  });
})();
