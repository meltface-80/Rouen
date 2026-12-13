// @ts-check
/*
 * time-machine-genres.js — Settings → Audio Time Machine's genres as Roon has them, in a tree (dev/design/time-machine.md
 * §6, 2.0.9): the genres at the top listed, each with subgenres an arrow that shows them under it, and theirs under
 * them. A tick on a genre ticks its subgenres the same; a subgenre ticked ticks the genres above it, as an album of the
 * subgenre is an album of theirs too. A genre whose subgenres are not all as it is shows a dash. Without the tree (the
 * official API's genres, each parent null) a list with no levels, as before.
 *
 * Its own script, so time-machine-settings.js only hands it the list, the genres, the names and the working copy.
 */
(function timeMachineGenres() {
  "use strict";
  const ARROW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg>';
  /** The genres shown open, by name lowercased: kept while the page lives, so a tick doesn't shut them. */
  const open = new Set();

  /** @typedef {{ name: string, kids: Node[], up: Node | null }} Node */

  /**
   * The names in a tree: each under its parent where the parent is listed; each level most albums first, a genre the
   * library lacks counted by those under it (a parent no album carries itself would otherwise sink to the end).
   * @param {Array<{ name: string, count?: number, parent?: string | null }>} genres @param {string[]} names @returns {Node[]}
   */
  function treeOf(genres, names) {
    /** @type {Map<string, Node>} */
    const by = new Map();
    for (const n of names) if (!by.has(n.toLowerCase())) by.set(n.toLowerCase(), { name: n, kids: [], up: null });
    /** @type {Map<string, string>} */
    const parent = new Map();
    for (const g of genres) {
      const p = g.parent ? String(g.parent).toLowerCase() : "";
      if (p && p !== g.name.toLowerCase() && by.has(p)) parent.set(g.name.toLowerCase(), p);
    }
    /** Whether a genre's parents lead back to it (never in Roon's tree; kept from looping all the same). @param {string} k */
    const loops = (k) => { const seen = new Set([k]); for (let p = parent.get(k); p; p = parent.get(p)) { if (seen.has(p)) return true; seen.add(p); } return false; };
    /** @type {Node[]} */
    const roots = [];
    for (const [k, node] of by) {
      const p = parent.get(k);
      const up = p && !loops(k) ? by.get(p) : undefined;
      if (up) { node.up = up; up.kids.push(node); } else roots.push(node);
    }
    /** @type {Map<string, number>} */
    const count = new Map(genres.map((g) => [g.name.toLowerCase(), Number(g.count) || 0]));
    /** @param {Node} n @returns {number} */
    const weight = (n) => count.get(n.name.toLowerCase()) || n.kids.reduce((t, x) => t + weight(x), 0);
    /** @param {Node[]} nodes */
    const order = (nodes) => { nodes.sort((a, b) => weight(b) - weight(a)); nodes.forEach((n) => order(n.kids)); };
    order(roots);
    return roots;
  }

  /** A genre and every genre under it. @param {Node} n @returns {Node[]} */
  const below = (n) => [n].concat(...n.kids.map(below));
  /** @param {string[]} out @param {string} g */
  const isOut = (out, g) => out.some((x) => x.toLowerCase() === g.toLowerCase());

  /**
   * The list drawn from the working copy of the genres left out; a change hands the new copy back.
   * @param {HTMLElement} list @param {Array<{ name: string, parent?: string | null }>} genres @param {string[]} names
   * @param {string[]} out @param {(out: string[]) => void} change
   */
  function paint(list, genres, names, out, change) {
    const top = list.scrollTop;
    // The control that had focus, given it again once drawn: a tick or an arrow redraws the list, and a keyboard or a
    // screen reader would otherwise be sent back to the page's top.
    const had = /** @type {HTMLElement | null} */ (document.activeElement && list.contains(document.activeElement) ? document.activeElement : null);
    const hadLine = had && had.closest(".tm-genre-line");
    const focus = hadLine ? { genre: /** @type {HTMLElement} */ (hadLine).dataset.genre, arrow: had.classList.contains("tm-genre-open") } : null;
    list.textContent = "";
    /** Some genres ticked or not. @param {Node[]} nodes @param {boolean} on */
    const set = (nodes, on) => {
      const lower = new Set(nodes.map((n) => n.name.toLowerCase()));
      const kept = out.filter((x) => !lower.has(x.toLowerCase()));
      change(on ? kept : kept.concat(nodes.map((n) => n.name)));
    };
    /** @param {Node} node @param {number} depth @param {HTMLElement} into */
    const draw = (node, depth, into) => {
      const wrap = Object.assign(document.createElement("div"), { className: "tm-genre-node" });
      const line = Object.assign(document.createElement("div"), { className: "tm-genre-line" });
      line.style.setProperty("--tm-depth", String(depth));
      line.dataset.genre = node.name.toLowerCase();
      const label = Object.assign(document.createElement("label"), { className: "tm-genre" });
      const on = !isOut(out, node.name);
      const mixed = below(node).some((n) => !isOut(out, n.name) !== on);
      const cb = Object.assign(document.createElement("input"), { type: "checkbox", checked: on && !mixed, indeterminate: mixed });
      cb.addEventListener("change", () => {
        // The box as it now is, for it and every genre under it: a dash is drawn unticked, so a tap on it ticks them all.
        const now = cb.checked;
        const ups = [];
        for (let u = node.up; now && u; u = u.up) ups.push(u);
        set(below(node).concat(ups), now);
      });
      label.append(cb, Object.assign(document.createElement("span"), { className: "tm-genre-name", textContent: node.name }));
      line.appendChild(label);
      const k = node.name.toLowerCase();
      if (node.kids.length) {
        const shown = open.has(k);
        const btn = Object.assign(document.createElement("button"), { type: "button", className: "tm-genre-open" });
        btn.innerHTML = ARROW;
        btn.setAttribute("aria-expanded", String(shown));
        btn.setAttribute("aria-label", (shown ? "Hide " : "Show ") + node.kids.length + (node.kids.length === 1 ? " subgenre of " : " subgenres of ") + node.name);
        btn.addEventListener("click", () => {
          if (open.has(k)) open.delete(k); else open.add(k);
          paint(list, genres, names, out, change);
        });
        line.appendChild(btn);
      }
      wrap.appendChild(line);
      if (node.kids.length && open.has(k)) {
        const kids = Object.assign(document.createElement("div"), { className: "tm-genre-kids" });
        for (const kid of node.kids) draw(kid, depth + 1, kids);
        wrap.appendChild(kids);
      }
      into.appendChild(wrap);
    };
    for (const node of treeOf(genres, names)) draw(node, 0, list);
    list.scrollTop = top;
    if (focus) {
      const line = [].find.call(list.querySelectorAll(".tm-genre-line"), (/** @type {HTMLElement} */ l) => l.dataset.genre === focus.genre);
      const el = line && /** @type {HTMLElement} */ (line).querySelector(focus.arrow ? ".tm-genre-open" : "input");
      if (el) /** @type {HTMLElement} */ (el).focus({ preventScroll: true });
    }
  }

  /** @type {any} */ (window).RouenTMGenres = { paint, treeOf };
})();
