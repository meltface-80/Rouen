# Audio Time Machine — design

Status: **designed 2026-12-11; T1 (the tiles on Home) in 2.0.9-t1; T2 (Settings → Audio Time Machine) in 2.0.9-t2; T3 (the presets) in 2.0.9-t3; the page on Settings' first page in 2.0.10-t1.** The specification for the work it describes: code
matches it, or this document changes first, in the same commit (`CLAUDE.md`, "Spec authority").

## 1. The request (the owner, 2026-12-11)

> "My project Mandarin has a new feature called Audio Time Machine. Look into it and how it can be added to Rouen. It
> works by needing exact release dates of albums and I think Rouen gets these through native mode easily. Do test builds
> into Dev as before and I can test."

Mandarin's Audio Time Machine (its bug list items 610–614, `origin/dev` of Mandarin, December 2026) is five tiles beside
Random Album under Home's greeting, each choosing an album with one tap from the library's release days and plays, with a
Settings page and six presets. This document is that feature for Rouen: Mandarin's rules, the same names and words, on
Rouen's data. Where Rouen differs, it says why.

## 2. What Rouen knows of an album's release day

One store, `album_years` in `labels.db` (index.js `setAlbumYear`, `storedReleaseDate(albumYearKey(al))`): each album's
year, and its month and day where known, by its title and credit. Its sources, highest first: **Roon's own**
(`OriginalReleaseDate`, else `ReleaseDate`, read with every native library read for the whole library:
`recently-added.md` §5, 2.0.6-t15), the files' tags (`/music`), Qobuz's and TIDAL's favourites, the label scan's
catalogues, and **MusicBrainz's day** for an album with a year and no day (the background day fill, after the
favourites read and the file walk, and on an album page's open). It persists across restarts.

- **An exact release day** is a stored date of ten characters, `YYYY-MM-DD`. On This Day and Turning use only those.
- **A year, or a year and month**, is enough for Time Drift (a missing month or day counts as the first) and Spin a Year.
- **The count** in Settings (§6): the library's albums with an exact day, of all of them. **No Look up** (the owner,
  2026-12-11: "release dates can be gotten via Roon…"): Mandarin's button asks MusicBrainz because Mandarin has no Roon
  behind it; Rouen's days are Roon's own first, and the background day fill goes on as it always has for the albums
  Roon dates only to the year, with no button.

How many albums Roon dates to the day is not known yet (nothing has counted it); the count says it on the owner's
library, and `/api/debug/dates` gives the sources.

## 3. The tiles

Six small tiles in two rows of three: **Random Album** first, then the Time Machine's five in the owner's order (§6),
those switched on. Each tile is its icon and its name, and a count in the corner for On This Day, Turning and A Year Ago
when it is above 0. A tap (with a zone chosen; "Select a zone first" otherwise) asks the server for the tile's album and
opens it in **Random Album's sheet**: its cover, title and artist, **a line saying why** ("Released 11 December 1973",
"Turns 40 tomorrow", "Time Drift · February 1965", "You played it on 11 December 2025", "1977"), and Play now, Play next
and Queue. The sheet stands over Home as it is, neither darkened nor blurred (2.0.9-t23; the owner, 2026-12-12: on Wi-Fi
the album comes so quickly that the blur hid the tile's motion: "Remove the blurred screen affects so the animations can
be seen"); its backdrop still closes it when tapped. Nothing to choose: a toast with the server's words ("No album came out on 11 Dec in any year").

**Today** is the day Album of the day keeps (`aotdDayKey`, turning at 00:01 on the server's clock).

**The albums they choose from** (the pool): the library's albums (`albumIndex.albums`), less any whose genre is left
out (§6), and, for every tile but A Year Ago, only those with a date in the years set (§6).

- **Not ported: Mandarin's "Qobuz and Tidal albums" switch.** Mandarin's own albums are files, its service albums
  something else; Roon's library is one, the TIDAL and Qobuz albums added to it among its own, and Rouen treats them as
  the library everywhere (Random albums, the Library, Album of the day). So every library album is in the pool.
- **Genres:** Roon's own for the album (native mode's read), else those Rouen read from Roon's genre lists
  (`albumGenresOf`). A genre is left out by its name, case and spaces aside.

Each tile keeps the albums it chose lately (up to six, fewer when it has fewer to choose from) and chooses another while
it can: a tile tapped again gives a different album. Kept in memory: a restart forgets them. Time Drift keeps none.

| Tile | id | What it chooses | Why line | Nothing to choose |
|---|---|---|---|---|
| **On This Day** | `otd` | An album released on today's day and month, in any year up to today's date (a release day not yet reached is left out). None, and widening on (§6): the nearest days either side, 1 then 2 then 3, the year's end meeting its start (31 December is a day from 1 January; 29 February counts in a leap year's place). | "Released 11 December 1973" | "No album came out on 11 Dec in any year" |
| **Turning** | `turning` | An album whose release day plus one of the birthdays marked (§6: 10, 25, 40 and 50 years at first) falls in the coming week, today included; none, the coming month (31 days). The tile is named "Turning N" for the birthday most of them reach, the soonest of those tied; plain "Turning" with none. | "Turns 40 today", "Turns 40 tomorrow", "Turns 40 on Tuesday 15 December" | "No album turns 10, 25, 40, 50 in the coming month" |
| **Time Drift** | `drift` | The albums in the order they came out, from the year set (1965 at first): one of those out before the clock's next step (1 month, 3 months at first, or 1 year), else one of the first out after the clock; none left after the clock, back to the start year ("Back to the start"). The clock moves to the album's date plus a step, and is kept. | "Time Drift · February 1965" (the year alone when the month isn't known); "Back to the start · …" | "No dated albums to drift through" |
| **A Year Ago** | `ago` | An album played on today's day and month in the years before (the 3 days either side when none, with widening on), by the device's profile (`profiles.md`): an album play, or a track of it played at 95%. Its latest such play is the one said. The years range doesn't apply, nor a date. | "You played it on 11 December 2025" | "Nothing was played on 11 Dec in the years before" |
| **Spin a Year** | `spin` | A year at random of those the pool has (each year as likely as another), then an album of it. | "1977" | "No dated albums to spin" |

- **A Year Ago reaches one year back.** Rouen keeps 400 days of plays (`playsRetentionDays`), so "the years before" is
  last year's day today. If plays are kept longer later, the tile reaches further with no change of its own.
- **Random Album is unchanged:** an album not played in 12 months, by its own route (`/api/pick-unheard`) and its spinning
  disc; no Time Machine setting applies to it, and the Home Screen settings keep its place.

## 4. Home

The strip under the greeting (`#home-today`), not one of the reorderable rows, as before: **on the left the six tiles in
a grid of three columns** (at most 480px wide, two rows together as tall as Album of the day's cover), **on the right
Album of the day**, with its "★ Today" badge, against the strip's right edge. With fewer tiles switched on the grid keeps
its places. With every Time Machine tile off, Random Album alone in the grid. Album of the day switched off in Settings
(2.0.9-t4): the tiles take its width at their height, and it is never asked for (`home-switches.md` §3–4).

The tiles' look is Mandarin's in Rouen's colours: the panel's background, a dashed brass edge, the icon in the accent
colour above the name in small capitals' weight (600, two lines at most), the count small in the top right corner.
The icons are Mandarin's drawings: a calendar with a tick (On This Day), a cake with two candles (Turning), a wave with
an arrowhead (Time Drift), a clock arrow turning back (A Year Ago), a die (Spin a Year); Random Album's disc as now,
turning while it chooses.

**A tap moves each drawing** (2.0.9-t19; the owner, 2026-12-12: "The random album icon is animated. Can we add
animations to the others"), once, about three seconds at most (half 2.0.9-t19's speed since 2.0.9-t23; the owner,
2026-12-12: "Slow the animations down to half current speed"), and not at all where the phone asks for less motion:

- **On This Day:** the calendar flips over twice, like a rolodex card.
- **Turning:** the candles flicker and go out, one just after the other, and are lit again.
- **Time Drift:** the wave squirms like a worm, its humps rising and falling while its ends stay put.
- **A Year Ago:** the arrow goes back round the clock while the hands turn backwards like a real clock's, the minute hand
  twelve turns to the hour hand's one (twelve times as fast), whole turns so each ends where it rests.
- **Spin a Year:** the die shakes while its face changes at random, never the same twice running, as a die rolls, and
  it comes to rest on its own face (three).

The drawings at rest are as before; their moving parts are drawn apart (`public/time-machine.js` ICONS), and the motion
is `time-machine.css`'s (the wave's own SVG `<animate>`, since CSS can't move a path's shape on every browser; the die's
faces from `time-machine.js`).

The tiles are asked for on every Home visit and when the page comes back into view, and after a change in Settings;
their last answer is drawn at once from the device's own copy of it (`rra-time-machine` in its storage) while the next
is fetched.

As built (2.0.9-t1): `public/time-machine.js` makes the tiles' box once and keeps it (Random Album's disc keeps its
turn as Album of the day changes beside it), Random Album among them as a small tile, no longer an album-sized one
(`app.js` buildUnheardTile is gone); `public/time-machine.css` lays out the strip and holds the disc's rules, moved
from `style.css`.

## 5. The server

`lib/time-machine/` (new, `// @ts-check`, each under 500 lines):

- `rules.js`: pure. An album's date (`dateOf`, `dayOf`), the pool, and each tile's choice, given the albums, the plays,
  the day and the settings. Every rule of §3 tested here.
- `settings.js`: the settings (§6), their defaults, and their check (a change refused says why, 400).
- `routes.js`: `GET /api/time-machine` (the tiles: `{ day, tiles: [{ id, on, count?, label?, line?, mark?, widened? }] }`),
  `GET /api/time-machine/pick?tile=` (`{ tile, album: { offset, title, subtitle, image_key } | null, line | said }`;
  400 for a tile not one of the five), `GET`/`POST /api/settings/time-machine` (T2), `POST
  /api/time-machine/drift/restart` (T2: the clock back to 1 January of Time Drift's start), `POST
  /api/settings/time-machine/preset` (T3).
  The T2 routes each answer the page: `{ settings, genres: [{ name, count, parent }] (most albums first, then by
  name; `parent` the genre's parent in Roon's tree or null, §6), days:
  { known, total }, drift: { at, line } }`; a change refused is a 400 `{ error }` saying why, and nothing
  of it is kept.
- The listening store gains `playsAround(windows, who)`: each album played in the windows (start, end) by the profile,
  with its latest play there.

Settings and the drift clock are kept in `settings.json` (`timeMachine`, `timeMachineDrift`, `timeMachinePresets`):
shared by every device and profile, as Home's rows are, and carried in backups. (Mandarin leaves the clock out of its
backups; Rouen's backups take the settings file whole, and a restored clock is harmless.)

## 6. Settings → Audio Time Machine (T2)

As Mandarin's page, its words included:

- **The tiles:** each with a grip to drag it to a new place and a switch; Random Album not among them.
- **From the year / To the year:** "Any", or a year from this year down to 1900.
- **Genres:** a dropdown of tick boxes, the library's genres (most albums first) and any left out it doesn't have;
  unticked is left out; Save and Cancel at its foot. Left out at first: Christmas, Holiday, Spoken Word, Comedy.
- **"No album that day? Widen to the days either side"** (on at first): On This Day and A Year Ago.
- **Time Drift:** "Time Drift starts in" (a year), "Each album moves the clock on" (1 month, 3 months, 1 year), where
  it has got to ("Now at March 1968") and **Start again**.
- **Birthdays Turning marks:** chips for 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 75; one at least.
- **The count:** "1,234 of 2,345 albums know their release day"; no Look up (§2).

Every control saves as it changes, but the genres, which save on Save. The checks: years 1900–2100 or none, from not
after to; at most 500 genres; Time Drift's start a year 1900–2100; its step 1m, 3m or 1y; 1 to 12 birthdays, each 1–100.

**As built (2.0.9-t2):** the page is `public/time-machine-settings.js`, an entry on Settings' first page just under
Wall Display & Shelf (Shelf in Rouen Lite), its Back going there (2.0.10-t1; the owner, 2026-12-13: "Move the audio
time machine settings to the first settings page and place under wall display & shelf"; it was under Setup, after
Home Screen, until then);
it is read each time it is opened, and each change redraws Home's tiles. The genres' button says "All genres", "None"
or "All but N", N counting every genre left out, those the library lacks among them, as Mandarin's does. A refusal is
said in a toast and the page is read again. Laid out (the owner, 2026-12-11: "better spacing and layout; the selection
boxes, except genres, the same width", 2.0.9-t3) in titled sections — Presets, Tiles, Years and genres, Time Drift,
Turning, Release days — which Mandarin's page has not, a gap between rows, the selects and Start again one width and
Genres its own. Where Roon sent no genres with any album, the button says "No genres from Roon" and the dropdown says
why it is empty, with nothing to save; the genres are Roon's own as native mode reads them with each album (as the
Shelf's), an album native mode sent none for taking those the official API's genre walk found for it, if any. The tiles' drag is Home Screen's own, moved out of `app.js` into
`public/row-drag.js` (unchanged, made to serve any list), and `POST /api/play-from-here` moved out of `index.js` into
`lib/routes/play-from-here.js` (unchanged) to make room in it.

**Genres in Roon's tree (2.0.9; the owner, 2026-12-13: "only list parent genres, sub genres don't show unless tapping
an expand arrow or something on the parent genres. Roon does parent and sub genres correctly").** Roon keeps its
genres in a tree: each `GenreLite` names its `Parent` (a `GenreLite` by reference, none at the top) and its `Level`
(`Roon_Broker_Api_GenreLite_Proxy`). The library read is already sent each album's `GenreLite`s, so
`lib/roon-direct/album-facts.js` notes each one's parent, and its parent's, up the tree, as it reads an album's genres
(`genreParentOf`): no call, nothing new on the wire, kept for the process. A parent whose object hasn't come is not
guessed, and is read again when the genre is next asked for; a name two of Roon's genres share keeps the parent first
noted. A tick or an arrow redraws the list and gives the control that had focus its focus again. The page's genres each carry `parent`, and a parent no album of the library carries is listed with no albums,
so its subgenres sit under it. The dropdown (`public/time-machine-genres.js`) lists the genres at the top; one with
subgenres has an arrow that shows them under it, set in, and theirs under them, each level most albums first (a
genre the library lacks counted by those under it). Ticking or unticking a genre does the same to every genre under
it; ticking a subgenre ticks the genres above it too, since an album of the subgenre is one of theirs and would
otherwise stay left out; a genre whose subgenres are not all as it is shows a dash, and a tap on the dash ticks them
all. What is saved is unchanged: every genre left out by name, and "All but N" counts each. The official API's genres
carry no tree: then every parent is null and the list has no levels, as before.

## 7. Presets (T3)

Six boxes across the top of the page in the tiles' style, 1 to 6 or named (24 letters at most): a tap on one that holds
settings loads them; a long press, or a tap on an empty one, saves the page's settings in it under a name. The one in use
lit (the first whose settings are the page's, the genres' order aside). A preset holds every setting but where Time
Drift has got to, which loading leaves as it is.

**As built (2.0.9-t3):** `lib/time-machine/presets.js` (pure) and `POST /api/settings/time-machine/preset` `{ slot: 1–6,
save?: true, name? }` (§5); the page's answer gains `presets` (six, each null or `{ name }`) and `preset` (the one in
use, 1–6 or null). Refused, saying why: a slot not a whole number 1 to 6 (400), a name that isn't words or is over 24
letters once trimmed (400), loading an empty box (404). A kept preset is read through `settings.js` `read`, so a setting
it holds that can't be read loads as its default. Loading keeps Time Drift's place by writing it under the loaded start
year (`timeMachineDrift.from`), since the place is otherwise reset when the start year changes. The page is
`public/time-machine-presets.js`: the boxes three to a row on a phone, six on a wider screen, with a line under
them saying how they work (a hold is not something a page shows; Mandarin has none); a right click is a hold;
the name asked in Rouen's dialog, Enter saving and Escape shutting it; "Saved to preset …" and "… loaded" said. The
presets are kept in `settings.json` (`timeMachinePresets`) and carried by backups' settings part.

## 8. Builds

- **T1 (2.0.9-t1):** the server's rules and the tiles' routes, at the default settings; the six tiles on Home with
  Album of the day at the right; Random Album's sheet with the why line (its code moved out of `app.js` into
  `public/random-pick-sheet.js`, unchanged but for the line).
- **T2 (2.0.9-t2):** Settings → Audio Time Machine (§6) and the count.
- **T3 (2.0.9-t3):** the presets (§7).

**For Rouen and Rouen Lite alike** (the owner, 2026-12-11: "This will be for both Rouen and Rouen Lite"). Lite's APK
carries Rouen's server and page whole (`lite.yml` copies `lib/` and `public/`, and builds on any change to them), its
database on Node's own SQLite (`lib/sqlite-compat.js`, which `listening.test.js` runs `playsAround` on); Rouen for
Android shows a Rouen server's page. So each gets the tiles, and the Settings page, with no build of its own.
`test/static/lite-release.test.js` holds Lite's packaging to that.

## 9. Tests

Each written first, failing, and broken on purpose once. The rules on a made library and a fixed day: On This Day exact,
widened, a future day left out, 31 December beside 1 January, 29 February; Turning's week then month and its name; Time
Drift's walk and its wrap; A Year Ago's windows and profile; Spin a Year; genres and years left out; the lately list.
The routes: the tiles' answer, a pick, a bad tile. The page: the six tiles and Album of the day side by side on a phone,
a tap opening the sheet with its line, nothing to choose said.

## 10. Left out

As Mandarin leaves them: an era's sound (DSP) and charts. Mandarin's "Qobuz and Tidal albums" switch (§3).
