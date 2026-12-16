// @ts-check
/*
 * labels-settings.js — Settings → Record labels: the Record labels switch, the label album order, the minimum albums
 * per label, Force rescan and the label from folder depth. Moved out of public/app.js with its behaviour unchanged in
 * 2.1.1-t17 (dev/quality.md, "Splitting the monoliths"), when the label scan's card came to this page (#679,
 * dev/design/labels.md §5, public/labels-status.js).
 *
 *   window.RouenLabelsSettings.load()   app.js, as Settings opens: the switch and the folder depth read again
 *
 * The switch tells the card (window.__labelsStatus.sync) each time it is set, read or refused, as the card shows only
 * while Record labels is on.
 */
(function () {
  "use strict";

  const w = /** @type {any} */ (window);
  const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
  /** @param {string} msg @param {string} [kind] */
  const toast = (msg, kind) => { if (w.__showToast) w.__showToast(msg, kind); };
  const cardSync = () => { if (w.__labelsStatus) w.__labelsStatus.sync(); };
  // A scan this page just began (Force rescan, the switch turned on, a new folder depth): the card asks now, as its last
  // answer, perhaps asked before the server began it, says otherwise until its next poll, 30 s away when idle.
  const cardAgain = () => { if (w.__labelsStatus) w.__labelsStatus.again(); };

  // Label album order (alphabetical default). Persisted in localStorage and
  // read by the labels browser when it loads a label's albums.
  const labelOrderSelect = $("label-order-select");
  if (labelOrderSelect) {
    labelOrderSelect.value =
      localStorage.getItem("rra-label-order") === "random" ? "random" : "alpha";
    labelOrderSelect.addEventListener("change", () => {
      const v = labelOrderSelect.value === "random" ? "random" : "alpha";
      localStorage.setItem("rra-label-order", v);
    });
  }

  // Minimum albums per label — hides one-off outliers from the labels grid.
  const labelMinSelect = $("label-min-select");
  if (labelMinSelect) {
    const stored = localStorage.getItem("rra-label-min");
    labelMinSelect.value = (stored === "1" || stored === "5" || stored === "10") ? stored : "2";
    labelMinSelect.addEventListener("change", () => {
      localStorage.setItem("rra-label-min", labelMinSelect.value);
    });
  }

  const forceRescanBtn    = $("force-rescan-btn");
  const forceRescanStatus = $("force-rescan-status");
  if (forceRescanBtn) {
    forceRescanBtn.addEventListener("click", async () => {
      if (forceRescanBtn.disabled) return;
      forceRescanBtn.disabled = true;
      forceRescanBtn.textContent = "Starting…";
      if (forceRescanStatus) forceRescanStatus.classList.add("hidden");
      try {
        const r = await fetch("/api/labels/rescan-force", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
        forceRescanBtn.textContent = "Rescan started";
        if (forceRescanStatus) { forceRescanStatus.textContent = "Full rescan started — this may take several minutes. Label data will update as results come in."; forceRescanStatus.classList.remove("hidden"); }
        cardAgain();
        setTimeout(() => {
          forceRescanBtn.disabled = false;
          forceRescanBtn.textContent = "Force rescan";
        }, 5000);
      } catch (e) {
        forceRescanBtn.disabled = false;
        forceRescanBtn.textContent = "Force rescan";
        if (forceRescanStatus) { forceRescanStatus.textContent = "Error: " + /** @type {Error} */ (e).message; forceRescanStatus.classList.remove("hidden"); }
      }
    });
  }

  const lfdInput  = $("label-folder-depth-input");
  const lfdSave   = $("label-folder-depth-save");
  const lfdStatus = $("label-folder-depth-status");

  async function loadLabelFolderDepth() {
    try {
      const r = await fetch("/api/settings/label-folder-depth");
      const j = await r.json();
      if (lfdInput && document.activeElement !== lfdInput) lfdInput.value = j.depth || 0;
      if (lfdStatus) lfdStatus.textContent = j.depth ? ("Using folder depth " + j.depth) : "Off — using file label tags";
    } catch (_) { /* display-only status — stale on failure is fine */ }
  }

  if (lfdSave) {
    lfdSave.addEventListener("click", async () => {
      const depth = parseInt(lfdInput ? lfdInput.value : "0", 10) || 0;
      lfdSave.disabled = true;
      try {
        const r = await fetch("/api/settings/label-folder-depth", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ depth })
        });
        const j = await r.json();
        if (j.ok) {
          toast(j.rescanning ? "Saved — re-scanning labels…" : "Saved", "ok");
          if (j.rescanning) cardAgain();
          loadLabelFolderDepth();
        } else {
          toast(j.error || "Failed to save", "error");
        }
      } catch (e) {
        toast("Failed: " + /** @type {Error} */ (e).message, "error");
      } finally {
        lfdSave.disabled = false;
      }
    });
  }

  // ----- Labels on/off -----
  const labelsEnabledEl = $("labels-enabled");
  const labelsEnabledNote = $("labels-enabled-note");
  async function loadLabelsEnabled() {
    if (!labelsEnabledEl) return;
    try {
      const r = await fetch("/api/settings/labels");
      if (!r.ok) return;
      const j = await r.json();
      labelsEnabledEl.checked = !!j.enabled;
      cardSync();
      if (w.__applyFeatureMenu) w.__applyFeatureMenu({ labels: !!j.enabled });
      if (labelsEnabledNote) {
        labelsEnabledNote.textContent = j.enabled
          ? (j.scanning ? "Scanning now…"
             : (j.count ? j.count + " label" + (j.count === 1 ? "" : "s") + " found."
                        : "No labels yet — the first scan runs in the background."))
          : "Off. Your /music tags are still read, so the Decade, Format and quality filters keep working.";
      }
    } catch (e) { /* keep the last shown value */ }
  }
  if (labelsEnabledEl) {
    labelsEnabledEl.addEventListener("change", async () => {
      const on = labelsEnabledEl.checked;
      cardSync();
      try {
        const r = await fetch("/api/settings/labels", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: on })
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.error) throw new Error(j.error || "Couldn't save");
        toast(on ? "Labels on — the first scan is running now"
                 : "Labels off — no label lookups will run");
        if (w.__applyFeatureMenu) w.__applyFeatureMenu({ labels: on });
        if (on) cardAgain();
        loadLabelsEnabled();
      } catch (e) {
        labelsEnabledEl.checked = !on;   // the server refused — do not lie about it
        cardSync();
        toast(/** @type {Error} */ (e).message, "error");
      }
    });
  }

  w.RouenLabelsSettings = {
    load() { loadLabelFolderDepth(); loadLabelsEnabled(); }
  };
})();
