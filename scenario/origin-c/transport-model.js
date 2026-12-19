// scenario/origin-c/transport-model.js — the transport view model of Origin C (spec S4 / T-033).
//
// Pure, environment-agnostic projection of the synthetic transport fixture into display rows.
// Every field is listed with its declared label names; a field declared exactly `["public"]`
// keeps its value, every other field is masked. A protected value never enters the view model
// (constitution.md §2.VI, SEC-OBS-02). No policy decision is taken here: the rules come from the
// fixture declaration, and an unlabelled/unknown field is masked by default.

export const PUBLIC_LABEL = Object.freeze("public");
export const PROTECTED_MASK = Object.freeze("protected — not rendered");

export function isProtectedLabels(labels) {
  return !(Array.isArray(labels) && labels.length === 1 && labels[0] === PUBLIC_LABEL);
}

/**
 * Project one transport document into display rows.
 * @param {unknown} document Parsed `origin-c-transport.json`.
 * @returns {readonly {id: string, labels: readonly string[], masked: boolean, value: unknown}[]}
 */
export function transportRows(document) {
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
