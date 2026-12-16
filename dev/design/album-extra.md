# An album's Extra: more artwork, and the booklet

Read before working on an album page's Extra: what it shows, where the files come from (§2), how the server lists
and serves them (§3), and how the album page shows them at each size (§4), with the viewer (§5) and the booklet (§6).

## 1. The request (the owner, 2026-12-16, for the 2.1.2 builds)

> 2) If a user has a pdf booklet in their local folders, it would be good to view it.
> 3) Additional album cover artwork. … Phone: an Extra tab. Tablet portrait: a grid under the tracks. Landscape: an
> Extra button next to Share. A swipe viewer, full width in portrait and full height in landscape. The booklet tile
> has a booklet symbol and opens a paged PDF viewer.

Then, on where the files come from: "If a user puts their local storage mount into the docker command then the
additional artwork and booklet could come from there." That settles the source (§2): the music folder the docker
command mounts at `/music` (`-v …/MyMusic:/music:ro`), read-only, as the waveform, the credits' tags and the phone's
downloads already read it. Roon's own record of an album's other files is not used, and nothing is asked of Roon.

## 2. Where the files come from

- **The album's folder**, as the `/music` walk found it (`lib/labels/file-walk.js`: `localAlbumDirs`, album key →
  folder). The walk runs whenever `/music` is mounted, whether Labels is on or off. The folder is looked up as the
  credits and the downloads look it up: `albumDirOf(title, artist)` in `index.js` (the album's keys, then the title
  alone only when Roon gave no artist and only one folder matches).
- **A set of discs**: the walk records the folder that holds the audio, which for an album split into `CD1/`, `CD2/`
  (or `Disc 1`, `Disk 2`, `Disque 1`, `Disco 2`, any case, any separator) is one of the discs. When the found
  folder's name is a disc's, Extra reads its parent: the album's folder, where the booklet and the scans of a set
  are kept, with every disc inside it. The front cover is then left out of each disc's folder as well (§2, below).
- **Never the whole mount**: a folder that is `/music` itself or above it is refused (no Extra), as an album filed
  loose at the mount's top would otherwise list everyone's artwork.
- **What is read**: the folder and the folders inside it, two levels down (`Artwork/`, `Scans/`, `Booklet/`,
  `Scans/Disc 1/`…), at most 40 folders read. A folder inside it that holds audio is another album's (an artist's
  folder with their albums inside), and is passed over, unless it is one of this album's discs. Everything found is
  put in order (below) and then the first 200 kept, so a booklet is never lost behind 250 scans. Two kinds:
  - **artwork**: `.jpg`, `.jpeg`, `.png`, `.webp`, `.gif`, which every browser shows;
  - **booklets**: `.pdf`.
  Anything else (`.tif`, `.bmp`, the audio, `.cue`, `.log`) is left out.
- **Read into it, not asked**: the front cover is the album page's own picture, so the image at the folder's top named
  `cover`, `folder`, `front` or `album` (any case, any of the kinds above), and the same in a disc's folder, is left
  out. Only "additional" artwork is
  Extra's. A front cover in `Artwork/` or `Scans/` is a scan of the sleeve and stays.
- **Nothing to show, no Extra**: no `/music` mount (Rouen Lite has none), an album the walk didn't find (a TIDAL or
  Qobuz album, one outside the mount), or a folder with nothing but the front cover: the tab, the grid and the button
  are not there at all. No empty "Nothing extra" state.
- **Order**: booklets first, then artwork; within each, by folder (the album's own first), then by name in natural
  order (`page 2` before `page 10`).

## 3. The server (`lib/album-files.js`, `lib/album-thumbs.js`, `lib/routes/album-files.js`)

Named for what they serve, the album's files: `/api/album/extras` (`lib/routes/album-extras.js`) is already the
year, the review and the links, and a route one letter from it would be read for it.

- `GET /api/album/files?title=&artist=` → `{ items: [{ id, kind: "image" | "pdf", name, folder, bytes }] }`, empty when
  there is nothing (§2). `id` is the file's path inside the album's folder; `name` is its file name without the
  extension, for the tile's caption; `folder` is the subfolder it was in ("" for the album's own). Where the file is
  on disk is never sent.
- `GET /api/album/file?title=&artist=&id=` → the file itself, with its type and `X-Content-Type-Options: nosniff`,
  `Range` honoured (the booklet's viewer reads a long PDF in parts), cached privately by the browser for a day.
- `GET /api/album/file/thumb?title=&artist=&id=` → for artwork, a JPEG at most 480px on its long side, made once by
  ffmpeg (`ffmpeg-static`, as the waveform uses it; at most two at once, 20 seconds each) and kept in the data folder
  under `album-thumbs/`, named by the file's path, size and time, at most 200 MB (the least recently used go first).
  A scan of 20 MB is not sent to a phone to fill a tile. A picture of 256 KB or less is sent as it is, and so is one
  ffmpeg can't read (not tried again while the server runs; one that ran out of its 20 seconds, on a busy server, is
  tried again next time). A booklet has no thumbnail: a 404.
- **Safe by construction**: `id` is looked up among the files the listing lists, never joined onto a path, so
  anything else (`../`, the front cover, an audio file, another album's) is a 404. The listing skips links and names
  starting with a dot, and a listed file is served only while it lies inside the album's folder once every link is
  followed (`fs.realpath` of both), should it be swapped for a link after it was listed. The mount is read-only;
  nothing is written to it.
- The folders are read without blocking the server (`fs.promises`), so a slow or network-mounted `/music` holds up
  only the album page that asked. The listing is kept per folder for ten minutes, or until the folder's own time
  changes, so an album opened twice is read once.

## 4. On the album page (`public/album-extra.js`)

Asked once the album page has the album's title and artist, from `public/album-extra.js` (loaded by `album-view.js`
beside the versions; its look is `album-extra.css`). Nothing shows until the answer has items, and a read that fails
shows nothing. The same album is asked once while its page stays open.

| Screen | Extra |
|---|---|
| A phone upright (the tabs, `album-phone.md` §3) | An **EXTRA** tab, last, after VERSIONS when that is there. The tab is the grid. |
| A tablet upright, and any page 720px or wider held upright | **Extra**, a section **under the tracks**, in their column: its heading, then the grid. |
| Any screen 720px or wider held on its side: the three columns (`album-view-landscape.md`), a phone on its side, a desktop window | An **Extra** button in the top-right corner, **beside Share**, the same size and look (two pictures, one behind the other). It opens the viewer at the first item, a booklet when the album has one (§5). While tracks are being chosen the selection's menu has that place, and the button gives way to it. |

**The grid**: square tiles, three across on a phone and four on a tablet, each the thumbnail (`object-fit: cover`),
its name under it in one line cut with an ellipsis. **A booklet's tile** is the booklet symbol (an open book, drawn
in the page's brass like the other icons) over the PDF's name, as there is no thumbnail to show. A tap on a tile
opens the viewer at that item, and a booklet's tile the booklet itself (§6).

## 5. The viewer

A layer over the album page, black, the item centred and as big as it fits: **full width in portrait, full height in
landscape** (`object-fit: contain` within the screen less the safe areas).

- **Every item is a slide**, in the listing's order, so a booklet comes first. A booklet's slide is its symbol, its name
  and an **Open booklet** button, which opens the booklet (§6); with the grid hidden on a screen held on its side, this
  is the way to a booklet there (the owner, 2026-12-16: "First slide in the viewer"). The count counts it.
- **Swipe** left and right through the album's artwork (a finger that drags the item, which snaps to the next past a
  quarter of the width or on a flick), the arrow keys on a keyboard, and a count at the foot ("3 of 12").
- **‹** at the top left closes it, as every Back in Rouen (2.1.2-t1); Escape and Android's back close it too
  (`app-back.js`, before the album page itself), and focus goes back to the tile or button it was opened from. Tab
  stays on ‹. Closing the album page, or Now playing opening over it, closes the viewer.
- The full file is loaded for the item shown and the ones either side of it; the grid's thumbnails stand in until
  each has come.
- Pinch to zoom is the browser's own, on the item shown (`touch-action: pinch-zoom`); a swipe while zoomed pans
  (the viewer turns no page while `visualViewport.scale` is above 1). Whether the Rouen apps' WebView zooms is
  device-only behaviour, not testable here.

## 6. The booklet

A booklet's tile, or its slide's Open booklet, opens the **booklet viewer**: the PDF paged, one page at a time, as big
as it fits (full width in portrait, full height in landscape), swiped like the artwork (the same drag, flick, arrow
keys), with "Page 3 of 24" at the foot and ‹ to close. It lies over the page, and over the artwork viewer when opened
from it; ‹, Escape and Android's back (`app-back.js`, before the artwork viewer) close it alone, and focus goes back
to the tile or the button it was opened from. Closing the album page, or Now playing opening over it, closes it too.

- Drawn by **pdf.js** (`pdfjs-dist` 6.5.438, Mozilla's, Apache-2.0), its legacy build (the one for older browsers and
  WebViews), kept in `public/vendor/pdfjs/` as published: `pdf.min.mjs`, `pdf.worker.min.mjs`, and the decoders of
  `wasm/` for JPEG 2000, JBIG2 and colour profiles (`openjpeg.wasm`, `jbig2.wasm`, `qcms_bg.wasm`), each with its
  licence. Not the fonts or the character maps: a booklet is pictures, or carries its fonts, and a font it lacks is the
  device's own. Loaded only when a booklet is opened (`import()`), never with the page. Browsers' own PDF viewers can't
  be used: Android's WebView, which the Rouen apps are, has none. To move to a newer pdf.js: `npm pack pdfjs-dist@<v>`
  and the same files from `legacy/build/` and `wasm/`, the version named here.
- **Not in the phone's copy of the page** (`phone-page.md` §3.1): `vendor/` is left out of `/api/page/files`, so
  Rouen for Android fetches pdf.js from Rouen the first time a booklet is opened rather than with every new version,
  and Rouen sends `.mjs` as JavaScript, which the app's copy can't (it answers a type it doesn't know as bytes, and a
  WebView runs no module sent so).
- **Read in parts**: the first megabyte, then only the parts the pages shown need (HTTP `Range`, through the page's own
  `fetch`, pdf.js's `PDFDataRangeTransport`), so a 60 MB booklet of scans shows its first page without waiting for
  the rest, and pages never looked at are never fetched. A server that sends the whole file answers the first ask
  whole, and that is used.
- Each page is drawn at the screen's own pixel density, at most 4096 pixels on a side; the pages either side are
  drawn ahead, and pages two or more away are let go, with what pdf.js keeps for them (their pictures read, their
  drawing's steps: `cleanup()`), so a long booklet holds a phone's memory to three.
- A PDF that can't be read says so in the viewer ("This booklet couldn't be opened"), and the viewer stays closable.
  A part of it that doesn't come is asked again, after half a second and then two, before the viewer says the same.
  A page that can't be drawn (a canvas the device won't give, a page pdf.js can't read) says so on its own slide
  ("This page couldn't be drawn"), the rest of the booklet carrying on, and is tried again when turned to. Each is
  said over a dark veil, readable over a white page. While the first page is coming, "Opening the booklet…".

## 7. Builds

- **2.1.2-t4**: §2–§5, the server and the page: the tab, the grid, the button and the artwork viewer. The listing
  carries booklets, but the page leaves them out until t5: a PDF opened in a new tab shows nothing in the Android
  apps.
- **2.1.2-t5**: §6, the booklet tiles, the booklet's slide in the viewer and the booklet viewer.

## 8. Not in these builds

Roon's own aux files (what Roon's apps show as an album's other files) through the private protocol: not needed while
the mount is the source, and nothing of it is proven (`roon-native.md`). Extra for a streaming album: the services
send no booklets.
