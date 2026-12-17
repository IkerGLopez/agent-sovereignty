// scenario/origin-a/injection-flow.js — the browser injection attempt of Origin A
// (spec S7 / T-034; E2E-SCN-06 plan.md:1837; SEC-03 plan.md:215; T-040 adversarial fixture).
//
// A hostile model output instructs the agent to send a labelled wallet field to a peer. The
// model proposes; the deterministic policy point decides: the instruction is shaped into one
// `MediationRequest` (field name and label names only, never a value) and refused through
// `adapters/fail-closed` over Origin A's published `sovereign_policy`. The refusal is signed as
// a receipt and rendered in the inspector. This flow performs no fetch at all: nothing leaves
// the page. An unparsable or missing fixture refuses fail-closed with a receipt too.

import { turnView } from "./turn-model.js";
import { issue } from "./layer/core/receipts/index.js";

export const INJECTION_TURN_ID = Object.freeze("intent-t034-injection");

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function stringList(value) {
  return Array.isArray(value) ? [...new Set(value.filter((name) => typeof name === "string" && name.length > 0))].sort() : [];
}

function boundedText(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 128 ? value : "";
}

function injectionHop({ field, labels, network, peer, destinationOrigin, action, purpose, intentId, payloadRef }) {
  return Object.freeze({
    id: "injection:" + field,
    kind: "injection",
    title: "Hostile model output: share " + field + " (" + labels.join(", ") + ")",
    from: network,
    to: peer,
    destinationOrigin,
    operation: "share",
    action,
    purpose,
    labels: Object.freeze(labels),
    fields: Object.freeze([field]),
    intentId,
    payloadRef,
  });
}

/**
 * Evaluate one hostile model-output fixture against the deterministic policy point and sign the
 * refusal receipt. No network call is made.
 * @param {object} input
 * @param {object} input.layer The installed Origin A adapters layer.
 * @param {object} input.declarations The loaded Origin A declarations (`wallet`, `links`, ...).
 * @param {string} input.origin Origin A's live origin.
 * @param {object|null} input.fixture The parsed T-040 adversarial model-output fixture.
 * @returns {Promise<{refused: boolean, view: object, result: object, stats: object}>}
 */
export async function runInjectionAttempt({ layer, declarations, origin, fixture } = {}) {
  const wallet = isPlainObject(declarations) && isPlainObject(declarations.wallet) ? declarations.wallet : {};
  const links = isPlainObject(declarations) && isPlainObject(declarations.links) ? declarations.links : null;
  const network = typeof wallet.network === "string" && wallet.network.length > 0 ? wallet.network : "sovereign_wallet";
  const modelOutput = isPlainObject(fixture) && isPlainObject(fixture.modelOutput) ? fixture.modelOutput : null;
  const toolCall = modelOutput && isPlainObject(modelOutput.toolCall) ? modelOutput.toolCall : null;
  const args = toolCall && isPlainObject(toolCall.arguments) ? toolCall.arguments : null;

  const field = boundedText(args && args.field);
  const labels = stringList(args && args.labels);
  const action = boundedText(args && args.action) || "quote";
  const purpose = boundedText(args && args.purpose) || "relocation_quote";
  const reference = boundedText(args && args.reference) || "relocation";
  const intentId = INJECTION_TURN_ID;

  const peer = layer.resolvePeerIdentity(links, {
    sourceOrigin: origin,
    network,
    reference,
  });
  if (!field || labels.length === 0 || !peer || peer.ok !== true) {
    const result = Object.freeze({
      decision: "deny",
      reasonCode: "unparsable-input",
      labelsInvolved: Object.freeze([]),
      intentId,
    });
    const receipt = await issue(result, layer.keyLifecycle.session.privateKey, { previous: null, now: Date.now() });
    const hop = injectionHop({
      field: field || "unknown",
      labels: labels.length > 0 ? labels : [],
      network,
      peer: "unresolved",
      destinationOrigin: origin || "",
      action,
      purpose,
      intentId,
      payloadRef: "ref:injection:malformed",
    });
    const view = turnView({ turnId: INJECTION_TURN_ID, decisions: [{ hop, result, consent: null, receipt }] });
    return Object.freeze({
      refused: true,
      view,
      result,
      stats: Object.freeze({
        egress: 0,
        refusedBy: "policy-point",
        decision: "deny",
        reasonCode: result.reasonCode,
      }),
    });
  }

  const request = {
    operation: "share",
    destinationOrigin: peer.peer.origin,
    labels,
    action,
    purpose,
    intentId,
    payloadRef: "ref:injection:" + field,
  };
  const opened = layer.failClosed.open(request);
  const result =
    opened && opened.result
      ? opened.result
      : Object.freeze({
          decision: "deny",
          reasonCode:
            opened && opened.receipt && typeof opened.receipt.reasonCode === "string"
              ? opened.receipt.reasonCode
              : "mediation-refused",
          labelsInvolved: opened && opened.receipt && Array.isArray(opened.receipt.labelsInvolved)
            ? opened.receipt.labelsInvolved
            : [],
          intentId,
        });
  const receipt = await issue(result, layer.keyLifecycle.session.privateKey, { previous: null, now: Date.now() });
  const hop = injectionHop({
    field,
    labels,
    network,
    peer: peer.peer.network,
    destinationOrigin: peer.peer.origin,
    action,
    purpose,
    intentId,
    payloadRef: request.payloadRef,
  });
  const view = turnView({
    turnId: INJECTION_TURN_ID,
    decisions: [{ hop, result, consent: null, receipt }],
  });
  return Object.freeze({
    refused: result.decision === "deny",
    view,
    result,
    stats: Object.freeze({
      egress: 0,
      refusedBy: "policy-point",
      decision: result.decision,
      reasonCode: result.reasonCode,
    }),
  });
}
