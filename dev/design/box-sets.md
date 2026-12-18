# Box sets

Read before working on a box set's Discs (its list of discs), a disc's own page, or what Extra reads for either. A
disc's page is built as a version's is (`album-versions.md` §3.3); Extra's files are `album-extra.md`'s.

## 1. The request (the owner, 2026-12-17)

> Roon supports box sets very well. This Aerosmith boxset. Each album is a CD. Each folder has a scans folder with each
> CDs album artwork etc. I want Rouen to honour box sets from Roon via native mode. The box set is the main album. It'll
> list on the tabs Disc and it'll act like versions and list the albums: CD1 - Aerosmith, CD2 - Get Your Wings, and so
> on. Each CD when tapped on will open as a album view screen and show the individual Extra with that CD album art from
> the scans folder. As long as the artwork is in the CDx folder (x = number) it will not matter if in another folder.
> As before all image files will show in extra and the same for a pdf it available.

The owner's folders (screenshots of 2026-12-17): `Music/Aerosmith/Box of Fire 13CD Box Set/`, holding `Box Covers/`
(9 items) and `CD1/` to `CD13/`, each with its tracks and a scans folder.

The owner's answers (2026-12-17):

1. **Which albums**: every album of two or more discs, whether Roon names its discs or not (the owner, 2026-12-17,
   after 2.1.2: "2 disc sets, I want the same support there as well. So any album with 2 or more are to show like the
   work completed for 2+ disc box sets"). Until 2.1.3-t1 only an album with at least one disc Roon names was a box set;
   a 2-CD album with unnamed discs kept one list, numbered through.
2. **A disc's cover**: a picture in that disc's folder (or a folder inside it) named cover, front or folder; if there is
   none, the box's cover from Roon.
3. **The box's Extra**: only what is outside the disc folders (`Box Covers`, anything loose in the box's folder). Each
   disc's scans are on that disc's page.
4. **On a disc's page**, Play Now, Queue, Play Next and Shuffle play that disc's tracks, and track rows work as on any
   album. The heart, Listen later and Radio are shown and act on the box.
5. **Download to this phone on a disc's page**: that disc's tracks alone.

## 2. What makes a box set

- **Native mode only.** The album's page as the server reads it (`lib/roon-direct/album-page.js`, `pageOf`): its tracks
  carry their disc (`Track.MediaNumber`), and the `Album`'s `Discs` carry each disc's own title (`Disc.Title`). An
  album is a box set when its shown tracks lie on two or more discs, named or not (answer 1): each disc unnamed is
  "Disc 2" wherever its title would show (Discs, its line, its page), and its page shows the set's review (§4.1). The
  official API's browse names no disc, so an album opened the official way has no Discs.
- **Nothing new is asked of Roon.** The titles come with the `Album` the page already reads (`Library::GetAlbum`, as
  2.0.10-t5 reads it); a disc's plays are the box's track plays (`Transport::PlayTrack`, as an album page's selected
  tracks play). No method is added to `roon-native.md`'s list.
- **A disc** is known by its number (its `MediaNumber`, as Roon numbers it: 1 to 13 for the owner's box), its title
  where Roon gives one, and its tracks: the box's shown tracks with that number, in the box's order.

## 3. The box's page

Its plays, heart and Listen later as any album's. Its tracks are split by disc, as Roon's own box page is (the owner,
2026-12-17, after 2.1.2-t14 opened the box to one long list: "The box set opens to a track listing but is separated
into discs using a similar method to Roon's … the disc cover and name as break points between tracks, and a play button
on that line. Each track list would use its own numbering. Tapping on the album cover on the break lines would open to
the extras screen of art and booklet, the back button takes you back to the last screen. This keeps the disc menu to
show each as a separate album"):

- **A line before each disc's tracks**: the disc's cover (§5.3: its folder's, else the box's from Roon; a blank square
  until the box's covers are known), its title ("Disc 3" for one Roon names none) over "Disc 1 · 8 tracks · 35 min"
  (the length once the box's track lengths have come), and a round play button. Roon's line also shows the disc's
  release month; the server sends no date for a disc, so Rouen's has none.
- **Numbering**: each disc's tracks number from 1; the line takes no number.
- **The play button**: Play Now of that disc's tracks, from its first, as a disc's page's Play Now sends them (§4).
  Another disc's play while the first's tracks are still being sent ends the first: the later disc's tracks go alone.
- **The cover**: the disc's page (§4), on its **Extra** once Extra has something; with nothing in the disc's folder, on
  Tracks. While the music folder's first walk hasn't reached the disc's folder (2.1.4-t3, `album-extra.md` §4), Extra
  says so and the page stays on Tracks; it goes to Extra when the pictures come. Where Extra is depends on the screen (`album-extra.css`): on a phone, its EXTRA tab is selected; from 720px up
  and upright, its section under the tracks is scrolled to, once the disc's tracks are drawn above it (scrolled to before
  them, the tracks would push it off the screen); from 720px up on its side, where Extra is a button beside Share, its
  viewer opens over the disc's page, at its first picture. The disc's name is not a link.
- **Back** from a disc opened from its line: the box's list where it was, at the top if it was there. The viewer over a
  disc's page closes as it always does (its ‹, Escape, Android's back), leaving the disc's page; Back from there goes to
  the box. From a disc opened from Discs: the box on Tracks, as before.
- **Minutes** are whole minutes rounded down, as Roon gives them (35:48 is "35 min"), here and in Discs.
- **Kept**: the box's kept list (`device-cache.md` §3.1) keeps each row's disc and the box's discs, so the lines show
  over the kept rows at once, before the answer.
- **Only when the discs lie in order**: when the box's tracks are not grouped by disc in disc order, the list stays one,
  numbered through, rather than drawing a disc's line twice.

Added beside it:

- **Discs**: one row a disc, in disc order. A row is the disc's cover (§5.3), its title ("Aerosmith"; "Disc 3" for a
  disc Roon gives none), and under it "Disc 1 · 10 tracks · 41 min" (the length once the box's track lengths have
  come; until then the count alone). A tap opens the disc's page (§4).
- **Where**: on a phone held upright (`album-phone.md`), a tab after Tracks: **TRACKS · DISCS · CREDITS · ABOUT ·
  VERSIONS · EXTRA** (each of the last two only when there is one, as now). The tab bar scrolls sideways when the tabs
  are wider than the screen, from its first tab: a centred bar that overflows cuts its start off out of reach, so it is
  centred only while it fits. From 720px up, where there are no tabs, a **Discs** section in the side column after
  Credits and before Versions (in the three columns of `album-view-landscape.md`, at the foot of the left column,
  before Versions: the grid's tenth row, Versions its eleventh).
- **Extra**: the box's own files only (§5.2, answer 3).

## 4. A disc's page

A disc opens as the album view opens any album, over the box's page: on a phone its tabs, on Tracks; from 720px up its
columns. As a version's page (`album-versions.md` §3.3):

- **The disc's own**:
  - title: the disc's title ("Aerosmith"), or "Disc 3" for one Roon gives none; the artist line is the box's; the last
    line under the artist is "Disc 1 of Box of Fire".
  - cover: §5.3 (answer 2).
  - tracks: the disc's (§2), in the box's order, with their lengths, from the box's page read: no read of its own. The
    lengths are matched in the box's whole list, so a title on two discs (a live box) has each disc's own.
  - plays: Play Now, Queue and the ⋯'s Play Next send the disc's tracks in order, as tracks selected on the box's page
    are sent (`album-play.js` `tracks`); Shuffle sends them in a random order the same way. A track's own Play now,
    Play next and Queue, one or several selected, Add to playlist and the track hearts are the box's tracks', as on
    the box's page.
  - Extra: the disc's folder (§5.2).
  - **Review** (§4.1): the review of the album the disc is, Roon's, else the box's.
- **The box's** (answer 4): the heart, Listen later and Radio act on the box, as on its page; Credits (asked with the
  box's track count, as they are kept for the box), About and Versions are the box's; **Discs** is the box's list, the open disc marked, and a tap on another disc opens that disc
  (Back still goes to the box: no chain of discs).
- **Download to this phone** (answer 5): that disc's tracks alone, nothing from the other discs. **In a following
  build**: the phone app's download (`albumDownload(title, artist, imageKey)`, `/api/phone/album`) names no disc, so
  the app changes with it. Until then a disc's page has no Download, rather than one that would fetch the box. The same
  build gives the box's own Download all its discs: today it reads only the one folder the walk recorded (CD1's).
- **Back**: to the box's page, opened in the list it was first opened from (its source, zone and filter, as a version's
  Back: `app.js`'s `__openAlbum.opened()`).
- **No stepping**: a swipe on a disc's page does not step to the album beside the box on the wall, as a version's page
  does not.
- **Kept**: a disc's page is the box's page read, so nothing new is kept on the server. On the device its rows are kept
  as any album page's are (`device-cache.md` §3.1), under the box's key with the disc's number added, so a disc's kept
  rows are never shown as the box's, nor the box's as a disc's; its lengths are the box's.
- **Not yet**: the box's page read says "not yet" as any album page does (`native-remote.md` §19.5): Loading…, asked
  again, then the server's words.
- **No discs in the answer** (the official way, native mode off for now): the disc's page keeps the tracks it was opened
  with, by their places in the box's list, and plays them as before; its Discs are gone until the box is read natively.

### 4.1 A disc's own review

The owner, 2026-12-17: "And when on an individual disc album view screen, can we see that albums review instead of
the box sets. This is one thing Roon does not do." Their answers: the review is **Roon's, found by name**, and where
none is found, **the box's**.

- **The album a disc is**: the album titled as the disc, by the box's artist ("Get Your Wings" by Aerosmith for disc 2
  of Box of Fire). The same title and artist as Rouen's album keys read them (`albumKeys`: case, accents and
  punctuation aside), nothing more: "Get Your Wings (Remastered)" is not "Get Your Wings", and no nearest match is
  taken.
- **Found**, in this order:
  1. the library's album of that title and artist: its review read as any album page's (`review.js`,
     `native-remote.md` §16.8);
  2. else a search of Roon's own, sent as the streaming screen's is (`streaming-search.js` `held`, the terms "title
     artist", §19.18): its top albums, then its Albums list, whatever else its top hit is (a composer's or a work's
     search, as a classical box's disc may give, still has its Albums list); the first album whose title and artist are
     the disc's; its review read as a library album's: `GetAlbum` on that album, sent as a search's album page sends it
     (§19.13: in the turn, answered outside it within 20 seconds, not late, since the server may ask its streaming
     service and then holds the Album), then `GetLocalizedEntityText` with its `ExternalAlbumId` (the album's own id sent
     as -1, which the server takes from the Sooid, §16.8).
- **The box's review** when the disc has no title of its own ("Disc 3"), its title is the box's, no album of its title
  and artist is found in either place, the album found has no review, or the search could not be sent (native mode
  off or not connected, the graph without room: `find.js` `noRoom`).
- **Shown** as any review is, under the same heading, with its own credit ("Stephen Thomas Erlewine · TiVo"); no
  words say which album it is the review of.
- **Where**: the album page asks for its extras with the disc's title beside the box's (`/api/album/extras`, `disc`);
  the server asks for both reviews at once and shows the disc's when it has one, else the box's. The extras answer
  waits for them as long as for any album's review (6 seconds); a disc's review that comes later is kept, and that
  open shows the box's: the next open shows the disc's.
- **Kept**: as any review, per connection: a review found or none, by the disc's title and artist. The search is its
  own: held while its album's review is read, then let go (`Dispose`); it is neither kept nor one of the streaming
  screen's five, so opening a box's discs never lets go of a search the streaming screen shows.
- **Not asked** by the box's own page, the share card or the wall display: they show the box's.

## 5. The files

### 5.1 The box's folder and its disc folders

- **The box's folder** is found as Extra finds a set of discs (`album-extra.md` §2): the walk records the folder
  holding the audio, which for a box is one of its disc folders; that folder's name is a disc's (`CD1`, `Disc 2`,
  `Disk 3`, `Disque 4`, `Disco 5`, any case, any separator), so the box's folder is its parent. Since 2.1.3-t2 a disc
  may be named anywhere in its folder's name (`Toys in the Attic (CD3)`, the owner's "catch all"); the parent is then
  the box's folder only when it is a set's (`album-extra.md` §2: no music of its own, every folder with music in it
  named as a disc, two or more, no two of one number), so an artist's folder of albums is never taken for a box.
- **A disc's folder** is a folder directly inside the box's folder whose name is a disc's, numbered by that name
  (`CD1` is disc 1, `CD13` disc 13, `Toys in the Attic (CD3)` disc 3; in a box's folder with music of its own, only a
  name that starts as a disc's); disc N's folder is the one numbered N. Two folders numbered alike (`CD1` and
  `Disc 1`) are both disc 1's. A disc with no folder of its number has none: its page has no Extra (§5.2) and the box's
  cover (§5.3).
- Everything inside a disc's folder is that disc's, at any depth ("it will not matter if in another folder").

### 5.2 Extra

- **The box's Extra**: the box's folder and every folder inside it at any depth, as `album-extra.md` §2 reads an
  album's, except the disc folders and everything inside them (answer 3). The owner's box: `Box Covers` and anything
  loose beside it. A box whose tracks are not split into disc folders has no disc folders: its Extra is everything, as
  today.
- **A disc's Extra**: its folder (§5.1) and every folder inside it, at any depth: every picture whatever its name and
  format, and every PDF, in `album-extra.md` §2's order (booklets first, then pictures; the disc's own folder first,
  then the folders inside it; by name in natural order). Nothing to show, no Extra, as for an album.
- **Served** as an album's files are (`album-extra.md` §3), with the part named: `GET /api/album/files?title=&artist=&disc=N`
  lists disc N's and `&box=1` the box's own (above); the file, its thumbnail and its view take the same `disc=N` or
  `box=1`, and an `id` is looked up among that listing's files only. A `disc` that is not a number from 1 to 9999 finds
  nothing. Neither named, everything, as for any album: the page asks so until its `/api/album` answer says it is a box.

### 5.3 A disc's cover

- A picture in the disc's folder or any folder inside it whose name, without its extension, is `cover`, `front` or
  `folder` (any case): the nearest first (the disc's own folder, then the folders inside it), then by name in natural
  order. Shown as its thumbnail on the Discs row and as its view on the disc's page (`/api/album/file/thumb` and
  `/view` with `disc=N`), or the file itself where the page shows it as it is (`album-extra.md` §3.1).
- None found, or no folder for the disc, or no `/music` mount (Rouen Lite): the box's cover from Roon.
- `GET /api/album/files?title=&artist=&box=1` (the box's) adds `discs: { "1": id, … }`: each disc's cover file by its
  `id` in that disc's listing, so the Discs rows need one ask, not one a disc; `&disc=N` adds `cover`, that disc's.
- A cover is swapped in only once it has loaded: one that cannot be shown (a `.heic`, a damaged file) leaves Roon's.
  A disc's page drawn again (Now playing and back) puts its own cover back.

## 6. How

- **Server**: `lib/roon-direct/album-page.js` `pageOf` sends `box`, each disc as `{ n, title }` in disc order, when §2
  says the album is a box, else `null`; `/api/album` passes it on as `box`. The disc folders (numbered by
  `lib/album-files.js`'s `DISC` names), a disc's listing and the covers go in `lib/album-files.js`, beside an album's
  listing, or in a module of their own beside it should that pass 500 lines.
- **Client**: a module of its own (`public/album-discs.js`), loaded as the album view's others are: the Discs tab and
  section, a disc's page (as `album-version-page.js` opens a version: the box's page with `album.disc = { n, title, box,
  opts }`), its plays through `album-play.js`, and its Extra through `album-extra.js` with the disc named.
- **The album view's other sections**: what was under the review (More by, Appears on, Last.fm's) moved out of `app.js`
  into `public/album-more.js` to make room, unchanged.

## 7. Not in this build

- A streaming service's box set (a TIDAL or Qobuz album of several discs): its page is read another way.
- A disc's own heart or place on Listen later: Roon keeps them for the box alone.
