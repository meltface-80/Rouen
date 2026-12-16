# The share card's genres, and its review switch

Status: built in 2.0.9-t7.

The owner (2026-12-11), item 5 of the list before the next release to `main`:

> share card - add genres, use reverse code to solve perhaps. Look at MusicD-LMS-Remote for the genre positioning. If
> all Roon genres for a particular album would be known, max of 3 ideally, these would need to show respect to the
> visual layout and might be best to show under the album alert along the bottom and grow the bottom to accommodate.
> Add a toggle to turn off reviews for the share card.

The plan given to the owner the same day: up to three chips under the artist beside the cover, as MusicD-LMS-Remote's
card has them (its items 199 and 212); the card grows only when they need the room; Roon's own genres first, the
official API's after; and a "Review on the share card" switch, on by default.

## 1. The genres

**What:** up to three of the album's genres, each in a translucent chip, in the words' column under the artist. Chips
run left to right and start a second row when the next one does not fit. There are never more than two rows: a chip
that would start a third is left off. A single genre too long for the row is cut with "…". The chips keep short of the
logo tile's column, so they never run under it.

**Where they sit:** the header is as tall as the taller of the cover and the words' column (`sharecard.js`
`measure()`). The chips are part of the words' column, so they make the card taller only when the title, the artist
and the chips together are taller than the cover. A card with no genres is drawn exactly as before.

**Sizes:** as LMS-Remote's: 30px words, weight 600, chips 50 tall with 18 either side of the words, 14 between chips and
rows, 24 below the artist, corners 10.

**Which genres:** the album found by `sharedAlbum.find(title, artist)` (`lib/shared-album.js`), which never guesses:
an album it cannot identify gets no chips. Then Roon's own genres for it (`al.roon.genres`, read through Roon's private
protocol where native mode has them), in Roon's order; else the official API's harvested ones (`albumGenresOf`). The
first three, each once.

**An album held twice** (2.1.1-t18, #680): two or more copies of ONE record — a local copy beside a Qobuz copy Roon did
not group — are not a guess, though `find` declines them (the import must not choose a copy quietly). When every album
titled precisely what the card names and credited to its artist has one identity, the title and the whole credit
(`albumKey`, the identity plays are counted by: `listening.md` §5), the card takes their genres: Roon's own from every
copy that has them, in the library's order, else the official API's, each once (`sharedAlbum.copiesOf`,
`sharedAlbum.cardGenres`). Two records that only share a title and an artist ("Revival" by Gillian Welch, and by
Gillian Welch & David Rawlings), an edition ("Revival (Deluxe)" is another record's name) and two compilations (a
"Various Artists" credit names no one) are still no chips.

**How they reach the card:** `/api/album/extras?for=card` answers a `card` object, `{ genres, review }`. Only the share
card's call carries it; the album view and the other callers are answered as before.

## 2. The review switch

**What:** "Review on the share card", on by default, in Settings → Share Card, above the review services. It is shared
by every device and carried in backups (settings key `shareCardReview`).

**Off:** the card has no review and no review source under the hairline. The server leaves the review out of the
`for=card` answer (`album.description` and `album.description_source` are null), so the card never receives it. The
Pitchfork score and the Best New Music mark on the cover, the release date and the links are kept. The album view's
review is not affected.

**The route:** `GET /api/settings/share-links` adds `cardReview`; `POST` takes `cardReview` (true or false only).

## 3. Where the code is

- `public/sharecard-genres.js` (new): the chips' layout (`layout(ctx, genres, maxW)`) and drawing (`draw`). Used by
  `sharecard.js`, which is at its length baseline and does not grow.
- `public/sharecard.js`: `measure()` counts the chips in the words' column; `render()` draws them under the artist.
- `lib/routes/album-extras.js`: the `card` object, and the review left out when the switch is off.
- `lib/shared-album.js` (moved out of `index.js` in 2.1.1-t18): `find`, and `cardGenres`, the genres the `card` object
  carries (index.js passes it as `cardGenresOf`).
- `lib/routes/share-settings.js`: `cardReview`.
- `public/share-card-make.js`: `cardFields` carries `genres`.
- `public/share-overlay.js` (new, moved out of `app.js` unchanged): the share overlay, which passes `genres` to the card.
- `public/share-card-review.js` (new): the switch in Settings.
