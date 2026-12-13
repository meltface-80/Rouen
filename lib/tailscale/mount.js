// @ts-check
"use strict";
/*
 * mount.js — the phones and the way to them from away (dev/design/android-app.md §4.7, §4.9, §4.10; v1.9.72-t7):
 * Rouen's built-in Tailscale (node.js, routes.js) and the phone's API (lib/phone), wired as index.js wired the phones
 * in v1.9.72-t5, moved out of it here.
 *
 *  - Express believes X-Forwarded-For from loopback only: the engine's own requests (routes.js, isAway).
 *  - The engine's state is data/tailscale; the engine itself the image's /usr/local/bin/musicdnet, or on Windows
 *    bin/musicdnet.exe beside Rouen (windows.yml builds it into the payload).
 *  - Its switch is the stored setting `tailscaleEnabled`. Off until wanted (v2.0.1-t3, opt-in.js): never set, it is on
 *    only for an install signed in already or given TS_AUTHKEY.
 *  - The phone's hello says whether it came over the tailnet, and gives Rouen's tailnet address.
 *  - The phone's downloads (lib/phone/downloads.js, v1.9.72-t27) read the albums' folders in /music.
 *  - The queue follows the phone (lib/phone/handover.js, queue-transfer.md §2, 2.0.9-t12): Roon's transfer_zone, given.
 */
const path = require("node:path");
const { createTailscaleNode } = require("./node");
const { enabledFrom } = require("./opt-in");
const { mountTailscale, isAway } = require("./routes");
const { createDevices } = require("../phone/devices");
const { createPhonePlayer } = require("../phone/player");
const { mountPhone } = require("../phone/routes");
const { createDownloads, mountDownloads } = require("../phone/downloads");
const { createHandover, mountHandover } = require("../phone/handover");

/**
 * @param {any} app  the Express app
 * @param {{ root: string, port: number, version: string, ffmpeg: () => string, host: () => string | null,
 *   zones: () => Record<string, any>, control: (zoneId: string, op: string, done: (err: any) => void) => void,
 *   transfer: (from: string, to: string, done: (err: any) => void) => void,
 *   settings: { load: () => Record<string, any>, save: (patch: Record<string, any>) => void },
 *   downloads?: Parameters<typeof createDownloads>[0], spawn?: Function,
 *   env?: Record<string, string | undefined>, platform?: string }} o
 */
function mountAway(app, o) {
  const platform = o.platform || process.platform;
  app.set("trust proxy", "loopback");
  const dir = path.join(o.root, "data", "tailscale");
  const env = o.env || process.env;
  const tailscale = createTailscaleNode({
    bin: platform === "win32" ? path.join(o.root, "bin", "musicdnet.exe") : "/usr/local/bin/musicdnet",
    dir,
    port: o.port, version: o.version, env: o.env, platform,
    enabled: () => enabledFrom(o.settings.load().tailscaleEnabled, { dir, authKey: env.TS_AUTHKEY }),
    setEnabled: (on) => o.settings.save({ tailscaleEnabled: on }),
    log: (line) => console.log(line),
  });
  mountTailscale(app, { tailscale });
  const devices = createDevices({ host: o.host,
    makePlayer: (p, send) => createPhonePlayer({ dir: path.join(o.root, "data", "phone"), ffmpeg: o.ffmpeg, send,
      version: o.version, log: (line) => console.log("[phone] " + line) }, p) });
  mountPhone(app, { devices, zones: o.zones, control: o.control, away: isAway, awayAddress: () => tailscale.address(), coreHost: o.host });
  mountHandover(app, createHandover({ zones: o.zones, devices, control: o.control, transfer: o.transfer, settings: o.settings }));
  if (o.downloads) mountDownloads(app, createDownloads(o.downloads), { ffmpeg: o.ffmpeg, spawn: o.spawn || require("node:child_process").spawn });
  return { tailscale, devices };
}

module.exports = { mountAway };
