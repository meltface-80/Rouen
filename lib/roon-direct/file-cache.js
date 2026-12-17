// @ts-check
"use strict";
/*
 * file-cache.js — stage 1's saved sources (dev/design/roon-native.md §10), as a JSON file.
 * Moved out of stage1.js in v1.9.32, unchanged, to keep it under its 500 lines. Since 2.1.2-t9 also what the catalogue
 * walk keeps beside them (sibling).
 */
const fs = require("node:fs");
const path = require("node:path");

/**
 * The saved sources, as a JSON file: written whole (to a temporary file, then
 * renamed, so a crash cannot leave half of one), read back, deleted.
 * @param {string} file
 */
function fileCache(file) {
  return {
    read() {
      try { return JSON.parse(fs.readFileSync(file, "utf8")); }
      catch (e) { return null; }   // none saved yet, or unreadable: nothing is used, and the next read replaces it
    },
    /** @param {any} v */
    write(v) { fs.writeFileSync(file + ".tmp", JSON.stringify(v)); fs.renameSync(file + ".tmp", file); },
    remove() { fs.rmSync(file, { force: true }); },
    /** Another file of the same kind beside this one (2.1.2-t9: the catalogue walk's last whole pass). @param {string} name */
    sibling(name) { return fileCache(path.join(path.dirname(file), name)); },
  };
}

module.exports = { fileCache };
