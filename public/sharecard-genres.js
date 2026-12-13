// @ts-check
/*
 * sharecard-genres.js — the share card's genres (dev/design/share-card-genres.md, 2.0.9-t7): up to three translucent
 * chips in the words' column, under the artist, as MusicD-LMS-Remote's card has them (its items 199 and 212). A chip
 * that does not fit its row starts the next; there are two rows at most; a genre too long alone is cut with "…".
 * sharecard.js counts them in measure() and draws them in render().
 *
 * Copyright (c) 2026 Lewis Menzies (Music Duck / MusicD)
 * Released under the MIT License. See the LICENSE file for details.
 */

const ShareCardGenres = (() => {
  const MAX = 3;            // the owner: "max of 3 ideally"
  const SIZE = 30;
  const WEIGHT = 600;
  const GAP = 24;           // the artist to the chips
  const ROWS = 2;
  const CHIP_H = 50;
  const PAD = 18;           // the words to the chip's ends
  const CHIP_GAP = 14;      // between chips, and between rows
  const R = 10;
  const FONT = `${WEIGHT} ${SIZE}px "Manrope", sans-serif`;

  /**
   * The chips for [genres] in a column maxW wide: { chips: [{ text, x, y, w }] (x from the column's left, y from the
   * chips' top), h (their height with the gap above them; 0 with none), foot: [{ right, h }] (their rows' right ends,
   * the lowest first, each with the height it takes) }.
   * @param {{ font: string, measureText: (s: string) => { width: number } }} ctx
   * @param {any} genres @param {number} maxW
   */
  function layout(ctx, genres, maxW) {
    /** @type {string[]} */
    const list = [];
    for (const g of Array.isArray(genres) ? genres : []) {
      const t = g == null ? "" : String(g).trim();
      if (t && !list.includes(t) && list.length < MAX) list.push(t);
    }
    ctx.font = FONT;
    const w = (/** @type {string} */ t) => Math.ceil(ctx.measureText(t).width) + PAD * 2;
    /** @type {{ text: string, x: number, y: number, w: number }[]} */
    const chips = [];
    let x = 0, row = 0;
    for (let t of list) {
      if (w(t) > maxW) {
        if (chips.length) break;
        while (t.length && w(t + "…") > maxW) t = t.slice(0, -1);
        t = t.replace(/\s+$/, "") + "…";
      }
      if (x > 0 && x + w(t) > maxW) { row++; x = 0; }
      if (row >= ROWS) break;
      chips.push({ text: t, x, y: row * (CHIP_H + CHIP_GAP), w: w(t) });
      x += w(t) + CHIP_GAP;
    }
    const rows = chips.length ? chips[chips.length - 1].y / (CHIP_H + CHIP_GAP) + 1 : 0;
    /** @type {{ right: number, h: number }[]} */
    const foot = [];
    for (let r = rows - 1; r >= 0; r--) {
      const right = Math.max(...chips.filter((c) => c.y === r * (CHIP_H + CHIP_GAP)).map((c) => c.x + c.w));
      foot.push({ right, h: CHIP_H + (r ? CHIP_GAP : GAP) });
    }
    return { chips, h: rows ? GAP + rows * CHIP_H + (rows - 1) * CHIP_GAP : 0, foot };
  }

  /**
   * The chips drawn: x the column's left, y the artist's foot (the chips start GAP below it).
   * @param {CanvasRenderingContext2D} ctx @param {{ chips: { text: string, x: number, y: number, w: number }[] }} l
   * @param {number} x @param {number} y
   */
  function draw(ctx, l, x, y) {
    if (!l || !l.chips.length) return;
    ctx.save();
    ctx.font = FONT;
    ctx.textBaseline = "top";
    ctx.textAlign = "center";
    for (const c of l.chips) {
      const cx = x + c.x, cy = y + GAP + c.y, rr = Math.min(R, c.w / 2, CHIP_H / 2);
      ctx.beginPath();
      ctx.moveTo(cx + rr, cy);
      ctx.arcTo(cx + c.w, cy, cx + c.w, cy + CHIP_H, rr);
      ctx.arcTo(cx + c.w, cy + CHIP_H, cx, cy + CHIP_H, rr);
      ctx.arcTo(cx, cy + CHIP_H, cx, cy, rr);
      ctx.arcTo(cx, cy, cx + c.w, cy, rr);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,255,255,.14)";
      ctx.fill();
      ctx.fillStyle = "#eef1f4";
      ctx.fillText(c.text, cx + c.w / 2, cy + (CHIP_H - SIZE) / 2);
    }
    ctx.restore();
  }

  return { layout, draw, MAX, CHIP_H, GAP };
})();

// Node (the test suite) rather than the browser, as sharecard.js.
if (typeof module !== "undefined" && module.exports) module.exports = ShareCardGenres;
else /** @type {any} */ (window).ShareCardGenres = ShareCardGenres;
