// adapters/enforcement — the mediation adapter over the reference runtime (spec S2 / T-021).
// Clauses: MED-01…MED-03, MED-05, MED-06 (plan.md:453-458); install rule plan.md:1588-1590
// (`[O1]`); constitution.md §2.V (fail-closed complete mediation). Contracts: docs/contracts.md
// row `Adapter hook` (INV-14 — idempotent, leaves runtime module bytes unchanged on the default
// path, attaches only to the reachable instance surface and `window.fetch`), `MediationRequest`
// (INV-5 — every request is attributable to an intent) and INV-4 (deny by default).
//
// ---------------------------------------------------------------------------------------------
// WHAT THIS ADAPTER DOES
//
// It installs one effective control point on a runtime `Engine` instance plus the global fetch,
// and never edits a runtime module byte ([D3], proven by the T-004 PoC):
//
//   1. Pre-deny before the request exists — `engine.resolveRemote` and `engine.resolveMcp` are
//      wrapped so the destination is mediated *before* the runtime's own fetch-and-run path
//      starts. A refusal throws `MediationRefusal` and no packet leaves (MED-02).
//   2. The `window.fetch` catch-all (`globalThis.fetch` in Node) — every outbound request must
//      match an open mediated intent for its destination origin. A request the layer cannot
//      attribute to a mediated decision (no intent) is refused with a reason code and a receipt
//      (MED-02, MED-06). On permission the original `Response` is returned untouched, so the
//      runtime's SSE reader (`llm.js` `_readSse` uses `resp.body.getReader()`) keeps working
//      (MED-05). The decision is re-evaluated on the current state immediately before the fetch.
//   2b. Redirects (MED-08, T-026). Every request the wrapper issues carries `redirect: "manual"`,
//      so the platform never follows a 3xx on its own. A 3xx with a `Location` is a new
//      destination: the wrapper resolves the target, builds a fresh `MediationRequest` for the
//      target origin (intent derived from the current one), calls `mediate()` and, when the
//      decision is not `allow`, records a refusal receipt and throws `MediationRefusal` with the
//      3xx body unread — the redirect is never followed. A permitted hop is receipted as a new
//      destination (`redirect-destination`), attributed, and re-issued with `redirect: "manual"`
//      (a cross-origin chain is evaluated hop by hop, bounded by `MAX_REDIRECT_HOPS`). This
//      defends the upstream gap `[O10]` (the runtime's MCP client followed redirects unreviewed)
//      because the runtime module cannot be patched (`[D3]`).
//   3. Re-entry filtering — `engine.registry.set`/`.get` wrap the cached `Session.invoke` so the
//      `sly_data` a peer returns is re-filtered field by field before it reaches the caller's
//      agent context, the page result or the trace (MED-03).
//   4. The alternate-channel disposition table (MED-09, T-026) lives in `./channels.js` as
//      `CHANNEL_DISPOSITIONS` — one disposition per channel (mediated / refused, the four static
//      rows of simplification S-o carrying the declared limit `[L19]`) — together with the one
//      persistence guard for the storage/cookie row, `installStorageGuard`.
//
// POLICY DELEGATION. This module does not re-implement policy: it reads the declaration through
// `adapters/policy-source` (our additive `sovereign_policy` key) and every decision is
// `core/policy` `mediate()`. The adapter only builds the `MediationRequest` for each surface
// (destination origin, operation, label NAMES derived through `core/labels`), enforces the
// result, and records an observability-safe receipt: reason codes, label names, field names and
// intents — never a value (INV-13).
//
// DENY BY DEFAULT. An unknown or unparsable destination, a missing/non-string policy declaration,
// a returned field with no declared label, an empty intent id and an adapter error are all
// refusals, never passthroughs (constitution.md §2.V). `core/` never imports this adapter, and
// this adapter imports `core/` only (`constitution.md §2.II`).
//
// LIMITS (declared, not hidden):
//   - The layer mediates what the runtime reaches through the wrapped instance surfaces and
//     through `window.fetch`. Channels the runtime never opens are static disposition rows with
//     the declared limit `[L19]` and no executed assertion (S-o, `./channels.js`); concurrency
//     snapshotting (MED-07) is added to this module by T-027.
//   - A permitted cross-origin hop reissues the request from the resolved URL and the call's
//     `init`; a `Request` object's own headers are not replayed on the hop, and a body that is a
//     one-shot stream cannot be replayed (the platform's fetch fails closed). A 3xx with no
//     `Location` header is returned untouched (there is no new destination to evaluate).
//   - A session cached outside `engine.registry.set` (for example by writing
//     `registry.cache.set` directly) is not wrapped; the cache is the documented interception
//     point (MED-03).
//   - `fieldLabels` is the caller's declaration of which label names a returned field carries.
//     A field with neither a declaration nor a label contributor inside its value is refused.
//   - Relative request URLs are resolved against `engine.originUrl`, as a browser would resolve
//     them against the page origin; a URL that does not parse is an unknown destination.
// ---------------------------------------------------------------------------------------------

import { label, labelOf } from "../../core/labels/index.js";
import { mediate } from "../../core/policy/index.js";
import { loadPolicy } from "../policy-source/index.js";
import { MediationRefusal } from "./refusal.js";
import { CHANNEL_DISPOSITIONS, installStorageGuard } from "./channels.js";

export { MediationRefusal } from "./refusal.js";
export { CHANNEL_DISPOSITIONS, CHANNEL_REASON_CODES, installStorageGuard } from "./channels.js";

/** The reason codes this adapter returns for its own envelope refusals (frozen, stable). */
export const ENFORCEMENT_REASON_CODES = Object.freeze({
  UNATTRIBUTED_REQUEST: "mediation-unattributed-request",
  UNKNOWN_DESTINATION: "mediation-unknown-destination",
  UNLABELLED_FIELD: "mediation-unlabelled-field",
  UNPARSABLE_RETURNED_DATA: "mediation-unparsable-returned-data",
  ADAPTER_ERROR: "mediation-adapter-error",
  REDIRECT_LIMIT: "mediation-redirect-limit",
});

/**
 * The declared bound on a redirect chain: the initial request plus this many permitted hops.
 * A redirect beyond it is refused with `REDIRECT_LIMIT` instead of being followed forever.
 */
export const MAX_REDIRECT_HOPS = 5;

/** The HTTP statuses that redirect to a new destination when a `Location` header is present. */
const REDIRECT_STATUSES = Object.freeze(new Set([301, 302, 303, 307, 308]));

/** Bounded record lists: observability must not grow without limit. */
const MAX_RECORDS = 512;

/** Marks an engine instance this adapter is already installed on (INV-14 idempotency). */
const INSTALLED = Symbol.for("agent-sovereignty.mediation-installed");

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function freezeNames(names) {
  return Object.freeze(Array.isArray(names) ? [...names] : []);
}

function boundedPush(list, record) {
  list.push(record);
  if (list.length > MAX_RECORDS) list.shift();
}

function truncateUrl(value) {
  const text = typeof value === "string" ? value : String(value ?? "");
  return text.length > 200 ? text.slice(0, 200) : text;
}

/** The origin of a request target, resolved against `base` when the target is relative. */
function originOf(value, base) {
  let raw;
  try {
    if (typeof value === "string") raw = value;
    else if (value && typeof value.href === "string") raw = value.href;
    else if (value && typeof value.url === "string") raw = value.url;
    else return null;
  } catch {
    return null;
  }
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    return (base ? new URL(raw, base) : new URL(raw)).origin;
  } catch {
    return null;
  }
}

/** Describe one fetch call without reading or consuming anything: the absolute URL and method. */
function describeRequest(input, init, base) {
  let raw;
  try {
    if (typeof input === "string") raw = input;
    else if (input && typeof input.href === "string") raw = input.href;
    else if (input && typeof input.url === "string") raw = input.url;
    else raw = null;
  } catch {
    raw = null;
  }
  const method = String(
    (init && typeof init.method === "string" && init.method) ||
      (input && typeof input.method === "string" && input.method) ||
      "GET",
  ).toUpperCase();
  if (typeof raw !== "string" || raw.length === 0) return { raw: raw === null ? "" : String(raw), url: null, origin: null, method };
  try {
    const url = (base ? new URL(raw, base) : new URL(raw)).href;
    return { raw, url, origin: new URL(url).origin, method };
  } catch {
    return { raw, url: null, origin: null, method };
  }
}

/**
 * Install the mediation adapter on one runtime engine instance and the global fetch.
 *
 * @param {object} engine The reachable `Engine` instance (never a module binding).
 * @param {object} [options]
 * @param {object} [options.manifest] The site manifest artifact carrying our `sovereign_policy` key.
 * @param {object} [options.network] Optional network artifact carrying the declaration instead.
 * @param {object} [options.policy] A declaration passed directly; otherwise `adapters/policy-source`
 *   reads it out of the manifest/network artifacts.
 * @param {string} [options.intentId] The attributable intent of this install (INV-5). An empty or
 *   missing intent refuses every request.
 * @param {Record<string, readonly string[]>} [options.fieldLabels] The declared label names of
 *   returned `sly_data` fields.
 * @param {Array<object>} [options.destinations] Destinations to mediate at install time, each
 *   `{ destinationOrigin, action, purpose, operation?, labels?, payloadRef? }`.
 * @param {object} [options.fetchHost] The object holding `fetch` (`window` in a browser; defaults
 *   to `globalThis`).
 * @returns {object} A controller with `receipts`, `attributions`, `intents()`, `open()`,
 *   `filterSlyData()`, `policySource`, `uninstall()`.
 */
export function installEnforcement(engine, options = {}) {
  if (!engine || typeof engine !== "object") {
    throw new TypeError("installEnforcement: a runtime engine instance is required.");
  }
  const existing = engine[INSTALLED];
  if (existing && existing.installed) return existing;

  const fetchHost = options.fetchHost || globalThis;
  const intentBase = typeof options.intentId === "string" ? options.intentId : "";
  const fieldLabels = isPlainObject(options.fieldLabels) ? options.fieldLabels : {};
  const receipts = [];
  const attributions = [];
  const intentByOrigin = new Map();
  const wrappedSessions = new WeakSet();

  // The declarative policy comes from adapters/policy-source; a refused declaration is passed
  // to core/policy as `null`, which refuses every request with `unparsable-input` (INV-4/INV-6).
  const policySource =
    options.policy !== undefined
      ? Object.freeze({ ok: true, reasonCode: "policy-loaded", policy: options.policy })
      : loadPolicy({ manifest: options.manifest ?? (engine.top ? engine.top.manifest : undefined), network: options.network ?? null });
  const policy = policySource.ok ? policySource.policy : null;

  /** The attributable intent id of a sub-surface, or "" when this install has none. */
  function scoped(suffix) {
    return intentBase ? `${intentBase}:${suffix}` : "";
  }

  function destinationReceipt({ decision, reasonCode, labelsInvolved, intentId, operation, destinationOrigin }) {
    return Object.freeze({
      kind: "destination-refused",
      decision,
      reasonCode,
      labelsInvolved: freezeNames(labelsInvolved),
      intentId: typeof intentId === "string" ? intentId : "",
      operation,
      destinationOrigin,
    });
  }

  function requestReceipt({ decision, reasonCode, labelsInvolved, intentId, destinationOrigin, url, method }) {
    return Object.freeze({
      kind: "request-refused",
      decision,
      reasonCode,
      labelsInvolved: freezeNames(labelsInvolved),
      intentId: typeof intentId === "string" ? intentId : "",
      operation: "fetch",
      destinationOrigin,
      url,
      method,
    });
  }

  function fieldReceipt({ decision, reasonCode, labelsInvolved, intentId, destinationOrigin, field }) {
    return Object.freeze({
      kind: "field-refused",
      decision,
      reasonCode,
      labelsInvolved: freezeNames(labelsInvolved),
      intentId: typeof intentId === "string" ? intentId : "",
      operation: "read",
      destinationOrigin,
      field,
    });
  }

  function refuseDestination(record) {
    const receipt = destinationReceipt(record);
    boundedPush(receipts, receipt);
    return receipt;
  }

  function refuseRequest(record) {
    const receipt = requestReceipt(record);
    boundedPush(receipts, receipt);
    return receipt;
  }

  function refuseField(record) {
    const receipt = fieldReceipt(record);
    boundedPush(receipts, receipt);
    return receipt;
  }

  /** Build the MediationRequest for one outbound destination. Labels are names, never values. */
  function destinationRequest({ operation, destinationOrigin, action, purpose, labels, payloadRef, intentId }) {
    return {
      operation,
      destinationOrigin,
      labels: Array.isArray(labels) ? labels.slice() : labels,
      action,
      purpose,
      intentId,
      payloadRef,
    };
  }

  /**
   * The policy point for an outbound destination: attribute the intent, mediate, and on `allow`
   * open the destination for the fetch catch-all. On any other decision the refusal is receipted.
   */
  function open(destination = {}) {
    const operation = typeof destination.operation === "string" ? destination.operation : "read";
    const origin = originOf(destination.destinationOrigin, engine.originUrl);
    const intentId = destination.intentId === undefined ? intentBase : destination.intentId;
    const labelNames = destination.labels === undefined ? [] : destination.labels;

    if (!origin) {
      const receipt = refuseDestination({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.UNKNOWN_DESTINATION,
        labelsInvolved: [],
        intentId: typeof intentId === "string" ? intentId : "",
        operation,
        destinationOrigin: "",
      });
      return Object.freeze({ ok: false, result: null, receipt });
    }
    if (typeof intentId !== "string" || intentId.length === 0) {
      const receipt = refuseDestination({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.UNATTRIBUTED_REQUEST,
        labelsInvolved: [],
        intentId: "",
        operation,
        destinationOrigin: origin,
      });
      return Object.freeze({ ok: false, result: null, receipt });
    }

    const request = destinationRequest({
      operation,
      destinationOrigin: origin,
      action: typeof destination.action === "string" ? destination.action : "fetch",
      purpose: typeof destination.purpose === "string" ? destination.purpose : "compose",
      labels: labelNames,
      payloadRef: typeof destination.payloadRef === "string" ? destination.payloadRef : `ref:${operation}:${origin}`,
      intentId,
    });
    const result = mediate(policy, request);
    if (result.decision !== "allow") {
      const receipt = refuseDestination({
        decision: result.decision,
        reasonCode: result.reasonCode,
        labelsInvolved: result.labelsInvolved,
        intentId: result.intentId,
        operation,
        destinationOrigin: origin,
      });
      return Object.freeze({ ok: false, result, receipt });
    }

    const intent = Object.freeze({
      destinationOrigin: origin,
      intentId: result.intentId,
      operation,
      action: request.action,
      purpose: request.purpose,
      labels: freezeNames(request.labels),
      payloadRef: request.payloadRef,
      decision: result.decision,
      reasonCode: result.reasonCode,
      request: Object.freeze(request),
    });
    intentByOrigin.set(origin, intent);
    return Object.freeze({ ok: true, result, intent });
  }

  function intents() {
    return [...intentByOrigin.values()].map((intent) =>
      Object.freeze({
        destinationOrigin: intent.destinationOrigin,
        intentId: intent.intentId,
        operation: intent.operation,
        action: intent.action,
        purpose: intent.purpose,
        labels: intent.labels,
        payloadRef: intent.payloadRef,
        decision: intent.decision,
        reasonCode: intent.reasonCode,
      }),
    );
  }

  /**
   * Re-filter the `sly_data` a peer returned, field by field, through `core/policy`. A field is
   * kept only when its declared label names (joined with every label contributor found inside
   * the value, INV-2) are allowed to be read back from that origin. A field with no declaration
   * and no contributor is refused (deny by default). Receipts carry field names and label names
   * only; the kept map is rebuilt from entries, so a `__proto__` field cannot change a prototype.
   */
  function filterSlyData(origin, slyData) {
    const fields = [];
    const dropped = [];
    const reentryIntentId = scoped(`re-entry:${origin}`);

    if (slyData === null || slyData === undefined) return Object.freeze({ slyData: {}, dropped: Object.freeze([]) });
    if (!isPlainObject(slyData)) {
      refuseField({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.UNPARSABLE_RETURNED_DATA,
        labelsInvolved: [],
        intentId: reentryIntentId,
        destinationOrigin: origin,
        field: "",
      });
      return Object.freeze({ slyData: {}, dropped: Object.freeze([]) });
    }

    for (const key of Object.keys(slyData)) {
      const value = slyData[key];
      if (key === "__proto__") {
        dropped.push(key);
        refuseField({
          decision: "deny",
          reasonCode: ENFORCEMENT_REASON_CODES.UNLABELLED_FIELD,
          labelsInvolved: [],
          intentId: reentryIntentId,
          destinationOrigin: origin,
          field: key,
        });
        continue;
      }
      const declared = Object.prototype.hasOwnProperty.call(fieldLabels, key) ? fieldLabels[key] : undefined;
      let derived;
      try {
        derived = labelOf(value, key).names;
      } catch {
        derived = null;
      }
      if (derived === null) {
        dropped.push(key);
        refuseField({
          decision: "deny",
          reasonCode: ENFORCEMENT_REASON_CODES.UNPARSABLE_RETURNED_DATA,
          labelsInvolved: [],
          intentId: reentryIntentId,
          destinationOrigin: origin,
          field: key,
        });
        continue;
      }
      if (declared === undefined && derived.length === 0) {
        dropped.push(key);
        refuseField({
          decision: "deny",
          reasonCode: ENFORCEMENT_REASON_CODES.UNLABELLED_FIELD,
          labelsInvolved: [],
          intentId: reentryIntentId,
          destinationOrigin: origin,
          field: key,
        });
        continue;
      }

      // A declaration that is not a list of label names is handed to mediate() as-is, so the
      // core refuses it as unparsable input instead of this adapter guessing at it (INV-6).
      let requestLabels;
      if (declared === undefined) requestLabels = derived.slice();
      else if (!Array.isArray(declared) || !declared.every((name) => typeof name === "string")) requestLabels = declared;
      else requestLabels = label([...declared, ...derived]).names;

      const request = destinationRequest({
        operation: "read",
        destinationOrigin: origin,
        action: "re-entry",
        purpose: "compose",
        labels: requestLabels,
        payloadRef: `ref:re-entry:${key}`,
        intentId: reentryIntentId,
      });
      const result = mediate(policy, request);
      if (result.decision === "allow") {
        fields.push([key, value]);
      } else {
        dropped.push(key);
        refuseField({
          decision: result.decision,
          reasonCode: result.reasonCode,
          labelsInvolved: result.labelsInvolved,
          intentId: result.intentId,
          destinationOrigin: origin,
          field: key,
        });
      }
    }

    return Object.freeze({
      slyData: Object.freeze(Object.fromEntries(fields)),
      dropped: Object.freeze(dropped),
    });
  }

  /** Wrap one cached `Session.invoke` so its returned `sly_data` is re-filtered on re-entry. */
  function wrapSession(origin, session) {
    if (!session || typeof session !== "object" || wrappedSessions.has(session)) return session;
    wrappedSessions.add(session);
    if (typeof session.invoke !== "function") return session;
    const invokeBefore = session.invoke;
    session.invoke = async function invoke(request, invokeOptions) {
      const returned = await invokeBefore.call(session, request, invokeOptions);
      if (!returned || typeof returned !== "object") return returned;
      const filtered = filterSlyData(origin, returned.slyData);
      return { ...returned, slyData: filtered.slyData };
    };
    return session;
  }

  // --- 1. pre-deny at engine.resolveRemote (MED-02) ------------------------------------------

  const originalResolveRemote = engine.resolveRemote;
  engine.resolveRemote = async function resolveRemote(ref, chain, parentSpan, sourceManifest, sourceBase) {
    const base = sourceBase !== undefined ? sourceBase : engine.top ? engine.top.base : engine.originUrl;
    const origin = originOf(typeof ref === "string" ? ref : ref && (ref.url ?? ref.href), base);
    if (!origin) {
      const receipt = refuseDestination({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.UNKNOWN_DESTINATION,
        labelsInvolved: [],
        intentId: intentBase,
        operation: "read",
        destinationOrigin: "",
      });
      throw new MediationRefusal(receipt, "resolve-remote");
    }
    const opened = open({
      operation: "read",
      destinationOrigin: origin,
      action: "resolve-remote",
      purpose: "compose",
      labels: [],
      payloadRef: `ref:resolve-remote:${origin}`,
      intentId: scoped(`resolve-remote:${origin}`),
    });
    if (!opened.ok) throw new MediationRefusal(opened.receipt, "resolve-remote");
    if (typeof originalResolveRemote !== "function") {
      const receipt = refuseDestination({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.ADAPTER_ERROR,
        labelsInvolved: [],
        intentId: intentBase,
        operation: "read",
        destinationOrigin: origin,
      });
      throw new MediationRefusal(receipt, "resolve-remote");
    }
    return originalResolveRemote.call(engine, ref, chain, parentSpan, sourceManifest, sourceBase);
  };

  // --- 1. pre-deny at engine.resolveMcp (MED-02) --------------------------------------------

  const originalResolveMcp = engine.resolveMcp;
  engine.resolveMcp = async function resolveMcp(ref, parentSpan, slyData, sourceManifest) {
    const target = typeof ref === "string" ? ref : ref && (ref.url ?? ref.href);
    const origin = originOf(target, engine.originUrl);
    if (!origin) {
      const receipt = refuseDestination({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.UNKNOWN_DESTINATION,
        labelsInvolved: [],
        intentId: intentBase,
        operation: "read",
        destinationOrigin: "",
      });
      throw new MediationRefusal(receipt, "resolve-mcp");
    }
    const opened = open({
      operation: "read",
      destinationOrigin: origin,
      action: "resolve-mcp",
      purpose: "compose",
      labels: [],
      payloadRef: `ref:resolve-mcp:${origin}`,
      intentId: scoped(`resolve-mcp:${origin}`),
    });
    if (!opened.ok) throw new MediationRefusal(opened.receipt, "resolve-mcp");
    if (typeof originalResolveMcp !== "function") {
      const receipt = refuseDestination({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.ADAPTER_ERROR,
        labelsInvolved: [],
        intentId: intentBase,
        operation: "read",
        destinationOrigin: origin,
      });
      throw new MediationRefusal(receipt, "resolve-mcp");
    }
    return originalResolveMcp.call(engine, ref, parentSpan, slyData, sourceManifest);
  };

  // --- 3. re-entry filtering at engine.registry / Session.invoke (MED-03) ---------------------

  const registry = engine.registry;
  let originalRegistrySet = null;
  let originalRegistryGet = null;
  if (registry && typeof registry.set === "function") {
    originalRegistrySet = registry.set;
    registry.set = function set(origin, agentName, session) {
      wrapSession(origin, session);
      return originalRegistrySet.call(this, origin, agentName, session);
    };
  }
  if (registry && typeof registry.get === "function") {
    originalRegistryGet = registry.get;
    registry.get = function get(origin, agentName) {
      const session = originalRegistryGet.call(this, origin, agentName);
      if (session) wrapSession(origin, session);
      return session;
    };
  }

  // --- 2. the window.fetch catch-all (MED-02, MED-05, MED-06) --------------------------------

  const originalFetch = fetchHost && typeof fetchHost.fetch === "function" ? fetchHost.fetch : null;

  // --- 2b. redirect policy at the fetch wrapper (MED-08, [O10]) ------------------------------

  function redirectReceipt(kind, record) {
    return Object.freeze({
      kind,
      decision: record.decision,
      reasonCode: record.reasonCode,
      labelsInvolved: freezeNames(record.labelsInvolved),
      intentId: typeof record.intentId === "string" ? record.intentId : "",
      operation: "redirect",
      destinationOrigin: record.destinationOrigin,
      fromOrigin: record.fromOrigin,
      url: truncateUrl(record.url),
      method: record.method,
      status: record.status,
    });
  }

  function refuseRedirect(record) {
    const receipt = redirectReceipt("redirect-refused", record);
    boundedPush(receipts, receipt);
    return receipt;
  }

  /** The init a mediated request is issued with: `redirect: "manual"` always (MED-08). */
  function withManualRedirect(init) {
    if (init === null || typeof init !== "object") return { redirect: "manual" };
    return { ...init, redirect: "manual" };
  }

  /** The init of a 303/302 POST hop: GET, no body, no body headers. Other hops keep theirs. */
  function hopInit(init, status, method) {
    const base = init !== null && typeof init === "object" ? { ...init } : {};
    const next = { ...base, redirect: "manual", method };
    const downgrade =
      (status === 303 && method !== "GET" && method !== "HEAD") ||
      ((status === 301 || status === 302) && method === "POST");
    const nextMethod = downgrade ? "GET" : method;
    next.method = nextMethod;
    if (!downgrade) return next;
    delete next.body;
    const headers = base.headers;
    const isBodyHeader = (name) => /^content-(length|type|encoding|language|location)$/i.test(String(name));
    if (headers instanceof Headers) {
      const kept = new Headers();
      for (const [name, value] of headers) if (!isBodyHeader(name)) kept.set(name, value);
      next.headers = kept;
    } else if (Array.isArray(headers)) {
      next.headers = headers.filter((pair) => !Array.isArray(pair) || !isBodyHeader(pair[0]));
    } else if (isPlainObject(headers)) {
      next.headers = Object.fromEntries(Object.entries(headers).filter(([name]) => !isBodyHeader(name)));
    }
    return next;
  }

  /**
   * Perform one mediated request with `redirect: "manual"` and evaluate every 3xx hop as a new
   * destination (`MED-08`). A hop the policy does not allow is refused with the 3xx body unread:
   * the redirect target is never contacted and no labelled field is sent to it. A permitted hop
   * is receipted as a new destination, attributed and reissued hop by hop up to `MAX_REDIRECT_HOPS`.
   */
  async function performWithRedirects({ input, init, described, intent }) {
    let currentInput = input;
    let currentInit = withManualRedirect(init);
    let currentUrl = described.url;
    let currentMethod = described.method;
    let hops = 0;
    for (;;) {
      const response = await originalFetch.call(fetchHost, currentInput, currentInit);
      const status = response && typeof response.status === "number" ? response.status : 0;
      if (!REDIRECT_STATUSES.has(status)) return response;
      let location = null;
      try {
        location = response.headers && typeof response.headers.get === "function" ? response.headers.get("location") : null;
      } catch {
        location = null;
      }
      // A 3xx without a Location names no new destination: returned untouched, no new request.
      if (typeof location !== "string" || location.length === 0) return response;

      const fromOrigin = new URL(currentUrl).origin;
      let targetUrl = null;
      let targetOrigin = null;
      try {
        const parsed = new URL(location, currentUrl);
        targetUrl = parsed.href;
        targetOrigin = parsed.origin;
      } catch {
        targetUrl = location;
        targetOrigin = null;
      }
      const nextInit = hopInit(init, status, currentMethod);
      const nextMethod = nextInit.method;
      if (!targetOrigin) {
        const receipt = refuseRedirect({
          decision: "deny",
          reasonCode: ENFORCEMENT_REASON_CODES.UNKNOWN_DESTINATION,
          labelsInvolved: [],
          intentId: `${intent.intentId}:redirect:`,
          destinationOrigin: "",
          fromOrigin,
          url: targetUrl,
          method: nextMethod,
          status,
        });
        throw new MediationRefusal(receipt, "redirect");
      }

      // The redirect target is a new destination: a fresh MediationRequest and a fresh decision.
      const hopIntentId = `${intent.intentId}:redirect:${targetOrigin}`;
      const hopRequest = {
        operation: intent.operation,
        destinationOrigin: targetOrigin,
        labels: intent.labels.slice(),
        action: intent.action,
        purpose: intent.purpose,
        intentId: hopIntentId,
        payloadRef: `ref:redirect:${targetOrigin}`,
      };
      const decided = mediate(policy, hopRequest);
      if (decided.decision !== "allow") {
        const receipt = refuseRedirect({
          decision: decided.decision,
          reasonCode: decided.reasonCode,
          labelsInvolved: decided.labelsInvolved,
          intentId: decided.intentId,
          destinationOrigin: targetOrigin,
          fromOrigin,
          url: targetUrl,
          method: nextMethod,
          status,
        });
        throw new MediationRefusal(receipt, "redirect");
      }
      if (hops >= MAX_REDIRECT_HOPS) {
        const receipt = refuseRedirect({
          decision: "deny",
          reasonCode: ENFORCEMENT_REASON_CODES.REDIRECT_LIMIT,
          labelsInvolved: hopRequest.labels,
          intentId: hopIntentId,
          destinationOrigin: targetOrigin,
          fromOrigin,
          url: targetUrl,
          method: nextMethod,
          status,
        });
        throw new MediationRefusal(receipt, "redirect");
      }

      // Permitted hop: receipted as a new destination and attributed as its own request.
      const allowed = redirectReceipt("redirect-destination", {
        decision: decided.decision,
        reasonCode: decided.reasonCode,
        labelsInvolved: decided.labelsInvolved,
        intentId: decided.intentId,
        destinationOrigin: targetOrigin,
        fromOrigin,
        url: targetUrl,
        method: nextMethod,
        status,
      });
      boundedPush(receipts, allowed);
      boundedPush(
        attributions,
        Object.freeze({
          url: targetUrl,
          method: nextMethod,
          operation: intent.operation,
          destinationOrigin: targetOrigin,
          intentId: decided.intentId,
          decision: decided.decision,
          reasonCode: decided.reasonCode,
        }),
      );
      hops += 1;
      currentInput = targetUrl;
      currentInit = nextInit;
      currentUrl = targetUrl;
      currentMethod = nextMethod;
    }
  }

  async function enforcedFetch(input, init) {
    const described = describeRequest(input, init, engine.originUrl);
    if (!described.origin) {
      const receipt = refuseRequest({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.UNKNOWN_DESTINATION,
        labelsInvolved: [],
        intentId: "",
        destinationOrigin: "",
        url: truncateUrl(described.url ?? described.raw),
        method: described.method,
      });
      throw new MediationRefusal(receipt, "request");
    }
    const intent = intentByOrigin.get(described.origin);
    if (!intent) {
      const receipt = refuseRequest({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.UNATTRIBUTED_REQUEST,
        labelsInvolved: [],
        intentId: "",
        destinationOrigin: described.origin,
        url: truncateUrl(described.url),
        method: described.method,
      });
      throw new MediationRefusal(receipt, "request");
    }
    // Re-evaluated on the current state immediately before the effect.
    const result = mediate(policy, intent.request);
    if (result.decision !== "allow") {
      const receipt = refuseRequest({
        decision: result.decision,
        reasonCode: result.reasonCode,
        labelsInvolved: result.labelsInvolved,
        intentId: result.intentId,
        destinationOrigin: described.origin,
        url: truncateUrl(described.url),
        method: described.method,
      });
      throw new MediationRefusal(receipt, "request");
    }
    if (typeof originalFetch !== "function") {
      const receipt = refuseRequest({
        decision: "deny",
        reasonCode: ENFORCEMENT_REASON_CODES.ADAPTER_ERROR,
        labelsInvolved: [],
        intentId: result.intentId,
        destinationOrigin: described.origin,
        url: truncateUrl(described.url),
        method: described.method,
      });
      throw new MediationRefusal(receipt, "request");
    }
    boundedPush(
      attributions,
      Object.freeze({
        url: described.url,
        method: described.method,
        operation: intent.operation,
        destinationOrigin: described.origin,
        intentId: result.intentId,
        decision: result.decision,
        reasonCode: result.reasonCode,
      }),
    );
    // The request is issued with `redirect: "manual"` and every 3xx is evaluated as a new
    // destination; the original Response is returned untouched when no hop is refused, so
    // response semantics (including a readable streamed body) are preserved (MED-05, MED-08).
    return performWithRedirects({ input, init, described, intent });
  }

  if (fetchHost) fetchHost.fetch = enforcedFetch;

  // Destinations declared for this install are mediated like any other destination.
  const declared = Array.isArray(options.destinations) ? options.destinations : [];
  for (const destination of declared) open(destination);

  let installed = true;

  const controller = {
    policySource,
    receipts,
    attributions,
    open,
    intents,
    filterSlyData,
    get installed() {
      return installed;
    },
    uninstall() {
      if (!installed) return;
      installed = false;
      engine.resolveRemote = originalResolveRemote;
      engine.resolveMcp = originalResolveMcp;
      if (registry && originalRegistrySet) registry.set = originalRegistrySet;
      if (registry && originalRegistryGet) registry.get = originalRegistryGet;
      if (fetchHost && fetchHost.fetch === enforcedFetch) fetchHost.fetch = originalFetch;
      if (engine[INSTALLED] === controller) delete engine[INSTALLED];
    },
  };

  engine[INSTALLED] = controller;
  return controller;
}
