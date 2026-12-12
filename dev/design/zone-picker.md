# The zone picker in Mandarin's look

Status: built in 2.0.9-t8.

The owner (2026-12-11), item 1 of the list before the next release to `main`:

> Zone picker in Mandarin's style (mini bar and Now Playing)

Rouen's picker and Mandarin's share their code: the same ids, the same rows (`fillZoneRow`), the same server routes.
Mandarin restyled its picker in its bug list item 573 (`public/zone-picker.css` there, whose header is its spec;
Mandarin's `test/zone-picker-look.test.js` pins its colours). Rouen takes that look. What a row says and what each
button does stay as they are: this is markup and paint only.

## 1. What the picker holds, top to bottom

Both pickers — the mini bar's (`#mt-zone-popover`) and Now playing's (`#np-device-popover`) — hold the same:

1. **ALL ZONES**, the small capitals title the picker already uses.
2. **Three boxed buttons in a row**: Pause, Mute, Unmute. Each is an 18px glyph in the accent over its word. Its full
   name, "Pause all zones", "Mute all zones" and "Unmute all zones", is its `aria-label`. A hairline goes under the row.
3. **PLAY ON**, the title, over the rooms. A row is unchanged: the zone's name, and a grouped zone's outputs on a
   second line. The room playing here is in the accent, bold, on the soft accent.
4. **A hairline**, then **two boxed buttons**: Group zones (the device glyph) and Device power (the power glyph). Their
   `aria-label`s are "Group zones…" and "Device power…", because each opens a sheet.

The ids stay as they are (`*-pause-all`, `*-mute-all`, `*-unmute-all`, `*-group-open`, `*-power-open`, `*-zone-list`
or `np-device-list`). `app.js` finds them by id and does what it did before: the toasts, the endpoints, the sheets.

## 2. The numbers (Mandarin's)

- **The picker**: 252px wide, 10px of padding. Its ground is `--picker-bg`, the page's ground at .97. Its edge is 1px
  of `--glass-edge`, its corners are 14px, and its shadow is `--shadow-modal`. Its text is set left, although Now
  playing centres its own.
- **A row of buttons**: a gap of 6px between buttons. The all-zones row has padding `0 4px 10px`, a margin of 8px below
  and a hairline (`--panel-hairline`) under it. The tools row has padding `10px 4px 2px`, a margin of 8px above and
  the hairline over it.
- **A button**: shares the row equally, with its glyph over its word and 4px between them, and padding `8px 4px`. It
  sits on `--bg-elev`, with a 1px `--glass-edge` edge and 10px corners. The word is 11px at weight 600, line-height
  15px, and ellipsises. The glyph is 18px in `--accent-text`. Hover gives `--bg-elev-2`; a press scales it to .97.
  The hover is kept to screens with a pointer that hovers (`@media (hover: hover)`), because Android's WebView keeps
  `:hover` on the last thing tapped (v1.9.72-t15). The rooms' hover gets the same guard. Mandarin has neither.
- **On a narrow phone**: the mini bar's picker sits 60px from the bar's right, which is 10px in from the screen's, so
  on a 320px screen 252px would cross the left edge. It is capped at `calc(100vw - 80px)`. Mandarin has no cap. The
  browser tests cannot show it: headless Chromium opens no window narrower than 500px.
- **The rooms**: as before (15px, 10px of padding, 8px corners).

Rouen's sizes scale with its text size setting (`--ui-chrome`), as every other piece of its chrome does: 11px is
written `calc(11px * var(--ui-chrome, 1))`. Mandarin has no such setting. This is the one difference in the numbers.

## 3. The light theme

Mandarin has only dark palettes. Rouen also has **Brass light**. The rule "the page's ground at .97" settles its value:

| Theme | `--picker-bg` |
|---|---|
| Graphite and Brass (dark), and a page with no theme set (`:root`, as `style.css`) | `rgba(23,25,28,.97)` (`--bg` `#17191c`, as Mandarin's hifi) |
| Brass light | `rgba(247,244,237,.97)` (`--bg` `#f7f4ed`) |

Every other colour comes from the theme's own variables (`--glass-edge`, `--panel-hairline`, `--bg-elev`,
`--bg-elev-2`, `--accent-text`, `--accent-soft`, `--shadow-modal`), which both themes define.

## 4. Not taken

- **Mandarin's volume sheet restyle**, which its same item made. The owner asked for the zone picker.
- **`data-parity` attributes**: Mandarin's native-parity tooling reads them; Rouen has none.

## 5. Where the code is

- `public/zone-picker.js` (new): the picker's markup, written into both pickers before `app.js` starts. `index.html`
  and `album-view.js` keep empty pickers, so neither file grows.
- `public/zone-picker.css` (new): the look, plus the rooms' rules moved out of `style.css`. `style.css` keeps where
  each picker sits (position, the media rules) and loses the rules the old text rows used.
- Tests: `test/dom/zone-picker.test.js` (new) covers the order, the numbers and both themes in both pickers.
  `test/dom/device-power.test.js` now reads the full names from `aria-label`.
