// @ts-check
/*
 * write-tests.js — Settings → Updates (Updates & Logging in the app) → Allow write tests (2.1.1-t9; gap 8 of the review
 * of what Rouen writes, the owner, 2026-12-15: "Switch, off after 1 h"; dev/design/roon-native.md §3).
 *
 * The test links that change your server (each run by hand, from a link) write only while this is on. The server turns
 * it off an hour after it is turned on, and at every start (lib/roon-direct/write-tests.js); this page only shows it and
 * sends the switch. Read when the page opens; a server that doesn't know it (an older one) shows no block.
 *
 * Loaded after login.js, whose Updates page it adds to.
 */
(function writeTestsSetting() {
  "use strict";
  const pane = document.querySelector('.settings-pane[data-pane="system"]');
  if (!pane) return;
  pane.insertAdjacentHTML("beforeend", `
        <div class="settings-block hidden" id="write-tests-block">
          <div class="settings-block-title">Write tests</div>
          <div class="settings-row">
            <span class="settings-label">Allow write tests</span>
            <label class="switch">
              <input type="checkbox" id="write-tests-on" aria-label="Allow write tests">
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </label>
          </div>
          <div class="settings-note">Lets the test links that change your server run, for an hour; then it turns itself off. Leave it off unless you are running one.</div>
          <div class="settings-note hidden" id="write-tests-state" role="status" aria-live="polite"></div>
        </div>`);
  const block = /** @type {HTMLElement} */ (document.getElementById("write-tests-block"));
  const box = /** @type {HTMLInputElement} */ (document.getElementById("write-tests-on"));
  const state = /** @type {HTMLElement} */ (document.getElementById("write-tests-state"));
  /** @type {ReturnType<typeof setTimeout> | null} */
  let later = null;
  // Each read and each send takes the next number; an answer is shown only while its number is the last, so a slow read
  // never paints over a send made after it (the review).
  let asked = 0;

  /** @param {string} text */
  const say = (text) => { state.textContent = text; state.classList.toggle("hidden", !text); };

  /** @param {{ on?: boolean, until?: string | null, leftMs?: number }} s */
  function paint(s) {
    block.classList.remove("hidden");
    box.disabled = false;
    box.checked = !!s.on;
    if (later) { clearTimeout(later); later = null; }
    const until = s.on && s.until ? new Date(s.until) : null;
    if (until && !isNaN(until.getTime())) {
      say("On until " + until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + ".");
      // Read again just after the server turns it off, by the server's own count (this device's clock may differ).
      later = setTimeout(read, Math.max(5000, (typeof s.leftMs === "number" ? s.leftMs : 0) + 1000));
    } else {
      say("");
    }
  }

  async function read() {
    const mine = ++asked;
    try {
      const r = await fetch("/api/write-tests", { cache: "no-store" });
      if (mine !== asked) return;   // a send came after: its answer stands
      if (!r.ok) { block.classList.add("hidden"); return; }   // a server without the switch: nothing to show
      const s = await r.json();
      if (mine === asked) paint(s);
    } catch (e) {
      if (mine !== asked) return;
      // Not known: shown as such, and the switch can't be flipped until Rouen answers.
      block.classList.remove("hidden");
      box.checked = false;
      box.disabled = true;
      say("Rouen could not be reached, so whether write tests are allowed isn't known.");
    }
  }

  box.addEventListener("change", async () => {
    const want = box.checked;
    const mine = ++asked;
    /** @type {string} */
    let why = "Rouen could not be reached; nothing was changed.";
    try {
      const r = await fetch("/api/write-tests", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: want }) });
      const s = await r.json().catch(() => null);   // an answer that isn't JSON: said as refused below
      if (r.ok && s) { if (mine === asked) paint(s); return; }
      why = "Rouen refused that" + (s && s.error ? " (" + s.error + ")" : "") + "; nothing was changed.";
    } catch (e) { /* not reached: the message above says so */ }
    if (mine !== asked) return;
    box.checked = !want;
    say(why);
  });

  document.addEventListener("click", (e) => {
    const t = /** @type {Element | null} */ (e.target);
    if (t && t.closest && t.closest('.settings-nav-item[data-pane="system"]')) read();
  });
})();
