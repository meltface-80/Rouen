# The Shelf as rows on an upright phone or tablet

Status: built in 2.0.9-t6.

The owner (2026-12-11), item 3 of the list before the next release to `main`:

> shelf - android apps (Roeun and Rouen Lite) and portrait screens change to a vertical shelf like Mandarin

## 1. What it is

Mandarin's (its item 569, from Mallard's items 250, 252 and 256), ported unchanged: on a phone or a tablet held
upright the Shelf is a list down the screen, swiped up and down, instead of the 3D shelf. Each album is a row, a spine
lying down: a small cover at the left, the artist over the album, and at the right edge the genre over
"quality • year". There is no big cover in the middle. A tap on a row opens the album view, as a tap on the case in
front does. (Since 2.1.2-t2 that is the remote's own album page, opened at once from a row: `album-view.md` §7.)

The album in front is marked (a brass edge) and is at the top of the list on entering. While the shelf moves on its own
(the bar's Spin, a key, the playing record brought to the front) the list follows it, the album in front in the middle,
until it lands. The gestures' help waits until the shelf is the 3D one again. Only the rows on screen, and a few either
side, are drawn.

## 2. Where

Mandarin's rule, by the window's size alone:

- **A phone upright:** narrower than 600 and half again as tall as wide.
- **A tablet upright:** 600 wide or more and a quarter again as tall as wide.

Landscape, an opened fold (nearly square), a flip phone's outer screen and a desktop keep the 3D shelf. Turning the
device switches between the two.

**Rouen for Android and Rouen Lite** show this same page in their window, so they follow the same rule: rows on a phone
held upright, the 3D shelf on its side. Nothing in the page asks which app it is in. (Mandarin's Android app draws its
own Shelf with the same rule; Rouen's apps have no Shelf of their own.)

## 3. Where the code is

- `public/shelf-rows.js` (new, Mandarin's): the rule (`ShelfRows.on`, `.page`), the list, and following the shelf.
- `public/shelf-rows.css` (new, Mandarin's): `html.shelf-rows`. One departure from Mandarin's copy: the stage, kept
  over the list for its note, shares the list's cell above the bar (the Shelf is a grid while it is rows). Mandarin's
  places it by the bar's `--foot-h`, which `layout()` writes from the stage's own ResizeObserver, so the stage resized
  itself inside that callback ("ResizeObserver loop completed with undelivered notifications" on an upright tablet).
- `public/shelf.html`: `#rows` after the stage, the stylesheet and the script before `shelf.js`.
- `public/shelf.js`: made with the page's hub (one line, the file's length unchanged).

## 4. Tests

- `test/unit/shelf-rows-rule.test.js`: Mandarin's table of screens, where the list stands, and the page's wiring.
- `test/dom/shelf-rows.test.js`: an upright phone and tablet are rows (the album in front marked and at the top, a row
  its cover, names and genre, a tap opening it, the stage over the list whatever `--foot-h` says); on its side and on a
  desktop, the 3D shelf.
- The 3D shelf's checks that ran on an upright phone (v1.9.66's turned case and bar, v1.9.69-t1's spine numbers,
  v1.9.68's tall card) run on a narrow near-square screen, 520×775, which keeps the 3D shelf. There the tall card is
  not twice the cover's height as it was at 390×844, so v1.9.68's check asks for more than 1.75 times.
- Tests that open an album from the Shelf at an upright size tap the row in front, as a person does there: the
  stage's cases are hidden and take no taps while it is rows.
