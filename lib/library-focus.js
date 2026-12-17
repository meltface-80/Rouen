// @ts-check
"use strict";
/*
 * library-focus.js — the Library Focus's fixed vocabulary, moved out of index.js with behaviour unchanged in 2.1.1-t20
 * (dev/quality.md, "Splitting the monoliths"), and its Tag facet, new then (#683, dev/design/shelf-focus.md §4.4).
 * libFacetDefs() in index.js is the one table the Focus counts and the wall filters through; these are its parts that
 * read nothing of index.js.
 *
 *   libAddedWindows()           the "Added in the last" windows, shortest first
 *   facetMatch(selected, values) whether an album's values pass one facet's selection ("!" excludes)
 *   libSavedFacetIds()          every facet a saved view can hold, whether its feature is on or off now
 *   tagsOf(al)                  an album's own Roon tags, each once: the Tag facet's values
 *   tagFacetDef()               the Tag facet: always applied, its section shown while a tag has albums or is chosen
 *   tagUnavailable(view, albums) why a saved view filtering by tag plays nothing now, or null
 */

/**
 * "Added in the last" windows, in days. Roon has this bucket too; its values come from Roon's own import date, and
 * ours from the dates this extension could work out, so the numbers will not agree — which is why the sheet says where
 * they came from.
 * @returns {Array<{ value: string, label: string, days: number }>}
 */
function libAddedWindows() {
  return [
    { value: "7",   label: "7 days",   days: 7 },
    { value: "30",  label: "30 days",  days: 30 },
    { value: "90",  label: "3 months", days: 90 },
    { value: "365", label: "A year",   days: 365 }
  ];
}

/**
 * Does an album pass one facet's selection?
 *
 * A value prefixed with "!" is EXCLUDED rather than included — Roon's tap-again-to-invert, which is the signature
 * Focus interaction. Encoding it in the value keeps every selection a plain string array, so saved dynamic playlists,
 * the URL query and the share format all round-trip it with no schema change.
 *
 * Excludes always win: asking for FLAC but not 24-bit means both must hold.
 * @param {string[] | null | undefined} selected @param {string[]} values @returns {boolean}
 */
function facetMatch(selected, values) {
  if (!selected || !selected.length) return true;
  const has = (/** @type {string} */ v) => values.includes(v);
  let wanted = false, sawInclude = false;
  for (const sel of selected) {
    if (sel.charAt(0) === "!") {
      if (has(sel.slice(1))) return false;
    } else {
      sawInclude = true;
      if (has(sel)) wanted = true;
    }
  }
  // Excludes alone ("everything except Pop") must not require an include too.
  return sawInclude ? wanted : true;
}

/**
 * Every facet a saved view can hold, whether its feature is on or off now (the client's LIB_FACET_IDS, the same list:
 * test/unit/smartplaylists.test.js). libFacetDefs() publishes only what is on: "label" only while Labels is on. A view
 * sanitised by that list lost its label filter for good, on loading and on the next save of any playlist (v1.9.54).
 * @returns {string[]}
 */
function libSavedFacetIds() {
  return ["fav", "genre", "tag", "source", "decade", "label", "type", "format", "rate", "bits", "chan", "letter", "added"];
}

/**
 * An album's own tags, by name, as Roon has them (`AlbumLite::Tags`, read with the album: album-facts.js `tagsOf`,
 * native-remote.md §19.9), each once; none when native mode didn't read them. An album is under a tag its tags name,
 * as the filter sheet's tag wall has it (lib/library-genres.js), and as in Roon's own Focus.
 * @param {any} al @returns {string[]}
 */
function tagsOf(al) {
  const t = al && al.roon ? al.roon.tags : null;
  if (!Array.isArray(t)) return [];
  /** @type {string[]} */
  const out = [];
  for (const x of t) {
    const n = typeof x === "string" ? x.trim() : "";
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * The Tag facet. Always applied, unlike Record label while Labels is off: a tag kept from when tags were read (native
 * mode down since, or every tag since removed in Roon) still narrows the wall, to what has it now, which may be
 * nothing. It is never a filter the sheet can't show: the counts keep the facet with no values (keepEmpty,
 * lib/routes/library-facets.js), and the sheet shows its section while a value has albums or is chosen, the chosen
 * one as a chip to clear (public/app.js). So the Focus badge, which counts every facet the server lists, counts only
 * what filters. Kept in one place with what it reads, as Genre's would be.
 * @returns {{ id: string, label: string, keepEmpty: boolean, values: (al: any) => string[] }}
 */
function tagFacetDef() {
  return { id: "tag", label: "Tag", keepEmpty: true, values: tagsOf };
}

/**
 * Why a saved view (a Dynamic Playlist) plays nothing now for its tags, or null: it filters by tag and no album has
 * one, so nothing can match. Said, as a label playlist's is while Labels is off (index.js smartPlaylistUnavailable),
 * rather than shown as a playlist with no albums and no reason.
 * @param {any} view @param {any[]} albums @returns {string | null}
 */
function tagUnavailable(view, albums) {
  const sel = view ? view.tag : null;
  if (!Array.isArray(sel) || !sel.some((v) => typeof v === "string" && v.charAt(0) !== "!")) return null;
  if (albums.some((al) => tagsOf(al).length)) return null;
  return "This playlist filters by tag, and no album in your library has a Roon tag now: tags are read from your " +
         "Roon server with native mode on. It plays again once they are.";
}

/**
 * The Favourites facet (dev/design/favourites.md §1–2): an album native mode read is under "fav" when it is hearted for
 * the Roon profile the asking device acts as, the Shelf's own test (lib/shelf-routes.js favOf); the read's own heart
 * where nothing says who acts. Who acts is asked once, on the first album read, never once per album (the Shelf's
 * 2.0.9-t15 freeze), so a def lives for one answer: libFacetDefs() makes one per ask. Always applied and always sent
 * (keepEmpty), as Tag is, so a choice kept from when there were favourites stays a chip to clear.
 * @param {() => ((roon: any) => boolean) | null} heartsFor  roonDirect.heartsFor, or null where there is none
 * @returns {{ id: string, label: string, keepEmpty: boolean, labels: Record<string, string>, values: (al: any) => string[] }}
 */
function favFacetDef(heartsFor) {
  /** @type {((roon: any) => boolean) | null | undefined} */
  let heartOf;
  return { id: "fav", label: "Favourites", keepEmpty: true, labels: { fav: "Favourites" }, values: (al) => {
    const r = al ? al.roon : null;
    if (!r) return [];
    if (heartOf === undefined) heartOf = heartsFor() || null;
    return (heartOf ? heartOf(r) : r.favorite) ? ["fav"] : [];
  } };
}

/**
 * Why a saved view (a Dynamic Playlist) plays nothing now for its favourites, or null: it keeps only favourites and no
 * album is one, so nothing can match. Said, as a tag playlist's is (tagUnavailable). Excluding favourites never stops one.
 * @param {any} view @param {any[]} albums
 * @param {() => { values: (al: any) => string[] }} defOf  favFacetDef's, for this answer: made only for a view that asks
 * @returns {string | null}
 */
function favUnavailable(view, albums, defOf) {
  const sel = view ? view.fav : null;
  if (!Array.isArray(sel) || !sel.includes("fav")) return null;
  const def = defOf();
  if (albums.some((al) => def.values(al).length)) return null;
  return "This playlist filters by favourites, and no album in your library is a favourite of your Roon profile now: " +
         "favourites are your hearts in Roon, read from your Roon server with native mode on. It plays again once one is.";
}

module.exports = { libAddedWindows, facetMatch, libSavedFacetIds, tagsOf, tagFacetDef, tagUnavailable, favFacetDef, favUnavailable };
