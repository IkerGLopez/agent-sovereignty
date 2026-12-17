// core/attenuation/biscuit.js — the Node entry of the one hand loader for
// `@biscuit-auth/biscuit-wasm` 0.6.0.
//
// The published package entry (`module/biscuit.js`) is written for bundlers: it does
// `import * as wasm from "./biscuit_bg.wasm"` and calls `wasm.__wbindgen_start()` at module
// scope. Node never evaluates a bare `.wasm` import without `--experimental-wasm-modules`, and
// this repository installs no bundler (`[D5]`), so the same published `.wasm` is instantiated
// by hand (core/attenuation/biscuit-core.js) with the package's own glue module as its import
// object — what bundler glue does (docs/evidence/T-009-biscuit-spike.md, "Caveats"). The wasm's
// import section names exactly one snippet module, satisfied with `performance_now`.
//
// This is the only file of core/attenuation that is Node-only: it reads the installed `.wasm`
// bytes once, at load time. A browser page or a Worker binds the same single instance through
// `instantiateBiscuit` in core/attenuation/biscuit-core.js with bytes it fetched itself, and
// the attenuation operator (index.js) resolves the bound instance through `getBiscuit()`.
// Importing this module in Node is what binds the process's one instance.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import * as glue from "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.js";
import { instantiateBiscuit } from "./biscuit-core.js";

const WASM_URL = new URL(
  "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.wasm",
  import.meta.url,
);

/** The package's own glue module, bound to the single instantiating wasm instance. */
export const biscuit = await instantiateBiscuit(glue, readFileSync(fileURLToPath(WASM_URL)));
