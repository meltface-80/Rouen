# Shelf focus: Format, Favourites and Genres from Roon

The owner, 2026-10-27: "Additional focus filters for the shelf. Format - all from Roon reverse code. Favourites -
all from Roon reverse code (already implemented). Genres - allow A to Z/Z to A and by #N. Genres must come from
Roon using reverse code." Asked how far each goes, the owner chose:
- Format: **all three groups**: the file formats, the quality groups and the exact resolutions;
- Genres: **every genre Roon gives** an album, not only its top-level ones;
- Favourites: **a Favourites tab** of its own.

First shipped in v1.9.70-t5.

The owner, later the same day, showing Rouen's Format tab beside Mandarin's: "This is how I want Rouen format focus
on the shelf to be like. All tiles on the shelfs focus/filter must have their titles in the centre. Except genre,
labels and favourites as they should have small album art covers on them. Also, genres aren't coming through to the
genre tile on the shelf focus panel." Then: "Also do Mandarin's two lines, evenly spaced focus selector panel." The
three groups gave way to Mandarin's tiles (§3), and the tabs to Mandarin's rows (§1), in v1.9.70-t7; the genres'
fault is in §2.

## 1. The tabs

The Shelf's focus picker gains two tabs, **Formats** and **Favourites**, placed before **Order**. The eight tabs
sit as Mandarin's do (v1.9.70-t7): two rows of four in one rounded bar, every tab the same width, the label in the
middle, the chosen tab outlined in the accent (brass), and its count of choices a small badge in its top right
corner, inside the tab, in the band over the word's line so it never covers the word. A short screen (520px tall or
less: a phone on its side) keeps the two rows, each lower, so a tile stays in reach above Show N albums. (One row of
eight was tried there, and cut "Favourites" short: the review.) The labels are a size smaller in a narrow picker (480px or less), so "Favourites" and
its badge fit a phone's quarter of the bar.

Each new tab behaves like the ones already there:
- its tiles narrow the shelf;
- each tile's count is the number of albums it would leave, given what the other tabs have chosen;
- a choice shows among the chosen chips and is cleared by Clear.

- **Formats**: Mandarin's flat tiles, as §3 says, with no headings. An album sits under one tile. Choosing
  several tiles keeps the albums under any of them.
- **Favourites**: one tile, "Favourites", that keeps the albums hearted in Roon for Rouen's profile. It is drawn as
  a genre's tile is (v1.9.70-t7): up to three of the hearted albums' covers, its name at the foot.
- **Tile sizes** (the owner, the same day): Years, Types and Formats tiles are one size at every width
  (the same columns, the scrollbar's room kept so a longer list draws them no narrower), each title in the middle
  of its tile with its lines centred. Genres, Labels and Favourites keep their tiles with three covers, their name
  at the foot. Every other tile has its title in the middle: the Order tiles too, title and note (v1.9.70-t7).
  In the middle up and down as well as across, in every browser: the title has a box of its own over the whole
  tile that centres it (v1.9.70-t8; until then Safari put it at the top). A word is never broken across lines: a
  long one ("Compilations", "Multichannel") is set smaller, by the tile's width, to fit.
- **Genres**: three sort buttons above the tiles: **#N** (most albums first, as before), **A → Z** and **Z → A**.
  The order chosen is remembered on that device (`localStorage` "shelf-genre-sort"); without storage it holds for
  the visit.

## 2. Where the facts come from

From your Roon server, over native mode's connection, with no call of its own. The library read
(`lib/roon-direct/albums.js`, the VirtualAlbumQuery's pages) is already sent each album's AlbumLite. Three of its
members carry what these tabs need:

| Member | What it gives | Read by |
|---|---|---|
| `AlbumFormat` | an AlbumFormat object (by reference or inline): `Format` (the catalogue's FileFormat), `SampleRate`, `BitsPerSample`, `Channels`, `MQASampleRate`, `LossyBitRate`, `IsStreaming`, `IsMixed` | `album-facts.js` `formatOf` |
| `GenreObjects`, else `Genres` | every genre the server gives the album: a DataList of GenreLites (by reference, or inline), each one's `Name`; or the names | `album-facts.js` `genresOf` |
| `IsFavorite` | the heart, for Rouen's profile (already read since native favourites) | `albums.js` |

Nothing new is asked of the server, so `lib/roon-direct/methods.js` and `dev/design/roon-native.md` are
unchanged. An AlbumFormat or a GenreObjects list sent by reference is let go from the graph once read, as the
album itself is; the GenreLites a list names are shared between albums, and kept. As with an AlbumFormat, the
server sends a list once a connection, so in case it shares one between albums, or names it again in an album sent
again whole, `album-facts.js` keeps the genres each list said, by object id, for that connection (the review).

**The genres' fault (v1.9.70-t5 to t6).** The owner's server sends `GenreObjects` as a reference to a DataList
object of the album's own, whose items are the GenreLites (the reads probe of v1.9.70-t4). v1.9.70-t5 read only a
list sent inline, as the fake server sent it, so every album came with no genres and the Genres tab was empty. Since
v1.9.70-t7 both forms are read, and the fake server sends the reference form. The
server sends an object once a connection, so in case it shares one AlbumFormat between albums, or names it again
in an album's update, `album-facts.js` keeps what each one read said, by object id, for that connection.

The Shelf uses these facts while native mode's library is in force. `lib/roon-direct/library.js` hangs the
server's album on each record it pairs. It is not enumerable, so a saved snapshot doesn't carry it, and it is
read live:
- a library read that gives the same list again (each new connection reads it) does not redo the screens, so it
  copies what it read onto the albums the records already hold rather than replacing them;
- every favourite that changes (a heart in Rouen, or one the server pushes from its own apps), and every format,
  genre or favourite a read finds moved, is counted (`stage1.js` `factsRev`). The count is in the Shelf's state
  key, and the library's revision is moved within 20 s, so an open Shelf asks again.

Then:
- the Genres tab is Roon's genres alone. An album the server sent none for has none.
- with native mode off, Genres falls back to the official API's genres, as before. Format and Favourites have no
  facts then, and the tabs say to turn native mode on (Settings → Native mode) rather than guess.
- with native mode on but no AlbumFormat or genres in any page, the tab says the server sent none. `/api/shelf/albums`
  carries `facts` ({native, albums, withFormat, withGenres, favourites}) for exactly that. An empty genre list
  counts as none. The facts are part of the answer's signature, so a page holding the same shelf still gets them.

The owner's server sends both on its AlbumLites (the reads probe of v1.9.70-t4: The Number of the Beast's
`AlbumFormat` {Format 1, SampleRate 44100, BitsPerSample 16, Channels 2, LossyBitRate 959, FormatString "FLAC 44/16"}
and `GenreObjects` British Metal, Heavy Metal, New Wave of British Heavy Metal, Pop/Rock). An AlbumLite the
server has no file for (a streaming album it suggests) carries an AlbumFormat with only an empty FormatString:
no facts, so under no Formats tile. That the library read's pages carry them as the album pages do is the same type, not yet
seen; the tally makes the answer visible either way.

## 3. Formats: Mandarin's tiles

Each album is sent `fx`: [file format, sample rate, bits, channels, MQA rate, lossy bit rate, streaming 1/0,
mixed 1/0], or null. `public/shelf-format.js` names the one tile it sits under, by Mandarin's rules
(`ShelfFormats.cs`, v1.9.70-t7; the three groups of v1.9.70-t5 are gone):

- **DSD**: a DSF or DFF file, or a rate of 64 × 44.1 kHz (2.8224 MHz) or more. **One family whatever its rate, by its
  channel layout as Roon's Focus names it** (the owner, 2026-12-12, from a DSD library's Focus → Format → Channel layout:
  2.0, 5.0 and 5.1 across DSD64, DSD128 and DSD256; until then Rouen split DSD by rate and put every album over two
  channels under one "Multichannel" tile): "DSD 2.0", "DSD 5.0", "DSD 5.1", by the AlbumFormat's `Channels` 2, 5 and 6
  (SACD's stereo, five full channels, five with the LFE). Another count is said as a count ("DSD 4 channels") rather
  than given a layout Roon was never seen to name; plain "DSD" when the channels aren't known, rather than claim
  stereo. Roon counts an album under every layout its tracks hold (the owner's screenshot: 2.0 + 5.0 + 5.1 is 11 more
  than the DSD albums); Roon's AlbumFormat gives one `Channels` an album, so Rouen puts each under one.
- **PCM**: a file that is not lossy, with its bits or its rate known. "bits/rate", the rate in kHz as short as it
  goes: "16/44.1", "24/96", "24/88.2". The rate alone where the bits aren't known ("96 kHz"); the bits alone where
  the rate isn't ("24-bit"). A streamed album (TIDAL, Qobuz) whose rate is known is under its resolution too.
- **Multichannel**: more than two channels adds " Multichannel" to the name: "24/192 Multichannel".
- **Lossy**: AAC, MP3, OGG or WMA, by the file alone, named so: "MP3". `LossyBitRate` is not a sign of loss: it is
  the average bit rate of any file, and the owner's FLAC 44/16 album carries 959 (the reads probe, v1.9.70-t4).
- **The rest**: the file format's name as Roon names it (FLAC, ALAC, WAV, AIFF, TIDAL, Qobuz, KKBox …), for an album
  nothing else is known of.
- An album with no facts, or a file format Rouen has no name for, is under no tile.

The tiles in order: PCM by bits, then by rate (the bits not known after those that are), stereo before
multichannel; then DSD by channels (plain DSD after them); then the rest by name. A tile is shown only when an album is under it, with how
many albums it would leave.

### 3.1 The Library's Focus reads the same facts (2.0.9)

The owner, 2026-12-12: "Focus from the library is behind that of the one on Shelf in regards to formats, channel
layouts." The Library Focus's Format, Sample rate, Bit depth and Channels read Rouen's file scan alone, which knows
only albums Rouen has a file or a Qobuz/TIDAL answer for (8,110 of the owner's 16,896): no DSD, no multichannel.
Since 2.0.9 they read the Shelf's facts (`lib/album-format-facets.js`):

- an album's **AlbumFormat as the server holds it** (§2), wherever it carries a file format, rate, bits or channels;
  the file scan's facts only for an album it gives none (a streaming album it suggests, or native mode off). One
  source an album, never a mix of the two.
- **Format** values keep the file scan's names where it has one (FLAC, MPEG, WAVE, AIFF, OGG, DSF, DSDIFF), so a
  saved selection still matches and `focus-map.js` still makes it, and take Roon's for the rest (AAC, ALAC, WMA,
  TIDAL, Qobuz, KKBox; `focus-map.js` maps those too). Shown as Roon's Focus names them: MP3, WAV, DFF.
- **Sample rate**: kHz; a DSD rate by its multiple, as §3 counts it: DSD64, DSD128, DSD256.
- **Bit depth**: every DSD album (a DSF or DFF file, or a DSD rate) is under one value, 1, named "DSD", whatever
  bits its file reports: Roon's own Focus does so (a DSD user's screenshot: Bit depth DSD 5,748, his DSF 5,744 and
  DFF 4). Whether Roon's `RequireBitsPerSample` takes 1 for DSD is not read yet; a make's read-back (§12.15 of
  `native-remote.md`) says so if not.
- **Channels**: as Roon names layouts, as the Shelf's DSD tiles do: 2.0, 5.0, 5.1; any other count by number
  ("1 channel", "4 channels"). Roon's Focus can't hold it yet (`focus-map.js` FACET_NOT): the criteria member is not
  known.

## 4. Format, Quality and Channels counted as Roon counts them (2.0.10-t3)

The owner, 2026-12-13, with a DSD user's screenshots beside Rouen's: his Roon's Focus shows DSD64 3,184, DSD128 71,
DSD256 55; bit depth DSD 3,310; channel layouts 2.0 3,310, 5.0 1,714, 5.1 738. His Shelf showed DSD 2.0 1,084,
DSD 5.0 1,677, DSD 5.1 713. "Perhaps simplify things. Format - flac, DSD, AAC, MP3 etc. Quality - 16/44.1 etc.
Channel count - mono, 2ch, 4ch, 5ch, 5.1ch etc. So Shelf's format button would get this approach with pills like
[the Genres tab's] to move between the format/quality/channel layout." Then, 2026-12-14: "this isn't just focus on
the shelf it's Focus within the library as well." Asked, the owner chose Roon's way for each: streaming albums under
their service's own tile (Qobuz, TIDAL), and a quality as Roon's Focus has one when a bit depth and a sample rate are
both chosen (§4.3). `native-remote.md` §19 is the wider plan this is the first build of.

**Why the counts differed.** Roon's Focus counts an album under **every distinct value its tracks hold**
(`AlbumQueryInfo.cs`: each histogram is built from each album's tracks' distinct values): an SACD rip with a stereo
and a multichannel layer is under 2.0 and 5.0 both, so 2.0 + 5.0 + 5.1 is more than the DSD albums. Rouen had one
value an album, its `AlbumFormat` (§2), which carries one `Channels`. Neither the library read nor any album object
carries the per-track values; Roon's own Focus does, so Rouen asks it.

### 4.1 The read (`lib/roon-direct/format-sets.js`)

In the background after a library read on native mode's connection, as the edit-facts walk (`edit-facts.js`) is:

1. `Library::GetAlbumQueryInfo(the household's profile, criteria holding only UiLanguage)` → an `AlbumQueryInfo`
   by reference. Its `FileFormat`, `SampleRate`, `BitsPerSample` and `ChannelLayout` members are `DataList`s of
   `HistogramItem` {`Value`, `Count`} by reference, pushed with it (`Roon_Broker_Api_AlbumQueryInfo_Adapter.cs`);
   read once all four have come, with its `FilteredTotalCount`. The call is made in a turn and the wait for its lists
   is between turns, so playing and hearts are not held while the server pushes them. Then, in a turn,
   `AlbumQueryInfo::Dispose()`, sent once without waiting, whatever happened, and the object and its lists forgotten on this side (released, `roon-native.md` §12,
   for the lists; never the albums). Its other lists are capped by the server (performers, composers, labels: twenty
   each), so the read costs a few hundred objects.
2. For each value of the four histograms, a `VirtualAlbumQuery` with `UiLanguage` and one `Require…` member holding
   that value alone: `RequireFileFormats`, `RequireSampleRates`, `RequireBitsPerSample`, `RequireChannelLayout`
   (Roon's matcher, `LibraryAlbumMatcher.cs`: an album passes when any of its tracks has the value). Its rows are
   paged as the library read's are, **each page in a turn of its own**, so playing, hearts and the album pages go
   between pages; each row's `Data` names an album the library read was sent, mapped to its `AlbumId` by that read's
   list (an album pushed whole, added since, by its own `AlbumId`). Rows and pages are let go as the library read lets
   them go; the query is disposed. About 25 queries on a large library; their rows add up to about four times the
   library (each album is under one value of each of the four, or more).
3. **A facet is believed only when every value's query gave exactly its histogram's count, and every row came.** The
   query's count is Roon's own answer to the criteria Rouen sent, the histogram's what Roon counts unasked: equal, the
   criteria were read as meant (this is the read-back `native-remote.md` §12.15 asks of anything sent for the first
   time; `RequireChannelLayout` has never been sent before). A facet not believed keeps each album's one value from
   its `AlbumFormat` (§3), and `/api/debug/roon-format-sets` says which value differed and by how much.
4. What it keeps: for each album, by its `AlbumId`, the values it is under in each believed facet. Kept in memory for
   the process, beside the library read's albums, and read again after a library read whose list changed, or one 12
   hours after the last whole read; a read cut short (the connection gone, a refusal, a page that never came) goes on
   at the next library read, keeping what the last whole read said meanwhile. Until the first read is whole (a minute
   or two after Rouen starts) every album is under its `AlbumFormat`'s one value, as before.
5. **Hidden albums are not asked for** (`IncludeHidden` is not sent), as the library read does not; both change
   together at step 4 of `native-remote.md` §19.3.

`RequireChannelLayout` is declared LengthPrefixed (24) as every list Roon's server declares (`native-remote.md`
§12.6); the schema's 23 had never been sent. `GetAlbumQueryInfo` and `AlbumQueryInfo::Dispose` join the general
allowlist for this read (`roon-native.md` §4); `GetLabels` stays the labels probe's alone.

### 4.2 What each album is sent

`/api/shelf/albums` sends each album `fs`: {`f`: file formats, `r`: sample rates (Hz), `b`: bit depths, `c`: channel
layouts as Roon names them ("2.0", "5.1")}, each a list, from §4.1 where its facet is believed, else the one value of
the album's AlbumFormat (what §3's `fx` carried), else empty. `facts.formats` says which: {`from`: "roon-focus" or "album-format", `at`, `total`:
the histogram's `FilteredTotalCount`, `facets`: the facets believed}. `fx` is no longer sent (2.0.10-t3): `fs`
carries its one value where Roon's Focus has not been read, and nothing on the page read the rest of it.

### 4.3 The Shelf's Formats tab: three pills

Above the tiles, as the Genres tab's sort buttons are (§1): **Format · Quality · Channels**. The pill chosen is
remembered on that device (`localStorage` "shelf-format-pill"), Format at first. Mandarin's one-tile-an-album rules
(§3) give way to these:

- **Format**: Roon's file formats by name: FLAC, ALAC, WAV, AIFF, MP3, AAC, OGG, WMA; DSF and DFF together as one
  **DSD** tile; Qobuz, TIDAL and KKBox each their own tile (Roon's Focus puts a streamed album under its service).
  A format number Rouen has no name for is under no tile. Most albums first.
- **Quality**: PCM as "bits/rate" ("16/44.1", "24/96", "32/384"): an album is under it when it has that bit depth
  and that rate, as Roon's Focus keeps an album when both are chosen; so an album of 16/44.1 and 24/96 tracks is also
  under 16/96 and 24/44.1, as in Roon. DSD by its rate: **DSD64, DSD128, DSD256, DSD512** (64 × 44.1 kHz and up; of
  48 kHz too, as §3.1 names them). An album with no bit depth (a lossy file) is under no Quality tile. PCM by bits
  then rate, then DSD by rate.
- **Channels**: Roon's channel layouts, named as the owner asked: "1.0" **Mono**, "2.0" **2ch**, "4.0" **4ch**,
  "5.0" **5ch**, "5.1" **5.1ch** (a layout "N.0" is "Nch", any other "N.Mch"); a name not of that form as Roon sends
  it. By the layout's number.

Each tile's count is the albums it would leave given every other choice: other tabs' and the other pills'. Within a
pill tiles are any-of; across pills and tabs, all-of. A choice is kept as its pill and value ("f:FLAC", "q:24/96",
"c:5.1"), shown among the chosen chips, cleared by Clear; one saved before (§3's tiles) matches nothing and is
dropped when the tab loads, as a format no longer offered always was.

### 4.4 The Library's Focus

The Library Focus's **Format**, **Sample rate**, **Bit depth** and **Channels** (§3.1) read the same values, each now
a list (an album under each of its values); where a facet is not believed, its one value as before, and where
neither Roon's Focus nor the AlbumFormat gives the album a value of a facet, the file scan's, as before (an album
Roon's Focus was believed for and has under none keeps none, as Roon shows it). Their value names
do not change, so a saved selection still matches: Format by the file scan's container names (FLAC, MPEG, WAVE,
DSDIFF …), Sample rate in Hz, Bit depth (1 for DSD), Channels by count (Roon's "5.1" is 6, "5.0" 5, "N.M" N + M; a layout Roon names otherwise is
its own value, by its name, as on the Shelf).
Its **Genre** reads Roon's genres for the album where native mode read any (§2), as the Shelf, Audio Time Machine and
the share card do, else the harvested ones. Decade, Album type, Record label, Source and Added in the last already read
Roon's facts first (`recently-added.md` §4–5, `catalogue.md` §4, `labels.md` §4, `roon-native.md` §10).

Its **Tag** (2.1.1-t20, #683) is each album's own Roon tags (`AlbumLite::Tags`, read with the album: `native-remote.md`
§19.9): an album is under each tag it has, as in Roon's own Focus, tap again excludes as on every facet, and the chips
run commonest first, as Genre's and Record label's. Its caption gives how many albums have a tag and says tags are the
ones given in Roon. Unlike Record label while Labels is off, the Tag facet is always applied: a tag kept from when tags
were read (native mode down since, or every tag since removed in Roon) still narrows the wall, to what has it now, which
may be nothing. So it is never a filter the sheet can't show: with no album tagged the counts still send the facet, with
no values, and the sheet shows its section only while a tag is chosen, the kept one as a chip to clear and the caption
saying 0 albums have a tag; the Focus badge counts it, as it counts every facet the server sends. A Dynamic Playlist
choosing a tag while no album has one says it is unavailable rather than showing no albums and no reason; the playlist's
routes ask once the library index is built, as its tags are known only then. Moved to Roon, a Dynamic Playlist with a
tag filter is stopped, named (`focus-map.js`): Rouen doesn't write TagLites into a Roon Focus yet, and a Roon smart
playlist with tags is still one the editor refuses (`focus-unmap.js`, `native-remote.md` §12.18); both are for a later
step. The Focus's vocabulary that reads nothing of `index.js` (the facets a saved view holds, the Added windows, the
match with its exclude, the Tag facet) is `lib/library-focus.js`, and the chips' include-exclude-clear cycle is
`public/lib-view.js`'s.

Its **Favourites** (2.1.3-t3) is the Shelf's Favourites tab as a Focus item: an album hearted in Roon for the profile
the asking device acts as, first after Listening, always applied and sent as Tag is. It is specified, with Home's
Favourites row, in `favourites.md`.
