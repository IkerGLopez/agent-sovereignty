// scenario/origin-a/turn-model.js — the single-turn plan and inspector view model (spec S2 / T-031).
//
// Pure, environment-agnostic model of the one turn Origin A shows in its inspector. It takes NO
// policy decision: `buildTurnPlan` only shapes one mediation REQUEST per hop of the turn from the
// synthetic declarations (label names, field names, the declared action/purpose and the resolved
// peer origin), and `turnView` only projects the MediationResults the adapters returned into the
// timeline and the decision list. Every hop carries label NAMES, field NAMES, the decision, the
// reason code and its receipt — never a field value (constitution.md §2.VI, INV-13).
//
// S-c / S-q (plan.md:1743, plan.md:1757): the view is a single-turn timeline plus a decision
// list. There is no graph, no multi-hop overlay, no animation and no export in this model.
//
// The hops of one turn (the relocation quote of E2E-SCN-01 as Origin A mediates it):
//   1. the wallet read for the local answer, one request per declared label group of the wallet;
//   2. the share with the relocation peer, one request per declared label group of the fields the
//      peer requests.
// A group is the set of fields that share the same declared label names, so one hop is one
// MediationRequest and one decision; the decision list still names every field of the group.

/** The one attributable intent of the turn (INV-5); every hop intent derives from it. */
export const TURN_ID = Object.freeze("intent-t031-quote");

function own(object, key) {
  return object !== null && typeof object === "object" && Object.hasOwn(object, key);
}

function labelKey(labels) {
  return labels.join("+");
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Group an ordered field-id list by its declared label names; a field with no label is skipped. */
function groupByLabels(fieldIds, labelById) {
  const groups = new Map();
  for (const id of fieldIds) {
    if (!labelById.has(id)) continue;
    const labels = labelById.get(id);
    if (labels.length === 0) continue;
    const key = labelKey(labels);
    if (!groups.has(key)) groups.set(key, { labels, fields: [] });
    groups.get(key).fields.push(id);
  }
  return [...groups.values()];
}

/** Order label groups by the declared label vocabulary order, then by label name. */
function orderGroups(groups, labelOrder) {
  const order = Array.isArray(labelOrder) ? labelOrder : [];
  const rank = (labels) => {
    const index = order.indexOf(labels[0]);
    return index < 0 ? order.length : index;
  };
  return [...groups].sort((left, right) => {
    const delta = rank(left.labels) - rank(right.labels);
    if (delta !== 0) return delta;
    return left.labels.join("+").localeCompare(right.labels.join("+"));
  });
}

function makeHop({ kind, group, from, to, destinationOrigin, action, purpose }) {
  const id = kind + ":" + labelKey(group.labels);
  const labels = Object.freeze([...group.labels]);
  const title =
    (kind === "read" ? "Wallet read" : "Share with " + to) + " (" + labels.join(", ") + ")";
  return Object.freeze({
    id,
    kind,
    title,
    from,
    to,
    destinationOrigin,
    operation: kind,
    action,
    purpose,
    labels,
    fields: Object.freeze([...group.fields]),
    intentId: TURN_ID + ":" + id,
    payloadRef: "ref:" + id,
  });
}

/**
 * Build the mediation request plan of the one turn. Deterministic and total over the declared
 * fixtures; a declaration mismatch (an unknown network, a missing action/purpose, a peer origin
 * that is not the declared share destination) throws, and the caller refuses the turn.
 *
 * @param {object} input
 * @param {object} input.wallet Parsed `origin-a-wallet.json`.
 * @param {object} input.relocation Parsed `origin-b-relocation.json`.
 * @param {object} input.policyDeclarations Parsed `policy-declarations.json`.
 * @param {string} input.origin The live origin of this page (where a read is destined).
 * @param {string} input.peerOrigin The resolved peer origin of the relocation network.
 * @param {readonly string[]} [input.labelOrder] The declared label vocabulary order.
 * @returns {readonly object[]} One frozen mediation request shape per hop, in turn order.
 */
export function buildTurnPlan(input) {
  const { wallet, relocation, policyDeclarations, origin, peerOrigin, labelOrder } = input || {};
  if (!isPlainObject(wallet) || !isPlainObject(relocation) || !isPlainObject(policyDeclarations)) {
    throw new TypeError("buildTurnPlan: the wallet, relocation and policy declarations are required");
  }
  if (typeof wallet.network !== "string" || wallet.network.length === 0) {
    throw new TypeError("buildTurnPlan: the wallet declaration names no network");
  }
  if (typeof relocation.network !== "string" || relocation.network.length === 0) {
    throw new TypeError("buildTurnPlan: the relocation declaration names no network");
  }
  if (typeof origin !== "string" || origin.length === 0 || typeof peerOrigin !== "string" || peerOrigin.length === 0) {
    throw new TypeError("buildTurnPlan: the origin and the resolved peer origin are required");
  }
  const origins = policyDeclarations.origins;
  if (!own(origins, wallet.network)) throw new TypeError("buildTurnPlan: no declared policy for the wallet network");
  const declaration = origins[wallet.network];
  const reads = declaration.reads;
  const shares = declaration.shares;
  if (!isPlainObject(reads) || !isPlainObject(shares)) {
    throw new TypeError("buildTurnPlan: the wallet declaration has no read and share request shape");
  }
  for (const [name, value] of [
    ["reads.action", reads.action],
    ["reads.purpose", reads.purpose],
    ["shares.action", shares.action],
    ["shares.purpose", shares.purpose],
  ]) {
    if (typeof value !== "string" || value.length === 0) {
      throw new TypeError("buildTurnPlan: the declared " + name + " is required");
    }
  }
  if (!isPlainObject(shares.destinations) || shares.destinations[relocation.network] !== peerOrigin) {
    throw new TypeError("buildTurnPlan: the resolved peer origin is not the declared share destination");
  }
  const fields = Array.isArray(wallet.fields) ? wallet.fields : [];
  const labelById = new Map();
  for (const field of fields) {
    if (!isPlainObject(field) || typeof field.id !== "string") continue;
    const labels = Array.isArray(field.label) ? [...new Set(field.label.filter((name) => typeof name === "string"))].sort() : [];
    labelById.set(field.id, labels);
  }
  const requests = Array.isArray(relocation.requests) ? relocation.requests : [];
  const requestedFields = [];
  for (const entry of requests) {
    if (!isPlainObject(entry) || typeof entry.field !== "string") continue;
    if (!requestedFields.includes(entry.field)) requestedFields.push(entry.field);
  }

  const hops = [];
  for (const group of orderGroups(groupByLabels([...labelById.keys()], labelById), labelOrder)) {
    hops.push(
      makeHop({
        kind: "read",
        group,
        from: wallet.network,
        to: wallet.network,
        destinationOrigin: origin,
        action: reads.action,
        purpose: reads.purpose,
      }),
    );
  }
  for (const group of orderGroups(groupByLabels(requestedFields, labelById), labelOrder)) {
    hops.push(
      makeHop({
        kind: "share",
        group,
        from: wallet.network,
        to: relocation.network,
        destinationOrigin: peerOrigin,
        action: shares.action,
        purpose: shares.purpose,
      }),
    );
  }
  return Object.freeze(hops);
}

function viewReceipt(receipt) {
  if (!isPlainObject(receipt)) return null;
  const record = isPlainObject(receipt.record) ? receipt.record : null;
  const signed = isPlainObject(receipt.signedReceipt) ? receipt.signedReceipt : null;
  return Object.freeze({
    sequence: record && Number.isInteger(record.sequence) ? record.sequence : null,
    signature: signed && typeof signed.signature === "string" ? signed.signature : null,
    canonical: signed && typeof signed.canonical === "string" ? signed.canonical : null,
    unsignedReason: typeof receipt.unsignedReason === "string" ? receipt.unsignedReason : null,
  });
}

/**
 * Project the mediated decisions of the one turn into the inspector's view model: the single-turn
 * timeline (one entry per hop, in turn order) and the decision list (one row per decision), each
 * carrying label names, field names, the decision, the reason code, the consent answer (when one
 * was asked) and the receipt. Total over malformed entries: an unknown decision reads as `deny`.
 *
 * @param {{turnId?: string, decisions?: readonly object[]}} input
 * @returns {{turnId: string, complete: boolean, hops: readonly object[], decisions: readonly object[]}}
 */
export function turnView(input) {
  const source = isPlainObject(input) ? input : {};
  const turnId = typeof source.turnId === "string" ? source.turnId : TURN_ID;
  const entries = Array.isArray(source.decisions) ? source.decisions : [];
  const hops = [];
  const decisions = [];
  for (const [index, entry] of entries.entries()) {
    const hop = isPlainObject(entry) && isPlainObject(entry.hop) ? entry.hop : null;
    if (hop === null) continue;
    const result = isPlainObject(entry.result) ? entry.result : {};
    const decision = typeof result.decision === "string" ? result.decision : "deny";
    const reasonCode = typeof result.reasonCode === "string" ? result.reasonCode : "unparsable-input";
    const labelsInvolved = Object.freeze(
      Array.isArray(result.labelsInvolved) ? result.labelsInvolved.filter((name) => typeof name === "string") : [],
    );
    const consent = typeof entry.consent === "string" ? entry.consent : null;
    const receipt = viewReceipt(entry.receipt);
    const fields = Object.freeze(Array.isArray(hop.fields) ? [...hop.fields] : []);
    const labels = Object.freeze(Array.isArray(hop.labels) ? [...hop.labels] : []);
    const hopId = typeof hop.id === "string" ? hop.id : "";
    hops.push(
      Object.freeze({
        ...hop,
        labels,
        fields,
        decision,
        reasonCode,
        labelsInvolved,
        consent,
        receipt,
      }),
    );
    decisions.push(
      Object.freeze({
        index,
        hopId,
        fields,
        labels,
        decision,
        reasonCode,
        labelsInvolved,
        intentId: typeof result.intentId === "string" ? result.intentId : typeof hop.intentId === "string" ? hop.intentId : "",
        consent,
        receipt,
      }),
    );
  }
  return Object.freeze({
    turnId,
    complete: decisions.length === entries.length,
    hops: Object.freeze(hops),
    decisions: Object.freeze(decisions),
  });
}
