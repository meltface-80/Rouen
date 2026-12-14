// @ts-check
"use strict";
/*
 * output-standby.js — a device's power:
 *
 *   POST /api/output/standby { output_id, control_key?, mode: "toggle" | "standby" }   a device put in standby, or toggled
 *   POST /api/output/convenience-switch { output_id, control_key? }                    its input switched to Roon, woken
 *
 * Through your server itself first, the official API otherwise (devices-first.js, native-remote.md §19.8, 2.0.10-t9).
 * The standby route moved out of index.js unchanged in Rouen Lite's L1, the convenience switch in 2.0.10-t9
 * (dev/quality.md, "Splitting the monoliths"); their helpers (shouldRetryKeyless, controlStatusOf,
 * keylessStandbyFallback, roonErrorPayload) stay in index.js, where test/unit/zonemodes.test.js reads them.
 */

/**
 * @param {{ post: Function }} app
 * @param {{ core: () => any, outputs: () => Record<string, any> | null, modes: string[],
 *           transport: Pick<import("./devices-first").Official, "standby" | "toggle_standby" | "convenience_switch">,
 *           roonErrorPayload: (err: any) => any, shouldRetryKeyless: (name: string, hadKey: boolean) => boolean,
 *           controlStatusOf: (output: any, key: string) => string | null, keylessStandbyFallback: (status: any) => string | null }} d
 */
function mountOutputStandby(app, d) {
  app.post("/api/output/standby", (/** @type {any} */ req, /** @type {any} */ res) => {
    const core = d.core();
    const outputs = d.outputs() || {};
    if (!core) return res.status(503).json({ error: "Not paired with Roon Core" });
    const { output_id, control_key } = req.body || {};
    const mode = (req.body && req.body.mode) || "toggle";
    if (!output_id) return res.status(400).json({ error: "output_id required" });
    if (!d.modes.includes(mode)) {
      return res.status(400).json({ error: "invalid mode, allowed: " + d.modes.join(", ") });
    }
    if (mode === "toggle" && !control_key) {
      return res.status(400).json({ error: "control_key required for mode=toggle" });
    }
    if (control_key !== undefined && typeof control_key !== "string") {
      return res.status(400).json({ error: "control_key must be a string" });
    }

    const t = d.transport;
    const name = (outputs[output_id] && outputs[output_id].display_name) || output_id;
    const opts = control_key ? { control_key } : {};
    console.log(`[standby] ${mode} ${name}${control_key ? " (" + control_key + ")" : ""}`);
    // On a not-found, dump what the Core actually told us about this output's
    // controls — the only way to see the real key shape, and exactly the moment it
    // matters. `alreadyDumped` keeps a failure that was dumped before a retry
    // decision from printing the same block twice.
    const dumpControls = () => {
      console.warn("[standby] core reported source_controls:",
                   JSON.stringify((outputs[output_id] || {}).source_controls || null));
    };
    const fail = (err, alreadyDumped) => {
      const raw = typeof err === "string" ? err : JSON.stringify(err);
      console.warn(`[standby] failed: ${raw}`);
      if (!alreadyDumped && raw === "SourceControlNotFound") dumpControls();
      res.status(500).json(d.roonErrorPayload(err));
    };

    if (mode !== "toggle") {
      return t.standby(output_id, opts, (err) => err ? fail(err) : res.json({ ok: true }));
    }

    // Keyed toggle first. In production this is the path that works — a WiiM's
    // device-provided control accepts keyed toggle_standby with the very key it
    // refuses for convenience_switch, so the two calls resolve differently inside
    // the Core. The fallback below is cover for devices where it doesn't, not a
    // workaround for an observed failure on this one.
    t.toggle_standby(output_id, opts, (err) => {
      if (!err) return res.json({ ok: true, form: "toggle-keyed" });
      const raw = typeof err === "string" ? err : JSON.stringify(err);
      const notFound = raw === "SourceControlNotFound";
      if (notFound) dumpControls();
      if (!d.shouldRetryKeyless(raw, true)) return fail(err, notFound);

      const status = d.controlStatusOf(outputs[output_id], control_key);
      const want = d.keylessStandbyFallback(status);
      console.warn(`[standby] keyed toggle refused; status=${status || "unknown"} fallback=${want || "none"}`);
      if (!want) return fail(err, notFound);

      const after = (e2) => e2 ? fail(e2) : res.json({ ok: true, form: "keyless-" + want });
      if (want === "wake") t.convenience_switch(output_id, {}, after);
      else                 t.standby(output_id, {}, after);
    });
  });
  // Switch a device's input to Roon, waking it from standby if needed.
  // body: { output_id, control_key? } — control_key omitted switches every
  // control on the output, which is what Roon's own API does.
  app.post("/api/output/convenience-switch", (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.core()) return res.status(503).json({ error: "Not paired with Roon Core" });
    const outputs = d.outputs() || {};
    const { output_id, control_key } = req.body || {};
    if (!output_id) return res.status(400).json({ error: "output_id required" });
    if (control_key !== undefined && typeof control_key !== "string") {
      return res.status(400).json({ error: "control_key must be a string" });
    }
    const name = (outputs[output_id] && outputs[output_id].display_name) || output_id;
    const t = d.transport;

    // Roon defines TWO forms of this call: addressed at one source control by
    // control_key, or — with the key omitted — at every control on the output.
    // Through the official API the keyed form answers SourceControlNotFound even
    // when it switched the control (its handler, TransportService_3's
    // req_convenience_switch, falls through to that answer after the switch:
    // native-remote.md §19.8), which is what a WiiM/Linkplay endpoint showed. So
    // a keyed failure falls back to the keyless form, the broader request, which
    // can only do more. Sent natively, the keyed form's answer is the control's own.
    //
    // The retry rule itself lives in shouldRetryKeyless() so it can be tested.
    /** @param {any} opts @param {string} label @param {(() => void) | null} onFail */
    const attempt = (opts, label, onFail) => {
      console.log(`[convenience-switch] ${name} ${label}`);
      t.convenience_switch(output_id, opts, (/** @type {any} */ err) => {
        if (!err) return res.json({ ok: true, form: label });
        const raw = typeof err === "string" ? err : JSON.stringify(err);
        console.warn(`[convenience-switch] ${label} failed: ${raw}`);
        // Dump BEFORE deciding to retry. Behind the retry it never fired at all:
        // the keyed attempt always retries on a not-found, so the one diagnostic
        // that explains the failure was unreachable in the only case it existed
        // for. A recovered failure is still the failure worth recording.
        if (raw === "SourceControlNotFound") {
          console.warn("[convenience-switch] core reported source_controls:",
                       JSON.stringify((outputs[output_id] || {}).source_controls || null));
        }
        if (onFail && d.shouldRetryKeyless(raw, true)) return onFail();
        res.status(500).json(d.roonErrorPayload(err));
      });
    };

    if (control_key) {
      attempt({ control_key }, "keyed(" + control_key + ")",
              () => attempt({}, "keyless-fallback", null));
    } else {
      attempt({}, "keyless", null);
    }
  });
}

module.exports = { mountOutputStandby };
