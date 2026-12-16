// core/attenuation/biscuit.js — the one hand loader for `@biscuit-auth/biscuit-wasm` 0.6.0.
//
// The published package entry (`module/biscuit.js`) is written for bundlers: it does
// `import * as wasm from "./biscuit_bg.wasm"` and calls `wasm.__wbindgen_start()` at module
// scope. Node never evaluates a bare `.wasm` import without `--experimental-wasm-modules`, and
// this repository installs no bundler (`[D5]`), so the same published `.wasm` is instantiated
// here by hand with the package's own glue module as its import object — what bundler glue does
// (docs/evidence/T-009-biscuit-spike.md, "Caveats"). The wasm's import section names exactly
// one snippet module, satisfied with `performance_now`.
//
// One instance per process, exported as `biscuit`: a second instance sharing the same glue
// module would make wasm-bindgen pointers point into the wrong memory, so every consumer (the
// operator in core/attenuation/index.js and the tests) loads the package through this module.
//
// Load-time work only: this file reads the installed `.wasm` bytes once. No other file of the
// module performs I/O.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import * as glue from "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.js";

const WASM_URL = new URL(
  "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.wasm",
  import.meta.url,
);

const compiled = new WebAssembly.Module(readFileSync(fileURLToPath(WASM_URL)));

/** Import object named by the wasm's own import section (not hardcoded to a snippet hash). */
function buildImports() {
  const imports = {};
  for (const entry of WebAssembly.Module.imports(compiled)) {
    if (imports[entry.module] !== undefined) continue;
    if (entry.module === "./biscuit_bg.js") {
      imports[entry.module] = glue;
    } else if (entry.module.startsWith("./snippets/")) {
      imports[entry.module] = { performance_now: () => performance.now() };
    } else {
      throw new Error("core/attenuation: unexpected wasm import module " + entry.module);
    }
  }
  return imports;
}

const instantiated = await WebAssembly.instantiate(compiled, buildImports());
const instance = instantiated instanceof WebAssembly.Instance ? instantiated : instantiated.instance;
glue.__wbg_set_wasm(instance.exports);
if (typeof instance.exports.__wbindgen_start === "function") instance.exports.__wbindgen_start();

/** The package's own glue module, bound to the single instantiating wasm instance. */
export const biscuit = glue;
