// @ts-check
"use strict";
/**
 * Who a call acts for (profiles.md §13.2): the server's profiles as the session shows them now, the Roon profile a
 * device's hearts, adds and Roon's Listen later act for, and whose a play on a zone is. Moved out of stage1.js in
 * 2.0.10-t37, its behaviour unchanged.
 */
const { profilesOf, household, zonePlayer, liveProfiles, NOBODY } = require("./session");

/**
 * @param {{ link: any, deps: { requestProfile?: () => string | null } }} o  `deps.requestProfile` is read at each call
 */
function createActing({ link, deps }) {
  /** The server's profiles, as the last session showed them. @type {Array<{ id: string, name: string }>} */
  let profiles = [];
  const profilesNow = () => {
    const s = link ? link.session() : null;
    // As they are now (P3b): the root's list kept up with the Account's, so every write's profileFor sees one made since.
    if (s && s.root && s.root.profiles) { s.root.profiles = liveProfiles(s); profiles = profilesOf(s.root); }
    return profiles;
  };
  /**
   * The Roon profile a device's hearts, adds and Roon's Listen later act for (profiles.md §13.2, 2.0.8-t2): its paired one,
   * in its routes, when the server has it, else NOBODY (never another's); outside them, the household's.
   */
  const asking = () => (deps.requestProfile ? deps.requestProfile() : null);
  const actingAs = (/** @type {string | null} */ r) => (r === null ? household() : r !== NOBODY && profilesNow().some((p) => p.id === r) ? r : NOBODY);
  const actingFor = () => actingAs(asking());
  /**
   * Whose a play on a zone is (§13.2, 2.0.10-t35): the device's, as it acts; none asking (Rouen's radio), the zone's player's;
   * one with none of its own, the household's. @param {string} [zoneId]
   */
  const playAs = (zoneId) => {
    const r = asking();
    const a = actingAs(r === null && zoneId ? zonePlayer(zoneId) : r);
    return a === NOBODY ? household() : a;
  };
  return { profilesNow, actingFor, playAs };
}

module.exports = { createActing };
