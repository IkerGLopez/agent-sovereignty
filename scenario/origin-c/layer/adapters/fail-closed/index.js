// adapters/fail-closed — the fail-closed error adapter (spec S5 / T-024).
// Clauses: plan.md:1598 (T-024), plan.md:1852 (UT-FC-01 / IT-FC-02), plan.md:219 (SEC-07),
// plan.md:787 (what this adapter may and may not do: convert parse/network/adapter errors into
// refusals with a reason code; never leak sensitive detail in the error), plan.md:881 (error
// policy: any adapter failure becomes a refusal with a sanitised receipt), plan.md:1285 (a
// manifest or network artifact that cannot be parsed is refused with a sanitised receipt and a
// reason code). Constitution: §2.V (fail-closed) and §2.VI (observability is never a disclosure
// channel). Contracts: docs/contracts.md row `Observability` (`record(event, labels) ->
// sanitisedRecord`, INV-13: label NAMES only) and INV-4 (deny by default).
//
// ---------------------------------------------------------------------------------------------
// WHAT THIS ADAPTER DOES
//
// It is the error boundary of the layer. Three failure classes exist, each with one frozen
// reason code of its own (`FAILURE_CLASSES` / `FAIL_CLOSED_REASON_CODES`):
//
//   parse-error        a policy, manifest, network artifact or body that cannot be parsed
//   unknown-destination an absent, unparsable or credentialed request target
//   adapter-exception  any adapter surface, hook or parser that throws, or is missing
//
// For all three the only outcome is a refusal: `{ ok: false, decision: "deny", failureClass,
// reasonCode, labelsInvolved, intentId, destinationOrigin, surface, receipt }`. No path returns
// an implicit allow, and nothing here throws out of the guard: a hostile thrown value (a proxy
// whose traps throw, a non-Error, a rejected promise) is classified and sanitised like any other.
//
// THE SANITISED RECEIPT. Every refusal carries a receipt built ONLY through
// `core/observability.record()` — the core's allow-list of six fields (`kind`, `labels`,
// `decision`, `reasonCode`, `intentId`, `recordedAt`) and the core's token check decide what a
// receipt may hold, so the guarantee is the core's and is not re-implemented here:
//   - a raw error message, an artifact snippet, a request body or free text has no field to
//     enter (an unknown field is rejected by the core, and this module never copies one);
//   - a label VALUE in the label-name position is rejected by the core's own validator and
//     dropped, never echoed (§2.VI);
//   - a scalar that is not a token (an intent id with a space in it, a non-ISO timestamp) is
//     dropped and the refusal still says deny;
//   - the destination is recorded as an ORIGIN only (`scheme://host[:port]`), which by
//     construction carries no userinfo, path, query or fragment, so a credential embedded in a
//     URL cannot reach a receipt, a refusal or a refusal message.
// If every optional scalar is dropped the receipt is still a well-formed sanitised record with
// `decision: "deny"`.
//
// INSTALLING ON THE RUNTIME. `installFailClosed(engine, options)` reuses the installation
// technique of `adapters/enforcement` — reachable instance surfaces plus `globalThis.fetch`
// (`window.fetch`), never a runtime module byte ([O1], plan.md:1588-1590):
//
//   1. It installs `adapters/enforcement` inside the guard. If the mediation adapter throws
//      while installing, the layer does NOT leave the engine unmediated: it enters
//      refusal-only mode, where every outbound request and every mediated surface refuses.
//   2. It wraps `engine.resolveRemote` / `engine.resolveMcp` with the destination check: an
//      absent, unparsable or credentialed target is refused (`unknown-destination`) before the
//      runtime's own fetch-and-run path is reached.
//   3. It wraps `window.fetch` outside the mediation layer's catch-all: the destination is
//      checked first, and a `application/json` (or `+json`) response body is validated before
//      the runtime parses it. A corrupt manifest or network artifact therefore never reaches
//      the runtime's own `JSON.parse`, whose engine message quotes a snippet of the body — that
//      snippet is exactly the leak §2.6.4 of the plan forbids in an error string, and it would
//      also be recorded by `trace.fail()`. The original `Response` object is returned untouched
//      (so the SSE reader of `llm.js` keeps working, MED-05); only a JSON body is read, through
//      a clone. A streamed body (`text/event-stream`) is never read or buffered here.
//   4. It wraps `engine.loadTop`, `engine._compile` and `engine.runTurn`, so an adapter
//      exception inside them becomes a refusal whose message is the sanitised one *before* it
//      reaches `trace.fail()`.
//   5. It wraps the three consent hooks of the runtime (`onConsent`, `onActionConfirm`,
//      `onLinkRequired`): an unset or throwing hook is a refusal (the runtime's own default for
//      an unset hook is "allow", `[O3]`). This is the fail-closed default only; the consent
//      semantics of `MED-04` (destination and arguments confirmation, budget release on
//      decline) belong to T-022.
//
// A refusal already raised by another layer (`MediationRefusal`) passes through the surface
// wrappers unchanged: same reason code, same receipt, no second refusal recorded.
//
// LIMITS (declared, not hidden):
//   - An artifact served with a non-JSON content type is not body-validated at the fetch
//     boundary; its parse error still becomes a refusal through the surface guards, but the
//     runtime's own error message may then have been recorded by `trace.fail()` inside the
//     runtime before the guard sees the error. Our origins ship `.network.json` as
//     `application/json`, which is validated here.
//   - A JSON response body is buffered (through a clone) for validation: bounded by the size of
//     the JSON artifacts this layer serves, and never applied to a streamed response.
//   - A `Response` whose body cannot be cloned is refused (`adapter-exception`), not passed on.
//   - The hook wrappers capture the hook that is installed when `installFailClosed` runs. A
//     later adapter that replaces `engine.onConsent` outright (T-022) removes this wrapper;
//     installing T-022 first, or re-installing after it, keeps the fail-closed default.
//   - A mediation adapter that throws mid-install may leave its own registry wrapper behind; in
//     refusal-only mode nothing can fetch, so it is inert. The registry wrapper is not undone
//     here (this adapter never reaches into `adapters/enforcement`'s state).
//   - Receipts are in-memory sanitised records; signing them is `core/receipts`' business.
// ---------------------------------------------------------------------------------------------

import { record, sanitize } from "../../core/observability/index.js";
import { MediationRefusal, installEnforcement } from "../enforcement/index.js";

/** The three failure classes this adapter answers for. Frozen, stable. */
export const FAILURE_CLASSES = Object.freeze({
  PARSE_ERROR: "parse-error",
  UNKNOWN_DESTINATION: "unknown-destination",
  ADAPTER_EXCEPTION: "adapter-exception",
});

/** One frozen reason code per failure class: three classes, three distinct codes. */
export const FAIL_CLOSED_REASON_CODES = Object.freeze({
  PARSE_ERROR: "fail-closed-parse-error",
  UNKNOWN_DESTINATION: "fail-closed-unknown-destination",
  ADAPTER_EXCEPTION: "fail-closed-adapter-exception",
});

/** The reason code of each failure class, in the class order above. Frozen. */
export const REASON_CODE_BY_FAILURE_CLASS = Object.freeze({
  "parse-error": FAIL_CLOSED_REASON_CODES.PARSE_ERROR,
  "unknown-destination": FAIL_CLOSED_REASON_CODES.UNKNOWN_DESTINATION,
  "adapter-exception": FAIL_CLOSED_REASON_CODES.ADAPTER_EXCEPTION,
});

/** Bounded record lists: observability must not grow without limit. */
const MAX_RECORDS = 512;

/** Marks an engine instance this adapter is already installed on (idempotent install). */
const INSTALLED = Symbol.for("agent-sovereignty.fail-closed-installed");

/** The receipt emitted when even the sanitisation of a receipt fails: deny, labels, no data. */
const FALLBACK_RECEIPT = record(
  { kind: "error", decision: "deny", reasonCode: FAIL_CLOSED_REASON_CODES.ADAPTER_EXCEPTION },
  [],
);

/**
 * The refusal thrown at a mediated surface. Its message holds the reason code, the failure
 * class and the surface name only: never an error message, a URL, a credential or a value.
 */
export class FailClosedRefusal extends Error {
  /** @param {{reasonCode: string, failureClass: string|null, surface: string}} refusal */
  constructor(refusal) {
    const surface = refusal && typeof refusal.surface === "string" ? refusal.surface : "adapter";
    const kind = refusal && typeof refusal.failureClass === "string" ? refusal.failureClass : "refusal";
    const reasonCode = refusal && typeof refusal.reasonCode === "string" ? refusal.reasonCode : "";
    super(`fail-closed refusal: ${reasonCode} (${kind} at ${surface})`);
    this.name = "FailClosedRefusal";
    this.code = "FAIL_CLOSED_REFUSAL";
    this.decision = refusal && refusal.decision ? refusal.decision : "deny";
    this.reasonCode = reasonCode;
    this.refusal = refusal;
    this.receipt = refusal ? refusal.receipt : FALLBACK_RECEIPT;
  }
}

// ---------------------------------------------------------------------------------------------
// Reading hostile inputs without ever throwing

function isPlainObject(value) {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

/** Read one property, tolerating a getter (or a proxy trap) that throws. */
function safeRead(object, key) {
  try {
    if (object === null || object === undefined) return undefined;
    return object[key];
  } catch {
    return undefined;
  }
}

/** Read a context object's known keys, tolerating a context whose reads throw. */
function readContext(context) {
  const out = { failureClass: undefined, labels: undefined, intentId: undefined, destinationOrigin: undefined, surface: undefined };
  if (!isPlainObject(context)) return out;
  for (const key of Object.keys(out)) {
    const value = safeRead(context, key);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function freezeNames(names) {
  return Object.freeze(names);
}

function pushRecord(list, entry) {
  list.push(entry);
  if (list.length > MAX_RECORDS) list.shift();
}

/** One of the three failure classes, or null for anything else (never trusted as a class). */
function classOf(value) {
  if (typeof value !== "string") return null;
  return Object.values(FAILURE_CLASSES).includes(value) ? value : null;
}

/**
 * Keep only the label NAMES the core's own validator accepts. The core's token check decides
 * (no heuristic is re-implemented here): an entry the core rejects is a value in the name
 * position and is dropped, never echoed (§2.VI).
 */
function validLabelNames(raw) {
  let list;
  try {
    if (!Array.isArray(raw)) return [];
    list = [...raw];
  } catch {
    return [];
  }
  const kept = [];
  for (const entry of list) {
    if (typeof entry !== "string") continue;
    try {
      sanitize({ kind: "error", labels: [...kept, entry] });
    } catch {
      continue;
    }
    kept.push(entry);
  }
  return kept;
}

/** A scalar the core's validator accepts as a token, or the fallback. */
function tokenOf(value, fallback = "") {
  if (typeof value !== "string" || value.length === 0) return fallback;
  try {
    sanitize({ kind: "error", labels: [], intentId: value });
  } catch {
    return fallback;
  }
  return value;
}

/**
 * The credential-free origin of a destination: `scheme://host[:port]`. A URL's origin carries no
 * userinfo, path, query or fragment; anything that is not an absolute URL yields "".
 */
function originOf(value) {
  if (typeof value !== "string" || value.length === 0) return "";
  try {
    const url = new URL(value);
    return url.origin && url.origin !== "null" ? url.origin : "";
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------------------------
// The sanitised receipt

/**
 * Build a sanitised refusal receipt through `core/observability.record()`. Label NAMES only;
 * a value in the name position or a scalar that is not a token is dropped, never echoed; the
 * decision is always `deny`. Never throws.
 * @param {{ reasonCode?: string, intentId?: string, recordedAt?: string, labels?: unknown }} event
 * @returns {{ kind: string, labels: readonly string[] }} Frozen sanitised record.
 */
export function sanitiseReceipt(event) {
  try {
    const source = isPlainObject(event) ? event : {};
    const labels = validLabelNames(safeRead(source, "labels"));
    const optional = {};
    for (const key of ["reasonCode", "intentId", "recordedAt"]) {
      const value = safeRead(source, key);
      if (value !== undefined) optional[key] = value;
    }
    // Drop one optional scalar at a time (least significant first) until the core accepts the
    // record. The reason code is the last to go, and the decision always stays deny.
    const droppable = ["recordedAt", "intentId", "reasonCode"];
    for (let dropped = 0; dropped <= droppable.length; dropped += 1) {
      const candidate = { kind: "error", decision: "deny" };
      for (const key of ["reasonCode", "intentId", "recordedAt"]) {
        if (droppable.slice(0, dropped).includes(key)) continue;
        if (Object.prototype.hasOwnProperty.call(optional, key)) candidate[key] = optional[key];
      }
      try {
        return record(candidate, labels);
      } catch {
        // The core rejected a field value: drop the next one and try again.
      }
    }
  } catch {
    // A hostile event whose own reads throw: fall through to the constant receipt below.
  }
  return FALLBACK_RECEIPT;
}

// ---------------------------------------------------------------------------------------------
// Building a refusal

/**
 * Build one frozen refusal record. Never throws and never reads a thrown error, so no raw error
 * text can enter it.
 */
function buildRefusal({ failureClass, reasonCode, labels, intentId, destinationOrigin, surface }) {
  const klass = classOf(failureClass);
  const resolvedReason = tokenOf(
    reasonCode,
    klass ? REASON_CODE_BY_FAILURE_CLASS[klass] : FAIL_CLOSED_REASON_CODES.ADAPTER_EXCEPTION,
  );
  const resolvedIntent = tokenOf(intentId, "");
  const resolvedSurface = tokenOf(surface, "adapter");
  const labelsInvolved = freezeNames(validLabelNames(labels));
  const origin = originOf(destinationOrigin);
  const receipt = sanitiseReceipt({ reasonCode: resolvedReason, intentId: resolvedIntent, labels: labelsInvolved });
  return Object.freeze({
    ok: false,
    decision: "deny",
    failureClass: klass,
    reasonCode: resolvedReason,
    labelsInvolved,
    intentId: resolvedIntent,
    destinationOrigin: origin,
    surface: resolvedSurface,
    receipt,
  });
}

/** Build a refusal for a named failure class from a read context. */
function refusalFrom(failureClass, context) {
  const klass = classOf(failureClass) ?? FAILURE_CLASSES.ADAPTER_EXCEPTION;
  return buildRefusal({
    failureClass: klass,
    reasonCode: REASON_CODE_BY_FAILURE_CLASS[klass],
    labels: context.labels,
    intentId: context.intentId,
    destinationOrigin: context.destinationOrigin,
    surface: context.surface,
  });
}

/**
 * Build a refusal for a detected failure class. A class outside the three is never treated as
 * permission: it becomes an adapter exception.
 * @param {string} failureClass One of `FAILURE_CLASSES`.
 * @param {{ intentId?: string, labels?: string[], destinationOrigin?: string, surface?: string }} [context]
 */
export function refuse(failureClass, context = {}) {
  return refusalFrom(failureClass, readContext(context));
}

/** True when the value is a refusal already raised by this layer or by the mediation layer. */
function isRaisedRefusal(error) {
  try {
    return error instanceof FailClosedRefusal || error instanceof MediationRefusal;
  } catch {
    return false;
  }
}

/** A mediation refusal keeps its own reason code; only an unknown destination keeps a class. */
function mediationRefusalOf(error, context) {
  let mediation = false;
  try {
    mediation = error instanceof MediationRefusal;
  } catch {
    return null;
  }
  if (!mediation) return null;
  const reasonCode = tokenOf(safeRead(error, "reasonCode"), FAIL_CLOSED_REASON_CODES.ADAPTER_EXCEPTION);
  const receipt = safeRead(error, "receipt");
  const labels = safeRead(receipt, "labelsInvolved");
  const intentId = tokenOf(safeRead(receipt, "intentId"), tokenOf(context.intentId, ""));
  const origin = originOf(safeRead(receipt, "destinationOrigin")) || originOf(context.destinationOrigin);
  return buildRefusal({
    failureClass: reasonCode === "mediation-unknown-destination" ? FAILURE_CLASSES.UNKNOWN_DESTINATION : null,
    reasonCode,
    labels,
    intentId,
    destinationOrigin: origin,
    surface: context.surface,
  });
}

/**
 * Convert anything that was thrown or declared into a refusal record. Total: never throws,
 * never echoes the error, never yields an implicit allow.
 * @param {unknown} error The thrown value (its text is classified, never copied).
 * @param {{ intentId?: string, labels?: string[], destinationOrigin?: string, surface?: string,
 *   failureClass?: string }} [context]
 */
export function refusalOf(error, context = {}) {
  const ctx = readContext(context);
  try {
    if (error instanceof FailClosedRefusal) return error.refusal;
  } catch {
    // A hostile prototype trap: fall through to classification below.
  }
  const mediation = mediationRefusalOf(error, ctx);
  if (mediation !== null) return mediation;

  let klass = classOf(ctx.failureClass);
  if (klass === null) {
    try {
      klass = error instanceof SyntaxError ? FAILURE_CLASSES.PARSE_ERROR : FAILURE_CLASSES.ADAPTER_EXCEPTION;
    } catch {
      klass = FAILURE_CLASSES.ADAPTER_EXCEPTION;
    }
  }
  return refusalFrom(klass, ctx);
}

// ---------------------------------------------------------------------------------------------
// Total adapters: guard, parseArtifact, resolveDestination

/**
 * Run one adapter operation fail-closed. Returns `{ ok: true, value }` on success and a refusal
 * record on any failure, synchronously for a synchronous operation and as a promise for a
 * thenable result (so a caller may always `await` it). Never throws out of the call.
 * @param {string} surface The surface name (a token) recorded in the refusal.
 * @param {object} [context] `{ intentId, labels, destinationOrigin, failureClass }`
 * @param {Function} fn The operation.
 */
export function guard(surface, context, fn) {
  const ctx = readContext(context);
  const base = { ...ctx, surface: surface === undefined ? ctx.surface : surface };
  if (typeof fn !== "function") {
    return refusalFrom(FAILURE_CLASSES.ADAPTER_EXCEPTION, base);
  }
  try {
    const value = fn();
    let thenable = false;
    try {
      thenable =
        value !== null && (typeof value === "object" || typeof value === "function") && typeof value.then === "function";
    } catch {
      thenable = false;
    }
    if (thenable) {
      return Promise.resolve(value).then(
        (resolved) => Object.freeze({ ok: true, value: resolved }),
        (error) => refusalOf(error, base),
      );
    }
    return Object.freeze({ ok: true, value });
  } catch (error) {
    return refusalOf(error, base);
  }
}

/**
 * Parse a JSON artifact fail-closed. A parse error (or a non-text artifact) is a refusal with a
 * sanitised receipt: the artifact's text is never echoed and never recorded.
 * @param {unknown} text The artifact text.
 * @param {object} [context] `{ intentId, labels, surface }`
 */
export function parseArtifact(text, context = {}) {
  const ctx = readContext(context);
  try {
    if (typeof text !== "string") throw new TypeError("artifact is not text");
    return Object.freeze({ ok: true, value: JSON.parse(text) });
  } catch (error) {
    return refusalOf(error, {
      ...ctx,
      surface: ctx.surface === undefined ? "parse-artifact" : ctx.surface,
      failureClass: FAILURE_CLASSES.PARSE_ERROR,
    });
  }
}

/**
 * Resolve an outbound destination fail-closed. An absent, unparsable or credentialed target is
 * refused as `unknown-destination`; the refusal carries the credential-free origin only.
 * @param {unknown} target A URL string, or an object with `href` / `url`.
 * @param {string} [base] The base a relative target resolves against (`engine.originUrl`).
 * @param {object} [context] `{ intentId, labels, surface }`
 */
export function resolveDestination(target, base, context = {}) {
  const ctx = readContext(context);
  const surface = ctx.surface === undefined ? "resolve-destination" : ctx.surface;
  const refuseUnknown = (destinationOrigin) =>
    refusalFrom(FAILURE_CLASSES.UNKNOWN_DESTINATION, { ...ctx, surface, destinationOrigin });

  let raw = null;
  try {
    if (typeof target === "string") raw = target;
    else if (target && typeof target.href === "string") raw = target.href;
    else if (target && typeof target.url === "string") raw = target.url;
  } catch {
    raw = null;
  }
  if (typeof raw !== "string" || raw.length === 0) return refuseUnknown("");

  let url;
  try {
    url = typeof base === "string" && base.length > 0 ? new URL(raw, base) : new URL(raw);
  } catch {
    return refuseUnknown("");
  }
  // A credential belongs in an authorization mechanism, never in a destination URL — and a
  // destination we cannot name without its credential is a destination we cannot record.
  if ((typeof url.username === "string" && url.username.length > 0) || (typeof url.password === "string" && url.password.length > 0)) {
    return refuseUnknown(url.origin);
  }
  const origin = url.origin && url.origin !== "null" ? url.origin : "";
  if (origin === "") return refuseUnknown("");
  return Object.freeze({ ok: true, origin });
}

// ---------------------------------------------------------------------------------------------
// Installing on a runtime engine instance

/** The request target of a `fetch` call, without reading anything else. */
function targetOf(input) {
  try {
    if (typeof input === "string") return input;
    if (input && typeof input.href === "string") return input.href;
    if (input && typeof input.url === "string") return input.url;
    return null;
  } catch {
    return null;
  }
}

/** True when a response declares a JSON body (`application/json` or `+json`). */
function isJsonResponse(response) {
  try {
    if (!response || typeof response !== "object") return false;
    const headers = response.headers;
    const type = headers && typeof headers.get === "function" ? headers.get("content-type") : null;
    if (typeof type !== "string") return false;
    const media = type.split(";")[0].trim().toLowerCase();
    return media === "application/json" || media.endsWith("+json");
  } catch {
    return false;
  }
}

/**
 * Install the fail-closed error layer on one runtime engine instance and the global fetch.
 *
 * @param {object} engine The reachable `Engine` instance (never a module binding).
 * @param {object} [options] The options of `adapters/enforcement` (`manifest`, `network`,
 *   `policy`, `intentId`, `fieldLabels`, `destinations`, `fetchHost`).
 * @returns {object} A controller with `receipts`, `refusals`, `enforcement`, `installed`,
 *   `attributions`, `intents()`, `open()`, `filterSlyData()`, `uninstall()`.
 */
export function installFailClosed(engine, options = {}) {
  if (!engine || typeof engine !== "object") {
    throw new TypeError("installFailClosed: a runtime engine instance is required.");
  }
  const existing = engine[INSTALLED];
  if (existing && existing.installed) return existing;

  const opts = isPlainObject(options) ? options : {};
  const fetchHost = opts.fetchHost || globalThis;
  const intentBase = typeof opts.intentId === "string" ? opts.intentId : "";
  const baseContext = { intentId: intentBase, labels: [] };
  const receipts = [];
  const refusals = [];
  const restores = [];

  const originals = {
    resolveRemote: engine.resolveRemote,
    resolveMcp: engine.resolveMcp,
    loadTop: engine.loadTop,
    runTurn: engine.runTurn,
    compile: engine._compile,
    onConsent: engine.onConsent,
    onActionConfirm: engine.onActionConfirm,
    onLinkRequired: engine.onLinkRequired,
    fetch: fetchHost && typeof fetchHost.fetch === "function" ? fetchHost.fetch : null,
  };

  function recordRefusal(refusal) {
    pushRecord(refusals, refusal);
    pushRecord(receipts, refusal.receipt);
    return refusal;
  }

  function fail(surface, failureClass, context = {}) {
    return recordRefusal(refusalFrom(failureClass, { ...baseContext, ...context, surface }));
  }

  // --- 1. the mediation adapter, installed inside the guard ---------------------------------

  let enforcement = null;
  const installOutcome = guard("install-enforcement", baseContext, () =>
    installEnforcement(engine, {
      manifest: opts.manifest,
      network: opts.network,
      policy: opts.policy,
      intentId: opts.intentId,
      fieldLabels: opts.fieldLabels,
      destinations: opts.destinations,
      fetchHost,
    }),
  );
  if (installOutcome.ok) enforcement = installOutcome.value;
  else recordRefusal(installOutcome);

  // Refusal-only mode: the mediation adapter is unavailable, so NOTHING may leave the engine.
  const refusalOnly = enforcement === null;
  if (refusalOnly) {
    engine.resolveRemote = originals.resolveRemote;
    engine.resolveMcp = originals.resolveMcp;
    if (fetchHost && originals.fetch !== null) fetchHost.fetch = originals.fetch;
  }

  const inner = {
    resolveRemote: engine.resolveRemote,
    resolveMcp: engine.resolveMcp,
    loadTop: engine.loadTop,
    runTurn: engine.runTurn,
    compile: engine._compile,
    fetch: fetchHost && typeof fetchHost.fetch === "function" ? fetchHost.fetch : null,
  };

  /** Call one surface: a raised refusal passes through; any other failure becomes our refusal. */
  async function callSurface(surface, context, fn) {
    try {
      return await fn();
    } catch (error) {
      if (isRaisedRefusal(error)) throw error;
      throw new FailClosedRefusal(recordRefusal(refusalOf(error, { ...baseContext, ...context, surface })));
    }
  }

  // --- 2. outbound destinations: resolveRemote / resolveMcp --------------------------------

  engine.resolveRemote = async function failClosedResolveRemote(ref, chain, parentSpan, sourceManifest, sourceBase) {
    const base = sourceBase !== undefined ? sourceBase : engine.top ? engine.top.base : engine.originUrl;
    const resolved = resolveDestination(targetOf(ref), base, { ...baseContext, surface: "resolve-remote" });
    if (!resolved.ok) throw new FailClosedRefusal(recordRefusal(resolved));
    if (refusalOnly) throw new FailClosedRefusal(fail("resolve-remote", FAILURE_CLASSES.ADAPTER_EXCEPTION));
    return callSurface("resolve-remote", { destinationOrigin: resolved.origin }, () =>
      inner.resolveRemote.apply(engine, [ref, chain, parentSpan, sourceManifest, sourceBase]),
    );
  };
  restores.push(() => {
    engine.resolveRemote = inner.resolveRemote;
  });

  engine.resolveMcp = async function failClosedResolveMcp(ref, parentSpan, slyData, sourceManifest) {
    const resolved = resolveDestination(targetOf(ref), engine.originUrl, { ...baseContext, surface: "resolve-mcp" });
    if (!resolved.ok) throw new FailClosedRefusal(recordRefusal(resolved));
    if (refusalOnly) throw new FailClosedRefusal(fail("resolve-mcp", FAILURE_CLASSES.ADAPTER_EXCEPTION));
    return callSurface("resolve-mcp", { destinationOrigin: resolved.origin }, () =>
      inner.resolveMcp.apply(engine, [ref, parentSpan, slyData, sourceManifest]),
    );
  };
  restores.push(() => {
    engine.resolveMcp = inner.resolveMcp;
  });

  // --- 3. the fetch catch-all: destination check, JSON body validation ----------------------

  async function failClosedFetch(input, init) {
    const resolved = resolveDestination(targetOf(input), engine.originUrl, { ...baseContext, surface: "fetch" });
    if (!resolved.ok) throw new FailClosedRefusal(recordRefusal(resolved));
    if (refusalOnly) throw new FailClosedRefusal(fail("fetch", FAILURE_CLASSES.ADAPTER_EXCEPTION));
    if (typeof inner.fetch !== "function") {
      throw new FailClosedRefusal(fail("fetch", FAILURE_CLASSES.ADAPTER_EXCEPTION, { destinationOrigin: resolved.origin }));
    }

    const response = await callSurface("fetch", { destinationOrigin: resolved.origin }, () =>
      inner.fetch.call(fetchHost, input, init),
    );

    // A JSON body that does not parse is refused here, before the runtime's own JSON.parse can
    // quote a snippet of it into an error message or a trace entry. The original Response is
    // returned untouched; only the clone is read, and only for a JSON content type.
    if (isJsonResponse(response)) {
      const bodyContext = { destinationOrigin: resolved.origin };
      let text;
      try {
        text = await response.clone().text();
      } catch (error) {
        if (isRaisedRefusal(error)) throw error;
        throw new FailClosedRefusal(recordRefusal(refusalOf(error, { ...baseContext, ...bodyContext, surface: "fetch-body" })));
      }
      if (text.length > 0) {
        try {
          JSON.parse(text);
        } catch (error) {
          throw new FailClosedRefusal(
            recordRefusal(
              refusalOf(error, {
                ...baseContext,
                ...bodyContext,
                surface: "fetch-body",
                failureClass: FAILURE_CLASSES.PARSE_ERROR,
              }),
            ),
          );
        }
      }
    }
    return response;
  }

  if (fetchHost) fetchHost.fetch = failClosedFetch;
  restores.push(() => {
    if (fetchHost) fetchHost.fetch = inner.fetch;
  });

  // --- 4. compile and turn surfaces, so a raw error never reaches `trace.fail()` -------------

  engine.loadTop = async function failClosedLoadTop(...args) {
    if (refusalOnly) throw new FailClosedRefusal(fail("load-top", FAILURE_CLASSES.ADAPTER_EXCEPTION));
    return callSurface("load-top", {}, () => inner.loadTop.apply(engine, args));
  };
  restores.push(() => {
    engine.loadTop = inner.loadTop;
  });

  engine._compile = async function failClosedCompile(...args) {
    if (refusalOnly) throw new FailClosedRefusal(fail("compile", FAILURE_CLASSES.ADAPTER_EXCEPTION));
    return callSurface("compile", {}, () => inner.compile.apply(engine, args));
  };
  restores.push(() => {
    engine._compile = inner.compile;
  });

  engine.runTurn = async function failClosedRunTurn(...args) {
    if (refusalOnly) throw new FailClosedRefusal(fail("run-turn", FAILURE_CLASSES.ADAPTER_EXCEPTION));
    return callSurface("run-turn", {}, () => inner.runTurn.apply(engine, args));
  };
  restores.push(() => {
    engine.runTurn = inner.runTurn;
  });

  // --- 5. the consent hooks: an unset or throwing hook refuses ------------------------------

  const HOOK_REFUSAL_ANSWER = Object.freeze({
    onConsent: "decline",
    onActionConfirm: false,
    onLinkRequired: null,
  });
  for (const hookName of Object.keys(HOOK_REFUSAL_ANSWER)) {
    const refusalAnswer = HOOK_REFUSAL_ANSWER[hookName];
    const innerHook = engine[hookName];
    const wrapper = async function failClosedHook(...args) {
      const context = { ...baseContext, surface: hookName };
      if (typeof innerHook !== "function") {
        recordRefusal(refusalFrom(FAILURE_CLASSES.ADAPTER_EXCEPTION, context));
        return refusalAnswer;
      }
      const outcome = await guard(hookName, context, () => innerHook.apply(engine, args));
      if (outcome.ok) return outcome.value;
      recordRefusal(outcome);
      return refusalAnswer;
    };
    engine[hookName] = wrapper;
    restores.push(() => {
      engine[hookName] = innerHook;
    });
  }

  // --- 6. the controller -------------------------------------------------------------------

  function open(destination) {
    const context = { ...baseContext, surface: "open" };
    if (!enforcement) return recordRefusal(refusalFrom(FAILURE_CLASSES.ADAPTER_EXCEPTION, context));
    const outcome = guard("open", context, () => enforcement.open(destination));
    return outcome.ok ? outcome.value : recordRefusal(outcome);
  }

  function filterSlyData(origin, slyData) {
    const context = { ...baseContext, surface: "filter-sly-data" };
    if (!enforcement) {
      recordRefusal(refusalFrom(FAILURE_CLASSES.ADAPTER_EXCEPTION, context));
      return Object.freeze({ slyData: Object.freeze({}), dropped: Object.freeze([]) });
    }
    const outcome = guard("filter-sly-data", context, () => enforcement.filterSlyData(origin, slyData));
    if (outcome.ok) return outcome.value;
    recordRefusal(outcome);
    return Object.freeze({ slyData: Object.freeze({}), dropped: Object.freeze([]) });
  }

  let installed = true;

  const controller = {
    receipts,
    refusals,
    enforcement,
    get installed() {
      return installed;
    },
    get attributions() {
      return enforcement ? enforcement.attributions : Object.freeze([]);
    },
    intents() {
      return enforcement ? enforcement.intents() : [];
    },
    open,
    filterSlyData,
    uninstall() {
      if (!installed) return;
      installed = false;
      for (const restore of restores.reverse()) restore();
      if (enforcement && typeof enforcement.uninstall === "function") enforcement.uninstall();
      if (engine[INSTALLED] === controller) delete engine[INSTALLED];
    },
  };

  engine[INSTALLED] = controller;
  return controller;
}
