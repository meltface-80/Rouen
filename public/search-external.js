// @ts-check
/*
 * search-external.js — the Home search's sections below the library results (moved out of app.js in 2.0.9):
 *
 *   From your streaming services  the albums Roon's search finds for the words on TIDAL or Qobuz, not in the library
 *                                 (lib/search-streaming.js, dev/design/native-remote.md §16.9). A tap opens THE album
 *                                 view, as a Smart Pick's does (streaming.js RouenStreaming.find): its tracks and Roon's
 *                                 own Play Now, Queue and Add to library.
 *   Pitchfork reviews             a tap opens the review (app.js __openPitchforkReview).
 *
 * window.RouenSearchExternal = { sections(frag, answer, stopSearch) }: what /api/search/external answered, drawn into
 * `frag` as rows; the number of rows drawn (0: nothing to add below the library's).
 */
(function () {
  "use strict";
  const W = /** @type {any} */ (window);
  const NAMES = /** @type {Record<string, string>} */ ({ tidal: "TIDAL", qobuz: "Qobuz" });

  /** @param {Node} frag @param {string} label */
  function header(frag, label) {
    const hdr = document.createElement("div");
    hdr.className = "search-section-header";
    hdr.textContent = label;
    frag.appendChild(hdr);
  }

  /** @param {string | null} cover @param {string} title @param {string} sub @param {() => void} onClick */
  function row(cover, title, sub, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ext-search-row";
    const img = document.createElement("img");
    img.className = "ext-search-art"; img.loading = "lazy"; img.alt = "";
    if (cover) {
      img.src = cover;
      // Dead cover URL → blank placeholder box, not the broken-image glyph.
      img.addEventListener("error", () => { img.removeAttribute("src"); img.style.visibility = "hidden"; });
    } else {
      img.style.visibility = "hidden";
    }
    const tx = document.createElement("div"); tx.className = "ext-search-meta";
    const t  = document.createElement("div"); t.className = "ext-search-title"; t.textContent = title;
    const s  = document.createElement("div"); s.className = "ext-search-sub";   s.textContent = sub || "";
    tx.appendChild(t); tx.appendChild(s);
    btn.appendChild(img); btn.appendChild(tx);
    btn.addEventListener("click", onClick);
    return btn;
  }

  /** The services the albums are from, as the header names them. @param {any[]} items */
  function servicesLabel(items) {
    const named = [...new Set(items.map((it) => NAMES[it.service]).filter(Boolean))].sort();
    return named.length ? "From " + named.join(" and ") : "From your streaming services";
  }

  /** @param {Node} frag @param {any[]} items @param {() => void} stopSearch */
  function streamingSection(frag, items, stopSearch) {
    const list = (items || []).filter((it) => it && it.album && it.artist);
    if (!list.length || !W.RouenStreaming) return 0;
    header(frag, servicesLabel(list));
    for (const it of list) {
      const cover = it.image_key ? "/api/image/" + encodeURIComponent(it.image_key) + "?size=160" : null;
      const sub = it.artist + (NAMES[it.service] ? " · " + NAMES[it.service] : "");
      frag.appendChild(row(cover, it.album, sub, () => {
        stopSearch();
        W.RouenStreaming.find({ album: it.album, artist: it.artist, service: it.service || undefined,
          album_id: it.album_id || null, image_key: it.image_key || null });
      }));
    }
    return list.length;
  }

  // Pitchfork section: tapping a review deep-links to its detail view.
  /** @param {Node} frag @param {any[]} items @param {() => void} stopSearch */
  function pitchforkSection(frag, items, stopSearch) {
    if (!items || !items.length) return 0;
    header(frag, "Pitchfork reviews");
    for (const it of items) {
      const r = row(it.cover, it.album, it.artist, () => {
        stopSearch();
        if (W.__openPitchforkReview) W.__openPitchforkReview(it);
      });
      if (it.score != null) {
        const sc = document.createElement("span");
        sc.className = "ext-search-score" + (it.isBestNewMusic ? " is-bnm" : "");
        sc.textContent = Number(it.score).toFixed(1);
        r.appendChild(sc);
      }
      frag.appendChild(r);
    }
    return items.length;
  }

  W.RouenSearchExternal = {
    /** @param {Node} frag @param {any} answer @param {() => void} stopSearch */
    sections(frag, answer, stopSearch) {
      const a = answer || {};
      return streamingSection(frag, a.streaming, stopSearch) + pitchforkSection(frag, a.pitchfork, stopSearch);
    },
  };
})();
