// @ts-check
/*
 * np-device.js — Now playing's device picker (the speaker button): the zones listed with the selected one marked, a tap
 * on another switching to it by driving the zone selector (#zone-select), so playback, the mini transport and Now
 * playing stay in step; and the sheet's other ways in: Group, Power and Roon's all-zone actions. Moved out of app.js
 * unchanged (2.0.9-t20), app.js's state reached through the host it is created with.
 *
 *   window.RouenNpDevice.create({ zones, setZones, selected, select, fillRow, openGroup, openPower })
 */
(function npDevice() {
  "use strict";
  /**
   * @param {{ zones: () => any[], setZones: (z: any[]) => void, selected: () => (string | null), select: HTMLSelectElement,
   *   fillRow: (el: HTMLElement, z: any) => void, openGroup: () => void, openPower: () => void }} host
   */
  function create(host) {
    // Replaces the old share button. Lists available zones and switches the
    // active zone by driving the existing topbar selector, so playback, the
    // mini-transport, and the now-playing screen all stay in sync.
    const npDeviceBtn     = document.getElementById("np-device");
    const npDevicePopover = document.getElementById("np-device-popover");
    const npDeviceList    = document.getElementById("np-device-list");

    async function renderDeviceList() {
      if (!npDeviceList) return;
      let list = host.zones();
      try {
        const r = await fetch("/api/zones", { cache: "no-store" });
        if (r.ok) { const j = await r.json(); if (Array.isArray(j.zones)) { host.setZones(j.zones); list = j.zones; } }
      } catch (e) { /* fall back to cached zones */ }

      npDeviceList.innerHTML = "";
      if (!list.length) {
        const empty = document.createElement("div");
        empty.className = "np-device-empty";
        empty.textContent = "No zones available";
        npDeviceList.appendChild(empty);
        return;
      }
      for (const z of list) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "np-device-item" + (z.zone_id === host.selected() ? " is-current" : "");
        item.dataset.zone = z.zone_id;
        host.fillRow(item, z);
        item.addEventListener("click", (e) => {
          e.stopPropagation();
          npDevicePopover.classList.add("hidden");
          npDeviceBtn.setAttribute("aria-expanded", "false");
          if (z.zone_id === host.selected()) return;
          host.select.value = z.zone_id;
          host.select.dispatchEvent(new Event("change"));   // reuse the existing switch flow
          if (typeof window.__refreshTransport === "function") window.__refreshTransport();
        });
        npDeviceList.appendChild(item);
      }
    }

    if (npDeviceBtn && npDevicePopover) {
      npDeviceBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const vp = document.getElementById("np-vol-popover");
        const vb = document.getElementById("np-volbtn");
        if (vp) vp.classList.add("hidden");
        if (vb) vb.setAttribute("aria-expanded", "false");
        const willShow = npDevicePopover.classList.contains("hidden");
        if (willShow) await renderDeviceList();
        npDevicePopover.classList.toggle("hidden", !willShow);
        npDeviceBtn.setAttribute("aria-expanded", String(willShow));
      });
    }

    const npGroupOpen = document.getElementById("np-group-open");
    if (npGroupOpen) {
      npGroupOpen.addEventListener("click", (e) => {
        e.stopPropagation();
        if (npDevicePopover) npDevicePopover.classList.add("hidden");
        if (npDeviceBtn) npDeviceBtn.setAttribute("aria-expanded", "false");
        host.openGroup();
      });
    }

    const npPowerOpen = document.getElementById("np-power-open");
    if (npPowerOpen) {
      npPowerOpen.addEventListener("click", (e) => {
        e.stopPropagation();
        if (npDevicePopover) npDevicePopover.classList.add("hidden");
        if (npDeviceBtn) npDeviceBtn.setAttribute("aria-expanded", "false");
        host.openPower();
      });
    }

    // Roon's all-zone actions, in the sheet that is already about which zones.
    // Looked up at click time rather than at wiring time: the side menu's
    // closure defines __allZoneActions, and the two run in either order.
    for (const act of ["pause-all", "mute-all", "unmute-all"]) {
      const btn = document.getElementById("np-" + act);
      if (!btn) continue;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (npDevicePopover) npDevicePopover.classList.add("hidden");
        if (npDeviceBtn) npDeviceBtn.setAttribute("aria-expanded", "false");
        const fn = window.__allZoneActions && window.__allZoneActions[act];
        if (fn) fn();
      });
    }
  }

  /** @type {any} */ (window).RouenNpDevice = { create };
})();
