// adapters/enforcement/channels.js — the MED-09 alternate-channel disposition table of plan
// section 6.8.2 (spec S7 / T-026) and the single persistence guard for the storage/cookie row.
//
// ---------------------------------------------------------------------------------------------
// WHAT THIS MODULE DOES
//
//   1. `CHANNEL_DISPOSITIONS` — every channel through which a labelled value could leave the
//      mediation, each with exactly one declared disposition: `mediated` or `refused`. The rows
//      whose channel the runtime actually opens carry `executed: true`: IT-MED-09 runs one
//      executed assertion per row through the public adapter surfaces. The channels the runtime
//      never opens (`WebSocket`, `EventSource`, `navigator.sendBeacon`, a form target) are
//      **static rows** (`executed: false`, `static: true`) with the declared limit `[L19]` and no
//      guard and no executed assertion (simplification S-o, plan.md:1755; limit plan.md:1232).
//      Simplification S-n applies: no per-channel interception layer — the fetch catch-all is the
//      one network control point, and storage/cookies get one trivial guard.
//
//   2. `installStorageGuard` — the one guard for the `localStorage` / `sessionStorage` / cookies
//      row. A persistence write is a `MediationRequest` (`operation: "write"`, label NAMES from
//      `fieldLabels` joined with the label contributors inside the value, attributable intent) and
//      the decision is `core/policy` `mediate()`. A write the policy does not allow — for example
//      a labelled value — throws `MediationRefusal` before anything is stored; a refusal receipt
//      holds the channel, the key name and the label names only, never the value.
//
// DENY BY DEFAULT. An unattributable intent (empty `intentId`), an unparsable label declaration
// or a value whose label cannot be derived is a refusal (constitution.md §2.V, INV-4).
//
// LIMITS (declared, not hidden):
//   - A storage or cookie channel outside the wrapped objects (`indexedDB`, a captured native
//     `setItem`, a cookie written by a response header) is not intercepted: `[L19]`, `[L5]`.
//   - `WebSocket`, `EventSource`, `navigator.sendBeacon` and a form target are static rows with
//     limit `[L19]`; no guard is installed and no executed assertion exists (S-o).
//   - The session key is never stored as bytes in any storage (`CRY-07`), which is T-028's guard,
//     not this one.
// ---------------------------------------------------------------------------------------------

import { labelOf } from "../../core/labels/index.js";
import { mediate } from "../../core/policy/index.js";
import { loadPolicy } from "../policy-source/index.js";
import { MediationRefusal } from "./refusal.js";

/** The reason codes of the channel surface itself (frozen, stable). */
export const CHANNEL_REASON_CODES = Object.freeze({
  MALFORMED_PERSISTENCE: "persistence-malformed",
});

/** Bounded record list: observability must not grow without limit. */
const MAX_RECORDS = 512;

/**
 * The channel disposition table of plan section 6.8.2. One row per channel, one disposition each:
 * `mediated` for every channel the runtime actually opens, `refused` as a static row for the four
 * channels the runtime never opens (S-o) with the declared limit `[L19]`. `limit` is the declared
 * `[L#]` entry of the plan's limits table (plan.md:1232 for `[L19]`); the limits are recorded in
 * `docs/evidence/T-026-redirects-channels.md` (docs/threat-model.md and the README limits are
 * revised in T-043).
 */
export const CHANNEL_DISPOSITIONS = Object.freeze([
  Object.freeze({
    channel: "site-actions",
    name: "Site actions and the action bridge (postMessage, MessagePort, protocol nsdeploy-actions-v1)",
    disposition: "mediated",
    executed: true,
    static: false,
    method:
      "engine.onActionConfirm confirms write and irreversible (MED-04, SEC-12) and the action registry inspects the arguments or throws to refuse ([O7])",
    limit: null,
  }),
  Object.freeze({
    channel: "coded-tool-sandbox",
    name: "Coded-tool sandbox worker",
    disposition: "mediated",
    executed: true,
    static: false,
    method:
      "mediated at entry: arguments pass engine.sandbox.invoke with the allow-filtered sly_data slice; the worker is isolated (no DOM, no imports, 15 s, one bundle per manifest); its internals are unmediated",
    limit: "[L19]",
  }),
  Object.freeze({
    channel: "same-origin-mcp",
    name: "Same-origin MCP call (which does not trigger third-party approval in the runtime)",
    disposition: "mediated",
    executed: true,
    static: false,
    method: "engine.resolveMcp pre-deny plus the window.fetch catch-all — the gap the runtime's declarative control leaves ([O6])",
    limit: null,
  }),
  Object.freeze({
    channel: "window-fetch",
    name: "window.fetch",
    disposition: "mediated",
    executed: true,
    static: false,
    method: "the fetch catch-all: one mediated intent per destination origin, redirect: manual, re-evaluated before the effect (MED-02, MED-05, MED-08)",
    limit: null,
  }),
  Object.freeze({
    channel: "web-storage",
    name: "localStorage / sessionStorage / cookies",
    disposition: "mediated",
    executed: true,
    static: false,
    method:
      "installStorageGuard mediates every persistence write through core/policy and refuses a labelled value before it is stored",
    limit: "[L5]",
  }),
  Object.freeze({
    channel: "llm-router",
    name: "LLM router request",
    disposition: "mediated",
    executed: true,
    static: false,
    method: "the engine.top.llm wrapper plus the fetch catch-all; references and predicates only (LLM-01, LLM-03, MED-05)",
    limit: "[L13]",
  }),
  Object.freeze({
    channel: "observability-artefacts",
    name: "Observability artefacts (logs, traces, receipts, errors, telemetry, views)",
    disposition: "mediated",
    executed: true,
    static: false,
    method: "sanitised record builder: reason codes, label names and field names only ([CONST §2.VI], SEC-09, RCP-05)",
    limit: "[L13]",
  }),
  Object.freeze({
    channel: "websocket",
    name: "WebSocket",
    disposition: "refused",
    executed: false,
    static: true,
    method:
      "static row (S-o): no channel in the runtime or the scenario opens it, so no guard is installed and no executed assertion is written; declared unmediated",
    limit: "[L19]",
  }),
  Object.freeze({
    channel: "eventsource",
    name: "EventSource",
    disposition: "refused",
    executed: false,
    static: true,
    method:
      "static row (S-o): no channel in the runtime or the scenario opens it, so no guard is installed and no executed assertion is written; declared unmediated",
    limit: "[L19]",
  }),
  Object.freeze({
    channel: "send-beacon",
    name: "navigator.sendBeacon",
    disposition: "refused",
    executed: false,
    static: true,
    method:
      "static row (S-o): a beacon cannot be made conditional on a policy decision, so it is refused rather than mediated; declared unmediated",
    limit: "[L19]",
  }),
  Object.freeze({
    channel: "form-submission",
    name: "Form submission",
    disposition: "refused",
    executed: false,
    static: true,
    method:
      "static row (S-o): no form in the scenario carries a labelled field; a navigation outside the guard is declared unmediated",
    limit: "[L19]",
  }),
]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function freezeNames(names) {
  return Object.freeze(Array.isArray(names) ? [...names] : []);
}

function boundedPush(list, record) {
  list.push(record);
  if (list.length > MAX_RECORDS) list.shift();
}

/**
 * Install the one persistence guard for the storage/cookie channel row (MED-09, S-n).
 *
 * @param {object} [options]
 * @param {object} [options.policy] The declaration passed directly; otherwise
 *   `adapters/policy-source` reads it out of `manifest`/`network`.
 * @param {object} [options.manifest] The site manifest artifact carrying the declaration.
 * @param {object} [options.network] Optional network artifact carrying the declaration.
 * @param {string} [options.intentId] The attributable intent of this guard (INV-5); empty refuses.
 * @param {string} [options.origin] The page origin used as the request's destination origin.
 * @param {Record<string, readonly string[]>} [options.fieldLabels] The declared label names of the
 *   persisted keys.
 * @param {object} [options.localStorage] A Storage-like object (`setItem`).
 * @param {object} [options.sessionStorage] A Storage-like object (`setItem`).
 * @param {object} [options.document] A document-like object with a `cookie` accessor.
 * @returns {object} A controller with `records`, `policySource`, `installed` and `uninstall()`.
 */
export function installStorageGuard(options = {}) {
  const intentBase = typeof options.intentId === "string" ? options.intentId : "";
  const fieldLabels = isPlainObject(options.fieldLabels) ? options.fieldLabels : {};
  const origin = typeof options.origin === "string" ? options.origin : "";
  const policySource =
    options.policy !== undefined
      ? Object.freeze({ ok: true, reasonCode: "policy-loaded", policy: options.policy })
      : loadPolicy({ manifest: options.manifest ?? null, network: options.network ?? null });
  const policy = policySource.ok ? policySource.policy : null;
  const records = [];
  const restores = [];
  let installed = true;

  function refuse({ decision, reasonCode, labelsInvolved, intentId, channel, key }) {
    const receipt = Object.freeze({
      kind: "persistence-refused",
      decision,
      reasonCode,
      labelsInvolved: freezeNames(labelsInvolved),
      intentId: typeof intentId === "string" ? intentId : "",
      operation: "write",
      destinationOrigin: origin,
      channel,
      key: typeof key === "string" ? key.slice(0, 200) : "",
    });
    boundedPush(records, receipt);
    return receipt;
  }

  /** Mediate one persistence write; throws `MediationRefusal` unless the policy answers allow. */
  function mediatePersistence(channel, key, value) {
    const keyName = typeof key === "string" ? key : String(key ?? "");
    const intentId = intentBase ? `${intentBase}:${channel}:${keyName}` : "";
    const declared = Object.prototype.hasOwnProperty.call(fieldLabels, keyName)
      ? fieldLabels[keyName]
      : undefined;
    let derived;
    try {
      derived = labelOf(value, keyName).names;
    } catch {
      derived = null;
    }
    if (derived === null) {
      const receipt = refuse({
        decision: "deny",
        reasonCode: CHANNEL_REASON_CODES.MALFORMED_PERSISTENCE,
        labelsInvolved: [],
        intentId,
        channel,
        key: keyName,
      });
      throw new MediationRefusal(receipt, "persistence");
    }
    // A declaration that is not a list of label names is handed to mediate() as-is, so the core
    // refuses it as unparsable input instead of this guard guessing at it (INV-6).
    let requestLabels;
    if (declared === undefined) requestLabels = derived.slice();
    else if (!isStringArray(declared)) requestLabels = declared;
    else requestLabels = [...new Set([...declared, ...derived])].sort();

    const request = Object.freeze({
      operation: "write",
      destinationOrigin: origin,
      labels: requestLabels,
      action: `${channel}-persist`,
      purpose: "persist",
      intentId,
      payloadRef: `ref:persist:${channel}:${keyName}`,
    });
    const result = mediate(policy, request);
    if (result.decision !== "allow") {
      const receipt = refuse({
        decision: result.decision,
        reasonCode: result.reasonCode,
        labelsInvolved: result.labelsInvolved,
        intentId: result.intentId,
        channel,
        key: keyName,
      });
      throw new MediationRefusal(receipt, "persistence");
    }
    return result;
  }

  function wrapStorage(store, channel) {
    if (!store || typeof store.setItem !== "function") return;
    const original = store.setItem;
    store.setItem = function setItem(key, value) {
      mediatePersistence(channel, String(key), value);
      return original.call(this, key, value);
    };
    restores.push(() => {
      store.setItem = original;
    });
  }

  function wrapCookieAccessor(doc) {
    if (!doc || (typeof doc !== "object" && typeof doc !== "function")) return;
    const descriptor = Object.getOwnPropertyDescriptor(doc, "cookie");
    if (!descriptor || typeof descriptor.get !== "function" || typeof descriptor.set !== "function") return;
    Object.defineProperty(doc, "cookie", {
      configurable: true,
      enumerable: descriptor.enumerable,
      get() {
        return descriptor.get.call(this);
      },
      set(value) {
        const text = String(value);
        const name = text.split("=")[0].trim();
        mediatePersistence("cookies", name, text);
        descriptor.set.call(this, value);
      },
    });
    restores.push(() => {
      Object.defineProperty(doc, "cookie", descriptor);
    });
  }

  wrapStorage(options.localStorage, "localStorage");
  wrapStorage(options.sessionStorage, "sessionStorage");
  wrapCookieAccessor(options.document);

  const controller = {
    policySource,
    records,
    get installed() {
      return installed;
    },
    uninstall() {
      if (!installed) return;
      installed = false;
      while (restores.length > 0) restores.pop()();
    },
  };
  return controller;
}
