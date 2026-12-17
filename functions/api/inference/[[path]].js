// functions/api/inference/[[path]].js — the deployable Cloudflare Pages Function entry of the
// publisher-funded inference proxy (spec S6 / plan T-036; `[P2]`, NFR-11, NFR-13, INV-27, `[D7]`).
//
// One route module serves the three proxy paths of the single backend:
//   POST /api/inference/session            issues a signed short-lived session token on page load
//   POST /api/inference/chat/completions   the proxy; the only caller of the provider
//   GET  /api/inference                    public contract metadata (no binding, no key)
//
// This Function is the ONLY holder of the provider key and the ONLY caller of the provider: the
// key is the encrypted binding `OPENCODE_API_KEY`, read only from `context.env` through
// `configFromEnv` and never present in this file, a response, a refusal, a log or a client
// bundle. The signed session token uses `INFERENCE_SESSION_SIGNING_KEY`; the atomic global
// budget counter and reservation ledger live on the D1 binding `INFERENCE_DB` (`[D7]`: counters
// and the budget reservation ledger only — no personal data, authorizations, credentials or
// conversations). `INFERENCE_KILL_SWITCH` is the kill-switch flag (initial value off/0).
//
// The handler and the budget gate live in `scenario/origin-b/inference-proxy.js` so the exact
// same code runs offline in Node tests and inside the Function. This entry instantiates no
// Biscuit wasm and imports no other route module of the worker.
// ---------------------------------------------------------------------------------------------

import {
  INFERENCE_PROXY_PATHS,
  configFromEnv,
  createInferenceProxy,
} from "../../../scenario/origin-b/inference-proxy.js";

const proxy = createInferenceProxy({
  resolveConfig(context) {
    return configFromEnv(context && context.env);
  },
});

export function onRequestGet(context) {
  return proxy.onRequestGet(context);
}

export function onRequestPost(context) {
  return proxy.onRequestPost(context);
}

export function onRequestOptions(context) {
  return proxy.onRequestOptions(context);
}

export { INFERENCE_PROXY_PATHS, configFromEnv, createInferenceProxy };
