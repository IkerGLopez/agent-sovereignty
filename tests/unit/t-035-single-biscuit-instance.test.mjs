// Single Biscuit wasm instance per worker module graph (spec S5 / T-035; D-T009-2; docs/evidence/
// T-009-biscuit-spike.md caveat 1).
//
// The published `@biscuit-auth/biscuit-wasm` 0.6.0 glue module (`biscuit_bg.js`) is a module-level
// singleton: `__wbg_set_wasm(exports)` binds ONE wasm instance to the module's own heap and memory
// caches. A Cloudflare Pages Function bundles every route module of `functions/**` into one worker
// module graph, so two modules that each instantiate the wasm share that one glue module and
// corrupt each other's heap and pointers (observed live: a second instance left every
// `PrivateKey.fromString` / `Biscuit.fromBase64` call throwing or returning empty, so both
// `/api/session-certificate` and `/api/mcp` refused everything as malformed input).
//
// Rule: exactly ONE module of `functions/**` instantiates the published wasm, and it binds it once
// at module scope (a wasm instantiated lazily inside a request handler was also observed to be
// broken inside workerd). Every other Function module reuses that bound instance through the
// shared loader.
//
// Runner: node --test tests/unit/t-035-single-biscuit-instance.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FUNCTIONS = path.join(ROOT, "functions");
const SHARED_LOADER = "functions/_lib/biscuit.js";
// Any of these in a Function module means that module owns a wasm binding of its own.
const INSTANTIATION = /biscuit_bg\.wasm|__wbg_set_wasm|WebAssembly\.instantiate|instantiateBiscuit/;

async function walkFunctions(relative, files) {
  const entries = await readdir(path.join(ROOT, relative), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const child = relative + "/" + entry.name;
    if (entry.isDirectory()) await walkFunctions(child, files);
    else if (entry.name.endsWith(".js")) files.push(child);
  }
}

/** Strip comments: the rule is about code, not about prose that explains it. */
function codeOf(source) {
  return source.replace(/^\s*\/\*[\s\S]*?\*\/\s*$/gm, "").replace(/^\s*\/\/.*$/gm, "");
}

test("exactly one Function module instantiates the Biscuit wasm and it binds it once at module scope", async () => {
  const files = [];
  await walkFunctions("functions", files);
  assert.ok(files.includes(SHARED_LOADER), "the shared worker wasm loader exists");

  const sources = new Map();
  for (const file of files) sources.set(file, codeOf(await readFile(path.join(ROOT, file), "utf8")));

  // One instantiator only: a second one in the same worker module graph corrupts the shared glue.
  const instantiators = [...sources].filter(([, source]) => INSTANTIATION.test(source)).map(([file]) => file);
  assert.deepEqual(
    instantiators,
    [SHARED_LOADER],
    "only " + SHARED_LOADER + " may instantiate or bind the published Biscuit wasm",
  );

  // The single bind happens at module scope, never lazily inside a request handler.
  const loader = sources.get(SHARED_LOADER);
  assert.match(
    loader,
    /^\s*(?:export\s+)?(?:const|let)\s+[A-Za-z_$][\w$]*\s*=\s*await\s+/m,
    "the shared loader binds the wasm with a module-scope top-level await",
  );
  assert.ok(loader.includes("biscuit_bg.wasm"), "the shared loader imports the published wasm");
  assert.ok(loader.includes("getBiscuit"), "the shared loader reuses an already-bound instance");

  // Every route that needs Biscuit reuses the shared bound instance instead of instantiating.
  for (const route of ["functions/api/mcp.js", "functions/api/session-certificate.js", "functions/api/biscuit-verify.js"]) {
    const source = sources.get(route);
    assert.ok(source !== undefined, route + " exists");
    assert.ok(source.includes("_lib/biscuit.js"), route + " imports the shared wasm loader");
    assert.ok(source.includes("ensureBiscuit"), route + " reuses the single bound instance");
    assert.equal(INSTANTIATION.test(source), false, route + " never instantiates the wasm itself");
  }
});
