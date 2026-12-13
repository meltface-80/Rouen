// @ts-check
/*
 * transfer-prefs.js — Settings → Audio Devices: how the queue follows the phone (dev/design/queue-transfer.md §2.1,
 * 2.0.9-t12), as Mandarin's transfer-prefs.js lays it out: under the device cards and a divider, with no title of its
 * own, Transfer Queue (last playing zone), Away from Home Transfer Queue and the Default Home Zone, each with its note.
 *
 * They are the server's (/api/settings/transfer, lib/phone/handover.js), so the page and every phone share them; Rouen
 * for Android follows them as it leaves home and comes back (HomeAway.kt). Read each time the page comes on screen,
 * saved at once, and put back if refused. Mandarin's Stop Transfer Zone Playing is left out: Roon's transfer never
 * copies a queue, so the zone left behind always stops.
 */
(function transferPrefs() {
  "use strict";
  const pane = /** @type {HTMLElement | null} */ (document.querySelector('.settings-pane[data-pane="playback"]'));
  const devices = document.getElementById("ad-devices-block");
  if (!pane || !devices || document.getElementById("transfer-prefs")) return;
  const overlay = document.getElementById("settings-overlay");

  const WORDS = {
    out: "Transfer Queue (last playing zone)",
    "out.on": "Leaving home, its queue waits on this phone for Play.",
    "out.off": "Off: leaving home takes no zone's queue.",
    in: "Away from Home Transfer Queue",
    "in.on": "Home again, the queue waits in the home zone for Play.",
    "in.off": "Off: home again, this phone stops and keeps its queue.",
    home: "Default Home Zone",
    "home.note": "If that zone is playing, the queue stays on This phone.",
    last: "Last playing zone",
    info: "How a queue follows you, with Rouen for Android. Leaving home's Wi-Fi, Rouen moves the queue of the zone that " +
      "played last, playing or not, onto your phone's zone and waits for you to press Play. Coming home, the phone's queue " +
      "goes back to a zone, again waiting for Play. Rouen's server keeps these settings, so the page and every phone share them.",
  };
  const esc = (/** @type {string} */ s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c);
  const INFO = `<button class="settings-info-btn" data-info="${esc(WORDS.info)}" aria-label="Info">&#9432;</button>`;
  const SWITCH = (/** @type {string} */ key, /** @type {string} */ label) =>
    `<label class="switch"><input type="checkbox" id="transfer-${key}" aria-label="${esc(label)}">` +
    `<span class="switch-track"><span class="switch-thumb"></span></span></label>`;
  const CARET = '<svg class="settings-caret" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

  devices.insertAdjacentHTML("afterend", `
        <div class="settings-divider"></div>
        <div id="transfer-prefs">
          <div class="settings-block">
            <div class="settings-row"><span class="settings-label">${esc(WORDS.out)} ${INFO}</span>${SWITCH("out", WORDS.out)}</div>
            <div class="settings-note" id="transfer-out-note"></div>
          </div>
          <div class="settings-block">
            <div class="settings-row"><span class="settings-label">${esc(WORDS.in)} ${INFO}</span>${SWITCH("in", WORDS.in)}</div>
            <div class="settings-note" id="transfer-in-note"></div>
          </div>
          <div class="settings-block" id="transfer-home-block">
            <div class="settings-row"><span class="settings-label">${esc(WORDS.home)}</span>
              <div class="settings-select-wrap"><select id="transfer-home" class="settings-select" aria-label="${esc(WORDS.home)}"></select>${CARET}</div>
            </div>
            <div class="settings-note">${esc(WORDS["home.note"])}</div>
          </div>
        </div>`);

  const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
  const outBox = /** @type {HTMLInputElement} */ ($("transfer-out"));
  const inBox = /** @type {HTMLInputElement} */ ($("transfer-in"));
  const homeSel = /** @type {HTMLSelectElement} */ ($("transfer-home"));
  const homeBlock = /** @type {HTMLElement} */ ($("transfer-home-block"));

  /** What the server keeps, and the home zones it offers. */
  let p = { out: true, in: true, homeZone: "" };
  /** @type {Array<{ id: string, name: string }>} */
  let zones = [];

  function draw() {
    outBox.checked = p.out;
    inBox.checked = p.in;
    $("transfer-out-note").textContent = WORDS[p.out ? "out.on" : "out.off"];
    $("transfer-in-note").textContent = WORDS[p.in ? "in.on" : "in.off"];
    // The Default Home Zone matters only when the queue comes home: dimmed while that is off.
    homeBlock.style.opacity = p.in ? "" : "0.45";
    homeSel.disabled = !p.in;
    // The last zone that played, then every home zone; one kept that has left Roon still shown, by its id, to change.
    const choices = [{ id: "", name: WORDS.last }, ...zones];
    if (p.homeZone && !choices.some((c) => c.id === p.homeZone)) choices.push({ id: p.homeZone, name: p.homeZone });
    homeSel.innerHTML = choices.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
    homeSel.value = p.homeZone;
  }

  /** @param {any} j */
  function take(j) {
    if (!j || typeof j.out !== "boolean" || typeof j.in !== "boolean") return;
    p = { out: j.out, in: j.in, homeZone: typeof j.homeZone === "string" ? j.homeZone : "" };
    if (Array.isArray(j.zones)) zones = j.zones.filter((/** @type {any} */ z) => z && typeof z.id === "string" && z.id);
    draw();
  }

  /** Moves on at each save, so a read begun before one is not drawn over it. */
  let saves = 0;

  async function load() {
    const at = saves;
    try {
      const r = await fetch("/api/settings/transfer", { cache: "no-store" });
      const j = r.ok ? await r.json() : null;
      if (j && at === saves) take(j);
    } catch (e) { /* unreachable: the switches keep what they showed, and the next time the page opens asks again */ }
  }

  /** @param {Record<string, boolean | string>} patch */
  async function save(patch) {
    saves++;
    const was = Object.assign({}, p);
    Object.assign(p, patch);
    draw();
    try {
      const r = await fetch("/api/settings/transfer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      // A body that isn't JSON says nothing more: the status below decides, and a refusal is shown either way.
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) throw new Error(j.error || "Couldn't save it");
      take(j);
    } catch (e) {
      p = was;   // refused or unreachable: the page shows what is kept, not what was asked
      draw();
      const w = /** @type {any} */ (window);
      if (w.__showToast) w.__showToast(/** @type {Error} */ (e).message, "error");
    }
  }

  outBox.addEventListener("change", () => save({ out: outBox.checked }));
  inBox.addEventListener("change", () => save({ in: inBox.checked }));
  homeSel.addEventListener("change", () => save({ homeZone: homeSel.value }));
  draw();

  // Read each time the page comes on screen, however it is opened.
  const onScreen = () => !pane.classList.contains("hidden") && !(overlay && overlay.classList.contains("hidden"));
  let was = false;
  const check = () => { const now = onScreen(); if (now && !was) load(); was = now; };
  const watch = new MutationObserver(check);
  watch.observe(pane, { attributes: true, attributeFilter: ["class"] });
  if (overlay) watch.observe(overlay, { attributes: true, attributeFilter: ["class"] });
  check();
})();
