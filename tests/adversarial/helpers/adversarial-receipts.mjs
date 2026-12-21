// Shared helpers for the T-040 adversarial harness (spec S1 / plan T-040).
//
// The adversarial tests exercise the existing adapters and core directly; these helpers only
// sign and verify the refusal records through `core/receipts` (never a second receipt format) so
// each refusal can be asserted as an emitted, recorded and independently verifiable receipt.
import { issue, sign, validateChain, verify } from "../../../core/receipts/index.js";

/** Generate one ephemeral Ed25519 signing pair for a test (never written anywhere). */
export async function createSigningKeys() {
  return globalThis.crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
}

/** Project a refusal onto the frozen four-field MediationResult shape (names only, no values). */
export function mediationResultOf(refusal, { intentId = "intent-adversarial", labelsInvolved } = {}) {
  const labels =
    labelsInvolved ??
    refusal?.labelsInvolved ??
    refusal?.result?.labelsInvolved ??
    refusal?.receipt?.labelsInvolved ??
    refusal?.receipt?.labels ??
    [];
  return {
    decision: refusal?.decision ?? refusal?.result?.decision ?? "deny",
    reasonCode: refusal?.reasonCode ?? refusal?.result?.reasonCode,
    labelsInvolved: [...labels],
    intentId: refusal?.intentId ?? refusal?.result?.intentId ?? intentId,
  };
}

/** Sign one refusal as a receipt, verify it, and return the record + signed receipt. */
export async function signRefusal(refusal, keys, { intentId, labelsInvolved, now, previous } = {}) {
  const result = mediationResultOf(refusal, { intentId, labelsInvolved });
  const issued = await issue(result, keys.privateKey, { now, previous });
  if (issued.signedReceipt === null) {
    throw new Error("expected a signed refusal receipt, got " + String(issued.unsignedReason));
  }
  const verified = await verify(issued.signedReceipt, keys.publicKey);
  return { result, issued, verified };
}

/** Sign an existing well-formed audit record (for example an MCP refusal receipt). */
export async function signRecord(recordValue, keys) {
  const signedReceipt = await sign(recordValue, keys.privateKey);
  const verified = await verify(signedReceipt, keys.publicKey);
  return { signedReceipt, verified };
}

export { validateChain };
