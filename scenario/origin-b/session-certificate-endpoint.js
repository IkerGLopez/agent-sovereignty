// scenario/origin-b/session-certificate-endpoint.js — the single session-certificate endpoint of
// origin B's existing serverless MCP peer (spec S5 / T-035; clauses CRY-08 plan.md:416, CRY-10
// plan.md:417, `[P8]` plan.md:2157; D-T028-1 and D-T009-2; contracts docs/contracts.md row
// `KeyLifecycle`, INV-26, §4 `[L20]`).
//
// One endpoint: `POST /api/session-certificate` (`SESSION_CERTIFICATE_ENDPOINT_PATH`) with the
// frozen request fields `{session_public_key, origin, action}` and the frozen response schema
// `CERTIFICATE_RESPONSE_FIELDS`. The publisher root private key arrives from the platform secret
// store through `context.env` (`SESSION_CERTIFICATE_ROOT_PRIVATE_KEY`), never from the request
// (`[P7]`/`[P8]`): the kid, issuer and lifetime are backend configuration too, and any extra
// request field is refused before anything is minted.
//
// The certificate authenticates a key and NOTHING ELSE (`CRY-10`, `INV-26`): it is minted with
// the shared Biscuit format and its own purpose (`session-certificate`), the response states
// `authenticated: false` and carries the `[L20]` notice, and this module imports no policy or
// mediation module, so no code path reads a certificate as a permission or a grant.
//
// LIMITS (declared, not hidden): the endpoint authenticates no person (`[L20]`); it issues one
// short-lived (at most CERTIFICATE_MAX_TTL_SECONDS = 900 s), narrowly scoped (one origin, one
// action) certificate for any browser's session public key; there is no refresh endpoint (the
// client re-issues on reload, S-m). The root private key lives only in the platform secret store
// as an encrypted binding and never appears in this file, a response, an error or a log.
// ---------------------------------------------------------------------------------------------

import {
  CERTIFICATE_MAX_TTL_SECONDS,
  CERTIFICATE_NOTICE,
  CERTIFICATE_REQUEST_FIELDS,
  CERTIFICATE_RESPONSE_FIELDS,
  SESSION_CERTIFICATE_ENDPOINT_PATH,
  mintSessionCertificate,
} from "../../adapters/key-lifecycle/index.js";
import { KID_PATTERN } from "../../core/crypto/trust-model.js";

export { SESSION_CERTIFICATE_ENDPOINT_PATH };

/** Frozen reason codes returned by the endpoint envelope (shared names are reused verbatim). */
export const SESSION_CERTIFICATE_REASON_CODES = Object.freeze({
  MALFORMED_INPUT: "malformed-input",
  CONFIG_MISSING: "config-missing",
  METHOD_NOT_ALLOWED: "method-not-allowed",
});

const REASONS = SESSION_CERTIFICATE_REASON_CODES;

const CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Cache-Control": "no-store",
});

const MAX_REQUEST_BYTES = 4096;

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function boundedText(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

/** Trim an environment binding: a secret piped into the platform store may carry a line ending. */
function trimmedText(value) {
  return typeof value === "string" ? value.trim() : value;
}

/** An explicit instant as epoch milliseconds, or null. */
function instantMs(value) {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** A lifetime of 1..900 s; anything else falls back to the frozen maximum (never over 900 s). */
function boundedTtlSeconds(value) {
  const number = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (Number.isInteger(number) && number > 0 && number <= CERTIFICATE_MAX_TTL_SECONDS) return number;
  return CERTIFICATE_MAX_TTL_SECONDS;
}

function hasExactKeys(object, fields) {
  const keys = Object.keys(object);
  return keys.length === fields.length && fields.every((field) => Object.hasOwn(object, field));
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

/** The only shape of a root private key binding the publisher secret store can carry. */
const ROOT_PRIVATE_KEY_PATTERN = /^ed25519-private\/[0-9a-f]{64}$/;

/**
 * A refusal is a sanitised, fixed-shape refusal: three fields and nothing else. Constitution
 * §2.VI — observability is never a disclosure channel — so no parse result, key format, binding
 * name, stack or internal error ever reaches the caller.
 */
function refusal(reasonCode, status) {
  const code = typeof reasonCode === "string" && reasonCode.length > 0 ? reasonCode : REASONS.MALFORMED_INPUT;
  return jsonResponse({ ok: false, decision: "deny", reasonCode: code }, status);
}

/**
 * Map one Pages Function `env` binding object to the endpoint configuration. The root private key
 * is an encrypted binding read only from `context.env`; it is never returned in a response.
 * @param {unknown} env
 */
export function sessionCertificateConfigFromEnv(env) {
  const source = env && typeof env === "object" ? env : {};
  return {
    rootPrivateKey: trimmedText(source.SESSION_CERTIFICATE_ROOT_PRIVATE_KEY),
    kid: trimmedText(source.SESSION_CERTIFICATE_KID),
    issuer: trimmedText(source.SESSION_CERTIFICATE_ISSUER),
    ttlSeconds: trimmedText(source.SESSION_CERTIFICATE_TTL_SECONDS),
    now: trimmedText(source.SESSION_CERTIFICATE_NOW),
  };
}

function resolveConfig(options, context) {
  let base;
  try {
    base = typeof options.resolveConfig === "function" ? options.resolveConfig(context) : options;
  } catch {
    base = {};
  }
  if (!isPlainObject(base)) base = {};
  return {
    rootPrivateKey: base.rootPrivateKey,
    kid: base.kid,
    issuer: base.issuer,
    ttlSeconds: base.ttlSeconds,
    now: typeof base.now === "function" ? base.now() : base.now,
  };
}

function configUsable(config) {
  return (
    typeof config.rootPrivateKey === "string" &&
    ROOT_PRIVATE_KEY_PATTERN.test(config.rootPrivateKey) &&
    typeof config.kid === "string" &&
    KID_PATTERN.test(config.kid) &&
    boundedText(config.issuer)
  );
}

/**
 * Create one session-certificate endpoint controller. The same handler runs offline in Node tests
 * and inside the deployable Cloudflare Pages Function `functions/api/session-certificate.js`.
 * @param {object} [options] `{rootPrivateKey, kid, issuer, ttlSeconds, now}` or
 *   `{resolveConfig(context)}` for a deployable Function reading `env`.
 */
export function createSessionCertificateEndpoint(options = {}) {
  const settings = isPlainObject(options) ? options : {};

  async function handleRequest(request, context) {
    if (!request || typeof request.method !== "string") {
      return refusal(REASONS.MALFORMED_INPUT, 400);
    }
    if (request.method === "GET") {
      // Public contract metadata only: the endpoint reports nothing about its bindings.
      return jsonResponse({
        endpoint: SESSION_CERTIFICATE_ENDPOINT_PATH,
        method: "POST",
        request_fields: CERTIFICATE_REQUEST_FIELDS,
        response_fields: CERTIFICATE_RESPONSE_FIELDS,
        authenticated: false,
        notice: CERTIFICATE_NOTICE,
        confersPermission: false,
      });
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== "POST") {
      return refusal(REASONS.METHOD_NOT_ALLOWED, 405);
    }

    let body;
    try {
      const text = await request.text();
      if (typeof text !== "string" || text.length > MAX_REQUEST_BYTES) {
        return refusal(REASONS.MALFORMED_INPUT, 400);
      }
      body = JSON.parse(text);
    } catch {
      return refusal(REASONS.MALFORMED_INPUT, 400);
    }
    if (!isPlainObject(body) || !hasExactKeys(body, CERTIFICATE_REQUEST_FIELDS)) {
      return refusal(REASONS.MALFORMED_INPUT, 400);
    }

    const config = resolveConfig(settings, context);
    if (!configUsable(config)) {
      return refusal(REASONS.CONFIG_MISSING, 503);
    }
    const nowMs = config.now === undefined || config.now === null ? Date.now() : instantMs(config.now);
    if (nowMs === null) return refusal(REASONS.CONFIG_MISSING, 503);
    const ttlSeconds = boundedTtlSeconds(config.ttlSeconds);
    const issuedAt = new Date(nowMs).toISOString();
    const exp = new Date(nowMs + ttlSeconds * 1000).toISOString();

    const minted = mintSessionCertificate({
      rootKey: config.rootPrivateKey,
      kid: config.kid,
      issuer: config.issuer,
      sessionPublicKey: body.session_public_key,
      origin: body.origin,
      action: body.action,
      issuedAt,
      exp,
    });
    if (!minted.ok) {
      // Sanitised, fixed-shape refusal: the caller learns the reason code and nothing about the
      // binding, the key material or the parsing path.
      return refusal(minted.reasonCode, 400);
    }

    // The frozen response schema, exact keys: no grant, no decision, no permit, no key material.
    return jsonResponse({
      certificate: minted.certificate,
      kid: minted.kid,
      issuer: minted.issuer,
      origin: minted.origin,
      action: minted.action,
      exp: minted.exp,
      session_key: minted.sessionKey,
      authenticated: false,
      notice: CERTIFICATE_NOTICE,
    });
  }

  return {
    handleRequest,
    onRequestGet(context) {
      return handleRequest(
        (context && context.request) || new Request("https://localhost" + SESSION_CERTIFICATE_ENDPOINT_PATH, { method: "GET" }),
        context,
      );
    },
    onRequestPost(context) {
      return handleRequest(context && context.request, context);
    },
    onRequestOptions(context) {
      return handleRequest(
        (context && context.request) || new Request("https://localhost" + SESSION_CERTIFICATE_ENDPOINT_PATH, { method: "OPTIONS" }),
        context,
      );
    },
  };
}
