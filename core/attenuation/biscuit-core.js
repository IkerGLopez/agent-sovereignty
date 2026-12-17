// core/attenuation/biscuit-core.js — the environment-neutral hand loader of
// `@biscuit-auth/biscuit-wasm` 0.6.0 (docs/evidence/T-009-biscuit-spike.md).
//
// The published package entry (`module/biscuit.js`) is written for bundlers: it does
// `import * as wasm from "./biscuit_bg.wasm"` and calls `wasm.__wbindgen_start()` at module
// scope, which Node cannot evaluate without `--experimental-wasm-modules` and which fails under
// the Workers bundler ("__wbindgen_start is not a function"). The same published `.wasm` is
// instantiated here by hand with the package's own glue module as its import object — what
// bundler glue does. No Node-only API lives in this file: the caller supplies the glue module
// namespace and the wasm bytes, so the same code runs in Node, a browser page and a Worker:
//
//   Node:      import { biscuit } from "core/attenuation/biscuit.js"  (reads the installed .wasm)
//   browser:   import * as glue from "<glue module>";
//              const bytes = await (await fetch("<wasm url>")).arrayBuffer();
//              const biscuit = await instantiateBiscuit(glue, bytes);
//   Worker:    import wasmModule from ".../biscuit_bg.wasm";  // a WebAssembly.Module
//              const biscuit = await instantiateBiscuit(glue, wasmModule);
//
// One instance per process: a second instance sharing the same glue module would make
// wasm-bindgen pointers point into the wrong memory, so `instantiateBiscuit` claims the
// process's single instance before its first await, refuses a second attempt (sequential or
// concurrent), releases the claim if instantiation throws, and every consumer reads the bound
// glue through `getBiscuit()`.

const BINDING = Symbol("core/attenuation wasm binding in progress");
/** null (unbound) | BINDING (instantiation in flight) | the glue namespace (bound and ready). */
let bound = null;

/** Import object named by the wasm's own import section (not hardcoded to a snippet hash). */
function buildImports(compiled, glue) {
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

/**
 * Instantiate the published `.wasm` against the package's own glue module and bind it.
 * @param {object} glue the package glue module namespace (`.../module/biscuit_bg.js`)
 * @param {ArrayBuffer | ArrayBufferView | WebAssembly.Module} wasm bytes, or a compiled module
 * @returns {Promise<object>} the bound glue namespace
 */
export async function instantiateBiscuit(glue, wasm) {
  if (glue === null || (typeof glue !== "object" && typeof glue !== "function")) {
    throw new Error("core/attenuation: instantiateBiscuit needs the package glue module namespace");
  }
  if (bound !== null) {
    throw new Error("core/attenuation: the Biscuit wasm glue is already bound to an instance; one instance per process");
  }
  bound = BINDING; // claimed synchronously: a concurrent call is refused, never raced
  try {
    const compiled = wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm);
    const instantiated = await WebAssembly.instantiate(compiled, buildImports(compiled, glue));
    const instance = instantiated instanceof WebAssembly.Instance ? instantiated : instantiated.instance;
    glue.__wbg_set_wasm(instance.exports);
    if (typeof instance.exports.__wbindgen_start === "function") instance.exports.__wbindgen_start();
  } catch (error) {
    bound = null; // a failed bind leaves the process unbound
    throw error;
  }
  bound = glue;
  return glue;
}

/** The glue namespace bound to the process's single instance, or a loud wiring error. */
export function getBiscuit() {
  if (bound === null || bound === BINDING) {
    throw new Error(
      "core/attenuation: no Biscuit wasm instance is bound in this module graph; in Node import core/attenuation/biscuit.js, in a browser or a Worker await instantiateBiscuit(glue, bytes) before using it",
    );
  }
  return bound;
}
