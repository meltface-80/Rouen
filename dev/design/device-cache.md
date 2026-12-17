# What the apps keep on the phone: track lists, the Library wall, covers

**Status: designed (2026-12-15); builds D1 to D3 below, in order. D1 built in 2.0.10-t41, D2 in 2.0.10-t42, D3 in 2.0.10-t43.** It takes up
`phone-page.md` §3.4's "a later step" (keeping the screens' data on the phone), and puts that design's S3 (the cover
cache) in order with it.

## 1. The owner's words (2026-12-15)

> "The apps need better caching for covers, track lists and UI elements"

## 2. What is kept today

- **The page's files (the screens themselves).** Rouen for Android serves them from the phone since 2.0.9-t24
  (`phone-page.md` §3.1, S1). Rouen Lite serves them from its own server on the phone. A browser asks Rouen for each one
  at every load (`no-cache`, so a release is never mixed with an older one). Nothing to change here in these builds.
- **Home's rows** are kept in the page (`rra-home-cache-v1`, `app.js`): drawn at once on opening, then read again
  behind.
- **An album's track list is not kept.** Opening an album shows "Loading…" and an empty list until `/api/album` answers,
  every time, the same album or not (`fetchAlbumDetail`). Away from home that answer crosses Tailscale; at home it
  waits on Roon's own reading of the album.
- **The Library wall is not kept.** Opening it clears the grid until its first page answers (`fetchLibraryPage`).
- **Covers.** Rouen sends every cover as never changing ("immutable", a week). Rouen's server keeps each album's 500px
  tile on its disk and recent covers in memory (`lib/covers.js`). On the phone, only the WebView's own cache keeps them,
  and it is small and shared with everything else the page loads. The album view (800px) and Now playing ask for sizes
  the server keeps only in memory.

## 3. What changes

### 3.1 Track lists (D1, 2.0.10-t41)

- **Kept:** each album's track list as last read whole: the rows' titles and their second lines. It is kept under the
  album as it was opened: its title and artist (the identity `/api/album` is asked with), and its cover's key when it
  has one, so that albums of one title by one artist (a self-titled run) are kept apart. A suggestion opened without a
  cover is kept as it was opened, though the answer names its cover. Kept in the page (`localStorage`), so in every
  client: Rouen for Android, Rouen Lite, a browser. A box set's own list (`box-sets.md` §3, 2.1.2) also keeps each
  row's disc and the box's discs, so its kept rows show under their discs' lines; a disc's own page keeps its rows
  alone, under its own key.
- **Not kept:** an answer that is short (`partial`), empty, or read while the library was changing (`library_moved`).
  These are already shown as not whole, and the next opening asks again.
- **Shown at once:** opening an album that has a kept list draws that list straight away, with the same rows as the
  live one. The action row stays at "Loading…" until the live answer comes.
- **Then the live answer, always.** `/api/album` is asked as now. Its rows replace the kept ones only when they differ.
  When they are the same, the rows on screen stay, so nothing flickers and a row already opened stays open. Rows drawn
  again, or taken away (an answer with no tracks), end a selection begun on the kept rows, because its places may no
  longer be the same tracks. The live list is then kept in place of the old one.
- **A tap before the live answer** works on the kept rows as on live ones. A track's play names the track's place and
  title, and the server already checks both against the album as it is (`/api/play-track`). The album's own buttons
  wait for the live answer.
- **When the live answer fails,** the kept rows are taken away (ending a selection made on them) and the error is
  shown as now, so a list is never left standing for an album the server could not open. Rows already answered live
  stay through a later failure. On a 404 or 409 (the album is gone, or it is not what was asked for) the kept list is
  forgotten, even when another album is open by the time the answer comes.
- **Room:** the 300 albums opened last, and 1,000,000 characters between them (about 2 MB as the page's storage
  counts them), so the lists never crowd out what the rest of the page keeps there. The one opened longest ago goes
  first. A list over 50,000 characters (a box set with long credits) is not kept. When the page's storage is full all
  the same, the oldest are dropped one at a time until the new list fits; with every other one gone and still no room,
  it is not kept and the album opens as today.
- **Not a profile's:** a track list is the album's, the same for every profile. The hearts are read live, as now
  (`album-actions.js`).

### 3.2 The Library wall (D2, 2.0.10-t42)

- **Kept:** the wall's first page as last read, for the view it was read in: its sort, order and Focus
  (`libViewQuery`). Kept for the view in use only; another view's page replaces it. A live re-read of the wall (a
  revision its order reads moved) keeps its first page too. One page of 60 albums, about 20,000 characters.
- **Shown at once** when the wall opens in that view, or its view changes back to it (a "Starts with…" filter
  cleared), with its count. Then read again behind and repainted tile by tile (`paintRow`), as a live re-read already
  does: tiles that are the same stay, so nothing flickers and the scroll position is kept. A tile opened before the
  live page comes is opened by its title and artist, which the server already uses to find an album that moved.
- **Not kept** while Roon's library is still being read (`503`), from an error, or when the page is empty. Those take
  the kept page off the wall and say why, as before; the kept copy stays for the next opening. Nor a page read under a
  "Starts with…" filter: the filter is not kept with the view (`app.js`), so the wall never opens under one, and its
  page would only push out the one the wall opens with.
- **A profile's:** the wall's order can read the profile's plays (Most played, Focus on what was played), so the kept
  page is dropped with Home's kept rows when this device switches profile, or its own profile is removed
  (`profiles.js`).

### 3.3 Covers on the phone (D3, 2.0.10-t43)

As `phone-page.md` §3.3 (S3, with what was settled as it was built): Rouen for Android keeps every cover it is sent, for as long as Rouen says it may,
within the size chosen under **Settings → Downloads & Offline → Cover cache** (500 MB unless chosen). It answers the
page's cover requests from the phone, on Wi-Fi and on mobile data alike.

### 3.4 What stays as it is

- **Rouen Lite's covers.** Lite's server is on the phone and reads covers from Roon at home, so a cover never crosses
  the internet. Its WebView keeps them as Rouen's headers say, and its server keeps the 500px tiles on the phone's
  disk.
- **The data that changes while you look** (Now playing, the queue, hearts, the zones) is always read live.
- **A browser's page files:** still asked for at every load (§2).

## 4. Builds

Each build is tried on the owner's phone before the next.

1. **D1, track lists:** `public/track-cache.js` (keeping and reading the lists, and their room). The album view's
   track rows are moved out of `app.js` into `public/album-tracks.js` (drawing them, drawing kept ones, and the
   same-rows check), and `app.js` calls them.
2. **D2, the Library wall:** `public/lib-wall-pages.js`. The wall's page reads (`fetchLibraryPage`,
   `refreshLibraryWall`) are moved out of `app.js` into it, with the first page kept and drawn at once.
3. **D3, the cover cache:** `phone-page.md` §4's S3: `CoverCache.kt` (keeping, room, Rouen's headers), `PageImages.kt`
   (the page's image requests answered from it, beside `PageFiles`), `Api.image`, the `coverCacheMb` setting
   (`PhoneChoices`, `RouenPhone`: what it holds, Clear), and `public/cover-cache-setting.js` (the row).

## 5. Tests

- **D1 (unit):** keeping and reading a list; albums of one title and artist told apart by their covers; the room (the
  301st album pushes out the one opened longest ago, and a re-opened album moves to the front); the budget and a list
  too big to keep; storage full (only as many dropped as the new list needs; nothing kept and no throw when it still
  will not fit); what is not kept (short, empty, read while the library was changing).
- **D1 (DOM):**
  - a kept album opens with its rows before the answer comes;
  - the same rows live: the rows on screen stay (the same elements), and an open row stays open;
  - different rows live: the rows are redrawn and a selection is ended;
  - a failed answer: the kept rows go and a selection made on them ends; a 409 forgets the list, and so does a 404
    that comes once another album is open; live rows stay through a later failure;
  - an answer with no tracks after kept rows: the rows go and a selection ends;
  - a suggestion whose cover the answer names: kept, and drawn at once, as it was opened;
  - an album never kept opens as today.
- **D2 (unit):** the first page kept, for its view, and drawn at once the next time; the live page painted over it
  (the same tiles stay, a changed one drawn anew, a banner put up meanwhile cleared); another view's page not drawn,
  and replacing the kept one; a view changed while the kept page's live answer, or its body, was on its way; a 503, an
  error, an empty page and a "Starts with…" page never kept; a re-read keeping its first page only; a corrupt copy, full storage and blocked
  storage.
- **D2 (DOM, phone and desktop):** the kept page drawn the moment the wall opens, with its count; the live page
  painted over it (the same elements stay, the changed one drawn anew); a "Starts with…" filter cleared: the kept page
  at once; a kept tile tapped before the live page comes opens its album by title and artist; a profile switch,
  and this device's profile removed, drop the kept page (`profiles.test.js`).
- **D3 (JVM, `CoverCacheTest.kt`):** a cover kept and answered, across restarts, never dropped with time; an image
  with a day kept a day, then dropped; kept only as Rouen's headers say (immutable, max-age, no-store, no-cache,
  private, none, 0), only images, none empty or over a tenth of the room; the room (the image shown longest ago out
  first, one shown again kept, trimmed to 90%); showing not a write each time; a smaller room and Clear; what it holds
  counted once and kept up (a replaced image not counted twice, a file being written not counted); an unreadable file
  dropped; a folder that cannot be written. `PhoneChoicesTest.kt`: the room's values and its 500 MB default.
- **D3 (DOM, `cover-cache-setting.test.js`):** the row in Downloads & Offline with its room and what it holds; a
  smaller room sent to the app and what it holds read again; Clear; no row in a browser or an older app.
- **Not testable here:** the WebView's interception itself on a phone; the owner's trial, and the app's log line, are
  the evidence.

## 6. Settled here rather than asked

- 300 albums' track lists, within 1,000,000 characters; none over 50,000. A dozen-track album is about 1,000.
- Kept rows answer taps before the live answer; the album's own buttons wait for it (§3.1).
- A failed live answer takes the kept rows away rather than leaving them up with a warning (§3.1).
