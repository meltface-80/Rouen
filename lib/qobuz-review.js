// @ts-check
"use strict";
/*
 * qobuz-review.js — an album's Qobuz entry, for its year and label (lib/album-bios.js) and for the label scan's Qobuz
 * pass. Moved out of index.js (its fetchQobuzOnce) in 2.0.9. Its review text is read but shown nowhere: an album's
 * review is Roon's own, or none (the owner, 2026-12-12; native-remote.md §16.8).
 *
 * Two ways in, tried in this order:
 *   1. Qobuz's API (2.0.9; the owner, 2026-12-12: "Both, now before dev merges to main"): album/search, then
 *      album/get for the one album, whose `description` is the review Qobuz's album page shows. The catalogue is read
 *      with the app_id alone; the user's own Qobuz token goes with it when Rouen is signed in. Qobuz's website began
 *      refusing Rouen's page requests (HTTP 403, the owner's log of 2026-12-12) and the album views lost their reviews.
 *   2. Qobuz's website, as before: the search page, then the album page's "Album Review" — only when the API failed
 *      (an error, not "no such album": the API's search is the better of the two, and a refused site costs a request
 *      on every open).
 *
 * The answer: { description, year, label, url, source: "Qobuz" }, or null when Qobuz has no such album (remembered by
 * the caller's lookupOnce). A failure that may pass throws (not remembered). The API uses the same app_id as
 * lib/qobuz.js (the Lyrion plugin's: unofficial, see that file's header).
 *
 *   createQobuzReview(deps).lookup(title, artist)
 */

const { mayPass } = require("./lookup-once");
const API = "https://www.qobuz.com/api.json/0.2/";
const SITE = "https://www.qobuz.com/us-en/";
const SEARCH_LIMIT = 10;

/**
 * @typedef {{
 *   httpJson: (url: string, headers: Record<string, string>, timeoutMs?: number) => Promise<any>,
 *   httpText: (url: string, headers: Record<string, string>, timeoutMs?: number) => Promise<string>,
 *   wait: () => Promise<void>,
 *   appId: () => string,
 *   token: () => string | null | undefined,
 *   normalize: (s: string) => string,
 *   stripHtml: (html: string) => string,
 *   browserUa: string,
 *   debug?: boolean,
 * }} QobuzReviewDeps
 */

/** The first token that means something, a leading article skipped ("the who" -> "who"). @param {(s: string) => string} normalize @param {string} s */
function firstSignificantToken(normalize, s) {
  const toks = normalize(s).split(" ").filter(Boolean);
  if (toks.length > 1 && /^(the|a|an)$/.test(toks[0])) return toks[1];
  return toks[0] || "";
}

/** Whole-phrase overlap either way, a leading "the" let go ("the who" is not "the guess who"). @param {(s: string) => string} normalize @param {string} a @param {string} b */
function namesOverlap(normalize, a, b) {
  a = normalize(a); b = normalize(b);
  if (!a || !b) return false;
  const pad = (/** @type {string} */ s) => " " + s + " ";
  if (pad(a).includes(pad(b)) || pad(b).includes(pad(a))) return true;
  const strip = (/** @type {string} */ s) => s.replace(/^the /, "");
  return strip(a) === strip(b);
}

/** The artist of a leading "Artist - Album …" dateline, if there is one. @param {string} text */
function leadArtistOf(text) {
  const m = String(text || "").trim().match(/^(.{2,60}?)\s[-–—]\s/);
  return m ? m[1].trim() : null;
}

/** @param {string} s */
const escapeReg = (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * How many of the title's words (over three letters; the first word that means something when none is) a candidate
 * holds, and the least it must hold: all of them for a title of one or two, two for a longer one.
 * @param {(s: string) => string} normalize @param {string} title
 */
function titleCheck(normalize, title) {
  const long = normalize(title).split(" ").filter((w) => w.length > 3);
  const words = long.length > 0 ? long : [firstSignificantToken(normalize, title)].filter(Boolean);
  return { words, min: Math.max(1, Math.min(words.length, 2)) };
}

/**
 * A review's text made ready: the trailing attribution ("© Author /TiVo", "Review by …") off, and an AllMusic
 * "<Artist> - <Album>" dateline off once the artist is known to be the album's. Null when what is left is too short
 * to be a review, or when the dateline names another artist (the caller then has no review from Qobuz).
 * @param {(s: string) => string} normalize @param {string} text @param {string} title @param {string} artist @param {string} [headingLine]
 * @param {boolean} [artistKnown]  the album's artist already checked (the API's record): a lead that isn't this artist is
 *   the review's own prose ("Released in 1977 – at the height of…"), kept, never taken for another act's dateline
 * @returns {{ text: string | null, wrongArtist: boolean }}
 */
function tidyReview(normalize, text, title, artist, headingLine, artistKnown) {
  let t = String(text || "").trim();
  t = t.replace(/\s*©\s*[^\n]*\/(?:tivo|rovi|allmusic|qobuz)\s*$/i, "").trim();
  t = t.replace(/\s*Review by\s+[^\n]+$/i, "").trim();
  const lead = leadArtistOf(headingLine || "") || leadArtistOf(t);
  if (artist && lead && !artistKnown && !namesOverlap(normalize, lead, artist)) return { text: null, wrongArtist: true };
  if (lead) {
    const dateline = new RegExp("^\\s*" + escapeReg(lead) + "\\s*[-\\u2013\\u2014]\\s*" + escapeReg(title) + "\\s*", "i");
    t = t.replace(dateline, "").trim();
  }
  return { text: t.length > 60 ? t : null, wrongArtist: false };
}

/**
 * The album's year: its original release date ("1977-02-04"), else the day it went on Qobuz (`released_at`, seconds
 * since 1970, read as a date, never as digits: 223862400 is 1977, not "2238"; the review). @param {any} al
 */
function yearOf(al) {
  const ym = /^(\d{4})-/.exec(String(al.release_date_original || ""));
  if (ym) return ym[1];
  const at = Number(al.released_at);
  return Number.isFinite(at) && at > 0 ? String(new Date(at * 1000).getUTCFullYear()) : null;
}

/** @param {QobuzReviewDeps} d */
function createQobuzReview(d) {
  const { normalize } = d;

  /** The website: the search page, then the album page's "Album Review" (as index.js read it until 2.0.9). @param {string} title @param {string} artist */
  async function fromSite(title, artist) {
    const headers = { "User-Agent": d.browserUa, "Accept-Language": "en-US,en;q=0.9" };
    const q = `${title} ${artist || ""}`.trim();
    await d.wait();
    const searchHtml = await d.httpText(`${SITE}search?q=${encodeURIComponent(q)}`, headers);
    // The first album link whose slug holds the artist's word and enough of the title's: /us-en/album/{slug}/{id}.
    const linkRe = /\/(?:us-en\/)?album\/([^"'\/\s]+)\/([a-z0-9]+)/g;
    /** @type {Map<string, string>} */
    const seen = new Map();
    let m;
    while ((m = linkRe.exec(searchHtml)) !== null) if (!seen.has(m[2])) seen.set(m[2], m[1]);
    if (seen.size === 0) return null;
    const artistFirst = firstSignificantToken(normalize, artist || "");
    const { words, min } = titleCheck(normalize, title);
    let bestScore = -1, chosenSlug = null, chosenId = null;
    for (const [id, slug] of seen) {
      const sn = slug.toLowerCase();
      if (artistFirst && !sn.includes(artistFirst)) continue;
      const score = words.filter((tok) => sn.includes(tok)).length;
      if (score > bestScore) { bestScore = score; chosenSlug = slug; chosenId = id; }
    }
    if (!chosenSlug || bestScore < min) return null;
    await d.wait();
    const albumUrl = `${SITE}album/${chosenSlug}/${chosenId}`;
    const albumHtml = await d.httpText(albumUrl, headers);

    // The review: from its "Album Review: <Artist> - <Album>" heading to "About the album" (or the next section).
    let review = null;
    const startMatch = /Album Review[:\s]/i.exec(albumHtml);
    if (startMatch) {
      const start = startMatch.index;
      const ends = [albumHtml.indexOf("About the album", start), albumHtml.indexOf("Improve album information", start),
        albumHtml.indexOf("Why buy on Qobuz", start), start + 8000].filter((n) => n > start);
      let text = d.stripHtml(albumHtml.substring(start, Math.min(...ends)));
      const headingMatch = text.match(/^Album Review[:\s]+([^\n]+)/i);
      const headingLine = headingMatch ? headingMatch[1].trim() : "";
      text = text.replace(/^Album Review[^\n]*\n?/i, "").trim();
      const tidy = tidyReview(normalize, text, title, artist, headingLine);
      // Another act's album ("Greatest Hits / The Who" landing on The Guess Who): nothing from Qobuz at all.
      if (tidy.wrongArtist) {
        if (d.debug) console.error(`[qobuz] artist mismatch: wanted "${artist}" — discarding`);
        return null;
      }
      review = tidy.text;
    }

    let year = null, label = null;
    const rel = albumHtml.match(/Released\s+on\s+([\d\/]+)\s*by\s*<[^>]*>([^<]+)</i);
    if (rel) {
      const parts = rel[1].split("/");
      const yp = parts[parts.length - 1];
      if (yp.length === 2) {
        // A two-digit year, pivoted on this year: "80" is 1980, "08" is 2008.
        const n = parseInt(yp, 10), cur2 = new Date().getFullYear() % 100;
        year = String(n <= cur2 ? 2000 + n : 1900 + n);
      } else {
        year = yp;
      }
      label = rel[2].trim();
    }
    return review || year || label ? { description: review, year, label, url: albumUrl, source: "Qobuz" } : null;
  }

  /**
   * One read of the API: the app_id always, the user's own token when signed in. A token the API refuses (401: one
   * expired, which only a sign-in renews) is left off and the read asked once more: the catalogue needs none (the review).
   * @param {string} endpoint @param {Record<string, string>} params
   */
  async function api(endpoint, params) {
    const id = String(d.appId());
    const qs = new URLSearchParams(params);
    qs.append("app_id", id);
    const url = API + endpoint + "?" + qs.toString();
    const tok = d.token();
    await d.wait();
    if (!tok) return d.httpJson(url, { "X-App-Id": id }, 12000);
    try {
      return await d.httpJson(url, { "X-App-Id": id, "X-User-Auth-Token": tok }, 12000);
    } catch (e) {
      if (String(/** @type {any} */ (e).message) !== "HTTP 401") throw e;
      await d.wait();
      return d.httpJson(url, { "X-App-Id": id }, 12000);
    }
  }

  /**
   * The API: the album by this artist with enough of this title's words (its title and its version, "Rumours" and
   * "Super Deluxe", read as one), the best of them; then that album's own record. Null: Qobuz has no such album.
   * @param {string} title @param {string} artist
   */
  async function fromApi(title, artist) {
    const found = await api("album/search", { query: `${title} ${artist || ""}`.trim(), limit: String(SEARCH_LIMIT) });
    const items = found && found.albums && Array.isArray(found.albums.items) ? found.albums.items : [];
    const { words, min } = titleCheck(normalize, title);
    const asked = normalize(title);
    let best = null, bestScore = -1, bestExact = false;
    for (const it of items) {
      if (!it || it.id === undefined || it.id === null) continue;
      const by = it.artist && typeof it.artist.name === "string" ? it.artist.name : "";
      if (artist && !namesOverlap(normalize, by, artist)) continue;
      const both = normalize(`${it.title || ""} ${it.version || ""}`), name = " " + both + " ";
      const score = words.filter((w) => name.includes(" " + w + " ")).length;
      // Words alone can't tell "Led Zeppelin II" from "Led Zeppelin" (II is too short a word to count): on a tie, the
      // title exactly as asked wins (the review).
      const exact = both === asked || normalize(String(it.title || "")) === asked;
      if (score > bestScore || (score === bestScore && exact && !bestExact)) { bestScore = score; best = it; bestExact = exact; }
    }
    if (!best || bestScore < min) return null;
    const id = String(best.id);
    const al = await api("album/get", { album_id: id });
    if (!al || al.id === undefined) return null;
    const tidy = typeof al.description === "string" && al.description.trim()
      ? tidyReview(normalize, d.stripHtml(al.description), title, artist, "", true) : { text: null, wrongArtist: false };
    const year = yearOf(al);
    const label = al.label && typeof al.label.name === "string" && al.label.name.trim() ? al.label.name.trim() : null;
    // Qobuz's own address for the album when it gives one, else its public link by id.
    const page = typeof al.url === "string" && /^https:\/\/(www|open)\.qobuz\.com\//.test(al.url) ? al.url
      : typeof al.product_url === "string" && al.product_url.startsWith("/") ? "https://www.qobuz.com" + al.product_url
        : "https://open.qobuz.com/album/" + encodeURIComponent(id);
    return tidy.text || year || label ? { description: tidy.text, year, label, url: page, source: "Qobuz" } : null;
  }

  /**
   * The API, else the website. Both failing: the failure that may pass is the one thrown (the API's 503 under the
   * website's standing 403), so the caller asks again later rather than remembering "no review" (lookup-once.js), and
   * the labels scan's stop after ten in a row still sees an outage (the review).
   * @param {string} title @param {string} artist
   */
  async function lookup(title, artist) {
    /** @type {any} */
    let apiError;
    try {
      return await fromApi(title, artist);
    } catch (e) {
      apiError = e;
      if (d.debug) console.error("[qobuz] the API failed, trying the website:", /** @type {any} */ (e).message);
    }
    try {
      return await fromSite(title, artist);
    } catch (e) {
      if (d.debug) console.error("[qobuz]", /** @type {any} */ (e).message);
      throw mayPass(apiError) && !mayPass(e) ? apiError : e;
    }
  }

  return { lookup };
}

module.exports = { createQobuzReview, tidyReview, namesOverlap, leadArtistOf, API };
