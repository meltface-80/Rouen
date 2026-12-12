// @ts-check
/*
 * smart-picks-card.js — a Smart Pick's card: on Home a plain tile, on the Smart Picks screen with its reason and its
 * actions (Play or Add, Listen later, Not for me), and Home's row of them. Moved out of app.js in 2.0.9-t14, behaviour
 * unchanged but for its cover; app.js loads it and hands it what it shares with the rest of the page (create's deps).
 * The picks can arrive before this file has run, so app.js waits for it before drawing them (pickCardReady).
 *
 * The cover (2.0.9-t14). The owner, 2026-12-12, with a screenshot: The Charlatans' pick, "In your library", showed an
 * empty cover while its album view showed Roon's. The card drew only the pick's outside picture (`image`: Deezer's, or
 * the service's), never the library's cover (`image_key`). Now the library's cover first, as Listen later's tiles do;
 * the pick's own picture without it, or when it won't load. A pick not in the library has, as its own picture, the
 * cover Roon's search gives it where there is one (lib/smart-picks/resolve.js), so it shows what its album view shows.
 */
(function smartPicksCard() {
  /**
   * @param {{ showToast: (msg: string, kind?: string, ms?: number) => void, setListenLater: (entry: any, on: boolean) => Promise<boolean | null>,
   *   showSmartPicks: () => void, loadArt: (wrap: HTMLElement, key: string, size: number, onGiveUp?: (img: HTMLImageElement) => void) => HTMLImageElement,
   *   tileImgSize: () => number, primaryButton: (item: any, title: string, artist: string, addLabel: string) => HTMLElement | null,
   *   paintRow: (container: HTMLElement, entries: { key: string, build: () => HTMLElement }[]) => void,
   *   homeRowOn: (id: string) => boolean }} d
   */
  function create(d) {
    const { showToast, setListenLater, showSmartPicks, loadArt, tileImgSize, primaryButton, paintRow, homeRowOn } = d;

    /** The pick's outside picture, a plain <img>. @param {HTMLElement} art @param {string} url */
    function outside(art, url) {
      const img = document.createElement("img");
      img.loading = "lazy";
      img.alt = "";
      img.src = url;
      art.appendChild(img);
    }

    /**
     * The library's cover first, the pick's own picture without it or when it won't load, else the plain tile.
     * @param {HTMLElement} art @param {any} pick
     */
    function paintArt(art, pick) {
      if (pick.image_key) {
        loadArt(art, pick.image_key, tileImgSize(), (img) => { img.remove(); if (pick.image) outside(art, pick.image); });
        return;
      }
      if (pick.image) outside(art, pick.image);
    }

    function smartPickAddLabel(added) { return added ? "✓ Added" : "＋ Add"; }

    // "Not for me" — permanent, and only ever from an explicit tap. Silence is
    // never treated as rejection: the whole premise is albums the user would not
    // otherwise reach for, so a pick they simply ignored has to be allowed back.
    async function blockSmartPick(pick, card) {
      try {
        const r = await fetch("/api/smart-picks/block", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ artist: pick.artist })
        });
        const j = await r.json();
        if (j && j.ok) {
          if (card && card.parentNode) card.parentNode.removeChild(card);
          showToast("Won't suggest " + pick.artist + " again", "ok");
        } else {
          showToast((j && j.error) || "Couldn't save that", "error");
        }
      } catch (e) {
        showToast("Failed: " + e.message, "error");
      }
    }

    function smartPickLaterLabel(on) { return on ? "✓ Listen later" : "＋ Listen later"; }
    function smartPickLaterButton(pick) {
      let on = !!pick.later;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pick-block pick-later";
      const paint = () => {
        btn.textContent = smartPickLaterLabel(on);
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-pressed", String(on));
      };
      paint();
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        const got = await setListenLater({
          title: pick.album || "", artist: pick.artist || "",
          service: pick.service || "", album_id: pick.album_id || "",
          image: pick.image || "", source: "picks"
        }, !on);
        btn.disabled = false;
        if (got === null) return;   // not saved — already reported
        on = got;
        paint();
        showToast(on ? "Put aside in Listen later" : "Taken off Listen later", "ok");
      });
      return btn;
    }

    // Where a tap on a pick goes: its album view, in the library or not (2.0.6-t14, public/streaming.js RouenStreaming.find;
    // a search for it in 2.0.6-t12, the service's page before).
    const pickFinder = () => /** @type {any} */ (window).RouenStreaming || null;
    function openPick(pick) { const f = pickFinder(); return !!(f && f.find(pick)); }

    // One pick. `full` adds the reason line and the action buttons — the Home
    // carousel stays a plain tile so it reads like the rows around it.
    function smartPickCard(pick, full) {
      const card = document.createElement("div");
      card.className = "pick-card" + (full ? " pick-card-full" : "");
      const art = document.createElement("div");
      art.className = "pick-art";
      paintArt(art, pick);
      card.appendChild(art);

      const meta = document.createElement("div");
      meta.className = "pick-meta";
      const artist = document.createElement("div");
      artist.className = "pick-artist";
      artist.textContent = pick.artist;
      meta.appendChild(artist);
      const album = document.createElement("div");
      album.className = "pick-album";
      album.textContent = pick.album || "";
      meta.appendChild(album);
      if (full && pick.reason) {
        const why = document.createElement("div");
        why.className = "pick-reason";
        why.textContent = pick.reason;
        meta.appendChild(why);
      }
      // Where a tap goes, said before it is tapped (v1.8.35's rule): the album view (2.0.6-t14).
      const finder = pickFinder();
      if (full && finder && finder.canFind(pick)) {
        const to = document.createElement("div");
        to.className = "pick-opens";
        to.textContent = finder.findLabel(pick);
        meta.appendChild(to);
      }
      card.appendChild(meta);

      // The cover and the details open the album (or the service); the action
      // buttons below keep their own jobs.
      // Only where there is somewhere to go: with every service switched off a
      // pick not in the library stays plain text rather than a dead button.
      if (full && finder && finder.canFind(pick)) {
        for (const el of [art, meta]) {
          el.classList.add("pick-open");
          el.setAttribute("role", "button");
          el.tabIndex = 0;
          el.addEventListener("click", () => openPick(pick));
          el.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPick(pick); }
          });
        }
      }

      if (full) {
        const actions = document.createElement("div");
        actions.className = "pick-actions";

        // Three states, and which one a pick is in is entirely about whether Roon
        // has it yet:
        //
        //   PLAY     — Roon has imported it, so it has an offset and every
        //              ordinary play route works. This is where the picks should
        //              be by morning when adding automatically is on.
        //   WAITING  — favourited on the service but not imported yet. Roon
        //              decides when, so there is nothing to press.
        //   ADD      — not in the streaming library. Where every pick sits when
        //              automatic adding is off.
        const primary = primaryButton(pick, pick.album, pick.artist, smartPickAddLabel(false));
        if (primary) actions.appendChild(primary);

        // Listen later (v1.8.67): the other place a pick can go — put aside
        // without touching the streaming library. Two-way, unlike Add: taking
        // a pick back off the list costs nothing and changes nothing elsewhere.
        actions.appendChild(smartPickLaterButton(pick));

        const nope = document.createElement("button");
        nope.type = "button";
        nope.className = "pick-block";
        nope.textContent = "Not for me";
        nope.addEventListener("click", () => blockSmartPick(pick, card));
        actions.appendChild(nope);
        card.appendChild(actions);
      } else {
        // On Home the whole tile opens the full screen, where the reason and the
        // actions live. A tile that did nothing on tap would read as broken.
        card.setAttribute("role", "button");
        card.tabIndex = 0;
        // A pick Roon already has behaves like any other album tile; one it does
        // not opens on the default streaming service (v1.8.77). Only with no
        // service to go to does it fall back to the Smart Picks screen.
        const open = () => { if (!openPick(pick)) showSmartPicks(); };
        card.addEventListener("click", open);
        card.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); }
        });
      }
      return card;
    }

    /**
     * Home's row of picks; false when there are none to show.
     * @param {HTMLElement} row @param {any[]} picks
     */
    function homeRow(row, picks) {
      const sec = row.closest(".home-section");
      if (!picks || !picks.length) {
        // Nothing built yet. Hide the section rather than show an empty row —
        // the first build runs in the background and may take a minute.
        if (sec) sec.classList.add("hidden");
        return false;
      }
      if (sec) sec.classList.toggle("hidden", !homeRowOn("picks"));   // never un-hide a row the layout switched off
      // Keyed on everything the card shows, so a pick that changed (added to a
      // service, now in the library) is rebuilt and the rest are kept.
      paintRow(row, picks.map((p) => ({ key: "pick:" + JSON.stringify(p), build: () => smartPickCard(p, false) })));
      return true;
    }

    return { card: smartPickCard, homeRow };
  }

  /** @type {any} */ (window).RouenPickCard = { create };
})();
