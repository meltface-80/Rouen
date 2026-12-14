// @ts-check
"use strict";
/*
 * genre-groups.js — Home's "Browse by genre" buttons: Roon's "Pop/Rock" sub-genres sorted into a Pop group and a
 * Rock/Metal group, each biggest first. Moved out of index.js unchanged in 2.0.9-t7 (dev/quality.md, "Splitting the
 * monoliths"). GET /api/home/genre-groups (lib/routes/browse-filters.js) hands this the sub-genre level, Roon's official
 * browse's or, with the server's own genres read, lib/library-genres.js's.
 */

/**
 * The Pop/Rock level's items into { pop, rockmetal }, each [{ title, count }] biggest first.
 * @param {{ title?: string, subtitle?: string, hint?: string }[]} items
 * @param {(subtitle: any) => number} parseAlbumCount  "123 Albums" → 123
 */
function classifyPopRock(items, parseAlbumCount) {
  const lvl = { items };
  // Curated classification of Roon's (AllMusic/Rovi) "Pop/Rock" sub-genre
  // names. The trap that caused Carole King, Madonna, James Taylor and Duran
  // Duran to show under Rock/Metal: the word "rock" appears in many SOFT/POP
  // styles ("Soft Rock", "Contemporary Pop/Rock", "Adult Alternative
  // Pop/Rock", "Folk-Rock"), so a bare /rock/ test mis-routed them. The rules,
  // in priority order:
  //   1. Generic catch-alls ("Pop/Rock", "Rock") every album carries → skip.
  //   2. Anything with the literal word "pop" → Pop (Contemporary Pop/Rock,
  //      Indie Pop, Dance-Pop, AM Pop, Power Pop, Pop-Punk, …).
  //   3. Soft styles with no "pop" (Soft Rock, Folk-Rock, Adult Contemporary,
  //      Singer/Songwriter, Easy Listening, New Age) → excluded (too soft to
  //      feature, and never Rock/Metal).
  //   4. Genuinely hard, guitar-driven styles → Rock/Metal (strict list).
  //   5. Remaining pop-family styles (Dance, Disco, Synth, New Wave, Soul,
  //      R&B, Funk, Motown) → Pop.
  //   6. Anything else → excluded.
  const CATCHALL_RE = /^(pop\s*\/\s*rock|rock)$/i;
  const SOFT_RE = /\b(soft\s*rock|folk[\s-]?rock|country[\s-]?rock|adult\s*contemporary|adult\s*alternative|easy\s*listening|singer[\s\/-]*songwriter|new\s*age|lounge|mood\s*music|smooth\s*jazz|yacht\s*rock)\b/i;
  const HARD_RE = /\b(metal|metalcore|deathcore|grindcore|djent|thrash|sludge|doom|nu[\s-]?metal|power\s*metal|black\s*metal|death\s*metal|speed\s*metal|hair\s*metal|hard\s*rock|album\s*rock|arena\s*rock|classic\s*rock|heartland\s*rock|roots\s*rock|blues[\s-]?rock|southern\s*rock|stoner|space\s*rock|noise\s*rock|math\s*rock|post[\s-]?rock|prog|art\s*rock|krautrock|psychedelic|psychedelia|britpop|grunge|post[\s-]?grunge|punk|hardcore|emo|shoegaze|indie\s*rock|\bindie\b|alternative\s*rock|alternative\/indie|college\s*rock|garage|rockabilly|surf|glam|goth|industrial|ska|rap[\s-]?rock|rap[\s-]?metal|jam\s*band|rock\s*&\s*roll|rock\s*and\s*roll)\b/i;
  const POPFAM_RE = /\b(pop|dance|disco|synth|new\s*wave|new\s*romantic|electropop|r&b|rhythm\s*&\s*blues|soul|motown|funk|boy\s*band|teen|bubblegum|quiet\s*storm|urban)\b/i;
  /** @type {{ title: string, count: number }[]} */
  const pop = [];
  /** @type {{ title: string, count: number }[]} */
  const rockmetal = [];
  for (const it of lvl.items) {
    const title = (it.title || "").trim();
    if (!title || it.hint === "header") continue;
    if (/^albums$/i.test(title)) continue;          // the "Albums" child, not a sub-genre
    if (CATCHALL_RE.test(title)) continue;          // generic catch-all, not a real style
    const entry = { title, count: parseAlbumCount(it.subtitle) || 0 };
    if (/\bpop\b/i.test(title)) pop.push(entry);    // anything "…Pop…" is pop
    else if (SOFT_RE.test(title)) { /* soft, no "pop" → excluded (never Rock/Metal) */ }
    else if (HARD_RE.test(title)) rockmetal.push(entry);
    else if (POPFAM_RE.test(title)) pop.push(entry);
    // else: excluded (unclassifiable)
  }
  const byCount = (/** @type {{ count: number }} */ a, /** @type {{ count: number }} */ b) => (b.count || 0) - (a.count || 0);
  pop.sort(byCount); rockmetal.sort(byCount);
  return { pop, rockmetal };
}

module.exports = { classifyPopRock };
