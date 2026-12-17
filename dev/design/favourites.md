# Favourites on Home and in the Library's Focus

The owner, 2026-12-16: "I've also noticed my favourites carousel no long seems to be showing. Nor is it a focus
item." And 2026-12-17: "Focus on the shelf for favorites when selected does Focus only on favorites that I have added
so this is possible as a carousel and also as a Focus item for the library".

Rouen had neither before (its history was checked): the one place favourites could be chosen was the Shelf's
Favourites tab (`shelf-focus.md` §1). Both are new in 2.1.3-t3. The owner's answers, 2026-12-17:

- the row's order: **newest in the library first** (Roon's date added);
- its title, tapped: **the Library, focused on Favourites**;
- the Focus item: **include, then exclude**, as every other Focus chip (tap: only favourites; again: no favourites;
  again: clear).

## 1. What a favourite is

An album is a favourite when it is hearted in Roon for the Roon profile the asking device acts as (`profiles.md`
§13.2, `stage1.js` `heartsFor`): the Shelf's own test (`lib/shelf-routes.js` `favOf`), so the Shelf's Favourites tab,
the Focus item and the row always agree. Only an album native mode has read (its `roon` record) can be one. Who acts is
asked once for a whole answer, never once per album (the Shelf's 2.0.9-t15 freeze). With native mode off, or the
library not read yet, no album is a favourite, as on the Shelf.

## 2. The Library's Focus: Favourites

- A facet of its own, **Favourites** (id `fav`), first in the sheet after Listening, with one chip, "Favourites (N)".
  The include-exclude-clear cycle is the sheet's (`public/lib-view.js`).
- Like Tag (`shelf-focus.md` §4.4), it is always applied and always sent (`keepEmpty`): with no favourite the sheet
  shows the section only while it is chosen, the chosen chip there to clear.
- Counted and filtered through `libFacetDefs()`, the one table. The wall's view cache key carries the favourites'
  count of changes (`factsRev`) and who acts whenever the facet is chosen, so a heart set anywhere, or another
  profile's device, is never answered from someone else's list.
- A saved Dynamic Playlist may hold it (`libSavedFacetIds`, the client's `LIB_FACET_IDS`). It is played as the device
  that plays it. Choosing Favourites while no album is a favourite, it says so rather than playing nothing unsaid
  (`favUnavailable`, as `tagUnavailable`). Moved to Roon it is stopped, named (`focus-map.js`): Rouen doesn't write
  favourites into a Roon Focus yet.
- The sheet's foot no longer says Roon's favourites can't be read.

## 3. Home: the Favourites row

- A Home row, **Favourites** (id `favs`), on by default, after Listen later in the default order, and placed right
  after Listen later in a layout stored before it existed (`lib/routes/home-rows.js` `AFTER_WHEN_ADDED`). Settings →
  Home Screen lists it, to move and switch off as any row.
- Its albums are the Library's own query with Favourites chosen, Recently added newest first (Roon's date added with
  native mode on, `recently-added.md` §4), the first 30:
  `/api/library/albums?offset=0&count=30&sort=added&dir=desc&fav=fav`. Home's album tiles, opening the album as the
  Library row's do.
- It does not hide when empty, unlike History and Listen later: a missing row is what the owner reported as the
  fault. It says why instead: no favourite yet (heart an album in Roon, or on its page), or what the server says while
  the library is being read. A failed ask is asked again within a minute, as Discover's is. Opened while the server
  is down (restarting after an in-app update), Home's layout is read again once the server answers
  (`public/app-start.js`): the default that stood until then lists only `app.js`'s own rows, so this row and Discover
  stayed hidden until a reload.
- Its title opens the Library wall with Focus on Favourites alone: the other Focus choices and Listening are cleared,
  the wall's own order kept, and saved as any Focus choice is. Clear all in Focus brings the whole library back.
- It is read again when the favourites change (a new live revision, `hearts`, the count of changes `factsRev`) or the
  library does, unless it is switched off. It is not kept on the device (`device-cache.md`): on a cold start it reads
  from the server, as Discover does.
- The row is its own module, `public/home-favourites.js`, built as `public/home-discover.js` is: it makes its section,
  which Home's layout puts in its place (it puts itself last after a layout that doesn't list it, such as the offline
  copy's, so it never stands ahead of Downloaded), and names itself in Settings → Home Screen. What it needs of `public/app.js` is
  shared there: Home's album tile (`__homeTile`), the live revisions (`__onLive`) and the focused wall
  (`__showLibraryFocused`).
