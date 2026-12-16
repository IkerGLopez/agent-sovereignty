// adapters/enforcement/refusal.js — the refusal thrown by every mediated surface of the
// mediation adapter (spec S2 / T-021). Shared by `index.js` (destination, request, field and
// redirect refusals) and `channels.js` (persistence refusals), so one class identity reaches
// every surface. The message holds no request data and no labelled value.
// Contracts: docs/contracts.md INV-4 (deny by default) and INV-13 (a receipt holds label names,
// field names and reason codes only, never a value).

/**
 * The refusal thrown by a mediated surface. Carries the reason code and the sanitised receipt;
 * the message holds no request data and no labelled value.
 */
export class MediationRefusal extends Error {
  /**
   * @param {{ reasonCode: string, destinationOrigin: string }} receipt
   * @param {string} [action] The surface that refused: `resolve-remote`, `resolve-mcp`,
   *   `request`, `redirect` or `persistence`.
   */
  constructor(receipt, action = "request") {
    const target = receipt.destinationOrigin || "unknown destination";
    super(`mediation refused: ${receipt.reasonCode} (${action} to ${target})`);
    this.name = "MediationRefusal";
    this.code = "MEDIATION_REFUSED";
    this.reasonCode = receipt.reasonCode;
    this.receipt = receipt;
  }
}
