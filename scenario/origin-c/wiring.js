// scenario/origin-c/wiring.js — installs the mediation adapters on Origin C's booted runtime
// engine (spec S4 / T-033). Origin C is the transport peer and a cross-origin consent
// participant; it uses the byte-identical hosted layer copies and contains no policy logic.
//
// Installation order mirrors Origin A (spec S2 / T-031): consent hooks after the runtime's
// mount, then enforcement inside the fail-closed guard, then delegation, llm-guard and the
// key lifecycle (non-extractable session key).

import { loadPolicyFromManifest } from "./layer/adapters/policy-source/index.js";
import { installConsent } from "./layer/adapters/consent/index.js";
import { installEnforcement } from "./layer/adapters/enforcement/index.js";
import { installFailClosed } from "./layer/adapters/fail-closed/index.js";
import { installDelegation, resolvePeerIdentity } from "./layer/adapters/delegation/index.js";
import { installLlmGuard } from "./layer/adapters/llm-guard/index.js";
import { installKeyLifecycle } from "./layer/adapters/key-lifecycle/index.js";
import { installPeerPolicy } from "./peer-policy.js";

export const ADAPTER_NAMES = Object.freeze([
  "policy-source",
  "enforcement",
  "consent",
  "delegation",
  "fail-closed",
  "llm-guard",
  "key-lifecycle",
]);

function fieldLabelsOf(transport) {
  const labels = {};
  const fields = transport !== null && typeof transport === "object" && Array.isArray(transport.fields) ? transport.fields : [];
  for (const field of fields) {
    if (field === null || typeof field !== "object" || typeof field.id !== "string") continue;
    labels[field.id] = Object.freeze(Array.isArray(field.label) ? field.label.slice() : []);
  }
  return Object.freeze(labels);
}

/**
 * Install the adapters on one booted runtime engine instance for Origin C.
 * @param {object} input `{engine, manifest, links, transport, intentId, hooks, storage}`
 * @returns {Promise<object>} the installed controllers
 */
export async function installOriginCLayer(input) {
  const { engine, manifest, links, transport, intentId, hooks, storage } = input;
  if (!engine || typeof engine !== "object") {
    throw new TypeError("installOriginCLayer: a booted runtime engine instance is required");
  }
  const policySource = loadPolicyFromManifest(manifest);
  const consent = installConsent(engine, {
    onConsent: hooks && hooks.onConsent,
    onActionConfirm: hooks && hooks.onActionConfirm,
    onLinkRequired: hooks && hooks.onLinkRequired,
  });
  const fieldLabels = fieldLabelsOf(transport);
  const enforcement = installEnforcement(engine, { manifest, intentId, fieldLabels });
  const peerPolicy = installPeerPolicy(engine, { manifest });
  const failClosed = installFailClosed(engine, { manifest, intentId, fieldLabels });
  const delegation = installDelegation(engine, {
    links: async () => links,
    intentId,
  });
  const llmGuard = installLlmGuard(engine, { manifest, intentId });
  const keyLifecycle = await installKeyLifecycle(engine, {
    origin: engine.originUrl,
    action: "transport-peer",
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
