// @ts-check
"use strict";
/*
 * shared-album.js — which library album a name points at: the album a shared playlist entry names (the import), the
 * album a played track was on, and the album the share card is for. Moved out of index.js in 2.1.1-t18 with the fix
 * for #680, the rungs unchanged.
 *
 * #680: the share card had no genres for an album the library holds twice (a local copy and a Qobuz copy Roon did
 * not group, the same title and the same credit). find() never guesses, so two copies were two candidates and it
 * declined: the card asked for the genres of no album. Two copies of ONE record are not a guess, though: they are the
 * same title and the same credit, the identity plays are counted by (listening.md §5). cardGenres() now takes the
 * copies' genres when every candidate is that one record (dev/design/share-card-genres.md §1). find() itself is
 * unchanged: the import still declines, because which copy a playlist plays is a choice it must not make quietly.
 *
 *   find(title, artist)                    the one album a name points at, or null (never guesses)
 *   byContainment(titles, artist, lut)     a longer library name for it, whole words, one album only, or null
 *   creditAgrees(al, artist)               does an album's credit agree with the artist named
 *   isCompilationCredit(credit)            Roon's credit for an album with no artist in particular
 *   titleContainsPhrase(hay, needle)       whole-word containment
 *   containmentMinWords()                  the fewest words a title needs for containment
 *   copiesOf(title, artist)                the library's copies of ONE record by that title and artist, or []
 *   cardGenres(title, artist)              the share card's genres: Roon's own first, else the official API's
 */

/**
 * @typedef {{ title?: string, subtitle?: string, roon?: { genres?: string[] } | null }} LibAlbum
 * @typedef {{
 *   libraryLookup: () => { byKey: Map<string, LibAlbum[]>, byTitle: Map<string, LibAlbum[]>, canon: { al: LibAlbum, c: string, words: number }[] },
 *   albumTitleVariants: (title: string) => string[],
 *   albumKeys: (title: string, subtitle: string) => string[],
 *   albumKey: (title: string, subtitle: string) => string | null,
 *   ambiguousKeys: () => Set<string>,
 *   creditHasArtist: (credit: string, artist: string) => boolean,
 *   canonText: (s: string) => string,
 *   genresOf: (al: LibAlbum) => string[],
 * }} SharedAlbumDeps
 */

/** @param {SharedAlbumDeps} d */
function createSharedAlbum(d) {
  // A credit that names no artist in particular — Roon's compilation credit.
  // This is the ONE shape where an album may legitimately fail to mention the
  // artist a share names for a track on it.
  function isCompilationCredit(credit) {
    const c = d.canonText(credit || "");
    return !c || c === "various artists" || c === "various" || c === "va";
  }

  // Does this library album's credit agree with the artist the share named?
  //
  // Rung 2 used to skip this check entirely, which was not a near-miss: with a
  // library holding Queen's "Greatest Hits" and no Foo Fighters one, the entry
  // "All My Life · Foo Fighters · Greatest Hits" resolved to QUEEN — reported as
  // a clean match, not even flagged as a substitution. A title-only rung has to
  // exist (a compilation cannot name the track's artist) but it must decline an
  // album that names a DIFFERENT one.
  function sharedCreditAgrees(al, artist) {
    if (!artist) return true;
    if (d.creditHasArtist(al.subtitle || "", artist)) return true;
    return isCompilationCredit(al.subtitle);
  }

  // Whole-word containment: is `needle` a run of complete words inside `hay`?
  // Substring containment would match "Live" inside "Living", which is how this
  // project got the artist-matching bugs eradicated in v1.6.56.
  function titleContainsPhrase(hay, needle) {
    if (!hay || !needle) return false;
    return hay === needle ||
           hay.startsWith(needle + " ") ||
           hay.endsWith(" " + needle) ||
           hay.includes(" " + needle + " ");
  }

  // Find the one album in the library that a shared entry names, or null.
  //
  // Never guesses. Every rung either identifies exactly one album or declines —
  // two albums sharing a title is a coin flip, and a coin flip that silently puts
  // the wrong record in someone's playlist is worse than a miss they can see.
  function findSharedAlbum(albumTitle, artist) {
    const lut = d.libraryLookup(), ambiguous = d.ambiguousKeys();
    const titles = d.albumTitleVariants(albumTitle);
    if (!titles.length) return null;
    const exactT = titles[0];   // the full title, nothing stripped

    // 1. Full identity, the tolerant one. Ambiguous identities are skipped
    //    outright: those are owned by more than one album by construction.
    for (const k of d.albumKeys(albumTitle, artist)) {
      if (ambiguous.has(k)) continue;
      const arr = lut.byKey.get(k);
      if (arr && arr.length === 1) return arr[0];
    }

    // 2. Title alone, edition suffixes stripped. The compilation case: the album
    //    is credited to "Various Artists" here and to the track's own artist in
    //    the share, so no identity key can match — but if precisely one album in
    //    the library carries that title, there is nothing to be ambiguous about.
    //    The credit still has to AGREE (see sharedCreditAgrees): one album with
    //    the right title and a flatly different artist is a different record.
    for (const t of titles) {
      const arr = lut.byTitle.get(t);
      if (arr && arr.length === 1 && sharedCreditAgrees(arr[0], artist)) return arr[0];
    }

    // 3. Several albums share the title — let the credit choose, using the same
    //    whole-name comparison the artist links use (never a substring).
    if (artist) {
      for (const t of titles) {
        const arr = lut.byTitle.get(t);
        if (!arr || arr.length < 2) continue;
        const named = arr.filter(a => d.creditHasArtist(a.subtitle || "", artist));
        if (named.length === 1) return named[0];
        // Still several, ALL BY THIS ARTIST: the EDITION-TWIN shape. v1.7.44
        // began stripping edition suffixes to build identities, so "Greatest
        // Hits" and "Greatest Hits (Deluxe Edition)" both claim the same key and
        // are ambiguous by construction — which made rung 1 skip them and every
        // later rung decline, so owning both editions resolved worse than owning
        // neither. When exactly one of them is titled precisely what the share
        // named, there was never anything ambiguous about it.
        //
        // `named`, never `arr`. An earlier version fell back to the full set
        // when NO album was credited to the artist, which walked straight around
        // rung 2's credit check and re-created the wrong-album match this whole
        // version exists to kill: with Queen's and ABBA's "Greatest Hits" in the
        // library and no Foo Fighters one, a Foo Fighters track resolved to
        // Queen — and, because it returns here, was not even flagged as a
        // substitution.
        if (named.length >= 2) {
          const exact = named.filter(a => d.canonText(a.title || "") === exactT);
          if (exact.length === 1) return exact[0];
        }
      }
    }
    return null;
  }

  // Roon's name for a record is routinely a SUPERSET of the one on disk: "20th
  // Century Masters - The Millennium Collection: The Best of The Cranberries"
  // for a share's "The Best Of The Cranberries (20th Century Masters)". No
  // amount of suffix-stripping bridges that, because the extra words are on the
  // front.
  //
  // Guarded hard, because containment is the loosest comparison in this file:
  // whole words only, at least three of them, the credit must NAME the artist
  // (the compilation escape used by the title rung is deliberately not allowed
  // here), and exactly one album may qualify.
  //
  // ONE-DIRECTIONAL, and that is the whole point. Only the LIBRARY title may be
  // the longer one. Accepting the reverse — the share's title being the superset
  // — resolves "20 Golden Greats Volume 2" onto "20 Golden Greats", and "The
  // Dark Side of the Moon Live" onto the studio album. Those are different
  // records, not longer names for the same one.
  function sharedContainmentMinWords() { return 3; }

  function findSharedAlbumByContainment(titles, artist, lut) {
    if (!artist) return null;   // nothing to confirm a loose title against
    const probes = titles.filter(t => t.split(" ").length >= sharedContainmentMinWords());
    if (!probes.length) return null;
    let hit = null;
    for (const entry of lut.canon) {
      if (entry.words < sharedContainmentMinWords()) continue;
      let touches = false;
      for (const t of probes) {
        if (titleContainsPhrase(entry.c, t)) { touches = true; break; }
      }
      if (!touches) continue;
      if (!d.creditHasArtist(entry.al.subtitle || "", artist)) continue;
      if (hit && hit !== entry.al) return null;   // two candidates — decline
      hit = entry.al;
    }
    return hit;
  }

  // The library's copies of ONE record by this title and artist (#680), or none. A copy is titled precisely what was
  // named (nothing stripped: "Revival (Deluxe)" is another record's name) and credited to the artist; every copy has
  // the same identity, title and whole credit (albumKey, the one plays are counted by). Two records that merely share
  // a title and an artist ("Revival" by Gillian Welch, "Revival" by Gillian Welch & David Rawlings) are two
  // identities, and are none.
  function copiesOf(albumTitle, artist) {
    const titles = d.albumTitleVariants(albumTitle);
    if (!titles.length) return [];   // no artist: creditHasArtist agrees with no credit, so no copies
    const exactT = titles[0];
    const named = (d.libraryLookup().byTitle.get(exactT) || [])
      .filter(a => d.canonText(a.title || "") === exactT && d.creditHasArtist(a.subtitle || "", artist));
    // A compilation's credit names no one, so two compilations sharing a title are not one record by it.
    if (named.length < 2 || isCompilationCredit(named[0].subtitle)) return [];
    const id = d.albumKey(named[0].title || "", named[0].subtitle || "");
    return id && named.every(a => d.albumKey(a.title || "", a.subtitle || "") === id) ? named : [];
  }

  // The share card's genres (share-card-genres.md §1): the album find() is sure of, else the copies of one record.
  // Roon's own genres first, from every copy that has them, in Roon's order; else the official API's. Each once.
  function cardGenres(albumTitle, artist) {
    const one = findSharedAlbum(albumTitle, artist);
    const albums = one ? [one] : copiesOf(albumTitle, artist);
    const roon = [], api = [];
    const add = (/** @type {string[]} */ to, /** @type {any} */ g) => { if (g && to.indexOf(g) === -1) to.push(g); };
    for (const al of albums) {
      for (const g of (al.roon && al.roon.genres) || []) add(roon, g);
      for (const g of d.genresOf(al) || []) add(api, g);
    }
    return roon.length ? roon : api;
  }

  return {
    find: findSharedAlbum, byContainment: findSharedAlbumByContainment, creditAgrees: sharedCreditAgrees,
    isCompilationCredit, titleContainsPhrase, containmentMinWords: sharedContainmentMinWords, copiesOf, cardGenres,
  };
}

module.exports = { createSharedAlbum };
