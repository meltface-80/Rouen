// @ts-check
/*
 * zone-move.js — moving what plays to the zone just chosen (dev/design/queue-transfer.md §1, 2.0.9-t9). Moved out of
 * app.js's zone switch, and given Mandarin's answers: a toast saying where the music went, or why it did not.
 *
 * Choosing another zone switches the remote to it at once (app.js); this only offers to bring the music along, and
 * only when the zone left behind is playing something: "Move what's playing in A to B?". Yes asks the server
 * (POST /api/transfer-zone, Roon's transfer_zone), then:
 *   moved           "Moved to B"
 *   refused         the server's reason, or "Couldn't move the music", as an error toast
 *   no answer       "Couldn't reach the server to move the music", as an error toast
 * and the zones are read again either way.
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD). Released under the MIT License.
 *
 *   RouenZoneMove.offer({ from, to, zones, confirm, toast, done })
 *     → "idle" (nothing playing there) | "kept" (No) | "moved" | "refused" | "unreached"
 */
(function zoneMove() {
  "use strict";

  /**
   * Whether the zone has an album playing (what app.js always asked).
   * @param {string} zoneId @returns {Promise<boolean>}
   */
  async function isPlaying(zoneId) {
    try {
      const r = await fetch(`/api/album/now-playing?zone=${encodeURIComponent(zoneId)}`, { cache: "no-store" });
      if (!r.ok) return false;
      const j = await r.json();
      return !!(j && j.album && j.album.title);
    } catch (e) {
      return false;   // no answer is taken as nothing playing: the offer is not made, and the zone switch stands
    }
  }

  /**
   * @param {{ from: string, to: string, zones: any[], confirm: (msg: string) => Promise<boolean>,
   *   toast: (msg: string, kind?: string) => void, done: () => void }} o
   * @returns {Promise<"idle" | "kept" | "moved" | "refused" | "unreached">}
   */
  async function offer(o) {
    if (!o.from || !o.to || o.from === o.to) return "idle";
    if (!(await isPlaying(o.from))) return "idle";
    /** @param {string} id @param {string} fb */
    const nameOf = (id, fb) => ((o.zones || []).find((z) => z && z.zone_id === id) || {}).display_name || fb;
    const to = nameOf(o.to, "this zone");
    if (!(await o.confirm(`Move what's playing in ${nameOf(o.from, "the other zone")} to ${to}?`))) return "kept";
    /** @type {"moved" | "refused" | "unreached"} */
    let said;
    try {
      const r = await fetch("/api/transfer-zone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from_zone: o.from, to_zone: o.to }),
      });
      if (r.ok) {
        o.toast(`Moved to ${to}`);
        said = "moved";
      } else {
        const j = await r.json().catch(() => ({}));
        o.toast(String((j && j.error) || "Couldn't move the music"), "error");
        said = "refused";
      }
    } catch (e) {
      o.toast("Couldn't reach the server to move the music", "error");
      said = "unreached";
    }
    o.done();
    return said;
  }

  /** @type {any} */ (window).RouenZoneMove = { offer };
})();
