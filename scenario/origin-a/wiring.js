// scenario/origin-a/wiring.js — installs the mediation adapters on Origin A's booted runtime
// engine (spec S2 / T-031; clause plan.md:1618-1624).
//
// The page never re-implements a policy decision: it installs the existing adapters through the
// byte-identical hosted layer (`scenario/origin-a/layer/`, verified against `adapters/**` and
// `core/**` by tests/unit/t-031-origin-a-page.test.mjs) and keeps their controllers for the
// inspector.
//
// Installation order (each adapter documents its own surface and idempotency):
//   1. adapters/consent      — visitor hooks, installed AFTER the runtime's mountApp ([O2]);
//   2. adapters/enforcement  — the mediation adapter over the manifest's `sovereign_policy`
//                              declaration, installed first so the fail-closed guard wraps it;
//   3. adapters/fail-closed  — the error boundary over the reachable instance surfaces and the
//                              fetch catch-all;
//   4. adapters/delegation    — resolves the links.json symbolic reference to a peer identity;
//   5. adapters/llm-guard    — wraps the runtime LLM client (no labelled literal leaves);
//   6. adapters/key-lifecycle — the ephemeral non-extractable session key that signs receipts.
//
// Limits (declared): the session-certificate endpoint (`[P8]`) is not called by this page, so no
// certificate is requested; the hosted `biscuit/` copy of the published wasm is used only by the
// T-034 chain flow to mint/attenuate/verify the delegation chain in the browser.

import { loadPolicyFromManifest } from "./layer/adapters/policy-source/index.js";
import { installConsent } from "./layer/adapters/consent/index.js";
import { installEnforcement } from "./layer/adapters/enforcement/index.js";
import { installFailClosed } from "./layer/adapters/fail-closed/index.js";
import { installDelegation, resolvePeerIdentity } from "./layer/adapters/delegation/index.js";
import { installLlmGuard } from "./layer/adapters/llm-guard/index.js";
import { installKeyLifecycle } from "./layer/adapters/key-lifecycle/index.js";
import { installPeerPolicy } from "./peer-policy.js";

/** The adapters wired into the Origin A page, in installation order. */
export const ADAPTER_NAMES = Object.freeze([
  "policy-source",
  "enforcement",
  "consent",
  "delegation",
  "fail-closed",
  "llm-guard",
  "key-lifecycle",
]);

function fieldLabelsOf(wallet) {
  const labels = {};
  const fields = wallet !== null && typeof wallet === "object" && Array.isArray(wallet.fields) ? wallet.fields : [];
  for (const field of fields) {
    if (field === null || typeof field !== "object" || typeof field.id !== "string") continue;
    labels[field.id] = Object.freeze(Array.isArray(field.label) ? field.label.slice() : []);
  }
  return Object.freeze(labels);
}

/**
 * Install the adapters on one booted runtime engine instance.
 * @param {object} input
 * @param {object} input.engine The booted runtime `Engine` (reachable instance surface only).
 * @param {object} input.manifest The site manifest carrying the additive `sovereign_policy` key.
 * @param {object} input.links The parsed `links.json` document of this origin.
 * @param {object} input.wallet The parsed wallet fixture (declared per-field labels).
 * @param {string} input.intentId The attributable intent of the install (INV-5).
 * @param {{onConsent: Function, onActionConfirm: Function, onLinkRequired: Function}} input.hooks
 *   The page's visitor hooks; the consent adapter guards them fail-closed.
 * @param {{localStorage?: object, sessionStorage?: object}} [input.storage] Storage objects for
 *   the key-material guard of adapters/key-lifecycle.
 * @returns {Promise<object>} The installed controllers.
 */
export async function installOriginALayer(input) {
  const { engine, manifest, links, wallet, intentId, hooks, storage } = input;
  if (!engine || typeof engine !== "object") {
    throw new TypeError("installOriginALayer: a booted runtime engine instance is required");
  }
  const policySource = loadPolicyFromManifest(manifest);
  const consent = installConsent(engine, {
    onConsent: hooks && hooks.onConsent,
    onActionConfirm: hooks && hooks.onActionConfirm,
    onLinkRequired: hooks && hooks.onLinkRequired,
  });
  const fieldLabels = fieldLabelsOf(wallet);
  const enforcement = installEnforcement(engine, { manifest, intentId, fieldLabels });
  const peerPolicy = installPeerPolicy(engine, { manifest });
  const failClosed = installFailClosed(engine, { manifest, intentId, fieldLabels });
  const delegation = installDelegation(engine, {
    ...(typeof links === "function" ? { links } : {}),
    intentId,
  });
  const llmGuard = installLlmGuard(engine, { manifest, intentId });
  const keyLifecycle = await installKeyLifecycle(engine, {
    origin: engine.originUrl,
    action: "sign-receipt",
    storage,
    intentId,
  });
  return {
    policySource,
    consent,
    enforcement,
    peerPolicy,
    failClosed,
    delegation,
    llmGuard,
    keyLifecycle,
    fieldLabels,
    resolvePeerIdentity,
  };
}
