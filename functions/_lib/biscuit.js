// functions/_lib/biscuit.js — the one shared binder of the published @biscuit-auth/biscuit-wasm
// 0.6.0 instance inside a Cloudflare Pages Function worker (D-T009-2; docs/evidence/
// T-009-biscuit-spike.md, caveat 1).
//
// The published package entry does not load under the Pages Functions bundler, so the Function
// instantiates the published `.wasm` with the published glue module by hand (the same loader as
// the T-009 spike Function, since removed). The glue module (`biscuit_bg.js`) is a module-level
// singleton: `__wbg_set_wasm(exports)` binds ONE wasm instance to that module's heap and memory
// caches, and a Pages worker bundles every route module of `functions/**` into one module graph.
// A second instantiation anywhere in that graph therefore corrupts the first (observed live: a
// second instance left every `PrivateKey.fromString` and `Biscuit.fromBase64` call throwing or
// returning empty, so both `/api/session-certificate` and `/api/mcp` refused everything as
// malformed input).
//
// This module is the ONLY place that instantiates or binds the wasm, and it binds it once at
// module scope: a wasm instantiated lazily inside a request handler was also observed to be
// broken inside workerd. Every route module reuses the bound instance through `ensureBiscuit()`;
// `core/attenuation/biscuit-core.js` still refuses a second bind, so a regression fails loudly
// instead of silently corrupting the shared glue.
//
// No private key, provider key or credential lives in this file or in any client bundle.

import wasmModule from "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.wasm";
import * as biscuitGlue from "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.js";
import { getBiscuit, instantiateBiscuit } from "../../core/attenuation/biscuit-core.js";

/** The instance already bound in this module graph, or null. */
function boundInstance() {
  try {
    return getBiscuit();
  } catch {
    return null;
  }
}

/** Bind the worker's single Biscuit instance at module scope, reusing one already bound. */
async function bindOnce() {
  const existing = boundInstance();
  if (existing !== null) return existing;
  try {
    return await instantiateBiscuit(biscuitGlue, wasmModule);
  } catch (error) {
    const bound = boundInstance();
    if (bound !== null) return bound;
    throw error;
  }
}

/** The glue namespace bound to this worker's single wasm instance (module scope, once). */
export const biscuit = await bindOnce();

/** The same bound instance, for route modules that await their wiring. */
export function ensureBiscuit() {
  return Promise.resolve(biscuit);
}
