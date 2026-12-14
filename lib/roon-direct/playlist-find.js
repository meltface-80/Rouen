// @ts-check
"use strict";
/*
 * playlist-find.js — the Roon playlist a page means, among those the server lists (dev/design/native-remote.md §19.11,
 * 2.0.10-t12): Rouen names a playlist by its (offset, title), the official list's place and name. The official list is
 * the server's own AllPlaylists in its order (Universe.cs LoadPlaylists, every profile's), so the playlist at that
 * place in it with that name is the one tapped; one moved since is found by its name when no other has it. Never one
 * in another case (a near name could be another playlist, the review of §19.10).
 */
const { profilesOf, WHY_HOUSEHOLD } = require("./session");

/**
 * @typedef {{ oid: bigint, id?: string, name: string, tracks?: number | null, at?: number }} Found
 * @typedef {{ read(s: any): Promise<{ list: Found[], total?: number } | { notSent: string }> }} PlaylistsRead
 */

/**
 * The playlist at `offset` named `name`, else the one playlist of that name; or why not.
 * @param {any} s @param {PlaylistsRead} playlists @param {string | null} chosen  the Roon profile chosen
 * @param {number | null} offset  the official list's place, or null when not known @param {string} name
 * @returns {Promise<Found | { notSent: string }>}
 */
async function playlistAt(s, playlists, chosen, offset, name) {
  const profiles = profilesOf(s.root);
  // What the playlist is read or played as: the household's profile, which must be known when there are several.
  if (profiles.length > 1 && !profiles.some((p) => p.id === chosen)) return { notSent: WHY_HOUSEHOLD };
  const r = await playlists.read(s);
  if ("notSent" in r) return { notSent: r.notSent || "Your server didn't send its playlists." };
  const here = r.list.find((x) => x.at === offset && x.name === name);
  if (here) return here;
  const hits = r.list.filter((x) => x.name === name);
  if (!hits.length) return { notSent: `Your server lists no playlist called "${name}".` };
  if (hits.length > 1) return { notSent: `Your server lists ${hits.length} playlists called "${name}", and none at the place asked; Rouen can't tell which.` };
  return hits[0];
}

module.exports = { playlistAt };
