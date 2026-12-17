// functions/api/mcp.js — the deployable Cloudflare Pages Function entry of origin B's single
// serverless MCP tool (spec S3 / T-032; S-p one MCP tool only; D4 independent validation).
//
// POST /api/mcp speaks MCP 2025-06-18 over JSON-RPC 2.0 / HTTP: initialize,
// notifications/initialized, tools/list (exactly one tool) and tools/call. The handler and the
// independent validator live in `scenario/origin-b/mcp-backend.js` so the exact same code runs
// offline in Node tests and in the Function. This entry only binds the published
// @biscuit-auth/biscuit-wasm 0.6.0 instance by hand (the same loader as the T-009 Function of
// docs/evidence/T-009-biscuit-spike.md) and reads the backend configuration from `context.env`:
//
//   MCP_ROOT_PUBLIC_KEY   pinned Ed25519 root public key (`ed25519/<64 hex>`); never from a request
//   MCP_ISSUER            expected issuing origin of the revocation list
//   MCP_REVOCATION_LIST   optional JSON revocation list document (fail-closed when missing/stale)
//   MCP_ORIGIN / MCP_ACTION / MCP_PURPOSE / MCP_NOW  optional deployment binding and clock seam
//
// No private key and no provider key live in this file or in any client bundle (`[P7]`).

import wasmModule from "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.wasm";
import * as biscuitGlue from "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.js";
import { instantiateBiscuit } from "../../core/attenuation/biscuit-core.js";
import { createMcpBackend } from "../../scenario/origin-b/mcp-backend.js";

await instantiateBiscuit(biscuitGlue, wasmModule);

const backend = createMcpBackend({
  resolveConfig(context) {
    const env = context && context.env && typeof context.env === "object" ? context.env : {};
    let revocationList = null;
    if (typeof env.MCP_REVOCATION_LIST === "string" && env.MCP_REVOCATION_LIST.length > 0) {
      try {
        revocationList = JSON.parse(env.MCP_REVOCATION_LIST);
      } catch {
        revocationList = null;
      }
    }
    return {
      rootPublicKey: env.MCP_ROOT_PUBLIC_KEY,
      issuer: env.MCP_ISSUER,
      revocationList,
      origin: env.MCP_ORIGIN,
      action: env.MCP_ACTION,
      purpose: env.MCP_PURPOSE,
      now: env.MCP_NOW,
    };
  },
});

export function onRequestGet(context) {
  return backend.onRequestGet(context);
}

export function onRequestPost(context) {
  return backend.onRequestPost(context);
}

export function onRequestOptions(context) {
  return backend.onRequestOptions(context);
}

export { validateAuthorization, requestDigestOf, createMcpBackend } from "../../scenario/origin-b/mcp-backend.js";
