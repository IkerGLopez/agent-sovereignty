// scenario/origin-a/mediate-turn.js — the one shared loop that mediates the single-turn plan of
// Origin A (spec S2 / T-031, reused unchanged by the T-034 chain flow so every decision is taken
// the same way).
//
// For every hop of the plan it opens the destination through `adapters/fail-closed` (i.e.
// `adapters/enforcement` over the published `sovereign_policy`), asks consent through the runtime
// `requestConsent()` (guarded by `adapters/consent`) when the decision is `require_consent`, and
// signs one chained receipt per decision with the ephemeral non-extractable session key
// (`core/receipts.issue`). The decision is never blocked or altered by the receipt step (RCP-01).

import { issue } from "./layer/core/receipts/index.js";

/** Refusal result used when the mediation adapter returns no MediationResult. */
export function refusalResultOf(opened, hop) {
  const receipt = opened && opened.receipt ? opened.receipt : null;
  return {
    decision: "deny",
    reasonCode: receipt && typeof receipt.reasonCode === "string" ? receipt.reasonCode : "mediation-refused",
    labelsInvolved: receipt && Array.isArray(receipt.labelsInvolved) ? receipt.labelsInvolved : [],
    intentId: receipt && typeof receipt.intentId === "string" ? receipt.intentId : hop.intentId,
  };
}

/**
 * Mediate every hop of one Origin A plan, ask consent and sign one chained receipt per decision.
 * @param {object} input
 * @param {object} input.engine The booted runtime engine (for `requestConsent`).
 * @param {object} input.layer The installed Origin A adapters layer.
 * @param {readonly object[]} input.plan The single-turn plan from `turn-model.js`.
 * @param {object} input.session The session key from `adapters/key-lifecycle`.
 * @param {(hop: object) => void} [input.onHop] Called before each hop opens (the page's consent
 *   card reads the current hop from its own closure).
 * @returns {Promise<{decisions: object[], previous: object|null}>}
 */
export async function mediateTurnPlan({ engine, layer, plan, session, onHop } = {}) {
  const decisions = [];
  let previous = null;
  for (const hop of Array.isArray(plan) ? plan : []) {
    if (typeof onHop === "function") onHop(hop);
    const opened = layer.failClosed.open({
      operation: hop.operation,
      destinationOrigin: hop.destinationOrigin,
      action: hop.action,
      purpose: hop.purpose,
      labels: hop.labels,
      intentId: hop.intentId,
      payloadRef: hop.payloadRef,
    });
    const result = opened && opened.result ? opened.result : refusalResultOf(opened, hop);
    let consent = null;
    if (result.decision === "require_consent") {
      consent = await engine.requestConsent({
        kind: "network",
        peerOrigin: new URL(hop.destinationOrigin).host,
        peerLabel: hop.to,
        requestText: hop.title,
      });
    }
    const receipt = await issue(result, session.privateKey, { previous, now: Date.now() });
    if (receipt.signedReceipt) previous = receipt.signedReceipt;
    decisions.push({ hop, result, consent, receipt });
  }
  return { decisions, previous };
}
