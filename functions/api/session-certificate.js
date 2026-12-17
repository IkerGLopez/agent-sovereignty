// functions/api/session-certificate.js — the deployable Cloudflare Pages Function entry of the
// single session-certificate endpoint on origin B's existing serverless MCP peer (spec S5 /
// T-035; CRY-08, CRY-10, `[P8]`, D-T028-1).
//
// POST /api/session-certificate issues one short-lived (at most 900 s), narrowly scoped (one
// origin, one action) Biscuit session certificate bound to the session public key, or a refusal.
// The publisher root private key arrives only through the platform secret store as an encrypted
// binding readable on `context.env`:
//
//   SESSION_CERTIFICATE_ROOT_PRIVATE_KEY   Ed25519 root private key (secret binding; never a request field)
//   SESSION_CERTIFICATE_KID                the pinned kid of that root key
//   SESSION_CERTIFICATE_ISSUER             canonical issuing origin of the publisher root
//   SESSION_CERTIFICATE_TTL_SECONDS        optional lifetime (clamped to the frozen 900 s maximum)
//
// The response schema states `authenticated: false` and carries the `[L20]` notice: the
// certificate authenticates a key and confers no permission (`CRY-10`, `INV-26`). No private key,
// provider key or credential lives in this file or in any client bundle (`[P7]`/`[P8]`).

import { ensureBiscuit } from "../_lib/biscuit.js";
import {
  createSessionCertificateEndpoint,
  sessionCertificateConfigFromEnv,
} from "../../scenario/origin-b/session-certificate-endpoint.js";

// The worker's single Biscuit wasm instance is bound once at module scope by the shared loader
// (`functions/_lib/biscuit.js`); this entry never instantiates a wasm of its own.
const endpoint = createSessionCertificateEndpoint({
  resolveConfig(context) {
    return sessionCertificateConfigFromEnv(context && context.env);
  },
});

await ensureBiscuit();

export async function onRequestGet(context) {
  return endpoint.onRequestGet(context);
}

export async function onRequestPost(context) {
  return endpoint.onRequestPost(context);
}

export async function onRequestOptions(context) {
  return endpoint.onRequestOptions(context);
}

export { createSessionCertificateEndpoint, sessionCertificateConfigFromEnv } from "../../scenario/origin-b/session-certificate-endpoint.js";
