// @ts-check
"use strict";
/*
 * local-dirs.js — where an album is in the music folder: which album key it is known locally under (keyOf, index.js's
 * wfAlbumKey until 2.1.4-t3, moved out unchanged), and its folder (dirOf, index.js's albumDirOf): the walk's record,
 * and while a walk runs, the folders it has found so far (2.1.4-t3, dev/design/music-folder.md). The waveform, the
 * album page's Extra, the credits and the phone's downloads all ask here.
 *
 *   createLocalDirs(d).keyOf(album, artist)   the album key the record has the album under, or null
 *   createLocalDirs(d).dirOf(title, artist)   the album's folder, or null
 */

/**
 * @param {{ dirs: () => Map<string, string>, soFar: (keys: string[]) => string | null,
 *           albumKeys: (album: string, artist: string) => string[], canonArtist: (artist: string) => string,
 *           AK: { titleOf: (key: string) => string, titleOnlyMatches: (keys: Iterable<string>, titles: string[]) => string[],
 *                 soleTargetKey: (hits: string[], dirs: Map<string, string>) => string | null } }} d
 *   dirs: the walk's record (album key → folder); soFar: a running walk's folder under the first of the keys that has
 *   one (lib/labels/file-walk.js); albumKeys, canonArtist: index.js's; AK: lib/albumkeys.js
 */
function createLocalDirs(d) {
  // Which albumKey (if any) this album/artist is known locally under.
  //
  // The second rung is for the albums Roon supplies no artist for — it sends
  // three_line.line2 as "" for a real share of a library, which makes the key
  // "blind man s zoo||" and matches nothing, so an album sitting in /music got no
  // waveform at all. Falling back to the TITLE alone would normally be too loose;
  // what makes it safe is asking the question in directories rather than keys.
  // The walk deliberately files one folder under several artist spellings, so
  // several matching keys is the ordinary case; two distinct FOLDERS is the
  // ambiguous one, and that gets nothing.
  /** @param {string | null | undefined} album @param {string | null | undefined} artist @returns {string | null} */
  function keyOf(album, artist) {
    const dirs = d.dirs();
    for (const k of d.albumKeys(album || "", artist || "")) {
      if (dirs.has(k)) return k;
    }
    // ONLY when the artist is unusable. With a real artist a miss is a real
    // answer — "we do not have this album" — and falling to the title would claim
    // whatever else shares the name: Roon plays Alex G's "Rocket" from Qobuz, the
    // library holds Goldfrapp's "Rocket", and v1.8.4 handed back the Goldfrapp
    // folder. wfResolveFile's track-title check caught it in practice, but the
    // answer was wrong before it got there, and a shared track title would have
    // put a different record's shape under the song. Same guard titleOnlySource
    // carries; it was missing here.
    if (d.canonArtist(artist || "")) return null;
    const titles = d.albumKeys(album || "", "").map(d.AK.titleOf).filter(Boolean);
    const hits = d.AK.titleOnlyMatches(dirs.keys(), titles);
    return d.AK.soleTargetKey(hits, dirs);
  }

  /**
   * The album's folder: the record's, by keyOf; else a running walk's, found so far under one of the album's own keys
   * (2.1.4-t3). Never by the title alone there: until the walk ends, one folder of a title can't be told from the only
   * one, so that rung waits for the record.
   * @param {string} title @param {string} artist @returns {string | null}
   */
  function dirOf(title, artist) {
    const k = keyOf(title, artist);
    if (k) return d.dirs().get(k) || null;
    return d.soFar(d.albumKeys(title || "", artist || ""));
  }

  return { keyOf, dirOf };
}

module.exports = { createLocalDirs };
