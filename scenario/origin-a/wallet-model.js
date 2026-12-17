// scenario/origin-a/wallet-model.js — the wallet view model of Origin A (spec S2 / T-031).
//
// Pure, environment-agnostic projection of the synthetic wallet fixture into display rows. It
// names every field and its declared label names, and it keeps the declared value ONLY for a
// `public`-labelled field: a protected value (any non-public label) never enters the view model,
// so it cannot reach a rendered view, a trace or an error string (constitution.md §2.VI,
// SEC-OBS-02). No policy decision is taken here: the labels come from the fixture declaration,
// and the only rule applied is the masking of everything that is not declared `public`.
//
// Limits: the masking is a representation rule of the page, not a disclosure decision. A field is
// kept masked unless its declared labels are exactly `["public"]`, so an unlabelled or
// unknown-labelled field is masked by default (deny by default in the presentation).

/** The single label name whose declared value may be rendered on the page. */
export const PUBLIC_LABEL = Object.freeze("public");

/** The marker shown in place of a protected value. */
export const PROTECTED_MASK = Object.freeze("protected — not rendered");

/**
 * True when the declared label names of a field make its value protected on the page.
 * @param {unknown} labels
 * @returns {boolean}
 */
export function isProtectedLabels(labels) {
  return !(Array.isArray(labels) && labels.length === 1 && labels[0] === PUBLIC_LABEL);
}

/**
 * Project one wallet document into display rows: one row per declared field, in declared order.
 * Total: a malformed document yields an empty list.
 * @param {unknown} document Parsed `origin-a-wallet.json`.
 * @returns {readonly {id: string, labels: readonly string[], masked: boolean, value: unknown}[]}
 */
export function walletRows(document) {
  const fields = document !== null && typeof document === "object" && Array.isArray(document.fields)
    ? document.fields
    : [];
  const rows = [];
  for (const field of fields) {
    if (field === null || typeof field !== "object") continue;
    const id = typeof field.id === "string" ? field.id : "";
    const labels = Array.isArray(field.label) ? field.label.filter((name) => typeof name === "string") : [];
    if (id.length === 0) continue;
    const masked = isProtectedLabels(labels);
    rows.push(
      Object.freeze({
        id,
        labels: Object.freeze([...labels]),
        masked,
        value: masked ? null : field.value,
      }),
    );
  }
  return Object.freeze(rows);
}
