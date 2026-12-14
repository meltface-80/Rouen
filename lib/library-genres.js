// @ts-check
"use strict";
/*
 * library-genres.js — genres and tags from the server's own albums (dev/design/native-remote.md §19.9, 2.0.10-t10):
 * what the filter sheet lists, what Home's genre buttons split, and which albums a genre, tag or decade wall draws
 * from — out of the album index, with no call to Roon.
 *
 * An album is in a genre when one of its own genres is that genre or under it, as the server's own album filter has it
 * (`LibraryAlbumMatcher`: `album.Genres.WithAncestry().Contains(genre)`): its GenreLites' names, read with the library
 * (album-facts.js `genresOf`), and each one's parents (`genreParentOf`). An album is in a tag when its own TagLites
 * (album-facts.js `tagsOf`) name it. Each counts every album of the index, the hidden ones too (§19.2 point 1).
 *
 * Read means the server's own albums are in force and the read gave them their genres (or tags): at least one album
 * came with the list, empty or not. Not read, each answers null and the official browse stays the way (§19.3).
 *
 *   genresRead() / tagsRead()   whether the server's genres / tags are in force
 *   genresOf(al)                the album's genres and every genre above them, or null when not read
 *   topOf(al)                   the top-level genres it is in (what the official harvest gave), or null
 *   genres()                    the top-level genres with albums, biggest first: [{ title, subtitle }], or null
 *   groups()                    Home's Pop and Rock/Metal (lib/genre-groups.js) from Pop/Rock's sub-genres, or null
 *   tags()                      the tags with albums, by name: [{ title, subtitle }], or null
 *   pool(filter)                the albums a wall draws from, every offset the whole library's: no filter (the index
 *                               built), a decade, or a genre or tag when read; null when Roon's own list is the way
 */

const { classifyPopRock } = require("./genre-groups");

/** How far up the genre tree is followed: Roon's is a few levels deep (album-facts.js noteParent). */
const DEPTH = 8;
const POP_ROCK = /pop\s*\/\s*rock/i;

/** @param {string} s */
const keyOf = (s) => s.trim().toLowerCase();
/** "1 Album", "12 Albums": the official list's line under a genre. @param {number} n */
const albumsLine = (n) => n + (n === 1 ? " Album" : " Albums");
/** The count back out of albumsLine. @param {any} s */
const countOf = (s) => { const m = /^(\d+) Albums?$/.exec(String(s || "")); return m ? Number(m[1]) : null; };
const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * @param {{ albums: () => any[], parentOf: (name: string) => string | null | undefined, yearOf: (al: any) => number | null }} d
 */
function createLibraryGenres(d) {
  /** @param {any} al @param {"genres" | "tags"} name @returns {string[] | null} */
  const listOf = (al, name) => {
    const v = al && al.roon ? al.roon[name] : undefined;
    return Array.isArray(v) ? v : null;
  };
  /** @param {"genres" | "tags"} name */
  const read = (name) => d.albums().some((al) => listOf(al, name) !== null);

  /** A genre's parent, or null at the top (and when not known: it is then taken as one at the top). @param {string} n */
  function parentOf(n) {
    const p = d.parentOf(n);
    return typeof p === "string" && p.trim() && keyOf(p) !== keyOf(n) ? p.trim() : null;
  }

  /**
   * Each genre named and every one above it, by key, with the name as first met.
   * @param {string[]} names @returns {Map<string, string>}
   */
  function withAncestry(names) {
    /** @type {Map<string, string>} */
    const out = new Map();
    for (const name of names) {
      let n = /** @type {string | null} */ (String(name).trim());
      for (let depth = 0; n && depth < DEPTH && !out.has(keyOf(n)); depth++) {
        out.set(keyOf(n), n);
        n = parentOf(n);
      }
    }
    return out;
  }

  /** @param {any} al @returns {string[] | null} */
  function genresOf(al) {
    const own = listOf(al, "genres");
    return own ? [...withAncestry(own).values()] : null;
  }

  /** @param {any} al @returns {string[] | null} */
  function topOf(al) {
    const all = genresOf(al);
    return all ? all.filter((n) => parentOf(n) === null) : null;
  }

  /**
   * How many albums each genre (with what is under it) or tag holds, by key, with its name as first met.
   * @param {"genres" | "tags"} name @returns {Map<string, { title: string, count: number }>}
   */
  function counts(name) {
    /** @type {Map<string, { title: string, count: number }>} */
    const out = new Map();
    for (const al of d.albums()) {
      const own = listOf(al, name);
      if (!own) continue;
      const names = name === "genres" ? withAncestry(own) : new Map(own.map((t) => [keyOf(String(t)), String(t).trim()]));
      for (const [k, title] of names) {
        if (!k) continue;
        const c = out.get(k);
        if (c) c.count++; else out.set(k, { title, count: 1 });
      }
    }
    return out;
  }

  /** @param {{ title: string, count: number }[]} rows */
  const lines = (rows) => rows.map((r) => ({ title: r.title, subtitle: albumsLine(r.count) }));

  function genres() {
    if (!read("genres")) return null;
    const rows = [...counts("genres").values()].filter((g) => parentOf(g.title) === null);
    return lines(rows.sort((a, b) => b.count - a.count || collator.compare(a.title, b.title)));
  }

  function groups() {
    if (!read("genres")) return null;
    const all = [...counts("genres").values()];
    const top = all.find((g) => parentOf(g.title) === null && POP_ROCK.test(g.title));
    if (!top) return { parent: null, pop: [], rockmetal: [] };
    const under = all.filter((g) => { const p = parentOf(g.title); return p !== null && keyOf(p) === keyOf(top.title); });
    const { pop, rockmetal } = classifyPopRock(lines(under), countOf);
    return { parent: top.title, pop, rockmetal };
  }

  function tags() {
    if (!read("tags")) return null;
    return lines([...counts("tags").values()].sort((a, b) => collator.compare(a.title, b.title)));
  }

  /** @param {{ type: string, value: string, parent?: string } | null} filter @returns {any[] | null} */
  function pool(filter) {
    const albums = d.albums();
    if (!filter) return albums.length ? albums : null;
    if (filter.type === "decade") {
      const decade = parseInt(filter.value, 10);   // "1990s" → 1990
      if (!Number.isFinite(decade)) return [];
      return albums.filter((al) => { const y = d.yearOf(al); return y !== null && y >= decade && y < decade + 10; });
    }
    const want = keyOf(String(filter.value || ""));
    if (filter.type === "genre" && read("genres")) {
      // A sub-genre is found by its name, as the server finds a genre asked for (Library.GetGenres): its parent, sent
      // with it from Home's buttons, says only where the official list keeps it.
      return albums.filter((al) => { const g = genresOf(al); return !!g && g.some((n) => keyOf(n) === want); });
    }
    if (filter.type === "tag" && read("tags")) {
      return albums.filter((al) => { const t = listOf(al, "tags"); return !!t && t.some((n) => keyOf(String(n)) === want); });
    }
    return null;
  }

  return { genresRead: () => read("genres"), tagsRead: () => read("tags"), genresOf, topOf, genres, groups, tags, pool };
}

module.exports = { createLibraryGenres, albumsLine };
