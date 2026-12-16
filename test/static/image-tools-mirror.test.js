"use strict";
// ---------------------------------------------------------------------------
// 2.1.2: the image workflows take their build tools from Google's mirror of Docker Hub.
//
// On 2026-12-16 Docker Hub refused the GitHub runner's pulls ("authentication required - incorrect username or
// password"), and every image build failed booting BuildKit (moby/buildkit), before any of Rouen was built. The
// Dockerfile already takes Go from mirror.gcr.io for the same reason; QEMU's binfmt and BuildKit now come from there
// too, in each workflow that builds an image, and a step that sets them up without it fails here.
// ---------------------------------------------------------------------------

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../lib/extract");

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
/** Each step that uses the action, to the next step. @param {string} text @param {string} action */
const steps = (text, action) => text.split(/\n(?= {6}- )/).filter((s) => s.includes(`uses: ${action}@`));

for (const wf of ["test-image", "release", "latest"]) {
  test(`${wf}.yml: binfmt and BuildKit from mirror.gcr.io`, () => {
    const text = read(`.github/workflows/${wf}.yml`);
    const qemu = steps(text, "docker/setup-qemu-action"), kit = steps(text, "docker/setup-buildx-action");
    assert.ok(qemu.length >= 1 && kit.length >= 1, "the workflow sets up QEMU and Buildx");
    for (const s of qemu) assert.match(s, /\n\s+image: mirror\.gcr\.io\/tonistiigi\/binfmt:/, "QEMU's binfmt from the mirror");
    for (const s of kit) assert.match(s, /\n\s+driver-opts: image=mirror\.gcr\.io\/moby\/buildkit:/, "BuildKit from the mirror");
  });
}
