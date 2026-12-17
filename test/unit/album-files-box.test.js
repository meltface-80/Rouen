// @ts-check
"use strict";
// A box set's Extra, the server (dev/design/box-sets.md §5): the box's own files are those outside its disc folders;
// each disc's are its folder's at any depth; a disc's cover is a picture named cover, front or folder, the nearest
// first; and no request reads a file outside the part it names. A disc's folder is named as one anywhere in its name
// (the owner, 2026-12-17: "Toys in the Attic (CD3)"), in a set's folder (rootOf).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { listBox, listExtra, coverOf, discOf, rootOf, createExtraCache } = require("../../lib/album-files");
const { mountAlbumFiles } = require("../../lib/routes/album-files");

/** A file at root/rel. @param {string} root @param {string} rel */
function put(root, rel) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), Buffer.alloc(10, 7));
}

/** The owner's box (screenshots of 2026-12-17): Box Covers and CD1 to CD13, each with its tracks and its scans. */
function box() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "box-set-"));
  const dir = path.join(base, "Aerosmith", "Box of Fire 13CD Box Set");
  for (const f of ["Box Covers/Box Front.jpg", "Box Covers/Box Back.jpg", "Box Covers/Sticker.png", "Box of Fire.pdf", "box.jpg",
    "CD1/01 Make It.flac", "CD1/Scans/Front.jpg", "CD1/Scans/Back.jpg", "CD1/Scans/CD.jpg", "CD1/Booklet.pdf",
    "CD2/01 Same Old Song and Dance.flac", "CD2/folder.jpg", "CD2/Scans/Front.jpg", "CD2/Scans/Inlay.tif",
    "CD3/01 Toys in the Attic.flac", "CD3/Scans/Disc.jpg",
    "CD13/01 Done With Mirrors.flac", "CD13/Scans/Art/cover.webp", "CD13/Scans/Front.jpg",
    "Discography/extra.jpg"]) put(dir, f);
  return { base, dir };
}

/** A new folder with each file put in it. @param {string[]} files */
function tree(files) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "disc-names-"));
  for (const f of files) put(base, f);
  return base;
}

/** A listing's ids. @param {Array<{ id: string }>} items */
const ids = (items) => items.map((x) => x.id);

test("discOf: a disc folder's number by its name, any case and separator; any other folder is none (0)", () => {
  for (const [name, n] of /** @type {Array<[string, number]>} */ ([["CD1", 1], ["cd 2", 2], ["Disc 13", 13], ["DISK-4", 4], ["Disque_5", 5],
    ["disco.6", 6], ["CD01", 1], ["Disc 3 - Live", 3], ["Box Covers", 0], ["Scans", 0], ["CD", 0], ["Discography", 0], ["", 0]])) {
    assert.equal(discOf(name), n, name);
  }
});

test("discOf, the owner's forms (2026-12-17): CD or Disc and its number, any case, a space or none; or named anywhere in the folder's name", () => {
  for (const name of ["CD1", "CD 1", "cd 1", "cd1", "Cd 1", "cD1", "Disc1", "disc1", "DISC1", "Disc 1", "disc 1", "DiSc 1", "DISC 1"]) {
    assert.equal(discOf(name), 1, name);
  }
  for (const [name, n] of /** @type {Array<[string, number]>} */ ([["Toys in the Attic (CD3)", 3], ["Toys in the Attic (cd 3)", 3], ["TOYS IN THE ATTIC (Cd3)", 3],
    ["Toys in the Attic [Disc 3]", 3], ["Rocks - CD 04", 4], ["Pump Disc-2", 2], ["Pump disc_2", 2], ["Get a Grip (Disc 1 of 2)", 1],
    ["Aerosmith CD2 Bonus", 2], ["Live (DISK 2)", 2], ["Live (Disque 2)", 2], ["Box_CD12", 12], ["Box.disc.7", 7]])) {
    assert.equal(discOf(name), n, name);
  }
  for (const not of ["Box of Fire 13CD Box Set", "Abcd 2", "MCD 2", "Italo Disco 2", "Live (Disc 2000)", "Live (CD 0)", "Greatest Hits CD", "CDs and DVDs"]) {
    assert.equal(discOf(not), 0, not);
  }
  assert.equal(discOf("Toys in the Attic (CD3)", true), 0, "strict: only a name that starts as a disc's");
  assert.equal(discOf("CD3 - Toys in the Attic", true), 3);
});

test("rootOf: a folder named as a disc anywhere in its name is one of a set when every folder with music beside it is a disc of its own number", async () => {
  const base = tree(["Aerosmith/Box of Fire/O Yeah! (CD1)/01 Make It.flac", "Aerosmith/Box of Fire/Toys in the Attic (CD3)/01 Toys.flac",
    "Aerosmith/Box of Fire/Rocks (cd 4)/01 Back in the Saddle.flac", "Aerosmith/Box of Fire/Box Covers/Front.jpg", "Aerosmith/Box of Fire/Booklet.pdf",
    "Aerosmith/Box of Fire/#recycle/01 old.flac", "Aerosmith/Box of Fire/.Trash/01 old.flac",
    "Two/Pump (CD1)/01.flac", "Two/Pump (CD2)/01.flac", "Two/Nine Lives (CD1)/01.flac", "Two/Nine Lives (CD2)/01.flac",
    "Beside/Pump (Disc 1)/01.flac", "Beside/Pump (Disc 2)/01.flac", "Beside/Get a Grip/01.flac",
    "Loose/01 Dream On.flac", "Loose/Pump (CD1)/01.flac", "Loose/Pump (CD2)/01.flac",
    "Alone/Pump (CD1)/01.flac", "Alone/Scans/back.jpg",
    "Strict/Box/CD1/01.flac", "Strict/Box/CD2/01.flac", "Strict/Box/Bonus/01.flac"]);
  const box = path.join(base, "Aerosmith", "Box of Fire");
  assert.equal(await rootOf(path.join(box, "Toys in the Attic (CD3)")), box, "the owner's box: the folder above (a NAS's or a hidden folder's music none of its)");
  for (const [dir, why] of [["Two/Pump (CD2)", "two sets side by side: disc 2 twice"], ["Beside/Pump (Disc 2)", "an album not named as a disc beside it"],
    ["Loose/Pump (CD2)", "music loose in the folder above"], ["Alone/Pump (CD1)", "one disc alone is no set"],
    ["Aerosmith/Box of Fire", "a folder not named as a disc"], ["Aerosmith/Box of Fire/Box Covers", "nor in a set's folder"],
    ["Nowhere/Gone (CD1)", "a folder above that isn't there"]]) {
    assert.equal(await rootOf(path.join(base, dir)), path.join(base, dir), why);
  }
  assert.equal(await rootOf(path.join(base, "Strict/Box/CD2")), path.join(base, "Strict/Box"), "a name that starts as a disc's: the folder above, as before");
});

test("the cache: a set by its folders' names is looked at once, again once the folder above changes or it is ten minutes old", async () => {
  const base = tree(["Set/A (CD1)/01.flac", "Set/B (CD2)/01.flac", "Set/Art/front.jpg"]);
  let t = 1000, looks = 0;
  const cache = createExtraCache({ now: () => t, root: (d) => { looks++; return rootOf(d); } });
  const set = path.join(base, "Set"), disc = path.join(set, "B (CD2)");
  assert.equal(await cache.rootOf(disc), set);
  put(base, "Set/Art/01 not a disc.flac");
  assert.equal(await cache.rootOf(disc), set, "kept: the folder above unchanged");
  assert.equal(looks, 1, "looked at once");
  assert.deepEqual([await cache.rootOf(path.join(set, "Art")), await cache.rootOf(path.join(base, "Box", "CD2"))], [path.join(set, "Art"), path.join(base, "Box")]);
  assert.equal(looks, 1, "a folder not named as a disc, or one that starts as a disc's: no look");
  t += 10 * 60 * 1000;
  assert.equal(await cache.rootOf(disc), disc, "ten minutes on, looked at again: Art has music and no disc's name");
  fs.rmSync(path.join(set, "Art"), { recursive: true });
  assert.equal(await cache.rootOf(disc), set, "the folder above changed: looked at again");
});

test("a box of folders named so (the owner's: Toys in the Attic (CD3)): each disc's files are its folder's; in a folder with music of its own, another album's", async () => {
  const box = tree(["O Yeah! (CD1)/01.flac", "O Yeah! (CD1)/Scans/Front.jpg", "Toys in the Attic (CD3)/01.flac", "Toys in the Attic (CD3)/cover.jpg",
    "Box Covers/Box Front.jpg", "Booklet.pdf", "Get a Grip/01.flac", "Get a Grip/front.jpg"]);
  const parts = await listBox(box);
  assert.deepEqual(ids(parts.own), ["Booklet.pdf", "Box Covers/Box Front.jpg"]);
  assert.deepEqual([...parts.discs.keys()], [1, 3]);
  assert.deepEqual(parts.covers, { 1: "O Yeah! (CD1)/Scans/Front.jpg", 3: "Toys in the Attic (CD3)/cover.jpg" });
  assert.deepEqual(ids(await listExtra(box)), ["Booklet.pdf", "Box Covers/Box Front.jpg", "O Yeah! (CD1)/Scans/Front.jpg", "Toys in the Attic (CD3)/cover.jpg"],
    "Get a Grip, music not named as a disc, another album's");
  const loose = tree(["01 Dream On.flac", "front.jpg", "Pump (CD2)/01.flac", "Pump (CD2)/back.jpg", "CD2/01.flac", "CD2/disc.jpg", "Art (CD3)/scan.jpg"]);
  assert.deepEqual(ids(await listExtra(loose)), ["front.jpg", "Art (CD3)/scan.jpg", "CD2/disc.jpg"], "Pump (CD2) passed over; CD2 a disc's, as before");
  const lp = await listBox(loose);
  assert.deepEqual([ids(lp.own), [...lp.discs.keys()]], [["front.jpg", "Art (CD3)/scan.jpg"], [2]], "only a name that starts as a disc's is one here");
});

test("THE ONE: the box's own files are those outside its disc folders; each disc's are its folder's at any depth", async () => {
  const { dir } = box();
  const parts = await listBox(dir);
  assert.deepEqual(parts.own.map((x) => x.id), ["Box of Fire.pdf", "box.jpg", "Box Covers/Box Back.jpg", "Box Covers/Box Front.jpg",
    "Box Covers/Sticker.png", "Discography/extra.jpg"], "Box Covers and anything loose (the owner's answer 3); a folder not named as a disc stays the box's");
  assert.deepEqual([...parts.discs.keys()], [1, 2, 3, 13], "in disc order; a disc folder with no pictures has none");
  assert.deepEqual(parts.discs.get(1)?.map((x) => x.id), ["CD1/Booklet.pdf", "CD1/Scans/Back.jpg", "CD1/Scans/CD.jpg", "CD1/Scans/Front.jpg"],
    "booklets first, then pictures, as an album's Extra (album-extra.md §2)");
  assert.deepEqual(parts.discs.get(2)?.map((x) => [x.id, x.show]), [["CD2/folder.jpg", "file"], ["CD2/Scans/Front.jpg", "file"], ["CD2/Scans/Inlay.tif", "jpeg"]]);
  assert.deepEqual(parts.discs.get(13)?.map((x) => x.id), ["CD13/Scans/Front.jpg", "CD13/Scans/Art/cover.webp"]);
  const all = (await listExtra(dir)).map((x) => x.id).sort();
  const split = [...parts.own, ...[...parts.discs.values()].flat()].map((x) => x.id).sort();
  assert.deepEqual(split, all, "the parts are the album's whole Extra, each file in one");
  assert.ok(parts.own.every((x) => x.bytes === 10), "sized as an album's");
});

test("two folders numbered alike are both that disc's; a box with no disc folders is all its own", async () => {
  const { dir } = box();
  put(dir, "Disc 1/more.jpg");
  const parts = await listBox(dir);
  assert.deepEqual(parts.discs.get(1)?.map((x) => x.id), ["CD1/Booklet.pdf", "CD1/Scans/Back.jpg", "CD1/Scans/CD.jpg", "CD1/Scans/Front.jpg", "Disc 1/more.jpg"]);
  const flat = fs.mkdtempSync(path.join(os.tmpdir(), "box-flat-"));
  for (const f of ["01.flac", "front.jpg", "Scans/back.jpg"]) put(flat, f);
  const p2 = await listBox(flat);
  assert.deepEqual(p2.own.map((x) => x.id), ["front.jpg", "Scans/back.jpg"]);
  assert.equal(p2.discs.size, 0);
  assert.deepEqual(p2.covers, {});
});

test("a disc's cover: named cover, front or folder, any case and format, the nearest first, then by folder and name; else none", async () => {
  const { dir } = box();
  const parts = await listBox(dir);
  assert.deepEqual(parts.covers, { 1: "CD1/Scans/Front.jpg", 2: "CD2/folder.jpg", 13: "CD13/Scans/Front.jpg" },
    "CD2's own folder before its Scans; CD13's Scans before Scans/Art; CD3 has none named so: the box's cover from Roon");
  /** @param {string} id @param {"image" | "pdf"} [kind] */
  const item = (id, kind = "image") => ({ id, kind, name: path.basename(id).replace(/\.[^.]+$/, ""), folder: path.dirname(id) === "." ? "" : path.dirname(id), bytes: 1, abs: "" });
  assert.equal(coverOf([item("CD1/a/FRONT.PNG"), item("CD1/b/cover.jpg")])?.id, "CD1/a/FRONT.PNG", "same depth: by folder");
  assert.equal(coverOf([item("CD1/x/Folder.jpg"), item("CD1/x/cover.jpg")])?.id, "CD1/x/cover.jpg", "same folder: by name");
  assert.equal(coverOf([item("CD1/Front Cover.jpg"), item("CD1/Back.jpg"), item("CD1/cover.pdf", "pdf")]), null, "the name whole; a booklet is no cover");
});

test("the cache: the box's parts read once beside the album's listing; a scope names the box's own or a disc's", async () => {
  const { dir } = box();
  let lists = 0, boxes = 0;
  const cache = createExtraCache({ list: (d) => { lists++; return listExtra(d); }, box: (d) => { boxes++; return listBox(d); } });
  assert.deepEqual((await cache.itemsOf(dir, "box")).map((x) => x.id)[0], "Box of Fire.pdf");
  assert.deepEqual((await cache.itemsOf(dir, 2)).map((x) => x.id), ["CD2/folder.jpg", "CD2/Scans/Front.jpg", "CD2/Scans/Inlay.tif"]);
  assert.deepEqual(await cache.itemsOf(dir, 7), [], "a disc with no folder has no Extra");
  assert.deepEqual(await cache.coversOf(dir), { 1: "CD1/Scans/Front.jpg", 2: "CD2/folder.jpg", 13: "CD13/Scans/Front.jpg" });
  assert.equal(boxes, 1, "one walk for every part");
  assert.equal(lists, 0, "the album's whole listing is read only when asked");
  assert.equal((await cache.itemsOf(dir)).length, 20 - 4, "every file but the tracks");
  assert.equal(lists, 1);
  assert.equal((await cache.resolve(dir, "CD2/folder.jpg", 2))?.id, "CD2/folder.jpg");
  assert.equal(await cache.resolve(dir, "CD2/folder.jpg", 1), null, "a disc's file is not another disc's");
  assert.equal(await cache.resolve(dir, "CD2/folder.jpg", "box"), null, "nor the box's own");
  assert.equal(await cache.resolve(dir, "Box Covers/Box Front.jpg", 2), null);
  assert.equal((await cache.resolve(dir, "CD2/folder.jpg"))?.id, "CD2/folder.jpg", "the album's whole listing has it");
  assert.deepEqual(await cache.itemsOf(path.join(dir, "gone"), "box"), []);
  assert.deepEqual(await cache.coversOf(path.join(dir, "gone")), {});
});

/** The routes over the folders in base, each album found where dirOf says. @param {string} base @param {(t: string) => string | null} dirOf */
function mount(base, dirOf) {
  /** @type {Record<string, Function>} */
  const r = {};
  mountAlbumFiles({ get: (/** @type {string} */ p, /** @type {Function} */ fn) => { r[p] = fn; } },
    { dirOf, root: base, thumbsDir: path.join(base, "thumbs"), ffmpeg: () => "ffmpeg-none" });
  /** @param {string} p @param {any} query */
  const call = (p, query) => new Promise((resolve) => {
    const res = { code: 200, headers: /** @type {Record<string, string>} */ ({}), body: /** @type {any} */ (null), file: "",
      set(/** @type {string} */ k, /** @type {string} */ v) { this.headers[k] = v; return this; },
      status(/** @type {number} */ c) { this.code = c; return this; },
      json(/** @type {any} */ b) { this.body = b; resolve(this); return this; },
      end() { resolve(this); return this; },
      sendFile(/** @type {string} */ f) { this.file = f; resolve(this); } };
    r[p]({ query, headers: {} }, res);
  });
  return call;
}

/** The routes over the owner's box, found as the walk finds it (in CD1, the box's folder above). */
function routes() {
  const { base, dir } = box();
  return { call: mount(base, (t) => (t === "Box of Fire" ? path.join(dir, "CD1") : null)), dir };
}

test("GET /api/album/files: box=1 the box's own and each disc's cover; disc=N that disc's and its cover; none of either as before", async () => {
  const { call } = routes();
  const own = /** @type {any} */ (await call("/api/album/files", { title: "Box of Fire", artist: "Aerosmith", box: "1" }));
  assert.deepEqual(own.body.items.map((/** @type {any} */ x) => x.id), ["Box of Fire.pdf", "box.jpg", "Box Covers/Box Back.jpg", "Box Covers/Box Front.jpg",
    "Box Covers/Sticker.png", "Discography/extra.jpg"]);
  assert.deepEqual(own.body.discs, { 1: "CD1/Scans/Front.jpg", 2: "CD2/folder.jpg", 13: "CD13/Scans/Front.jpg" });
  const two = /** @type {any} */ (await call("/api/album/files", { title: "Box of Fire", artist: "Aerosmith", disc: "2" }));
  assert.deepEqual(two.body, { items: [{ id: "CD2/folder.jpg", kind: "image", name: "folder", folder: "CD2", bytes: 10, show: "file" },
    { id: "CD2/Scans/Front.jpg", kind: "image", name: "Front", folder: "CD2/Scans", bytes: 10, show: "file" },
    { id: "CD2/Scans/Inlay.tif", kind: "image", name: "Inlay", folder: "CD2/Scans", bytes: 10, show: "jpeg" }], cover: "CD2/folder.jpg" });
  const three = /** @type {any} */ (await call("/api/album/files", { title: "Box of Fire", artist: "Aerosmith", disc: "3" }));
  assert.deepEqual(three.body, { items: [{ id: "CD3/Scans/Disc.jpg", kind: "image", name: "Disc", folder: "CD3/Scans", bytes: 10, show: "file" }], cover: null });
  for (const bad of ["0", "x", "-1", "1.5", "", "99999"]) {
    const b = /** @type {any} */ (await call("/api/album/files", { title: "Box of Fire", artist: "Aerosmith", disc: bad }));
    assert.deepEqual(b.body, { items: [], cover: null }, `disc=${bad}: nothing, never the whole album's`);
  }
  const whole = /** @type {any} */ (await call("/api/album/files", { title: "Box of Fire", artist: "Aerosmith" }));
  assert.equal(whole.body.items.length, 16, "no box nor disc: the album's whole Extra, as before");
  assert.ok(!("discs" in whole.body) && !("cover" in whole.body));
  const none = /** @type {any} */ (await call("/api/album/files", { title: "Not here", box: "1" }));
  assert.deepEqual(none.body, { items: [], discs: {} });
});

test("GET /api/album/file and /thumb: an id is served only from the part the request names", async () => {
  const { call, dir } = routes();
  const q = { title: "Box of Fire", artist: "Aerosmith" };
  const ok = /** @type {any} */ (await call("/api/album/file", { ...q, disc: "2", id: "CD2/folder.jpg" }));
  assert.equal(ok.file, path.join(dir, "CD2/folder.jpg"));
  assert.equal(/** @type {any} */ (await call("/api/album/file", { ...q, disc: "1", id: "CD2/folder.jpg" })).code, 404, "another disc's");
  assert.equal(/** @type {any} */ (await call("/api/album/file", { ...q, box: "1", id: "CD2/folder.jpg" })).code, 404, "a disc's, asked as the box's");
  assert.equal(/** @type {any} */ (await call("/api/album/file", { ...q, disc: "2", id: "Box Covers/Box Front.jpg" })).code, 404, "the box's, asked as a disc's");
  assert.equal(/** @type {any} */ (await call("/api/album/file", { ...q, box: "1", id: "Box Covers/Box Front.jpg" })).file, path.join(dir, "Box Covers/Box Front.jpg"));
  assert.equal(/** @type {any} */ (await call("/api/album/file", { ...q, disc: "x", id: "CD2/folder.jpg" })).code, 404);
  const thumb = /** @type {any} */ (await call("/api/album/file/thumb", { ...q, disc: "13", id: "CD13/Scans/Front.jpg" }));
  assert.equal(thumb.file, path.join(dir, "CD13/Scans/Front.jpg"), "a small picture every browser shows is its own thumbnail");
  assert.equal(/** @type {any} */ (await call("/api/album/file/thumb", { ...q, disc: "1", id: "CD13/Scans/Front.jpg" })).code, 404);
});

test("GET /api/album/files: the owner's box of folders named so, found in Toys in the Attic (CD3); a set's disc beside another album is its own folder", async () => {
  const base = tree(["Aerosmith/Box of Fire/O Yeah! (CD1)/01.flac", "Aerosmith/Box of Fire/Toys in the Attic (CD3)/01.flac",
    "Aerosmith/Box of Fire/Toys in the Attic (CD3)/cover.jpg", "Aerosmith/Box of Fire/Box Covers/Box Front.jpg",
    "Aerosmith/Pump (Disc 1)/01.flac", "Aerosmith/Pump (Disc 2)/01.flac", "Aerosmith/Pump (Disc 2)/back.jpg", "Aerosmith/Get a Grip/01.flac"]);
  const box = path.join(base, "Aerosmith", "Box of Fire");
  const call = mount(base, (t) => (t === "Box of Fire" ? path.join(box, "Toys in the Attic (CD3)") : t === "Pump" ? path.join(base, "Aerosmith", "Pump (Disc 2)") : null));
  const own = /** @type {any} */ (await call("/api/album/files", { title: "Box of Fire", box: "1" }));
  assert.deepEqual([ids(own.body.items), own.body.discs], [["Box Covers/Box Front.jpg"], { 3: "Toys in the Attic (CD3)/cover.jpg" }]);
  const three = /** @type {any} */ (await call("/api/album/files", { title: "Box of Fire", disc: "3" }));
  assert.deepEqual([ids(three.body.items), three.body.cover], [["Toys in the Attic (CD3)/cover.jpg"], "Toys in the Attic (CD3)/cover.jpg"]);
  const file = /** @type {any} */ (await call("/api/album/file", { title: "Box of Fire", disc: "3", id: "Toys in the Attic (CD3)/cover.jpg" }));
  assert.equal(file.file, path.join(box, "Toys in the Attic (CD3)/cover.jpg"));
  const pump = /** @type {any} */ (await call("/api/album/files", { title: "Pump" }));
  assert.deepEqual(ids(pump.body.items), ["back.jpg"], "Get a Grip beside it: the disc's own folder, never the artist's");
});
