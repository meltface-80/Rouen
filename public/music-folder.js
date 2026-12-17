// @ts-check
/*
 * music-folder.js — Settings → Setup → Music folder (2.1.3-t5, dev/design/music-folder.md): the folder the Windows
 * install reads music files under, which Docker gives in its command and the Windows install had no way to give. Without
 * it an album's Extra, a box set's disc pictures, local waveforms and file-tag labels are all off.
 *
 * Loaded before app.js, as away.js is: app.js collects the Settings pages and answers the ⓘ buttons when it starts, so
 * the page and its entry in Setup must already be in place. The entry stays hidden unless the server says the page is
 * there (/api/music-folder's `can`: the Windows install, run by its launcher). Asked as the page loads and again each
 * time the page comes on screen. Save sends the folder; a new one restarts Rouen, and the page asks until Rouen answers
 * again with it.
 */
(function musicFolderPage() {
  "use strict";
  const setupNav = document.querySelector('.settings-pane[data-pane="setup"] .settings-nav');
  const setupPane = document.querySelector('.settings-pane[data-pane="setup"]');
  if (!setupNav || !setupPane) return;
  setupNav.insertAdjacentHTML("beforeend", `
          <button class="settings-nav-item hidden" type="button" data-pane="musicfolder">
            <span class="settings-nav-ico" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="11" cy="14" r="1.6"/><path d="M12.6 14V9.5l2.6 1"/></svg>
            </span>
            <span class="settings-nav-txt">
              <span class="settings-nav-title">Music folder</span>
            </span>
          </button>`);
  setupPane.insertAdjacentHTML("afterend", `
      <div class="settings-view settings-pane hidden" data-view="pane" data-pane="musicfolder" data-parent="setup">
        <div class="settings-pane-head">
          <button class="settings-back" type="button" data-settings-back aria-label="Back to Setup">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
          </button>
          <h2>Music folder</h2>
        </div>
        <p class="settings-pane-desc">Where your music files are, for Extra, disc pictures, waveforms and labels</p>
        <div class="settings-block">
          <div class="settings-row">
            <span class="settings-label">Your music folder <button class="settings-info-btn" data-info="The folder your music files are in: the same one Roon watches. Rouen reads it to show an album's Extra (its booklet, scans and pictures), a box set's disc pictures, waveforms of your own files, and record labels from the files' tags. It only reads it, and never changes anything there. Give its whole path, as File Explorer shows it: D:\\Music, or \\\\NAS\\Music for a folder on your network. Saving restarts Rouen, and this page comes back by itself." aria-label="About the music folder">&#9432;</button></span>
          </div>
          <div class="settings-token-row">
            <input id="music-folder-input" type="text" class="settings-token-input" placeholder="D:\\Music" aria-label="Music folder" autocomplete="off" autocapitalize="none" spellcheck="false">
            <button id="music-folder-save" class="settings-update-btn" type="button">Save</button>
          </div>
          <div id="music-folder-status" class="settings-token-status" role="status" aria-live="polite">Asking…</div>
        </div>
      </div>`);

  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const entry = /** @type {HTMLElement} */ (setupNav.querySelector('.settings-nav-item[data-pane="musicfolder"]'));
  const input = /** @type {HTMLInputElement} */ ($("music-folder-input"));
  const save = /** @type {HTMLButtonElement} */ ($("music-folder-save"));
  const status = $("music-folder-status");
  const OFF = "an album's Extra, a box set's disc pictures, waveforms of your files and labels from their tags";
  /** While Save waits for Rouen to come back, what it saved; a load meanwhile leaves the page alone. */
  let waiting = /** @type {string | null} */ (null);

  /** What the server says, in a line. @param {{ from: string, dir: string, mounted: boolean }} s */
  function words(s) {
    if (s.from === "env") {
      return "Set by MUSIC_DIR in Windows' environment variables: change it there."
        + (s.mounted ? "" : " " + s.dir + " can't be reached right now.");
    }
    if (s.from === "default" || !s.dir) return "None chosen: " + OFF + " are off until you give the folder your music is in.";
    if (s.mounted) return "Rouen reads your music files in " + s.dir + ".";
    return s.dir + " can't be reached right now: " + OFF + " are off until it is back.";
  }

  /** @param {any} s */
  function paint(s) {
    entry.classList.toggle("hidden", !s.can);
    input.value = s.dir || "";
    input.readOnly = s.from === "env";
    save.classList.toggle("hidden", s.from === "env");
    input.classList.remove("is-bad");
    status.textContent = words(s);
  }

  /** @returns {Promise<any>} the server's answer, or null when it didn't give one */
  async function ask() {
    try {
      const r = await fetch("/api/music-folder", { cache: "no-store" });
      return r.ok ? await r.json() : null;
    } catch (e) {
      return null;   // Rouen not answering (restarting, or the network): the caller says so or asks again
    }
  }

  async function load() {
    const s = await ask();
    if (waiting !== null) return;
    if (s) paint(s);
    else status.textContent = "Rouen didn't answer. Open this page again in a moment.";
  }

  /** Asked every two seconds, for up to a minute and a half, until Rouen answers with the folder saved. @param {string} dir */
  async function comeBack(dir) {
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => { setTimeout(r, 2000); });
      const s = await ask();
      if (s && (s.dir || "") === dir && s.from !== "env") { waiting = null; paint(s); return; }
    }
    waiting = null;
    status.textContent = "Rouen hasn't come back yet. If it doesn't, close Rouen and start it again.";
  }

  save.addEventListener("click", async () => {
    if (waiting !== null) return;
    save.disabled = true;
    input.classList.remove("is-bad");
    status.textContent = "Saving…";
    try {
      const r = await fetch("/api/music-folder", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir: input.value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        input.classList.toggle("is-bad", r.status === 400);   // the path itself refused; not an update or MUSIC_DIR
        status.textContent = j.error || "Rouen couldn't save it.";
        return;
      }
      input.value = j.dir;
      if (!j.restarting) { status.textContent = "That is already the folder Rouen reads."; return; }
      waiting = j.dir;
      status.textContent = "Saved. Rouen is restarting to read " + (j.dir || "no folder") + "…";
      comeBack(j.dir);
    } catch (e) {
      status.textContent = "Rouen didn't answer, so nothing was saved. Try again in a moment.";
    } finally {
      save.disabled = false;
    }
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") save.click(); });
  // Asked again each time the page comes on screen, however it is opened (its entry, or straight to it).
  const pane = /** @type {HTMLElement} */ (document.querySelector('.settings-pane[data-pane="musicfolder"]'));
  let shown = false;
  new MutationObserver(() => {
    const now = !pane.classList.contains("hidden");
    if (now && !shown) load();
    shown = now;
  }).observe(pane, { attributes: true, attributeFilter: ["class"] });
  load();
})();
