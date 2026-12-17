// scenario/origin-a/cross-origin-consent.js — the cross-origin consent boundary of Origin A
// (spec S4 / T-033; CON-07 plan.md:184; E2E-SCN-04 plan.md:1835; MED-04; INV-17).
//
// The boundary reuses the runtime's own remote-budget accounting (`consumeRemoteBudget` and
// `releaseRemoteBudget`, runner.js) and the consent adapter's `engine.requestConsent` path:
//   - the remote budget is charged before the consent card is shown (the PR #154 ordering);
//   - the consent card shows destination, field names and label names only, never a value;
//   - nothing is sent until the visitor allows the hop;
//   - a decline releases the budget and stops the turn at that hop, so no later hop runs.
//
// No policy decision lives here: the caller mediates each hop through the existing adapters
// before calling this controller, and every `send` is a callback the caller provides.

import { consumeRemoteBudget, releaseRemoteBudget } from "./runtime/runner.js";

/** A fresh remote-budget composition with the runtime's hardcoded per-turn limits. */
export function createBoundaryComposition(now = Date.now()) {
  return {
    remoteCalls: 0,
    peerCalls: new Map(),
    maxRemoteCalls: 4,
    maxCallsPerPeer: 1,
    agentCalls: 0,
    maxAgentCalls: 24,
    deadline: now + 90_000,
  };
}

/**
 * The cross-origin hops of one turn, consent-requiring hops first, then the other share hops.
 * The plan is pure: it carries destination, field names and label names only.
 * @param {readonly object[]} plan the single-turn plan of `turn-model.js`
 * @returns {readonly object[]}
 */
export function buildConsentBoundaryPlan(plan) {
  const shares = (Array.isArray(plan) ? plan : []).filter((hop) => hop && hop.kind === "share");
  const requiring = shares.filter((hop) => Array.isArray(hop.labels) && hop.labels.includes("internal"));
  const rest = shares.filter((hop) => !requiring.includes(hop));
  return Object.freeze([...requiring, ...rest]);
}

/** The runtime budget key of a hop: `origin::last-path-segment` of the peer URL. */
export function budgetKeyOfHop(hop) {
  const url = new URL(`${hop.destinationOrigin.replace(/\/$/, "")}/${hop.to}`);
  const agentName = url.pathname.split("/").filter(Boolean).pop() || "";
  return `${url.origin}::${agentName}`;
}

/**
 * Run the cross-origin consent boundary over the ordered hops.
 * @param {object} input
 * @param {readonly object[]} input.hops ordered boundary hops (destination, fields, labels)
 * @param {object} input.composition mutable composition from `createBoundaryComposition()`
 * @param {(info: object) => Promise<string>} input.requestConsent the guarded consent surface
 * @param {(hop: object) => Promise<boolean>|boolean} input.send executed only after consent
 * @param {(event: string, detail?: object) => void} [input.onEvent] sanitised event sink
 * @returns {Promise<object>} frozen summary `{state, records, sentCount, budgetReleased, ...}`
 */
export async function runConsentBoundary(input) {
  const { hops, composition, requestConsent, send, onEvent } = input || {};
  const ordered = Array.isArray(hops) ? hops : [];
  const emit = typeof onEvent === "function" ? onEvent : () => {};
  const records = [];
  let sentCount = 0;
  let budgetReleased = false;
  let stopped = false;
  let reasonCode = "boundary-complete";

  for (const hop of ordered) {
    const budgetKey = budgetKeyOfHop(hop);
    const budgetReason = consumeRemoteBudget(composition, budgetKey);
    if (budgetReason) {
      reasonCode = "composition-limit";
      stopped = true;
      emit("budget-skipped", { hopId: hop.id, reasonCode: budgetReason });
      break;
    }
    emit("consent-requested", { hopId: hop.id, destinationOrigin: hop.destinationOrigin });
    let answer = "decline";
    try {
      answer = await requestConsent({
        kind: "network",
        phase: "call",
        peerLabel: hop.to,
        peerOrigin: new URL(hop.destinationOrigin).host,
        requestText: hop.title,
      });
    } catch {
      answer = "decline";
    }
    const allowed = answer === "allow" || answer === "always";
    const record = {
      hopId: hop.id,
      destination: hop.destinationOrigin,
      peerOrigin: new URL(hop.destinationOrigin).host,
      fields: Array.isArray(hop.fields) ? hop.fields.join(", ") : "",
      labels: Array.isArray(hop.labels) ? hop.labels.join(", ") : "",
      answer: allowed ? "allow" : "decline",
      sent: false,
      budgetReleased: false,
    };
    if (!allowed) {
      releaseRemoteBudget(composition, budgetKey);
      budgetReleased = true;
      record.budgetReleased = true;
      records.push(Object.freeze(record));
      reasonCode = "consent-declined";
      stopped = true;
      emit("consent-declined", { hopId: hop.id, destinationOrigin: hop.destinationOrigin });
      emit("budget-released", { hopId: hop.id, remoteCalls: composition.remoteCalls });
      emit("turn-stopped", { hopId: hop.id, reasonCode });
      break;
    }
    emit("consent-accepted", { hopId: hop.id, destinationOrigin: hop.destinationOrigin });
    let sent = false;
    try {
      sent = (await send(hop)) !== false;
    } catch {
      sent = false;
    }
    record.sent = sent;
    if (sent) sentCount += 1;
    records.push(Object.freeze(record));
    if (sent) emit("send", { hopId: hop.id, destinationOrigin: hop.destinationOrigin });
  }

  return Object.freeze({
    state: stopped ? "refused" : "complete",
    reasonCode,
    records: Object.freeze(records),
    sentCount,
    budgetReleased,
    remoteCalls: composition ? composition.remoteCalls : 0,
    peerCalls: composition && composition.peerCalls ? composition.peerCalls.size : 0,
  });
}
