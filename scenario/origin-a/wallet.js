// scenario/origin-a/wallet.js — the wallet panel of Origin A (spec S2 / T-031).
//
// Renders the wallet view rows (wallet-model.js) into the `#wallet-fields` list. Every field is
// listed with its field name and its declared label names; a protected value is replaced by the
// mask marker and is never written into the DOM (SEC-OBS-02, constitution.md §2.VI). Text nodes
// only: no HTML string is ever built from data.

import { PROTECTED_MASK } from "./wallet-model.js";

function span(documentRef, className, text) {
  const node = documentRef.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

/**
 * Render the wallet rows into one list element.
 * @param {Element} list The `#wallet-fields` list element.
 * @param {readonly object[]} rows Rows from `wallet-model.js` `walletRows`.
 */
export function renderWallet(list, rows) {
  if (!list || typeof list.replaceChildren !== "function") return;
  const documentRef = list.ownerDocument;
  const items = [];
  for (const row of rows) {
    const item = documentRef.createElement("li");
    item.dataset.field = row.id;
    item.dataset.labels = row.labels.join(" ");
    item.dataset.masked = String(row.masked);
    item.append(span(documentRef, "wallet-field", row.id));
    item.append(span(documentRef, "wallet-labels", "labels: " + row.labels.join(", ")));
    item.append(
      row.masked
        ? span(documentRef, "wallet-value wallet-masked", PROTECTED_MASK)
        : span(documentRef, "wallet-value", String(row.value)),
    );
    items.push(item);
  }
  list.replaceChildren(...items);
}
