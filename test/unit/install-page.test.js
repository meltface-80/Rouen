"use strict";
// 2.1.4-t1: the install page's command (docs/install.js). A Mac user's Docker install showed what a Windows user's
// had before 2.1.3-t5: no Extra and box-set disc pictures that opened nothing. Left empty, the music folder box put an
// example path into the command (/Users/yourusername/Music on a Mac), and a path that isn't whole went in as typed;
// Docker either refuses or makes such a folder, empty, or takes a bare name as a volume of that name, so /music held
// nothing and nothing said so. The command now carries a marker Docker refuses until the folder is whole, and the page
// says why under the box. Run here in a page faked just far enough for the script: no browser, no network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "install.js"), "utf8");
const HTML = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "install.html"), "utf8");

/** An element, faked as far as install.js uses one. */
function el(id) {
  const listeners = {};
  const classes = new Set();
  const kids = [];
  return {
    id, value: "", checked: false, placeholder: "", innerHTML: "", textContent: "", type: "", name: "",
    children: kids,
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
      toggle: (c, on) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
    },
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
    fire(t, e) { (listeners[t] || []).forEach((f) => f(e || { target: this })); },
    setAttribute() {}, getAttribute: () => null,
    appendChild(k) { kids.push(k); k.parent = this; return k; },
    remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); },
    querySelector: () => el("q"),
    querySelectorAll(sel) {
      if (sel === "input") {
        const out = [];
        const walk = (n) => n.children.forEach((k) => { if (k.tag === "input") out.push(k); walk(k); });
        walk(this);
        return out;
      }
      return [];
    },
  };
}

/** The page with install.js run in it; `els` by id. @param {string} [search] */
function page(search) {
  const ids = [...HTML.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const els = {};
  ids.forEach((id) => { els[id] = el(id); });
  els.mount.checked = true;
  const document = {
    getElementById: (id) => els[id] || null,
    createElement: (tag) => Object.assign(el(""), { tag }),
    body: el("body"),
  };
  const sandbox = {
    document, URLSearchParams, Intl, console,
    location: { search: search || "", pathname: "/install.html", hash: "" },
    history: { replaceState() {} },
    navigator: {},
    fetch: () => new Promise(() => {}),   // the latest release never answers: the page's own version stands
    setTimeout,
  };
  vm.runInNewContext(SRC, sandbox, { filename: "install.js" });
  /** The command as the page shows it, its markup and escapes taken off. */
  const cmd = () => els.cmd.innerHTML.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const type = (id, v) => { els[id].value = v; els[id].fire("input"); };
  const mode = (m) => els.modes.fire("change", { target: { name: "mode", value: m } });
  return { els, cmd, type, mode };
}

const VOL = (cmd) => (cmd.match(/-v "([^"]*):\/music:ro"/) || [])[1];

test("no music folder typed: no example path in the command, but a marker Docker refuses, and the page says so", () => {
  const p = page();
  assert.equal(VOL(p.cmd()), "<PATH_TO_YOUR_MUSIC>");
  assert.match(p.els["path-hint"].innerHTML, /<b class="warn">Type the folder your music is in: the command won't run without it\.<\/b>/);
  p.mode("macos");
  assert.equal(VOL(p.cmd()), "<PATH_TO_YOUR_MUSIC>", "the Mac's example path, /Users/yourusername/Music, made a command that ran");
  assert.doesNotMatch(p.cmd(), /yourusername|yourname|your\/path/);
  assert.match(p.els["path-hint"].innerHTML, /as Finder shows it, such as <code>\/Users\/yourname\/Music<\/code>/);
  assert.match(p.els["path-hint"].innerHTML, /<code>\/Volumes\/<\/code>/);
  p.els["tab-compose"].fire("click");
  assert.match(p.cmd(), /- "<PATH_TO_YOUR_MUSIC>:\/music:ro"/, "Compose too");
});

test("a bare name is not put in the command; a home folder goes as $HOME, Compose's as typed; a whole one as typed", () => {
  const p = page();
  p.type("musicpath", "Music");
  assert.equal(VOL(p.cmd()), "<PATH_TO_YOUR_MUSIC>", "Docker takes a bare name as an empty volume of that name");
  assert.match(p.els["path-hint"].innerHTML, /Give the whole path, starting with <code>\/<\/code> \(or <code>~\/<\/code> for your home folder\)\./);
  p.type("musicpath", "~/My Music");
  assert.match(p.cmd(), /-v "\$HOME\/My Music:\/music:ro"/, "a quoted ~ is not read by the shell; $HOME is");
  assert.doesNotMatch(p.els["path-hint"].innerHTML, /warn/);
  p.els["tab-compose"].fire("click");
  assert.match(p.cmd(), /- "~\/My Music:\/music:ro"/, "Compose reads ~ itself");
  p.els["tab-run"].fire("click");
  p.type("musicpath", "./Music");
  assert.equal(VOL(p.cmd()), "./Music", "from where the command runs: Docker 23 and later");
  p.type("musicpath", "/srv/music");
  assert.equal(VOL(p.cmd()), "/srv/music");
  assert.doesNotMatch(p.els["path-hint"].innerHTML, /warn/);
  p.type("musicpath", "C:\\Users\\a\\Music");
  assert.equal(VOL(p.cmd()), "C:\\\\Users\\\\a\\\\Music", "Docker Desktop for Windows: a drive is whole");
});

test("a second folder that isn't whole: a marker in its place, and said", () => {
  const p = page("?music=/srv/music&music2=Other");
  assert.match(p.cmd(), /-v "\/srv\/music:\/music\/music:ro"/);
  assert.match(p.cmd(), /-v "<PATH_TO_YOUR_MUSIC>:\/music\/PATH_TO_YOUR_MUSIC:ro"/);
  assert.match(p.els["path-hint"].innerHTML, /A folder below isn't a whole path/);
});

test("the mount switched off: no -v line and nothing said under the box", () => {
  const p = page("?mount=0");
  assert.equal(VOL(p.cmd()), undefined);
  assert.equal(p.els["path-hint"].innerHTML, "");
});

test("the mount's note says what it is for, in every language: not 'optional', not labels alone", () => {
  assert.match(HTML, /data-i18n="k137"[^>]*>The folder Roon watches, for an album's Extra/);
  for (const lang of ["da", "de", "es", "fr", "it", "nl", "no", "sv"]) {
    const t = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "docs", "i18n", lang + ".json"), "utf8")).k137;
    assert.match(t, /Extra/, lang);
    assert.match(t, /<code>:ro<\/code>/, lang);
    assert.doesNotMatch(t, /^(Valgfri|Optional|Opcional|Optionnel|Opzionale|Optioneel|Valgfritt|Valfritt)/, lang);
  }
});
