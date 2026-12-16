"use strict";
// loadIndexFunctions (extract.js), with lib/shared-album.js built over the helpers it extracted. The resolver's rungs
// left index.js for that module in 2.1.1-t18 (#680); the functions still in index.js call them as sharedAlbum.find,
// sharedAlbum.byContainment and sharedAlbum.creditAgrees, so a test of those functions needs the module wired to the
// SAME extracted helpers index.js wires it to — never stubs, which would test the stub's tolerance instead.

const { loadIndexFunctions } = require("./extract");
const { createSharedAlbum } = require("../../lib/shared-album");

/**
 * @param {string[]} names  index.js functions to extract; must include the module's helpers (libraryLookup,
 *   albumTitleVariants, albumKeys, albumKey, creditHasArtist, canonText)
 * @param {Record<string, any>} injections  as loadIndexFunctions takes them; its ambiguousAlbumKeys is read on every call
 * @param {(al: any) => string[]} [genresOf]  the official API's genres for an album (cardGenres only)
 * @returns {Record<string, any>} the extracted functions, and `sharedAlbum`
 */
function loadWithSharedAlbum(names, injections, genresOf) {
  /** @type {Record<string, any>} */
  let F = {};
  const sharedAlbum = createSharedAlbum({
    libraryLookup: () => F.libraryLookup(),
    albumTitleVariants: (t) => F.albumTitleVariants(t),
    albumKeys: (t, s) => F.albumKeys(t, s),
    albumKey: (t, s) => F.albumKey(t, s),
    creditHasArtist: (c, a) => F.creditHasArtist(c, a),
    canonText: (s) => F.canonText(s),
    ambiguousKeys: () => injections.ambiguousAlbumKeys,
    genresOf: genresOf || (() => []),
  });
  F = loadIndexFunctions(names, Object.assign({}, injections, { sharedAlbum }));
  return Object.assign({ sharedAlbum }, F);
}

module.exports = { loadWithSharedAlbum };
