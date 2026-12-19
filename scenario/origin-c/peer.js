// scenario/origin-c/peer.js — Origin C as a transport peer and cross-origin consent participant
// (spec S4 / T-033). It validates the attenuated authorization it receives independently through
// the hosted `adapters/delegation` copy (the fixed A→B→C path carries one attenuation hop), reads
// its own published policy through `adapters/policy-source`, and mediates the onward flow with
// `core/policy.mediate()`: a public field may be routed onward, an internal or pii field is denied
// by Origin C's own declaration (the denied onward flow, S-b / T-034).
//
// No policy logic lives in this module and no value from the fixture enters a decision record:
// every result is the adapter's or the core's frozen result, carrying origin, action, purpose,
// labels and reason codes only.

import { loadPolicyFromManifest } from "./layer/adapters/policy-source/index.js";
import { verifyAuthorization } from "./layer/adapters/delegation/index.js";
import { mediate } from "./layer/core/policy/index.js";

const MAX_TEXT = 200;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function freezeLabels(labels) {
  const names = new Set();
  if (Array.isArray(labels)) {
    for (const name of labels) {
      if (typeof name === "string" && name.length > 0 && name.length <= MAX_TEXT) names.add(name);
    }
  }
  return Object.freeze([...names].sort());
}

/**
 * Create one Origin C transport peer participant over the hosted layer.
 * @param {object} input
 * @param {object} input.manifest Origin C's published manifest (`sovereign_policy`).
 * @param {object} input.transport Parsed `origin-c-transport.json` declaration.
 * @param {object} input.policyDeclarations Parsed `policy-declarations.json`.
 * @param {string} input.origin Origin C's live origin.
 * @param {string} [input.network] Network folder (defaults to the manifest's first network).
 * @param {string} input.rootKey Pinned Ed25519 root public key (`ed25519/<hex>`).
 * @param {string|number} input.now Explicit instant for authorization verification.
 * @param {object} [input.revocationList] Revocation list document (status fails closed if stale/missing).
 * @param {string} [input.intentId] Attributable intent base (INV-5).
 */
export function createTransportPeer(input) {
  const settings = isPlainObject(input) ? input : {};
  const manifest = isPlainObject(settings.manifest) ? settings.manifest : {};
  const policySource = loadPolicyFromManifest(manifest);
  const policy = policySource.ok ? policySource.policy : null;
  const networkName =
    typeof settings.network === "string" && settings.network.length > 0
      ? settings.network
      : typeof manifest.networks?.[0]?.name === "string"
        ? manifest.networks[0].name
        : "transport_company";
  const origin = typeof settings.origin === "string" ? settings.origin.replace(/\/+$/, "") : "";
  const recipient = origin + "/" + networkName;
  const intentBase = typeof settings.intentId === "string" ? settings.intentId : "intent-t033-peer";
  const declarations = isPlainObject(settings.policyDeclarations) ? settings.policyDeclarations : {};
  const onward = declarations?.origins?.transport_company?.onward;
  const onwardAction = typeof onward?.action === "string" ? onward.action : "route";
  const onwardPurpose = typeof onward?.purpose === "string" ? onward.purpose : "transport_route";

  return Object.freeze({
    network: networkName,
    recipient,
    policySource,
    /**
     * Verify one attenuated authorization presented to Origin C for an action and purpose.
     * The verification context (root key, recipient, clock, revocation list) comes from this
     * participant's own configuration, never from the request.
     */
    verifyIncoming(authorization, overrides = {}) {
      const given = isPlainObject(overrides) ? overrides : {};
      return verifyAuthorization(authorization, {
        rootKey: given.rootKey === undefined ? settings.rootKey : given.rootKey,
        recipient,
        action: given.action,
        purpose: given.purpose,
        now: given.now === undefined ? settings.now : given.now,
        revocationList:
          given.revocationList === undefined ? settings.revocationList : given.revocationList,
      });
    },
    /**
     * Mediate one onward disclosure request against Origin C's published policy. The request
     * shape comes from the declared `transport_company.onward` entry (action `route`, purpose
     * `transport_route`); the destination defaults to Origin C's own origin for a leaf probe.
     */
    evaluateOnward(params = {}) {
      const { fieldId, labels, destinationOrigin } = isPlainObject(params) ? params : {};
      const request = {
        operation: "share",
        destinationOrigin:
          typeof destinationOrigin === "string" && destinationOrigin.length > 0
            ? destinationOrigin
            : origin,
        labels: freezeLabels(labels),
        action: onwardAction,
        purpose: onwardPurpose,
        intentId: intentBase + ":onward",
        payloadRef: "ref:onward:" + (typeof fieldId === "string" ? fieldId : "field"),
      };
      return mediate(policy, request);
    },
  });
}
