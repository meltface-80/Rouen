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

Then, after 2.1.2-t5 (the owner, 2026-12-16): "Extra must be able to scan folders within the albums folders. Must be
able to show any image file. Name irrelevant. Any picture file format." And: "All image file formats regardless of
their names should show that are either within the folder with the tracks or a folder within the tracks folder."
That is 2.1.2-t7 (§2, §3.1): every folder inside, but another album's; every picture, the front cover too; every
format.

## 2. Where the files come from

- **The album's folder**, as the `/music` walk found it (`lib/labels/file-walk.js`: `localAlbumDirs`, album key →
  folder). The walk runs whenever `/music` is mounted, whether Labels is on or off. The folder is looked up as the
  credits and the downloads look it up: `albumDirOf(title, artist)`, `lib/labels/local-dirs.js` since 2.1.4-t3 (the
  album's keys, then the title alone only when Roon gave no artist and only one folder matches).
  - **While a walk runs** (2.1.4-t3, `music-folder.md`): an album the walk's record hasn't is also looked for, by its
    keys alone, among the folders the running walk has found so far. A first walk over a network share can take hours
    (one took 1 h 46 min over 85,135 folders), and until 2.1.4-t3 no album had an Extra until it ended.
- **A set of discs**: the walk records the folder that holds the audio, which for an album split into `CD1/`, `CD2/`
  (or `Disc 1`, `Disk 2`, `Disque 1`, `Disco 2`, any case, any separator) is one of the discs. When the found
  folder's name is a disc's, Extra reads its parent: the album's folder, where the booklet and the scans of a set
  are kept, with every disc inside it, each disc's pictures read with the rest.
  - **A disc named anywhere in its folder's name** (2.1.3-t2, the owner: "Toys in the Attic (CD3)", "Need this to be
    a catch all feature"): `CD`, `Disc`, `Disk` or `Disque` not within a word, then the disc's number from 1 to 999,
    any case, a space, `-`, `_`, `.` or `#` between or none (`Pump (cd 2)`, `[Disc 3]`, `Rocks - CD 04`); `13CD Box
    Set`, `Abcd 2`, `Disco Inferno` and `Disc 2000` are none. Such a folder's parent is read only when it is a set's:
    no music of its own, and two or more folders with music, every one named as a disc, no two of one number. An
    artist's folder holding `Pump (CD1)` and `Pump (CD2)` beside `Get a Grip`, or two sets side by side, is none:
    the disc's own folder is read, as before 2.1.3-t2. A name that starts as a disc's (`CD1`) needs no such look.
- **Never the whole mount**: a folder that is `/music` itself or above it is refused (no Extra), as an album filed
  loose at the mount's top would otherwise list everyone's artwork.
- **What is read** (2.1.2-t7): the folder and every folder inside it, at any depth, nearer folders first (the album's
  own, then each folder inside it, then the folders inside those), at most 200 folders read; until 2.1.2-t7 the
  reading stopped two levels down at 40 folders. Everything found is put in order (below) and then the first 500
  kept, so a booklet is never lost behind 600 scans. Left out, with everything inside it:
  - **another album's folder**: one holding music of its own that isn't one of the album's discs (by its name, as
    above; in a folder with music of its own only a name that starts as a disc's is one, so `Artist/Pump (CD2)`
    beside the tracks loose in `Artist` is another album's). An album whose tracks lie loose in its artist's folder, beside that artist's albums' folders, would
    otherwise show all their covers and scans (the review of 2.1.2-t7). A folder of bonus tracks under another name
    is passed over with them;
  - **a NAS's or a disk's own folders**: `@eaDir` (Synology's thumbnails, a folder of them for every file), `#recycle`,
    `#snapshot`, `$RECYCLE.BIN`, `System Volume Information` and `lost+found`, any case.
  Two kinds:
  - **pictures**: every picture file, whatever its name and whatever its format, known by its extension (§3.1);
  - **booklets**: `.pdf`.
  Anything else (the audio, `.cue`, `.log`, `.txt`, `.nfo`) is left out.
- **The front cover too** (2.1.2-t7, the owner: "Name irrelevant"): a picture named `cover`, `folder`, `front` or
  `album` is listed like any other. Until 2.1.2-t7 the one at the folder's top (and at a disc's) was left out as the
  album page's own picture.
- **Nothing to show, no Extra**: no `/music` mount (Rouen Lite has none; on the Windows install, until a folder is
  chosen in Setup → Music folder, `music-folder.md`; on Docker, with no `-v` line or one naming no music, which
  Setup → Music folder says since 2.1.4-t1), an album the walk didn't find (a TIDAL or
  Qobuz album, one outside the mount), or a folder with no picture and no booklet in it or in any folder inside it:
  the tab, the grid and the button are not there at all. No empty "Nothing extra" state. An album whose folder holds
  only its front cover has an Extra of one picture.
  - **But for a first walk still running** (2.1.4-t3): while there is no walk's record and the running walk hasn't
    reached the album, Extra says so (§4) instead of being left out, as it can't yet tell an album with nothing from
    one not reached. Once a record is there (a walk has ended once), an album it lacks has no Extra, as above, while a
    later walk runs.
- **Order**: booklets first, then pictures; within each, by folder (the album's own first), then by name in natural
  order (`page 2` before `page 10`).

## 3. The server (`lib/album-files.js`, `lib/album-thumbs.js`, `lib/routes/album-files.js`)

Named for what they serve, the album's files: `/api/album/extras` (`lib/routes/album-extras.js`) is already the
year, the review and the links, and a route one letter from it would be read for it.

- `GET /api/album/files?title=&artist=` → `{ items: [{ id, kind: "image" | "pdf", name, folder, bytes, show }] }`, empty
  when there is nothing (§2). `id` is the file's path inside the album's folder; `name` is its file name without the
  extension, for the tile's caption; `folder` is the subfolder it was in ("" for the album's own); `show`, a picture's
  only, is how the page shows it: `"file"`, the file itself, or `"jpeg"`, the server's JPEG of it (§3.1). Where the
  file is on disk is never sent.
  - **`reading: { folders, of }`** (2.1.4-t3), beside the empty `items`, only when the album's folder isn't found,
    there is no walk's record yet and a walk is running: `folders` is how many of the walk's album folders (those with
    music) it has read, `of` how many it found, 0 while it is still finding them. `lib/labels/file-walk.js` keeps the
    count (`walkSoFar()`); `index.js` gives it only while the record is empty.
- `GET /api/album/file?title=&artist=&id=` → the file itself, with its type, `X-Content-Type-Options: nosniff` and
  `Content-Security-Policy: sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'` (an SVG opened on
  its own, or any file a browser is sent to, runs nothing and reaches nothing: 2.1.2-t7), `Range` honoured (the booklet's viewer reads a long PDF in parts), cached privately by the browser for a day.
- `GET /api/album/file/thumb?title=&artist=&id=` → for artwork, a JPEG at most 480px on its long side, made once by
  ffmpeg (`ffmpeg-static`, as the waveform uses it; at most two at once, 20 seconds each) and kept in the data folder
  under `album-thumbs/`, named by the file's path, size and time, at most 200 MB (the least recently used go first).
  A scan of 20 MB is not sent to a phone to fill a tile. A picture in a format every browser shows (§3.1's first
  group) is sent as it is when it is 256 KB or less, when ffmpeg can't read it (not tried again while the server
  runs; one that ran out of its 20 seconds, on a busy server, is tried again next time), and when ffmpeg is never given
  it (AVIF, SVG). Any other picture's tile is only ever the JPEG, however small the picture: a 404 when it can't be
  made, so the tile shows the picture symbol (§4) and a 60 MB raw file or a PSD ffmpeg can't read is never sent to
  fill a tile (the review of 2.1.2-t7). A picture is never made bigger than it is. A booklet has no thumbnail: a 404.
- `GET /api/album/file/view?title=&artist=&id=` (2.1.2-t7) → a picture as a JPEG at most 3200px on its long side,
  never made bigger than it is, for the viewer (§5): made by ffmpeg as a thumbnail is (two at once, but given two
  minutes each: a 250 MB scan on a small server takes longer than a thumbnail's 20 seconds, and one that runs out is
  tried again on the next ask), kept under `album-views/` beside `album-thumbs/`, at most 200 MB of its own, the least recently
  used going first. Whatever the picture's size: the page asks for it only for a picture it can't show as it is. A
  404 when ffmpeg can't make one (not tried again while the server runs), for one ffmpeg is never given (§3.1), and
  for a booklet.
- `GET /api/album/file/pages` and `/api/album/file/page` (2.1.2-t18): a booklet's pages as pictures, §6.2.
- **Safe by construction**: `id` is looked up among the files the listing lists, never joined onto a path, so
  anything else (`../`, the front cover, an audio file, another album's) is a 404. The listing skips links and names
  starting with a dot, and a listed file is served only while it lies inside the album's folder once every link is
  followed (`fs.realpath` of both), should it be swapped for a link after it was listed. The mount is read-only;
  nothing is written to it.
- The folders are read without blocking the server (`fs.promises`), so a slow or network-mounted `/music` holds up
  only the album page that asked. The listing is kept per folder for ten minutes, or until the folder's own time
  changes, so an album opened twice is read once.

### 3.1 Every picture format (2.1.2-t7)

A picture is known by its extension, any case. Three groups, set in `lib/album-files.js`:

| Group | Extensions | `show` | The server's JPEG |
|---|---|---|---|
| **Shown as they are**: every browser the Rouen apps and a current Safari, Chrome or Firefox use shows them | `jpg` `jpeg` `jpe` `jfif` `pjpeg` `pjp` `png` `apng` `gif` `webp` `avif` `bmp` `dib` `ico` `cur` `svg` | `"file"` | made when asked, but for AVIF and SVG (below) |
| **Shown through the server's JPEG**: ffmpeg reads them, and no browser, or not every one, does | `tif` `tiff` `psd` `tga` `icb` `vda` `vst` `jp2` `j2k` `j2c` `jpc` `jpf` `jpx` `jpm` `jls` `dds` `exr` `hdr` `pcx` `pnm` `ppm` `pgm` `pbm` `pam` `pfm` `sgi` `rgb` `rgba` `bw` `ras` `sun` `qoi` `xbm` `xpm` `xwd` `dpx` `fits` `fit` `fts` `pcd` `dng` | `"jpeg"` | yes |
| **Tried by the browser as they are**: some browsers show them (Safari shows JPEG XL and HEIC), and ffmpeg 7.0 can't read them, or not whole | `jxl` `heic` `heif` `hif` `jxr` `wdp` `hdp` and a camera's own raw files: `cr2` `cr3` `crw` `nef` `nrw` `arw` `srf` `sr2` `orf` `rw2` `raf` `pef` `srw` `x3f` `3fr` `erf` `kdc` `mrw` `mef` `mos` `dcr` `rwl` `iiq` | `"file"` | made when asked, but for HEIC and HEIF |

- **Never given to ffmpeg**: HEIC, HEIF and AVIF, whose pictures are often a grid of tiles that ffmpeg 7.0 reads only a
  part of (a corner of the picture, shown as if whole, is worse than none), and SVG, which it can't read: AVIF's and
  SVG's thumbnail is the file itself, HEIC's and HEIF's is none (the picture symbol; the viewer still tries the file,
  which Safari shows), and none of them has a JPEG of the server's.
- **The page tries one way, then the other** (§4, §5): a picture shown `"file"` asks for the file, and when the
  browser can't show it, the server's JPEG; one shown `"jpeg"` the other way round (Safari shows a TIFF that ffmpeg
  can't read). When neither shows, the page says so (§5): no picture is left out of the listing for its format.
- Formats are added to a group when a user's folder holds one; an extension in no group is not a picture.

## 4. On the album page (`public/album-extra.js`)

Asked once the album page has the album's title and artist, from `public/album-extra.js` (loaded by `album-view.js`
beside the versions; its look is `album-extra.css`). Nothing shows until the answer has items, and a read that fails
shows nothing. The same album is asked once while its page stays open, but for the reading state below.

| Screen | Extra |
|---|---|
| A phone upright (the tabs, `album-phone.md` §3) | An **EXTRA** tab, last, after VERSIONS when that is there. The tab is the grid. |
| A tablet upright, and any page 720px or wider held upright | **Extra**, a section **under the tracks**, in their column: its heading, then the grid. |
| Any screen 720px or wider held on its side: the three columns (`album-view-landscape.md`), a phone on its side, a desktop window | An **Extra** button in the top-right corner, **beside Share**, the same size and look (two pictures, one behind the other). It opens the viewer at the first item, a booklet when the album has one (§5). While tracks are being chosen the selection's menu has that place, and the button gives way to it. |

**The grid**: square tiles, three across on a phone and four on a tablet, each the thumbnail (`object-fit: cover`),
its name under it in one line cut with an ellipsis. **A booklet's tile** is the booklet symbol (an open book, drawn
in the page's brass like the other icons) over the PDF's name, as there is no thumbnail to show. A tap on a tile
opens the viewer at that item, and a booklet's tile the booklet itself (§6). **A picture whose thumbnail can't be
shown** (2.1.2-t7: a format the device can't show that ffmpeg couldn't make small) is the picture symbol (a frame
with a hill and a sun, drawn like the booklet's) over its name, and opens the viewer like any other.

**Still reading the music folder** (2.1.4-t3; the answer has `reading`, §3): one line in the page's dim text,
"Rouen is still reading your music folder (1,234 of 5,678 album folders). This album's pictures and booklets show
here once its folder is read.", the count left out while `of` is 0. Where it shows:

| Screen | The line |
|---|---|
| A phone upright | The **EXTRA** tab is there, and the tab is the line. |
| 720px or wider held upright | The **Extra** section under the tracks: its heading, then the line. |
| The three columns | The **Extra** section, in the column beside the tracks: its heading, then the line. No button until there is something to open. |

The album is asked again every 30 seconds while its page stays open, and again on coming back from Now playing.
When the answer has items, the grid (and in the three columns the button) take the line's place and the asking
stops; when it has neither items nor `reading` (the walk ended without the album, or the read failed), Extra goes,
as for any album with nothing (§2). A page closed, or turned to another album, stops the asking.

## 5. The viewer

A layer over the album page, black, the item centred and as big as it fits: **full width in portrait, full height in
landscape** (`object-fit: contain` within the screen less the safe areas).

- **Every item is a slide**, in the listing's order, so a booklet comes first. A booklet's slide is its symbol, its name
  and an **Open booklet** button, which opens the booklet (§6); with the grid hidden on a screen held on its side, this
  is the way to a booklet there (the owner, 2026-12-16: "First slide in the viewer"). The count counts it.
- **Swipe** left and right through the album's artwork (a finger that drags the item, which snaps to the next past a
  quarter of the width or on a flick), the arrow keys on a keyboard, and a count at the foot ("3 of 12"). A mouse's
  drag is the same drag.
- **‹ ›** at the sides on anything but a touch screen: a desktop, a laptop, a TV with a mouse or with its remote, the
  same rule as the album page's own (`album-view-landscape.md` §4.2: not a pointer that is coarse and doesn't hover).
  The owner, 2026-12-17, from the TV: "desktops need < and > on either side of the screen. Enough to be visible but
  not to get in the way of what's showing, like a full screen pdf" (2.1.3-t4). A round button at the middle of each
  side, inside the safe areas: dark and faint over what is shown, whole when the pointer is on it. The previous on the
  left, the next on the right; none past either end, and none with one item. A press turns as a swipe does. Not in
  the Tab order, and a press leaves the focus where it was: the arrow keys do the same. A touch screen shows none.
- **‹** at the top left closes it, as every Back in Rouen (2.1.2-t1); Escape and Android's back close it too
  (`app-back.js`, before the album page itself), and focus goes back to the tile or button it was opened from. Tab
  stays on ‹. Closing the album page, or Now playing opening over it, closes the viewer.
- The full file is loaded for the item shown and the ones either side of it; the grid's thumbnails stand in until
  each has come. "The full file" is, by the picture's `show` (§3.1), the file, then the server's JPEG when the browser
  can't show the file; or the server's JPEG, then the file.
- **A picture that can't be shown** (2.1.2-t7): when neither way shows it and its thumbnail didn't either, its slide
  says so: the picture symbol, its name, and "This picture can't be shown here (.jxl)" with its extension. It stays
  in the count and the swipe. A thumbnail that did show stays on its slide.
- Pinch to zoom is the browser's own, on the item shown (`touch-action: pinch-zoom`); a swipe while zoomed pans
  (the viewer turns no page while `visualViewport.scale` is above 1). Whether the Rouen apps' WebView zooms is
  device-only behaviour, not testable here.

## 6. The booklet

A booklet's tile, or its slide's Open booklet, opens the **booklet viewer**: the PDF paged, one page at a time, as big
as it fits (full width in portrait, full height in landscape), swiped like the artwork (the same drag, flick, arrow
keys, and ‹ › at the sides on anything but a touch screen, §5: none while it opens, nor over "couldn't be opened"),
with "Page 3 of 24" at the foot and ‹ to close. It lies over the page, and over the artwork viewer when opened from it;
‹, Escape and Android's back (`app-back.js`, before the artwork viewer) close it alone, and focus goes back to the tile
or the button it was opened from. Closing the album page, or Now playing opening over it, closes it too.

- Drawn by **pdf.js** (`pdfjs-dist`, Mozilla's, Apache-2.0), its legacy builds (the ones for older browsers and
  WebViews), two of them (§6.1): 6.5.438 in `public/vendor/pdfjs/` and 5.7.284 in `public/vendor/pdfjs-5/`, each kept
  as published: `pdf.min.mjs`, `pdf.worker.min.mjs`, and the decoders of `wasm/` for JPEG 2000, JBIG2 and colour
  profiles (`openjpeg.wasm`, `jbig2.wasm`, `qcms_bg.wasm`), each with its licence. Not the fonts or the character
  maps: a booklet is pictures, or carries its fonts, and a font it lacks is the device's own. Loaded only when a
  booklet is opened (`import()`), never with the page. Browsers' own PDF viewers can't be used: Android's WebView,
  which the Rouen apps are, has none, and a booklet always opens in Rouen, never in another app (the owner,
  2026-12-17). To move to a newer pdf.js: `npm pack pdfjs-dist@<v>` and the same files from `legacy/build/` and
  `wasm/`, the version named here; `pdfjs-5/` only to a newer release whose legacy build is still made for Safari 16.4
  (its `package.json`'s browserslist).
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

### 6.1 Older browsers (2.1.2-t18)

The owner, 2026-12-17: a booklet didn't open on an iPad on iPadOS 16, in Safari or in Chrome (WebKit too): "This
booklet couldn't be opened". pdf.js 6.5's legacy build is made for Safari 18 and Chrome 125, and calls
`Promise.withResolvers`, `AbortSignal.any` and `ArrayBuffer.prototype.transfer` as the browser has them, without
bringing its own; Safari before 17.4 has none of them. The owner's answer: an older pdf.js for iPadOS 16.5 on, then
the server's pictures of the pages (§6.2), and always in Rouen.

- **Two builds, in order**: 6.5 only where the browser has all three of its own and `URL.parse` too (Safari 18,
  Chrome 126 on: what 6.5 is made for, where it was tried; Safari 17.4 to 17.7 and Chrome 119 to 125 have the three
  but are older than that, and are given 5.7), read once when the viewer's script loads, before either build has run
  (5.7 adds them where they were missing); then 5.7.
  5.7.284 is the newest pdf.js whose legacy build is made for Safari 16.4 and Chrome 118, and it brings its own of
  those three and of everything newer it calls.
- A build that can't load here, or can't open the booklet, gives way to the next; where none can, the server's
  pictures. The first megabyte is asked once, whichever build reads it: each is given its own copy, as a build hands
  what it is given to its worker. A build given up is stopped, its worker ended, and any part it asked for that comes
  later is dropped, so it can't touch the next build's booklet. A build is tried again for each booklet: one that couldn't open one booklet may open
  the next.
- Safari before 16.4 (iPadOS 16.0 to 16.3) runs neither build, and is shown the server's pictures.

### 6.2 The server's pictures (`lib/album-booklet-pages.js`, 2.1.2-t18)

- `GET /api/album/file/pages?title=&artist=&id=` → `{ pages: n }`, for a booklet the listing lists (any other id, a
  picture, or a path is a 404, as for the file). Counted by poppler's `pdfinfo` (20 seconds), kept by the file's path,
  size and time; a 404 when poppler can't say, which is asked again next time.
- `GET /api/album/file/page?title=&artist=&id=&n=&side=` → page n as a JPEG, its long side `side` rounded up to one of
  1024, 1600, 2400, 3200 and 4096 (at most 4096), so a picture made once serves every screen near that size. Made by
  poppler's `pdftoppm` (`-scale-to`, quality 85; 60 seconds), sent as the files are (§3), and kept as the views are
  (`lib/album-thumbs.js`, under `album-pages/` beside `album-thumbs/`, named by the file's path, size and time, the
  page and the side; at most 200 MB of its own, the least recently used going first; two made at once). One poppler
  couldn't make is a 404 and not tried again while the server runs; one that ran out of time is tried again. A page
  past the booklet's last, or an `n` or `side` that isn't a plain number, is a 404 that never reaches poppler.
- `poppler-utils` is in the image (`Dockerfile`), so it comes with a new image, not with the in-app update (which
  copies Rouen into the running container): a container last pulled before 2.1.2-t18 has no poppler until the image is
  pulled again. Rouen Lite and Windows have none. Where there is none, both routes answer 404 and the viewer says the
  booklet couldn't be opened; Lite's WebView is Android's Chrome, which runs pdf.js, and only an iPad before iPadOS
  16.4 needs the pictures at all.
- **In the viewer**: the page count, then each page asked as it would be drawn, the room it has times the screen's
  density giving the side, and shown as an `<img>` in the slide, sized as a drawn page is. The same pages are near (the
  one shown and either side), the same are let go (the ask stopped, the picture's blob given back), and a page whose
  picture doesn't come says so on its own slide and is asked again when turned to. Read through the page's own
  `fetch`, so the phone's copy of the page (phone-page.md) asks Rouen as it does for the file.

## 7. Builds

- **2.1.2-t4**: §2–§5, the server and the page: the tab, the grid, the button and the artwork viewer. The listing
  carries booklets, but the page leaves them out until t5: a PDF opened in a new tab shows nothing in the Android
  apps.
- **2.1.2-t5**: §6, the booklet tiles, the booklet's slide in the viewer and the booklet viewer.
- **2.1.2-t7**: every folder inside the album's, every picture whatever its name, every format (§2, §3.1), the
  server's JPEG of a picture (§3), and what the page shows of one it can't (§4, §5).
- **2.1.2-t18**: older browsers (§6.1): pdf.js 5.7 beside 6.5, and the server's pictures of a booklet's pages (§6.2).
- **2.1.4-t3**: a running first walk's folders (§2), the `reading` field (§3) and the page's line (§4).

## 8. Not in these builds

Roon's own aux files (what Roon's apps show as an album's other files) through the private protocol: not needed while
the mount is the source, and nothing of it is proven (`roon-native.md`). Extra for a streaming album: the services
send no booklets.
