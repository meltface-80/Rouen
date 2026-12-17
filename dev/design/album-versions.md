# An album's versions

Read before working on the album view's Versions: what Roon sends of an album's other versions (`native-remote.md`
§16.7, the reads that found it), how Rouen reads them (`lib/roon-direct/versions.js`), how the album view shows them
(`public/album-versions.js`) and opens each as an album page of its own (§3.3, `public/album-version-page.js`), and how
a version is made the default one (§6, a write to the library, not yet built).

## 1. The request

The owner, 2026-11-09: "I also want versions. Mandarin does this but Rouen will have to work with Roon and the reverse
code". Asked how, 2026-11-10, the owner chose:
- **"Follow Roon"**: a version is made the default one as Roon makes it, a write to the library, found and read by a
  read-only probe first and tried once by hand on the owner's server before anything ships (`roon-native.md` §3).
- **"Yes"**: the streaming versions (TIDAL, Qobuz) are listed beside the library's own copies.
- **"Tracks + Make main"**: a tap on a copy hidden as a duplicate opens that copy's tracks, playable, with "Make this
  the default version" (called the main version until 2026-11-10, §6.2). The button waits for the hand-tried write
  (§6); t16 lists, opens and plays.

The owner, 2026-12-16 (#133): "Versions seems to be failing to open and have never opened correctly anyway. They must
open the proper album view screens. All screen types and sizes." Since 2.1.2-t11 a version opens as an album page, the
album view itself, in place of the sheet it opened before (§3.3).

## 2. What Roon sends (the owner's reads of 2026-11-10, t13's probe)

`Library::GetAlbum(AlbumBase)` (proven) answers with an `Album` whose `AlternateAlbumVersions` is a struct of three
list objects, each of `AlternateAlbumVersion` structs:

| List | What it holds (The Dark Side of the Moon) |
|---|---|
| `LibraryGroupVersions` | The library's copies grouped as one album: the one opened (its `Album` named, never pushed: the object asked for), and two copies `IsDuplicate` and `IsHidden` (96/24, and "oan, EAC - FLAC" 44.1/16) |
| `LibraryOtherVersions` | The library's other releases of it, not grouped (none here) |
| `StreamingVersions` | TIDAL's or Qobuz's releases (two here, 96/24 and 192/24; none in a later read, while Roon still had the album `IsLoading`) |

An `AlternateAlbumVersion`: `Album` (an `AlbumLite` by reference, pushed with the answer), `Version` (a string, when
the copy has one: "50th Anniversary"), `TrackCount`, `Formats` (strings: "FLAC 192kHz 24bit"), `ContentSources` and
`ContentLocations` (a copy's folder, `RelativePath`). The `AlbumLite` adds `Title`, `ContentSource` (1 library, 128
TIDAL, 256 Qobuz), `IsDuplicate`, `IsHidden`, `LibraryAlbumId` (a library copy's) or `RoonReleaseId` (a streaming
one's), and `AlbumFormat`.

What makes a copy the default one is `DuplicateOf`, a member of `AlbumEdit` (and `AlbumEditInfo`): a copy hidden as a
duplicate is a duplicate of the default one. The catalogue has no other method for it (§6).

## 3. The screen

### 3.1 Where

On a phone held upright (`album-phone.md`), a fourth tab: **TRACKS · CREDITS · ABOUT · VERSIONS**. From 720px up,
where there are no tabs, a **Versions** section in the side column after Credits (in the three columns of
`album-view-landscape.md`, whose left column places its parts row by row, at the foot of that column). Either is there only once the
server has said the album has another version: an album with only itself shows no tab and no section. Native mode
only (the official API carries no versions).

### 3.2 A row a version

In Roon's order, the library's group first, then the library's other releases, then the streaming ones. Each row:

- **Its name**: its `Version` ("50th Anniversary"); else its title when it differs from the album's; else its
  folder's own name (the last part of its `RelativePath`); else "Version n".
- **Its line**: its format as Roon says it, "bit" said "-bit" ("FLAC 192kHz 24-bit"), its track count ("10 tracks"),
  and where it is: "Library", "TIDAL" or "Qobuz".
- **A mark**: "Playing now" is not read; the one opened is marked **This version**. A copy Roon holds as a duplicate
  carries no mark (the owner, 2026-11-10: "No need to show hidden or anything similar"): to Rouen's reader it is a
  version like any other, and Roon's word for it, hidden, says nothing they need.

A tap on any other row opens its page (§3.3); the one open does nothing. On a version's page the version open is the
one marked, and the album's own row opens the album again.

### 3.3 A version's page

Since 2.1.2-t11 (#133, §1) a version opens as the album view opens any album, over the page it was tapped on: on a
phone its tabs, on Tracks; from 720px up its columns, two or three as `album-view-landscape.md` places them.

- **The version's own**: its title, artist and cover as the copy's `Album` says them, read with `Library::GetAlbum` on
  the copy's `AlbumLite` by its object (§4); its tracks, every one, hidden ones too, as `album-page.js` shows an
  album's (`native-remote.md` §19.6), with their lengths from the same `Album`; its name and line, as its row says
  them, as the last line under the artist. Its plays play the copy: Play Now and Queue, the ⋯'s Play Next, Shuffle and
  Radio (`PlayAlbum` by the copy's object, as t16 played it; Radio by `PlaySwim`, as a service's album page starts
  one), and a track's Play now, Play next and Queue, one or several selected (`Transport::PlayTrack` on that copy's
  `Track`, as an album page's track plays).
- **The album's**: Credits and About (the review) are the album's, asked by its title and artist as on its own page;
  Versions is the album's list.
- **Not on a version's page**: the heart, Listen later, Download to this phone and Extra, and for its tracks selected,
  Add to playlist and their hearts. Each acts on what the title and artist find (the album's heart, its place on
  Listen later, its folder's files, the album's tracks at those places), not on the copy; a copy's own are not built
  (§7). Whether any of them should be shown, acting on the album or on the copy, is open with the owner (2026-12-17).
- **Back**: to the album, from a version opened on the album's page or on another version's page (no chain of
  versions); the album's own Back is as it was. The album opened again, by Back or by its row in Versions, is opened in
  the list it was first opened from (its source, zone and filter: `app.js`'s `__openAlbum.opened()`), never the whole
  library's in its place: two copies of one title and artist in the library could be swapped at that place.
- **Not yet**: while the server can't answer (native mode connecting, the connection being checked, a library read
  holding the turn, `GetAlbum` unanswered within its time), the page shows Loading… and asks again every 4 seconds,
  four times, while it is still open; then it says why (`unanswered.js` `readThrew`: "in time" only for a call
  unanswered in time). Never a 500 with the bare error: the owner's log of
  2026-12-16 22:22 had `GetAlbum` unanswered while the server was slow, the call's time limit threw, and the sheet
  showed "the Core did not answer call N within M ms". The album's versions list, read the same way, says "not yet"
  too.
- **Kept**: its rows are kept on the device as an album's are (`device-cache.md` §3.1), by the version as well, so a
  version's page never shows the album's rows or another version's while its own come, nor the album's lengths still
  coming when the version opened (`album-view.js` keys them by the version too). On the server the copy's
  `Album` is kept a connection (the last 20), and its page made afresh from it, as `album-page.js` keeps an album's.

Until 2.1.2-t10 a tap opened a sheet over the album view: the version's name and line, Play and Shuffle, and its
tracks read with `GetAlbumTrackLitesIncludingHidden` (2.0.3-t21; `GetAlbumTrackLites` before, which leaves a duplicate's
hidden tracks out). It never opened a page, and a slow server showed its error bare.

The sheet's account, kept for the record:

A sheet over the album view (from the bottom on a phone, centred above 720px, as the signal path's card): its name and
line as the row says them, **Play** and **Shuffle**, then its tracks (number, title, length) read from the server
(`Library::GetAlbumTrackLitesIncludingHidden` on that copy, 2.0.3-t21). The owner, 2026-11-10: "each entry must show
their track lists". t16 read them with `GetAlbumTrackLites`, which leaves hidden tracks out; a copy held as a duplicate
has only hidden tracks, so its sheet said "Your server gave no tracks for this album" (the owner's 1973 copy). The
IncludingHidden read is the catalogue's twin of the proven one, not yet run on a server: its argument (the copy by its
object) and answer are read as the proven one's, and a refusal falls back to the plain read (§4). A copy's tracks a user
hid are listed too, as its Play plays them (`PlayAlbum`'s include-hidden is true). The album's own page kept the plain
read until 2.0.10-t6, when it came to show hidden tracks as Roon's does with "Show hidden" on (`native-remote.md` §19.6)
and took the same read. Closed by its ×, a tap outside or Escape. Play and Shuffle play
the whole copy on the chosen zone (`Transport::PlayAlbum`, hidden tracks included); believed once the zone plays what
it wasn't, as a smart playlist's play is (`native-remote.md` §12.3), and said under the buttons when not.

### 3.4 When

Asked when an album opens (native mode on). While the server says the album is still loading its versions
(`IsLoading`, or `AlternateVersionsReady` false), asked again after 5 seconds, three times at most: the streaming
versions come late (§2).

## 4. How

- `lib/roon-direct/versions.js` (new): `read(title, artist)` — the album found as `track-times.js` finds it, then
  `GetAlbum`, sent in the connection's turn and its answer waited for outside it; the versions in plain terms, kept
  per connection so an album is asked once (until it is complete). Nothing is let go from the graph (the review:
  what arrives while the call is out is not all the answer's, and a hidden copy let go would stall the next library
  read that names it once it is made the default one); `noRoom` bounds it. A library copy the library read already let go
  is said from what that read kept of it. `versionIn(title, artist, id)` finds the copy by its id from that read: a
  copy the answer brought by its `LibraryAlbumId` or `RoonReleaseId`, one only the library read saw by its object on
  this connection (asked again on a new one). A `GetAlbum` that throws (unanswered within its time, its connection
  closed) is "not yet" (2.1.2-t11), never thrown; so is an album's track lengths' read, without the plain read in its
  place, since a throw is no refusal and that read leaves hidden tracks out. `stage1.js` hands `versionPage` to the
  routes (a test reads every `stage1.X` that `route.js` mounts and finds each on a real `stage1`).
- `lib/roon-direct/version-page.js` (2.1.2-t11): `read(title, artist, id)` — the copy found (`versionIn`), then
  `GetAlbum` on its `AlbumLite` by its object, in the connection's turn and waited for outside it: a library copy as
  `album-page.js` asks for an album, a streaming copy as `streaming-album.js` asks for one (its time 20 seconds, not
  marked late: the server asks the service). Its page made from the `Album` as an album's is (`pageOf`). `play(title,
  artist, id, zoneId, kind)` plays the copy by its object (`play.js` `streamed`, `PlayAlbum` with the play's priority,
  or `PlaySwim` for radio); `track(..., index, trackTitle, ...)` plays the page's track at that place, when its title
  is the one asked for (`playlistTrack`, `PlayTrack`), else nothing ("open it again"). As the device's Roon profile,
  as every play (`profiles.md` §13.2).
- Routes (`lib/routes/album-versions.js`): `GET /api/album/versions?title=&artist=`; `GET
  /api/album/version-page?title=&artist=&id=` (answers as `/api/album` does: `album`, `tracks`, `discs`, `actions`, and
  `version`; 503 `pending` while not yet, 404 when there is none); `POST /api/album/version-play {title, artist, id,
  zone_id, kind}`; `POST /api/album/version-track-play {title, artist, id, track, track_title, zone_id, kind}`.
  `version-tracks` and the sheet went in 2.1.2-t11.
- `public/album-versions.js` and `.css`, loaded by `album-view.js`; `album-phone.js` gains the tab.
  `public/album-version-page.js` (2.1.2-t11) opens a version's page and answers `app.js` for it: its page, its plays,
  its line, its lengths; `public/album-play.js` (moved out of `app.js` in 2.1.2-t11) sends the album view's plays,
  a version's to its routes.
- New on the allowlist (`roon-native.md` §4), 2.0.3-t21: `Library::GetAlbumTrackLitesIncludingHidden(AlbumBase)`, a
  version's tracks on its sheet (§3.3, until 2.1.2-t11; an album's track lengths still read it, `track-times.js`); the
  catalogue's, its argument and answer read as those of `GetAlbumTrackLites` (proven). Refused, the plain read is
  asked instead and the log says so.
- 2.1.2-t11, nothing new on the allowlist: `GetAlbum` (proven, §16.6) on a copy's `AlbumLite`, the argument type it
  takes, as `album-page.js` and `streaming-album.js` send it; `PlayTrack` (proven) on the copy's `Track`; `PlaySwim`
  (proven) for its radio.
- New on the allowlist (`roon-native.md` §4), t16: `Transport::PlayAlbum(Zone, Sooid, PlayParameters, AlbumBase, bool
  favoritesonly, bool includehidden, ResultCallback<PlayFeedback>)` — upstream's generated client's, heard playing;
  its arguments read as `PlayPlaylist`'s, proven (§12.4): the Zone by its object, the profile's id, PlayParameters
  with Shuffle alone, the album by its object, false, true.

## 5. The probe for §6 (read only, this build)

`GET /api/debug/roon-album-versions?run=1&title=&artist=`: the album's versions as §4 reads them, then each library
copy's `AlbumEditInfo` (`Library::GetMultiAlbumEditInfo`, proven by `catalogue.md` t3) with its `DuplicateOf`,
`IsUserHidden` and `Version` in every layer. It shows which copy each duplicate names, and that the default one names
none, before the write in §6 is designed on it. Without `run=1` it reads nothing.

## 6. Make this the default version (next build, after §5's run)

### 6.1 What §5's run found (the owner's server, 2026-11-10, The Dark Side of the Moon)

| Copy | `DuplicateOf` | `IsUserHidden` | `Version` |
|---|---|---|---|
| 50th Anniversary, FLAC 192/24 (the one shown) | none | false | "50th Anniversary" (file and edit) |
| "oan, EAC - FLAC", FLAC 44.1/16 | the 50th Anniversary, edit layer only | false | "oan, EAC - FLAC" |
| "The Dark Side of the Moon (1973)", FLAC 96/24 | the 50th Anniversary, edit layer only | false | none |

So: every other copy names the default one directly (no chains); the default names none; the link is a user's edit,
in no file's tags or Roon's metadata; and a copy is hidden only because it is a duplicate (`IsUserHidden` false
throughout). Undone exactly by making the 50th Anniversary the default again.

### 6.2 The owner's answers (2026-11-10)

- **Swap the default version.** "None of the versions should be hidden for a start. Swapping the default version is
  needed." Asked again, plainly: no "Hidden" or anything like it is shown (§3.2), and each version shows its tracks and
  plays from its sheet (§3.3; its own page since 2.1.2-t11).
- **Every other copy follows the new default**, as Roon holds them now: each names the default directly.
- **No "Are you sure?"**: the old default stays in the list, and making it the default again undoes it.
- **The trial**: the 1973 96/24 copy made the default, checked in Roon by the owner, then the 50th Anniversary made the
  default again by the same route.

### 6.3 The write

`Library::Edit(LibraryEdit, ResultCallback)`, upstream's proven write (title, rating, genres and labels, set and
restored live; `docs/plans/2026-06-12-metadata-edit-findings.md` upstream): a `LibraryEdit` by value whose `Albums` is
an `IList<AlbumEdit>`, LengthPrefixed; each `AlbumEdit` by value, keyed by its `long AlbumId` (the `AlbumLite`'s
`AlbumId`, never the object's id), with one member: `DuplicateOf`, an `EditOptionalRef<AlbumLite>` by value —

- on the new default: `ClearEdits` true (its `DuplicateOf` is in the edit layer alone, so it is left with none);
- on each other copy of the group (the old default among them): `EditValue`, the new default's `AlbumLite` by
  reference (its object on this connection).

One copy a call, in this order: the new default cleared first, then the others pointed at it. Roon's order within one
call is unknown, and this one never hides every copy if it stops part way: after the first call two copies show,
never none (pointing the old default at the new one first would make each a duplicate of the other).

Unproven, so tried by hand before anything ships: an `EditOptionalRef<T>` whose `T` is an object (upstream ran only
strings, ints and string lists), and `ClearEdits`. Upstream found `EditOptionalVal<bool>` edits never answered, so each
call is waited for 15 s at most and said unanswered after; nothing is sent after a call that wasn't answered.

### 6.4 The trial (a build of its own, run by hand)

`POST /api/debug/roon-album-make-default {title, artist, id, confirm: true}` — the copy named by the id the versions
read gives it, a copy of the library's group only. Without `confirm` it sends nothing and says what it would send. It
answers with each call's result and a fresh §5 read of every copy's `DuplicateOf` after, so the owner's check in Roon
and Rouen's read are compared. Only then does the button ship: **Make this the default version** on a version's
page, for a copy of the library's group other than the one shown; never for a streaming release or the library's
other releases (§7).

## 7. Not in this build

- Make this the default version (§6): the trial first, then the button.
- A version's own heart, Listen later, download and Extra (§3.3): the ones there are the album's.
- Adding a streaming version to the library from here.
- The Shelf's album view.
