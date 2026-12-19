// T-009 spike: verify a Biscuit token inside a Cloudflare Pages Function (delegation-token
// viability for [P6]). Not the production MCP backend — the spike only answers whether the
// published @biscuit-auth/biscuit-wasm package bundles, instantiates and verifies inside a
// Pages Function on the Free plan (10 ms CPU per invocation, [O11]).
//
// POST /api/biscuit-verify
//   { "token": "<base64>", "rootPublicKey": "ed25519/<hex>", "operation": "read" | "write" }
// -> 200 { "allowed": true|false, "kind": "...", "verifyMs": <number>, "blocks": <number> }
//
// The policy is fixed and the operation comes from a two-value set, so the request cannot inject
// Datalog code. The root public key is supplied by the caller because this is a spike endpoint
// with no pinned key yet; the production backend of [P7] pins it.
//
// Why the package entry is not imported: @biscuit-auth/biscuit-wasm 0.6.0 is published for
// bundlers, and its entry (module/biscuit.js) does `import * as wasm from "./biscuit_bg.wasm"`
// followed by `__wbg_set_wasm(wasm); wasm.__wbindgen_start()`. Under wrangler's Pages Functions
// bundler a .wasm import is a WebAssembly.Module, not instance exports, so that entry throws
// "wasm2.__wbindgen_start is not a function" at worker start. The spike instantiates the same
// published .wasm with the same published glue module by hand instead — through the shared
// worker loader `functions/_lib/biscuit.js`, which owns the worker's single wasm instance.
// A route module must never instantiate the wasm itself: the published glue is a module-level
// singleton, and a second instance in the same worker module graph corrupts the first (T-035).

import { ensureBiscuit } from "../_lib/biscuit.js";

const biscuit = await ensureBiscuit();
const { AuthorizerBuilder, Biscuit, PublicKey, SignatureAlgorithm } = biscuit;
const OPERATIONS = new Set(["read", "write"]);

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
  });
}

export async function onRequestGet() {
  return json({ endpoint: "/api/biscuit-verify", method: "POST", expects: ["token", "rootPublicKey", "operation"] });
}

// Public keys arrive as "ed25519/<64 hex>" (what PublicKey.toString() prints); fromString takes
// the bare hex and the algorithm separately.
const EDDSA_PREFIX = "ed25519/";

function publicKeyFromString(value) {
  const hex = value.startsWith(EDDSA_PREFIX) ? value.slice(EDDSA_PREFIX.length) : value;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("rootPublicKey must be 64 hex characters, optionally prefixed with ed25519/");
  return PublicKey.fromString(hex, SignatureAlgorithm.Ed25519);
}

export async function onRequestPost(context) {
  let payload;
  try {
    payload = await context.request.json();
  } catch (error) {
    return json({ error: "body must be JSON: " + error.message }, 400);
  }
  const { token, rootPublicKey, operation } = payload || {};
  if (typeof token !== "string" || typeof rootPublicKey !== "string" || !OPERATIONS.has(operation)) {
    return json({ error: "expected token (base64), rootPublicKey (ed25519/<hex>) and operation (read|write)" }, 400);
  }
  // repeat exists only for the CPU measurement of this spike: performance.now() has 1 ms
  // resolution in Workers, so one verification always reads as 0 ms.
  const repeat = Number.isInteger(payload.repeat) ? Math.min(Math.max(payload.repeat, 1), 200) : 1;

  const started = performance.now();
  let allowed = false;
  let kind = "Allow";
  let blocks;
  for (let iteration = 0; iteration < repeat; iteration++) {
    let parsed;
    try {
      parsed = Biscuit.fromBase64(token, publicKeyFromString(rootPublicKey));
    } catch (error) {
      const totalMs = Math.round((performance.now() - started) * 100) / 100;
      return json({ allowed: false, kind: "InvalidToken", detail: JSON.stringify(error).slice(0, 300), repeat: iteration + 1, totalMs, verifyMs: Math.round((totalMs / (iteration + 1)) * 1000) / 1000 });
    }
    blocks = parsed.countBlocks();
    const authorizerBuilder = new AuthorizerBuilder();
    authorizerBuilder.addCode('operation("' + operation + '");\nallow if right("resource", "read");');
    try {
      const code = authorizerBuilder.buildAuthenticated(parsed).authorize();
      allowed = code === 0;
      kind = allowed ? "Allow" : "AuthorizeReturned" + code;
    } catch (error) {
      const failed = error && error.FailedLogic;
      allowed = false;
      kind = failed ? Object.keys(failed)[0] : "UnexpectedError";
    }
  }
  const totalMs = Math.round((performance.now() - started) * 100) / 100;
  return json({ allowed, kind, verifyMs: Math.round((totalMs / repeat) * 1000) / 1000, totalMs, repeat, blocks });
}
