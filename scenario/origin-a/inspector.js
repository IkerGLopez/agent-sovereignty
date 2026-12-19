// scenario/origin-a/inspector.js — the single-turn timeline inspector with a decision list
// (spec S2 / T-031; S-c plan.md:1743, S-q plan.md:1757).
//
// Renders the inspector view model (turn-model.js) into the page: one ordered-list entry per hop
// of the one turn and one decision-list entry per decision, each showing the label names, the
// decision, its reason code, the consent answer when one was asked, and the receipt. A receipt
// is the signed canonical record plus its signature; it carries label names and reason codes only
// (INV-13), never a protected value (constitution.md §2.VI). Field values are never passed to
// this module at all: the view model holds label and field names only.
//
// S-c / S-q: a single-turn timeline plus a decision list. No graph layout, no canvas or svg, no
// animation or transition, no export. Text nodes only: no HTML string is built from data.

function span(documentRef, className, text) {
  const node = documentRef.createElement("span");
  node.className = className;
  node.textContent = text;
  return node;
}

function receiptText(receipt) {
  if (!receipt) return "receipt unavailable";
  const sequence = receipt.sequence === null ? "?" : String(receipt.sequence);
  if (typeof receipt.signature === "string" && receipt.signature.length > 0) {
    return "receipt #" + sequence + " · signature " + receipt.signature.slice(0, 12) + "…";
  }
  return "receipt #" + sequence + " · unsigned (" + (receipt.unsignedReason || "unavailable") + ")";
}

function applyReceiptData(node, receipt) {
  node.dataset.receiptSequence = receipt && receipt.sequence !== null ? String(receipt.sequence) : "";
  node.dataset.receiptSignature = receipt && typeof receipt.signature === "string" ? receipt.signature : "";
  node.dataset.receiptCanonical = receipt && typeof receipt.canonical === "string" ? receipt.canonical : "";
}

/**
 * Record the inspector's turn/session state on the inspector panel. The session public key is
 * public key material only; the private key is a non-extractable CryptoKey and never rendered.
 * @param {Element} root The `#inspector` section.
 * @param {{turnId?: string, sessionPublicKey?: object, extractable?: boolean, state?: string}} state
 */
export function setInspectorState(root, state = {}) {
  if (!root) return;
  if (state.turnId !== undefined) root.dataset.turnId = state.turnId;
  if (state.sessionPublicKey !== undefined) root.dataset.sessionKey = JSON.stringify(state.sessionPublicKey);
  if (state.extractable !== undefined) root.dataset.sessionExtractable = String(state.extractable);
  if (state.state !== undefined) root.dataset.turnState = state.state;
}

/**
 * Render the timeline: one `li` per hop of the one turn, in turn order.
 * @param {Element} list The `#turn-timeline` ordered list.
 * @param {{hops: readonly object[]}} view The inspector view model.
 */
export function renderTimeline(list, view) {
  if (!list || typeof list.replaceChildren !== "function") return;
  const documentRef = list.ownerDocument;
  const items = [];
  for (const hop of Array.isArray(view && view.hops) ? view.hops : []) {
    const item = documentRef.createElement("li");
    item.dataset.hopId = hop.id;
    item.dataset.kind = hop.kind;
    item.dataset.decision = hop.decision;
    item.dataset.reasonCode = hop.reasonCode;
    item.dataset.consent = hop.consent === null ? "" : hop.consent;
    applyReceiptData(item, hop.receipt);
    item.append(span(documentRef, "hop-title", hop.title));
    item.append(span(documentRef, "hop-route", hop.from + " → " + hop.to));
    item.append(span(documentRef, "hop-destination", "destination: " + hop.destinationOrigin));
    item.append(span(documentRef, "hop-labels", "labels: " + hop.labels.join(", ")));
    item.append(span(documentRef, "hop-fields", "fields: " + hop.fields.join(", ")));
    item.append(span(documentRef, "hop-decision", "decision: " + hop.decision + " (" + hop.reasonCode + ")"));
    if (hop.consent !== null) item.append(span(documentRef, "hop-consent", "consent: " + hop.consent));
    item.append(span(documentRef, "hop-receipt", receiptText(hop.receipt)));
    items.push(item);
  }
  list.replaceChildren(...items);
}

/**
 * Render the decision list: one `li` per decision of the turn, in decision order.
 * @param {Element} list The `#decision-list` list element.
 * @param {{decisions: readonly object[]}} view The inspector view model.
 */
export function renderDecisionList(list, view) {
  if (!list || typeof list.replaceChildren !== "function") return;
  const documentRef = list.ownerDocument;
  const items = [];
  for (const row of Array.isArray(view && view.decisions) ? view.decisions : []) {
    const item = documentRef.createElement("li");
    item.dataset.hopId = row.hopId;
    item.dataset.decision = row.decision;
    item.dataset.reasonCode = row.reasonCode;
    item.dataset.intentId = row.intentId;
    item.dataset.consent = row.consent === null ? "" : row.consent;
    applyReceiptData(item, row.receipt);
    item.append(span(documentRef, "decision-index", String(row.index + 1) + "."));
    item.append(span(documentRef, "decision-subject", row.fields.join(", ")));
    item.append(span(documentRef, "decision-labels", "labels: " + row.labels.join(", ")));
    item.append(span(documentRef, "decision-value", "decision: " + row.decision + " (" + row.reasonCode + ")"));
    item.append(span(documentRef, "decision-consent", "consent: " + (row.consent === null ? "not required" : row.consent)));
    item.append(span(documentRef, "decision-receipt", receiptText(row.receipt)));
    items.push(item);
  }
  list.replaceChildren(...items);
}

/**
 * Render the log of consent prompts asked during the turn: destination, field names and label
 * names only — never a field value.
 * @param {Element} list The `#consent-log` list element.
 * @param {readonly object[]} records `{destination, fields, labels, answer}` records.
 */
export function renderConsentLog(list, records) {
  if (!list || typeof list.replaceChildren !== "function") return;
  const documentRef = list.ownerDocument;
  const items = [];
  for (const record of Array.isArray(records) ? records : []) {
    const item = documentRef.createElement("li");
    item.dataset.consentDestination = record.destination;
    item.dataset.consentAnswer = record.answer;
    item.append(
      span(
        documentRef,
        "consent-record",
        "destination " +
          record.destination +
          " · fields: " +
          record.fields +
          " · labels: " +
          record.labels +
          " · answer: " +
          record.answer,
      ),
    );
    items.push(item);
  }
  list.replaceChildren(...items);
}

/**
 * Render the consent card for the prompt currently being asked (destination and field/label
 * names only). Interactive cards carry two buttons the page wires to the consent answer.
 * @param {Element} card The `#consent-card` element.
 * @param {{destination: string, fields: string, labels: string, answer: string}} record
 * @param {{interactive: boolean}} [options]
 */
export function renderConsentCard(card, record, options = {}) {
  if (!card || typeof card.replaceChildren !== "function") return;
  const documentRef = card.ownerDocument;
  card.hidden = false;
  card.dataset.consentDestination = record.destination;
  card.dataset.consentAnswer = options.interactive ? "" : record.answer;
  const nodes = [
    span(
      documentRef,
      "consent-prompt",
      "Consent for destination " +
        record.destination +
        " · fields: " +
        record.fields +
        " · labels: " +
        record.labels,
    ),
  ];
  if (options.interactive) {
    for (const [answer, label] of [
      ["allow", "Allow this hop"],
      ["decline", "Decline this hop"],
    ]) {
      const button = documentRef.createElement("button");
      button.type = "button";
      button.dataset.consentAnswer = answer;
      button.textContent = label;
      nodes.push(button);
    }
  } else {
    nodes.push(
      span(
        documentRef,
        "consent-answer",
        "answer: " + record.answer + (options.remembered ? " (standing consent)" : ""),
      ),
    );
  }
  card.replaceChildren(...nodes);
}
