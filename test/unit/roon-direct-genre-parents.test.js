"use strict";
// ---------------------------------------------------------------------------
// Roon's genre tree (dev/design/time-machine.md §6, 2.0.9): each GenreLite the library read is sent names its Parent, a
// GenreLite by reference, or none at the top (Roon_Broker_Api_GenreLite_Proxy: Parent, Level). album-facts.js notes
// each genre's parent as it reads an album's genres, with no call, and genreParentOf answers it.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const { genresOf, genreParentOf } = require("../../lib/roon-direct/album-facts");

const G = "Sooloos.Broker.Api.GenreLite";
const NAME = `System.String ${G}::Name`;
const PARENT = `${G} ${G}::Parent`;
const LIST = `Sooloos.Broker.Api.DataList<${G}> Sooloos.Broker.Api.AlbumLite::GenreObjects`;

/** A graph of objects by id, each loaded with its members. @param {Record<number, any>} objs */
function graphOf(objs) {
  const g = new Map();
  for (const [id, o] of Object.entries(objs)) g.set(BigInt(id), { loaded: true, typeName: o.$typeName || G, fields: o });
  return g;
}
const ref = (/** @type {number} */ id) => ({ $ref: id });

test("a subgenre's parent and its parent's are read from the GenreLites already sent; one at the top has none", () => {
  const graph = graphOf({
    1: { [NAME]: "Jazz T" },
    2: { [NAME]: "Bebop T", [PARENT]: ref(1) },
    3: { [NAME]: "Hard Bop T", [PARENT]: ref(2) },
    9: { $typeName: `Sooloos.Broker.Api.DataList<${G}>`, $items: [ref(3), ref(1)] },
  });
  const album = { fields: { [LIST]: ref(9) } };
  assert.deepEqual(genresOf(graph, album), ["Hard Bop T", "Jazz T"]);
  assert.equal(genreParentOf("hard bop t"), "Bebop T");
  assert.equal(genreParentOf("Bebop T"), "Jazz T", "the parent's own parent, up the tree");
  assert.equal(genreParentOf("Jazz T"), null, "Parent left out: a genre at the top");
  assert.equal(genreParentOf("Never Read"), undefined);
});

test("a parent whose object hasn't come yet is not guessed, and is read when it comes", () => {
  const objs = {
    5: { [NAME]: "Cool U", [PARENT]: ref(4) },
    10: { $typeName: `Sooloos.Broker.Api.DataList<${G}>`, $items: [ref(5)] },
  };
  const graph = graphOf(objs);
  genresOf(graph, { fields: { [LIST]: ref(10) } });
  assert.equal(genreParentOf("Cool U"), undefined);
  // The list let go once read (albums.js): the parent is read again when the genre is asked for, not only by a new list.
  graph.set(4n, { loaded: true, typeName: G, fields: { [NAME]: "Jazz U" } });
  assert.equal(genreParentOf("Cool U"), "Jazz U");
});

test("a name two of Roon's genres share keeps the parent first noted", () => {
  const graph = graphOf({
    1: { [NAME]: "Film V" }, 2: { [NAME]: "Stage V" },
    3: { [NAME]: "Soundtrack V", [PARENT]: ref(1) }, 4: { [NAME]: "Soundtrack V", [PARENT]: ref(2) },
    9: { $typeName: `Sooloos.Broker.Api.DataList<${G}>`, $items: [ref(3)] },
    10: { $typeName: `Sooloos.Broker.Api.DataList<${G}>`, $items: [ref(4)] },
  });
  genresOf(graph, { fields: { [LIST]: ref(9) } });
  genresOf(graph, { fields: { [LIST]: ref(10) } });
  assert.equal(genreParentOf("Soundtrack V"), "Film V");
});
