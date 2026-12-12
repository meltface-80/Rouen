// @ts-check
/*
 * share-card-review.js — "Review on the share card" (dev/design/share-card-genres.md §2, 2.0.9-t7): its switch at the
 * top of Settings → Share Card's Reviews block. On by default; off, the server leaves the review out of the card's
 * answer (lib/routes/album-extras.js), so the card is drawn without it. Kept on the server for every device
 * (GET/POST /api/settings/share-links' `cardReview`); a change made on another device arrives through the `settings`
 * live revision (window.__live, app.js).
 */
(function () {
  "use strict";
  let on = true;

  function paint() {
    const cb = /** @type {HTMLInputElement | null} */ (document.getElementById("share-card-review"));
    if (cb) cb.checked = on;
  }

  /** The server's answer, taken as the truth. @param {any} j */
  function apply(j) {
    if (!j || typeof j.cardReview !== "boolean") return;   // an older server: the switch stays as it was
    on = j.cardReview;
    paint();
  }

  async function read() {
    try {
      const r = await fetch("/api/settings/share-links", { cache: "no-store" });
      if (r.ok) apply(await r.json());
    } catch (e) { /* unreachable: the switch stays as it was last drawn */ }
  }

  function addRow() {
    const list = document.getElementById("share-reviews-list");
    if (!list || document.getElementById("share-card-review")) return;
    list.insertAdjacentHTML("beforebegin", `
          <div class="settings-row" id="share-card-review-row">
            <span class="settings-label">Review on the share card <button class="settings-info-btn" data-info="On by default. Off, the card is drawn without the review and whose words it is; the score, the date and the links stay. The album screen keeps its review. Shared by every device." aria-label="About Review on the share card">&#9432;</button></span>
            <label class="switch">
              <input type="checkbox" id="share-card-review" aria-label="Review on the share card" checked>
              <span class="switch-track"><span class="switch-thumb"></span></span>
            </label>
          </div>`);
    const cb = /** @type {HTMLInputElement} */ (document.getElementById("share-card-review"));
    cb.addEventListener("change", () => save(cb));
  }

  /** @param {HTMLInputElement} cb */
  async function save(cb) {
    const want = cb.checked;
    try {
      const r = await fetch("/api/settings/share-links", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cardReview: want }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error || j.cardReview !== want) throw new Error(j.error || "The share card's review switch didn't save");
      apply(j);
    } catch (e) {
      cb.checked = on;   // refused or unreachable: the switch shows what is kept, not what was asked
      const w = /** @type {any} */ (window);
      if (w.__showToast) w.__showToast(/** @type {Error} */ (e).message, "error");
    }
  }

  addRow();
  paint();
  read();
  const follow = () => {
    const live = /** @type {any} */ (window).__live;
    if (live) live.on((/** @type {Set<string>} */ changed, /** @type {boolean} */ first) => { if (changed.has("settings") && !first) read(); });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", follow, { once: true });
  else follow();
})();
