// scenario/origin-b/mcp-backend.js — the serverless MCP backend of origin B (spec S3 / T-032).
//
// One MCP tool only (S-p, extending S-d): the single idempotent write of S-k, keyed by the
// capability identifier. The read path is origin B's declarative network through the mediated
// runtime fetch, not a second tool. The backend validates every presented attenuated
// authorization independently (SEC-08, INV-18) and never trusts client state (INV-19): a
// client-side `allowed: true` claim, a caller-supplied key, clock, revocation list or claims are
// ignored; the pinned root public key, the expected recipient origin/action/purpose, the clock
// and the revocation list come from the backend's own configuration.
//
// Contracts: docs/contracts.md row `MCP validator`
//   validateAuthorization(authorization, requestDigest, publicKey, now, list, seenNonces)
// plus `admitWrite(capability, requestDigest, store, operation)`:
//   INV-18 fail-closed independent validation (delegation verifyAuthorization + core/revocation);
//   INV-19 no trust in client state;
//   INV-20 read nonce refused inside the validity window when the cache survived (CRY-06,
//          [L16]: module-scope cache lost on cold start; expiry is the outer bound);
//   INV-24 write admitted once per capability nonce bound to the request digest, and only when
//          idempotent by construction and keyed by the capability identifier (REV-09, S-k);
//   INV-25 a receipt is never accepted as an authorization, a capability or a nonce (RCP-08).
//
// The module is the offline-testable handler used by `functions/api/mcp.js` (the deployable
// Cloudflare Pages Function entry binds the published Biscuit wasm by hand, then delegates to
// this module). It imports no Node-only API: the wasm binding arrives through
// `core/attenuation/biscuit-core.js` (`getBiscuit`) when the entry or the Node test binds it.
//
// LIMITS (declared, not hidden):
//   - No durable replay store (S-k, [L21]): the seen-nonce cache and the write admission store
//     live in module/backend memory and are lost on cold start. Reads are best-effort and
//     bounded by expiry ([L16]); writes are admitted only as idempotent-by-construction
//     keyed operations.
//   - No durable outcome store: the original outcome of a capability is kept in memory for the
//     lifetime of the isolate; a cold start loses it, while the effect's idempotency remains
//     bounded by the capability's validity window.
//   - Bounded caches, fail-closed (R3-idempotency-eviction): each in-memory cache (seen-nonce,
//     write admission, idempotent outcomes) holds at most MAX_RECORDS (512) records per isolate
//     (configurable `maxRecords`). Expired nonce and write-admission entries are pruned first;
//     at capacity a new admission is refused `capacity-exceeded` instead of evicting a live
//     record, so an admitted capability's outcome is never forgotten inside the isolate's
//     lifetime and the replay window is never shortened below the token expiry.
//   - The root public key and revocation list are backend configuration (in production the
//     platform binding / pinned key of [P7]); the backend never reads a key from the request.
import { canonicalize, record } from "../../core/receipts/index.js";
import { RECORD_FIELDS, SIGNED_RECEIPT_FIELDS } from "../../core/receipts/index.js";
import { checkExpiry, checkStatus } from "../../core/revocation/index.js";
import { admitRead, admitWrite } from "../../core/policy/index.js";
import { sha256, toBase64Url, utf8Encode } from "../../core/attenuation/digest.js";
import { verifyChain } from "../../core/attenuation/index.js";
import { verifyAuthorization } from "../../adapters/delegation/index.js";

/** The MCP protocol version the browser runtime speaks (runtime/mcp.js). */
export const MCP_PROTOCOL_VERSION = Object.freeze("2025-06-18");

/** The single MCP endpoint path on origin B's Pages Function. */
export const MCP_PATH = Object.freeze("/api/mcp");

/** The action and purpose the single write tool is bound to (CRY-04). */
export const MCP_ACTION = Object.freeze("book");
export const MCP_PURPOSE = Object.freeze("booking");

/** The one and only MCP tool name (S-p: one tool schema, handler and test). */
export const MCP_TOOL_NAME = Object.freeze("book_relocation_visit");

/** Frozen reason codes returned by the backend envelope (shared names are reused verbatim). */
export const MCP_REASON_CODES = Object.freeze({
  AUTHORIZATION_MISSING: "authorization-missing",
  RECEIPT_NOT_AN_AUTHORIZATION: "receipt-not-an-authorization",
  MALFORMED_INPUT: "malformed-input",
  REQUEST_DIGEST_MISMATCH: "request-digest-mismatch",
  ORIGIN_MISMATCH: "origin-mismatch",
  ACTION_MISMATCH: "action-mismatch",
  PURPOSE_MISMATCH: "purpose-mismatch",
  CHAIN_INVALID: "chain-invalid",
  NOT_GRANTED: "not-granted",
  EXPIRED: "expired",
  NOT_YET_VALID: "not-yet-valid",
  REVOKED: "revoked",
  STATUS_UNKNOWN: "status-unknown",
  LIST_UNREACHABLE: "list-unreachable",
  NONCE_REPLAYED: "nonce-replayed",
  NON_IDEMPOTENT_WRITE: "non-idempotent-write",
  WRITE_NOT_KEYED_BY_CAPABILITY: "write-not-keyed-by-capability",
  UNKNOWN_TOOL: "unknown-tool",
  CONFIG_MISSING: "config-missing",
  CAPACITY_EXCEEDED: "capacity-exceeded",
});

const REASONS = MCP_REASON_CODES;

/** The single tool schema (one tool only; no second schema exists). */
export const MCP_TOOL = Object.freeze({
  name: MCP_TOOL_NAME,
  description:
    "Record one idempotent relocation visit booking keyed by the capability identifier. Requires an attenuated authorization bound to this origin, action \"book\" and purpose \"booking\"; the server validates it independently.",
  inputSchema: Object.freeze({
    type: "object",
    properties: Object.freeze({
      authorization: Object.freeze({
        type: "string",
        description: "Attenuated Biscuit authorization issued for this origin, action book, purpose booking.",
      }),
      visit_date: Object.freeze({ type: "string", description: "Requested visit date (YYYY-MM-DD)." }),
      destination_city: Object.freeze({ type: "string", description: "Destination city of the relocation." }),
      operation: Object.freeze({
        type: "object",
        description:
          "Optional write operation declaration. It must be a write idempotent by construction and keyed by the capability identifier; anything else is denied by the write gate.",
        properties: Object.freeze({
          effect: Object.freeze({ const: "write" }),
          idempotentByConstruction: Object.freeze({ type: "boolean" }),
          key: Object.freeze({ type: "string" }),
        }),
        required: Object.freeze(["effect", "idempotentByConstruction", "key"]),
      }),
    }),
    required: Object.freeze(["authorization", "visit_date", "destination_city"]),
  }),
});

const CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, mcp-protocol-version, mcp-session-id",
  "Cache-Control": "no-store",
});

const MAX_TEXT = 256;

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function boundedText(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT;
}

/** Trim an environment binding: a secret piped into the platform store may carry a line ending. */
function trimmedText(value) {
  return typeof value === "string" ? value.trim() : value;
}

/** An explicit instant as epoch milliseconds, or null (never the wall clock silently). */
function instantMs(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function recipientPeerOf(recipient, network) {
  if (isPlainObject(recipient) || typeof recipient !== "string") return recipient;
  try {
    const url = new URL(recipient);
    if (url.pathname && url.pathname !== "/") return recipient;
    const folder = typeof network === "string" && network.length > 0 ? network : "peer";
    return url.origin + "/" + folder;
  } catch {
    return recipient;
  }
}

function refusal(reasonCode, receipt) {
  return Object.freeze({
    ok: false,
    decision: "deny",
    reasonCode: typeof reasonCode === "string" && reasonCode.length > 0 ? reasonCode : REASONS.MALFORMED_INPUT,
    ...(receipt !== undefined ? { receipt } : {}),
  });
}

function okAuthorization(claims) {
  return Object.freeze({
    ok: true,
    decision: "allow",
    claims,
    capabilityId: claims.capabilityId,
    capabilityDigest: claims.capabilityDigest,
    binding: Object.freeze({ origin: claims.origin, action: claims.action, purpose: claims.purpose }),
    permits: claims.permits,
    hops: claims.hops,
  });
}

/** A receipt shape (`core/receipts` frozen fields), or a JSON string that parses as one. */
function receiptPresented(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length < 3 || trimmed[0] !== "{") return false;
    try {
      return receiptPresented(JSON.parse(trimmed));
    } catch {
      return false;
    }
  }
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  if (SIGNED_RECEIPT_FIELDS.every((field) => keys.includes(field))) return true;
  const markers = RECORD_FIELDS.filter((field) => field !== "nonce");
  let count = 0;
  for (const field of markers) if (keys.includes(field)) count += 1;
  return count >= 2;
}

/**
 * The canonical request digest of one tool call: only the recognised business arguments and the
 * optional operation declaration enter it. Client-side claims (`allowed`, `claims`, `decision`,
 * `permit`, `publicKey`, `now`, ...) are deliberately excluded, so they can neither change the
 * digest nor be trusted by the backend (INV-19).
 * @param {unknown} input the tool arguments object
 * @returns {string} base64url-unpadded SHA-256 digest of the RFC 8785 canonical request
 */
export function requestDigestOf(input) {
  const args = isPlainObject(input) ? input : {};
  const payload = {
    tool: MCP_TOOL_NAME,
    action: MCP_ACTION,
    purpose: MCP_PURPOSE,
    visit_date: typeof args.visit_date === "string" ? args.visit_date : null,
    destination_city: typeof args.destination_city === "string" ? args.destination_city : null,
  };
  if (Object.hasOwn(args, "operation")) {
    const operation = isPlainObject(args.operation) ? args.operation : {};
    payload.operation = {
      effect: typeof operation.effect === "string" ? operation.effect : null,
      idempotentByConstruction:
        operation.idempotentByConstruction === true
          ? true
          : operation.idempotentByConstruction === false
            ? false
            : null,
      key: typeof operation.key === "string" ? operation.key : null,
    };
  }
  try {
    return toBase64Url(sha256(utf8Encode(canonicalize(payload))));
  } catch {
    return "";
  }
}

/**
 * Independently validate one attenuated authorization (contracts docs/contracts.md row
 * `MCP validator`; INV-18, INV-19, INV-20, INV-25).
 *
 * The six contract arguments are `(authorization, requestDigest, publicKey, now, list,
 * seenNonces)`; an optional seventh `expected` context supplies the recipient origin, action,
 * purpose and issuer origin this backend is bound to (CRY-04). Without it the chain, expiry,
 * status, digest binding and replay are still enforced; with it the recipient binding is
 * enforced through `adapters/delegation.verifyAuthorization` and never taken from the request.
 *
 * @param {unknown} authorization
 * @param {unknown} requestDigest
 * @param {unknown} publicKey pinned Ed25519 root public key (`ed25519/<hex>`)
 * @param {unknown} now explicit instant (ISO 8601 or epoch ms)
 * @param {unknown} list the revocation list document, or null (fails closed `list-unreachable`)
 * @param {unknown} seenNonces caller-owned `Map` / `Set` / Map-like seen-nonce cache
 * @param {{recipient?: string, action?: string, purpose?: string, issuer?: string, lastSerial?: number}} [expected]
 * @returns {object} frozen `{ok: true, decision: "allow", claims, ...}` or a refusal
 */
export function validateAuthorization(authorization, requestDigest, publicKey, now, list, seenNonces, expected = {}) {
  try {
    if (!isPlainObject(expected)) return refusal(REASONS.MALFORMED_INPUT);
    if (!boundedText(requestDigest)) return refusal(REASONS.MALFORMED_INPUT);
    if (receiptPresented(authorization)) {
      return refusal(REASONS.RECEIPT_NOT_AN_AUTHORIZATION);
    }

    const nowMs = instantMs(now);
    if (nowMs === null) return refusal(REASONS.MALFORMED_INPUT);
    if (typeof publicKey !== "string" || publicKey.length === 0) return refusal(REASONS.MALFORMED_INPUT);

    const hasBinding =
      typeof expected.recipient === "string" &&
      expected.recipient.length > 0 &&
      typeof expected.action === "string" &&
      expected.action.length > 0 &&
      typeof expected.purpose === "string" &&
      expected.purpose.length > 0;

    const recipient = recipientPeerOf(expected.recipient, expected.network);
    if (hasBinding) {
      const verified = verifyAuthorization(authorization, {
        rootKey: publicKey,
        recipient,
        action: expected.action,
        purpose: expected.purpose,
        now,
        revocationList: list === null ? undefined : list,
      });
      if (!verified.ok) {
        return refusal(verified.reasonCode, verified.receipt);
      }
    }

    const chain = verifyChain(authorization, publicKey);
    if (!chain.ok) return refusal(chain.reasonCode);
    const claims = chain.claims;

    if (hasBinding) {
      if (claims.origin !== expected.recipient) return refusal(REASONS.ORIGIN_MISMATCH);
      if (claims.action !== expected.action) return refusal(REASONS.ACTION_MISMATCH);
      if (claims.purpose !== expected.purpose) return refusal(REASONS.PURPOSE_MISMATCH);
    }

    // CRY-06: the nonce is bound to the request digest it was issued for.
    if (claims.requestDigest !== requestDigest) {
      return refusal(REASONS.REQUEST_DIGEST_MISMATCH);
    }

    // CRY-05: expiry with the declared clock skew (core/revocation).
    const expiry = checkExpiry(claims, now);
    if (!expiry.ok) return refusal(expiry.reasonCode);

    // REV-01/REV-04: chain validity and status are separate; unknown or stale status refuses.
    const expectedIssuer = typeof expected.issuer === "string" && expected.issuer.length > 0
      ? expected.issuer
      : isPlainObject(list) && typeof list.issuer === "string"
        ? list.issuer
        : undefined;
    const status = checkStatus({
      revocationDigest: claims.capabilityDigest,
      list,
      now,
      expectedIssuer,
      lastSerial: expected.lastSerial,
    });
    if (!status.ok) return refusal(status.reasonCode);

    // CRY-06 / INV-20: a replayed read nonce inside the validity window is refused when the
    // cache survived; after exp the entry is forgotten (expiry is the outer bound).
    if (!boundedText(claims.jti)) return refusal(REASONS.MALFORMED_INPUT);
    const expMs = instantMs(claims.exp);
    if (expMs === null) return refusal(REASONS.MALFORMED_INPUT);
    const replay = admitRead(claims.jti, requestDigest, seenNonces, nowMs, expMs);
    if (!replay.ok) return refusal(replay.reasonCode);

    return okAuthorization(claims);
  } catch {
    // INV-18: fail closed, never throw.
    return refusal(REASONS.MALFORMED_INPUT);
  }
}

// --- the single MCP tool: one idempotent write keyed by the capability identifier -------------

/** Bounded record lists: a stateless function's memory must not grow without limit. */
const MAX_RECORDS = 512;

function positiveInt(value, fallback) {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/** Drop entries whose validity window has passed: they can never be validly presented again. */
function pruneExpired(store, expiry, nowMs) {
  for (const [key, expMs] of expiry) {
    if (!Number.isFinite(expMs) || expMs < nowMs) {
      store.delete(key);
      expiry.delete(key);
    }
  }
}

function sanitisedReceipt(reasonCode, nowMs) {
  try {
    return record(
      { intentId: "mcp-tool-call", decision: "deny", reasonCode, labelsInvolved: [] },
      { now: Number.isFinite(nowMs) ? nowMs : Date.now() },
    );
  } catch {
    return undefined;
  }
}

function toolRefusal(reasonCode, nowMs, receipt) {
  const used = receipt !== undefined ? receipt : sanitisedReceipt(reasonCode, nowMs);
  return Object.freeze({
    ok: false,
    decision: "deny",
    reasonCode,
    ...(used !== undefined ? { receipt: used } : {}),
  });
}

function outcomeFor(capabilityId, args) {
  const reference = toBase64Url(sha256(utf8Encode(capabilityId))).slice(0, 12);
  return Object.freeze({
    ok: true,
    decision: "allow",
    outcome: Object.freeze({
      status: "booked",
      booking_reference: "reloc-" + reference,
      visit_date: args.visit_date,
      destination_city: args.destination_city,
    }),
  });
}

function callTool(params, config, state) {
  const nowMs = instantMs(config.now) ?? Date.now();
  // Expired cache records can never be presented validly again (expiry is the outer bound):
  // drop them before staging, so the bounded capacity stays reusable and no probe copy carries
  // a dead entry forward.
  pruneExpired(state.seenNonces, state.nonceExpiry, nowMs);
  pruneExpired(state.writeStore, state.writeExpiry, nowMs);
  if (!isPlainObject(params)) return toolRefusal(REASONS.MALFORMED_INPUT, nowMs);
  if (params.name !== MCP_TOOL_NAME) return toolRefusal(REASONS.UNKNOWN_TOOL, nowMs);
  const args = isPlainObject(params.arguments) ? params.arguments : {};

  // A missing authorization is refused before anything else; client-side "allowed" claims are
  // never read (INV-19).
  if (args.authorization === undefined || args.authorization === null || args.authorization === "") {
    return toolRefusal(REASONS.AUTHORIZATION_MISSING, nowMs);
  }

  // Fail closed when the backend has no pinned root key or no expected issuer.
  if (typeof config.rootPublicKey !== "string" || config.rootPublicKey.length === 0) {
    return toolRefusal(REASONS.CONFIG_MISSING, nowMs);
  }
  if (!boundedText(config.origin) || !boundedText(config.action) || !boundedText(config.purpose)) {
    return toolRefusal(REASONS.CONFIG_MISSING, nowMs);
  }
  if (typeof config.issuer !== "string" || config.issuer.length === 0) {
    return toolRefusal(REASONS.CONFIG_MISSING, nowMs);
  }

  if (!boundedText(args.visit_date) || !boundedText(args.destination_city)) {
    return toolRefusal(REASONS.MALFORMED_INPUT, nowMs);
  }

  const digest = requestDigestOf(args);
  if (digest.length === 0) return toolRefusal(REASONS.MALFORMED_INPUT, nowMs);

  // Stage the seen-nonce cache: a refused request must leave the cache unchanged.
  const seenProbe = new Map(state.seenNonces);
  const auth = validateAuthorization(
    args.authorization,
    digest,
    config.rootPublicKey,
    config.now ?? nowMs,
    config.revocationList,
    seenProbe,
    {
      recipient: config.origin,
      action: config.action,
      purpose: config.purpose,
      issuer: config.issuer,
      lastSerial: config.lastSerial,
    },
  );
  if (!auth.ok) return toolRefusal(auth.reasonCode, nowMs, auth.receipt);

  const operation = Object.hasOwn(args, "operation")
    ? args.operation
    : { effect: "write", idempotentByConstruction: true, key: auth.capabilityId };

  // REV-09 / INV-24: the single write is admitted only when it is idempotent by construction
  // and keyed by the capability identifier; every other write is denied with no effect.
  const capability = Object.freeze({
    capabilityId: auth.capabilityId,
    nonce: auth.claims.jti,
    requestDigest: digest,
  });
  // Stage the write admission exactly like the nonce cache: a fail-closed refusal below must
  // record nothing.
  const writeProbe = new Map(state.writeStore);
  const admission = admitWrite(capability, digest, writeProbe, operation);
  if (!admission.ok) return toolRefusal(admission.reasonCode, nowMs);

  // --- bounded caches, fail-closed (R3-idempotency-eviction) ---------------------------------
  // A store at capacity refuses the new admission (`capacity-exceeded`) instead of evicting a
  // live record: an admitted capability's outcome is never forgotten inside the isolate's
  // lifetime, and the replay window is never shortened below the token expiry.
  const maxRecords = config.maxRecords;
  const expMs = instantMs(auth.claims.exp);

  const newNonces = [];
  for (const [nonce, entry] of seenProbe) {
    if (!state.seenNonces.has(nonce)) newNonces.push([nonce, entry]);
  }
  const newWriteKey = !state.writeStore.has(admission.key);
  const newOutcome = !state.outcomes.has(auth.capabilityId);

  // Fail closed when the bounded stores have no room; nothing is recorded and no effect runs.
  if (newOutcome && state.outcomes.size >= maxRecords) {
    return toolRefusal(REASONS.CAPACITY_EXCEEDED, nowMs);
  }
  if (newNonces.length > 0 && state.seenNonces.size + newNonces.length > maxRecords) {
    return toolRefusal(REASONS.CAPACITY_EXCEEDED, nowMs);
  }
  if (newWriteKey && state.writeStore.size >= maxRecords) {
    return toolRefusal(REASONS.CAPACITY_EXCEEDED, nowMs);
  }

  // The admitted invocation commits its new nonce(s) and its write-admission key; refusals
  // above never reach this point and leave the stores untouched.
  for (const [nonce, entry] of newNonces) {
    state.seenNonces.set(nonce, entry);
    if (expMs !== null) state.nonceExpiry.set(nonce, expMs);
  }
  if (newWriteKey) {
    state.writeStore.set(admission.key, writeProbe.get(admission.key));
    if (expMs !== null) state.writeExpiry.set(admission.key, expMs);
  }

  // Idempotent by construction keyed by the capability identifier: a replay for the same
  // capability returns the original outcome and creates no second effect.
  if (!newOutcome) return state.outcomes.get(auth.capabilityId);
  const result = outcomeFor(auth.capabilityId, args);
  state.outcomes.set(auth.capabilityId, result);
  state.effects += 1;
  return result;
}

// --- HTTP / JSON-RPC envelope (MCP 2025-06-18 over HTTP) --------------------------------------

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function rpcError(id, code, message, status = 200) {
  return jsonResponse({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, status);
}

function configFor(options, context) {
  let base;
  try {
    base = typeof options.resolveConfig === "function" ? options.resolveConfig(context) : options;
  } catch {
    base = {};
  }
  if (!isPlainObject(base)) base = {};
  const list =
    base.revocationList !== undefined
      ? base.revocationList
      : base.list !== undefined
        ? base.list
        : null;
  const rootPublicKey = trimmedText(base.rootPublicKey);
  const issuer = trimmedText(base.issuer);
  const origin = trimmedText(base.origin);
  const action = trimmedText(base.action);
  const purpose = trimmedText(base.purpose);
  return {
    rootPublicKey,
    issuer,
    revocationList: list,
    lastSerial: base.lastSerial,
    // The recipient origin is deployment configuration (`MCP_ORIGIN`) and is required
    // fail-closed: it never falls back to the request origin (INV-19, `[P7]`, T-035 follow-up).
    origin: boundedText(origin) ? origin : null,
    action: boundedText(action) ? action : MCP_ACTION,
    purpose: boundedText(purpose) ? purpose : MCP_PURPOSE,
    now: typeof base.now === "function" ? base.now() : trimmedText(base.now),
    maxRecords: positiveInt(base.maxRecords, MAX_RECORDS),
  };
}

/**
 * Create one MCP backend controller. All mutable state (the seen-nonce cache, the write
 * admission store and the idempotent outcomes) lives in this instance — module scope in a
 * stateless serverless function, lost on cold start ([L16], [L21]).
 *
 * @param {object} [options] `{rootPublicKey, issuer, revocationList, origin, action, purpose,
 *   now, lastSerial, maxRecords}` or `{resolveConfig(context)}` for a deployable Function
 *   reading `env`. `maxRecords` bounds each in-memory cache (default 512).
 * @returns {object} controller with `onRequestPost`, `onRequestGet`, `onRequestOptions`,
 *   `state` and the validator exports.
 */
export function createMcpBackend(options = {}) {
  const settings = isPlainObject(options) ? options : {};
  const state = {
    seenNonces: new Map(),
    writeStore: new Map(),
    outcomes: new Map(),
    nonceExpiry: new Map(),
    writeExpiry: new Map(),
    effects: 0,
  };

  async function handleRequest(request, context) {
    if (!request || typeof request.method !== "string") {
      return rpcError(null, -32600, "invalid request", 400);
    }
    if (request.method === "GET") {
      return jsonResponse({
        endpoint: MCP_PATH,
        protocol: MCP_PROTOCOL_VERSION,
        transport: "json-rpc-2.0-over-http",
        tools: [MCP_TOOL_NAME],
      });
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== "POST") {
      return jsonResponse({ error: "method not allowed" }, 405);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return rpcError(null, -32700, "parse error", 400);
    }
    if (!isPlainObject(body) || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
      return rpcError(isPlainObject(body) ? body.id : null, -32600, "invalid request", 400);
    }

    const isNotification = body.id === undefined || body.id === null;
    if (isNotification) {
      // notifications/initialized (and any other notification) is accepted without a result.
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    const id = body.id;
    const config = configFor(settings, context);

    if (body.method === "initialize") {
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: "relocation-service-mcp", version: "1.0.0" },
        },
      });
    }
    if (body.method === "tools/list") {
      return jsonResponse({ jsonrpc: "2.0", id, result: { tools: [MCP_TOOL] } });
    }
    if (body.method === "tools/call") {
      const payload = callTool(body.params, config, state);
      return jsonResponse({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          isError: payload.ok !== true,
        },
      });
    }
    return rpcError(id, -32601, "method not found");
  }

  return {
    state,
    validateAuthorization,
    requestDigestOf,
    tool: MCP_TOOL,
    onRequestGet(context) {
      return handleRequest(context?.request ?? new Request("http://localhost/api/mcp", { method: "GET" }), context);
    },
    onRequestPost(context) {
      return handleRequest(context?.request, context);
    },
    onRequestOptions(context) {
      return handleRequest(context?.request ?? new Request("http://localhost/api/mcp", { method: "OPTIONS" }), context);
    },
    handleRequest,
  };
}
