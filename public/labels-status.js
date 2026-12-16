// @ts-check
/*
 * labels-status.js — the label scan, said plainly, in Settings → Record labels under Label data and Force rescan
 * (dev/design/labels.md §5; L2, 2.0.9-t27, at the head of the Labels screen until 2.1.1-t17 moved it here, #679). In
 * place of the thin bar that only moved: what the scan is doing ("Asking MusicBrainz", "312 of 1,140 albums · about
 * 20 min left"), why it waits (Roon's labels, Roon importing), which service stopped, when it last checked and next
 * will; and under it where every album's label comes from (Roon, your files, the outside services, none yet).
 *
 *   window.__labelsStatus.sync()   public/labels-settings.js, each time the Record labels switch is set, read or refused
 *   window.__labelsStatus.again()  public/labels-settings.js, a scan begun there: ask now, not at the next poll
 *   window.__labelsStatus.say(j)   the card's words for one answer (test/dom/labels-status.test.js)
 *
 * The card is there while that page is open and Record labels is on, and asks /api/labels-scan-status every 4 s while
 * the scan runs or waits, every 30 s otherwise. The page closed, left, or the switch off: the card and its polls go.
 */
(function () {
  "use strict";

  const BUSY_MS = 4000, IDLE_MS = 30000;
  const STEP = /** @type {Record<string, string>} */ ({ files: "your files", bandcamp: "Bandcamp", itunes: "iTunes", qobuz: "Qobuz",
    theaudiodb: "TheAudioDB", musicbrainz: "MusicBrainz", discogs: "Discogs" });
  const SOURCES = [["roon", "Roon", "var(--accent)"], ["files", "Your files", "#7fa36b"], ["yours", "Yours", "#c08a5b"],
    ["outside", "Outside services", "#6f8fb3"], ["none", "None yet", "transparent"]];

  /** @type {HTMLElement | null} */ let card = null;
  /** @type {any} */ let timer = null;
  let seq = 0;

  const num = (/** @type {number} */ n) => Number(n || 0).toLocaleString("en-GB");

  /** @param {number} secs */
  function leftText(secs) {
    if (secs < 60) return "less than a minute left";
    if (secs < 3600) return "about " + Math.round(secs / 60) + " min left";
    const h = secs / 3600;
    return "about " + (h < 10 ? Math.round(h * 2) / 2 : Math.round(h)) + " h left";
  }
  /** @param {number} ms */
  function span(ms) {
    const m = Math.round(ms / 60000);
    if (m < 60) return m + " min";
    const h = Math.round(m / 60);
    return h < 48 ? h + " h" : Math.round(h / 24) + " d";
  }
  /** @param {any} j @param {number} now */
  function whenText(j, now) {
    const parts = [];
    if (j.builtAt) parts.push(now - j.builtAt < 60000 ? "checked just now" : "checked " + span(now - j.builtAt) + " ago");
    if (j.nextAt && j.nextAt > now) parts.push("next in " + span(j.nextAt - now));
    return parts.join(" · ");
  }
  /** @param {string[]} names */
  function andList(names) {
    return names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  /**
   * What the card says, from one answer of /api/labels-scan-status.
   * @param {any} j @param {number} now
   * @returns {{ state: string, now: string, left: string, bar: number | null, why: string, wait: boolean }}
   */
  function say(j, now) {
    const w = j.waiting;
    if (j.scanning && j.step) {
      const name = STEP[j.step] || j.step;
      const left = num(j.stepDone) + " of " + num(j.stepTotal) + " albums" + (j.left != null ? " · " + leftText(j.left) : "");
      const then = j.next ? "Then " + (STEP[j.next] || j.next) + ". " : "";
      const why = j.step === "files" ? "Your files' labels come first. " + then.replace("Then", "Then asking")
        : then + "Albums Roon has labelled are not asked about.";
      return { state: "scanning", now: j.step === "files" ? "Reading your files" : "Asking " + name, left,
        bar: j.stepTotal ? j.stepDone / j.stepTotal : 0, why: why.trim(), wait: false };
    }
    if (j.scanning) return { state: "scanning", now: "Starting the label scan", left: "", bar: null, why: "", wait: false };
    if (w && w.why === "roon-walk") {
      return { state: "waiting", now: "Waiting for Roon's labels", left: w.of ? num(w.read) + " of " + num(w.of) + " albums read" : "Roon has not started reading yet",
        bar: w.of ? w.read / w.of : null, why: "Your files are done. Outside services are asked only about albums Roon has no label for, once Roon's labels are in.", wait: true };
    }
    if (w && w.why === "importing") {
      return { state: "importing", now: "Waiting for Roon's import", left: "", bar: null, why: "Roon is importing music. The scan starts once it settles.", wait: true };
    }
    if (w && w.why === "stopped") {
      const names = andList(w.services || []);
      return { state: "stopped", now: "Stopped asking " + names, left: whenText(j, now), bar: null,
        why: names + " stopped answering, so the albums still to ask wait for the next scan.", wait: false };
    }
    if (!j.builtAt) {
      return { state: "none", now: "Labels not checked yet", left: whenText(j, now), bar: null,
        why: "The scan starts once Roon's library has been read.", wait: false };
    }
    return { state: "done", now: "Labels up to date", left: whenText(j, now), bar: null, why: "", wait: false };
  }

  /** @param {string} tag @param {string} [cls] @param {string} [text] */
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  /** @param {any} j */
  function render(j) {
    if (!card) return;
    const s = say(j, Date.now());
    card.dataset.state = s.state;
    card.textContent = "";
    const row = el("div", "row");
    const now = el("span", "now");
    if (s.wait) now.appendChild(el("span", "wait"));
    now.appendChild(document.createTextNode(s.now));
    row.appendChild(now);
    if (s.left) row.appendChild(el("span", "left", s.left));
    card.appendChild(row);
    if (s.bar != null) {
      const bar = el("div", "bar"), fill = el("i");
      fill.style.width = Math.max(0, Math.min(100, Math.round(s.bar * 100))) + "%";
      bar.appendChild(fill);
      card.appendChild(bar);
    }
    if (s.why) card.appendChild(el("div", "why", s.why));
    const src = j.sources;
    if (src && src.albums > 0) {
      const strip = el("div", "src"), legend = el("div", "legend");
      for (const [key, label, colour] of SOURCES) {
        const n = src[key] || 0;
        if (key === "yours" && !n) continue;
        const part = el("i");
        part.style.width = (100 * n / src.albums).toFixed(2) + "%";
        part.style.background = colour;
        strip.appendChild(part);
        const item = el("span", "", label + " ");
        item.style.setProperty("--c", colour === "transparent" ? "var(--border)" : colour);
        item.appendChild(el("b", "", num(n)));
        legend.appendChild(item);
      }
      card.appendChild(strip);
      card.appendChild(legend);
    }
  }

  async function poll() {
    const mine = ++seq;
    let busy = false;
    try {
      const r = await fetch("/api/labels-scan-status");
      const j = await r.json();
      if (mine !== seq || !card) return;
      render(j);
      busy = !!j.scanning || !!(j.waiting && j.waiting.why !== "stopped");
    } catch (e) { /* the server unreachable for a moment: the card keeps what it last said, and the next poll asks again */ }
    if (mine !== seq || !card) return;
    timer = setTimeout(poll, busy ? BUSY_MS : IDLE_MS);
  }

  // Settings → Record labels (public/settings-sheet.js, built before this runs): the page, the sheet it is in, the
  // switch, and the Label data block the card goes in, under Force rescan and its note.
  const pane = document.querySelector('.settings-pane[data-pane="labels"]');
  const overlay = document.getElementById("settings-overlay");
  const toggle = /** @type {HTMLInputElement | null} */ (document.getElementById("labels-enabled"));
  const rescan = document.getElementById("force-rescan-btn");
  const block = rescan ? rescan.closest(".settings-block") : null;

  /** The page in view, in an open sheet, with Record labels on. */
  function wanted() {
    return !!(pane && overlay && toggle && block) && !pane.classList.contains("hidden")
      && !overlay.classList.contains("hidden") && toggle.checked;
  }

  function stop() {
    seq++;
    if (timer) clearTimeout(timer);
    timer = null;
    if (card) card.remove();
    card = null;
  }

  function sync() {
    if (!wanted()) { stop(); return; }
    if (card) return;
    card = el("div", "lbl-status");
    card.setAttribute("role", "status");
    card.textContent = "Checking the label scan…";
    /** @type {Element} */ (block).appendChild(card);
    poll();
  }

  function again() {
    if (!card) return;
    if (timer) clearTimeout(timer);
    timer = null;
    poll();
  }

  // The page shown or left, the sheet opened or closed (its close button, Escape, the phone's Back): each a class.
  if (pane && overlay && typeof MutationObserver === "function") {
    const watch = new MutationObserver(sync);
    watch.observe(pane, { attributes: true, attributeFilter: ["class"] });
    watch.observe(overlay, { attributes: true, attributeFilter: ["class"] });
  }

  /** @type {any} */ (window).__labelsStatus = { sync, again, say };
})();
