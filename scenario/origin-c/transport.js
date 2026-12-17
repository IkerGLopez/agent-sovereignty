// scenario/origin-c/transport.js — renders Origin C's transport peer view (spec S4 / T-033).
// Text nodes only; every field lists its declared label names, protected values stay masked.
// The onward decision list renders Origin C's own mediated decisions (no values).

import { PROTECTED_MASK } from "./transport-model.js";

function span(documentRef, className, text) {
  const node = documentRef.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

export function renderTransport(list, rows) {
  if (!list || typeof list.replaceChildren !== "function") return;
  const documentRef = list.ownerDocument;
  const items = [];
  for (const row of rows) {
    const item = documentRef.createElement("li");
    item.dataset.field = row.id;
    item.dataset.labels = row.labels.join(" ");
    item.dataset.masked = String(row.masked);
    item.append(span(documentRef, "transport-field", row.id));
    item.append(span(documentRef, "transport-labels", "labels: " + row.labels.join(", ")));
    item.append(
      row.masked
        ? span(documentRef, "transport-value transport-masked", PROTECTED_MASK)
        : span(documentRef, "transport-value", String(row.value)),
    );
    items.push(item);
  }
  list.replaceChildren(...items);
}

export function renderOnwardDecisions(list, decisions) {
  if (!list || typeof list.replaceChildren !== "function") return;
  const documentRef = list.ownerDocument;
  const items = [];
  for (const row of Array.isArray(decisions) ? decisions : []) {
    const item = documentRef.createElement("li");
    item.dataset.field = row.field;
    item.dataset.decision = row.decision;
    item.dataset.reasonCode = row.reasonCode;
    item.append(span(documentRef, "onward-field", row.field));
    item.append(span(documentRef, "onward-labels", "labels: " + row.labels.join(", ")));
    item.append(
      span(documentRef, "onward-decision", "decision: " + row.decision + " (" + row.reasonCode + ")"),
    );
    items.push(item);
  }
  list.replaceChildren(...items);
}

export function renderPeerStatus(root, state) {
  if (!root) return;
  if (state.state !== undefined) root.dataset.state = state.state;
  if (state.text !== undefined) root.textContent = state.text;
}
