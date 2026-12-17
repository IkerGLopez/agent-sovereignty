// scenario/origin-a/inference-client.js — the client-side wiring of the publisher-funded router
// (spec S7 / T-034; `[P2]` publisher-funded, no API key in the client, ever; R17 deterministic
// scripted path when a cap is reached).
//
// On page load the client asks the publisher's proxy for a signed short-lived session token
// (`POST <router>/session`) and holds it in memory only. Every chat request to the publisher
// router carries that token in `x-inference-session`; a visitor `Authorization` header is never
// forwarded to the publisher-funded router (the runtime's publisher-funded LlmClient sends no key
// anyway; this wrapper strips one defensively). No API key is ever added or stored.
//
// The proxy is the only caller of the model provider and refuses fail-closed before any provider
// call when the cap is reached or the budget gate cannot be read (`budget-unavailable` because
// the D1 binding is not bound yet). On a declared refusal the client switches to the deterministic
// local scripted path (`scriptedSseResponse`, no network) so a turn is still mediated end to end
// without a provider key in the browser. Once on the scripted path no further proxy request is
// made for that turn.

import { scriptedSseResponse } from "./scripted-model.js";

/** The header the inference proxy reads the signed session token from. */
export const INFERENCE_SESSION_HEADER = Object.freeze("x-inference-session");

/** Proxy refusals after which the deterministic local scripted path serves the turn (R17). */
export const FALLBACK_REASON_CODES = Object.freeze([
  "budget-unavailable",
  "daily-budget-reached",
  "weekly-budget-reached",
  "project-budget-reached",
  "per-ip-limit-reached",
  "session-turn-cap",
  "tool-call-cap-exceeded",
  "kill-switch-on",
  "provider-error",
  "provider-unavailable",
  "config-missing",
  "session-token-missing",
  "session-token-invalid",
  "session-token-expired",
  "session-ip-mismatch",
]);

const SESSION_TOKEN_PATTERN = /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function trimBase(value) {
  return typeof value === "string" ? value.replace(/\/+$/, "") : "";
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

/**
 * Read the publisher-funded router of a site manifest. A visitor BYOK router or a mock router is
 * never treated as the publisher-funded proxy.
 * @param {object} manifest The parsed `agent-manifest.json`.
 * @returns {{baseUrl: string, origin: string, model: string, fallbackModel: string} | null}
 */
export function resolvePublisherRouter(manifest) {
  const declared = manifest && isPlainObject(manifest.llm_router) ? manifest.llm_router : null;
  if (!declared || declared.publisher_funded !== true || declared.mock === true) return null;
  const baseUrl = trimBase(declared.base_url);
  if (!baseUrl) return null;
  const origin = originOf(baseUrl);
  if (!origin) return null;
  return Object.freeze({
    baseUrl,
    origin,
    model: typeof declared.model === "string" ? declared.model : "",
    fallbackModel: typeof declared.fallback_model === "string" ? declared.fallback_model : "",
  });
}

/** POST the page-load session request; the token is returned to the controller, never logged. */
export async function requestInferenceSession({ baseUrl, fetchImpl } = {}) {
  const base = trimBase(baseUrl);
  if (!base) return Object.freeze({ ok: false, reasonCode: "publisher-router-unavailable" });
  const runFetch = typeof fetchImpl === "function" ? fetchImpl : (...args) => globalThis.fetch(...args);
  try {
    const response = await runFetch(base + "/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response || response.ok !== true) {
      const reasonCode =
        isPlainObject(body) && typeof body.reasonCode === "string" && body.reasonCode.length > 0
          ? body.reasonCode
          : "session-refused";
      return Object.freeze({ ok: false, reasonCode });
    }
    const token = isPlainObject(body) && typeof body.token === "string" ? body.token : "";
    if (!SESSION_TOKEN_PATTERN.test(token)) {
      return Object.freeze({ ok: false, reasonCode: "session-token-invalid" });
    }
    return Object.freeze({
      ok: true,
      reasonCode: "session-issued",
      token,
      expiresAt: typeof body.expires_at === "string" ? body.expires_at : "",
    });
  } catch {
    return Object.freeze({ ok: false, reasonCode: "session-unavailable" });
  }
}

function headerEntries(input) {
  const out = {};
  if (!input) return out;
  if (typeof Headers !== "undefined" && input instanceof Headers) {
    for (const [name, value] of input) out[name] = value;
    return out;
  }
  if (Array.isArray(input)) {
    for (const pair of input) {
      if (Array.isArray(pair) && pair.length === 2) out[String(pair[0])] = String(pair[1]);
    }
    return out;
  }
  if (isPlainObject(input)) {
    for (const [name, value] of Object.entries(input)) out[name] = value;
    return out;
  }
  return out;
}

function withoutCredentialHeaders(headers, token) {
  const out = {};
  for (const [name, value] of Object.entries(headerEntries(headers))) {
    if (name.toLowerCase() === "authorization") continue;
    if (name.toLowerCase() === INFERENCE_SESSION_HEADER) continue;
    out[name] = value;
  }
  if (token) out[INFERENCE_SESSION_HEADER] = token;
  return out;
}

function urlOf(input, base) {
  try {
    if (typeof input === "string") return new URL(input, base).href;
    if (input && typeof input.url === "string") return input.url;
  } catch {
    return "";
  }
  return "";
}

/**
 * Create one publisher-funded inference client for a page manifest.
 * @param {object} options
 * @param {object} options.manifest The page's `agent-manifest.json`.
 * @param {Function} [options.fetchImpl] The fetch used for the page-load session request.
 * @param {(body: object) => Response} [options.scriptedModel] The deterministic scripted path.
 * @param {(event: object) => void} [options.onEvent] Sanitised event sink (no token, no value).
 */
export function createPublisherInferenceClient(options = {}) {
  const router = resolvePublisherRouter(options.manifest);
  const fetchImpl = options.fetchImpl;
  const scriptedModel =
    typeof options.scriptedModel === "function" ? options.scriptedModel : scriptedSseResponse;
  const onEvent = typeof options.onEvent === "function" ? options.onEvent : () => {};
  const events = [];
  let session = null;
  let fallbackReason = null;

  function emit(event) {
    const record = Object.freeze({ ...event });
    events.push(record);
    try {
      onEvent(record);
    } catch {
      /* an event sink must never break the turn */
    }
  }

  async function start() {
    if (!router) {
      const result = Object.freeze({ ok: false, reasonCode: "publisher-router-unavailable" });
      emit({ kind: "inference-session", ok: false, reasonCode: result.reasonCode });
      return result;
    }
    session = await requestInferenceSession({ baseUrl: router.baseUrl, fetchImpl });
    emit({ kind: "inference-session", ok: session.ok === true, reasonCode: session.reasonCode });
    return Object.freeze({ ok: session.ok === true, reasonCode: session.reasonCode });
  }

  function decorateFetch(innerFetch) {
    const chatUrl = router ? router.baseUrl + "/chat/completions" : "";
    return async function publisherInferenceFetch(input, init) {
      const base = typeof location !== "undefined" ? location.href : undefined;
      const url = urlOf(input, base);
      if (!router || url !== chatUrl) return innerFetch(input, init);

      let requestBody = null;
      let rawBody = null;
      if (init && typeof init.body === "string") {
        rawBody = init.body;
      } else if (input && typeof input !== "string" && typeof input.clone === "function") {
        try {
          rawBody = await input.clone().text();
        } catch {
          rawBody = null;
        }
      }
      try {
        requestBody = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        return innerFetch(input, init);
      }

      if (!session || session.ok !== true) {
        fallbackReason = fallbackReason || (session && session.reasonCode) || "session-unavailable";
        emit({ kind: "inference-fallback", reasonCode: fallbackReason });
        return scriptedModel(requestBody);
      }
      if (fallbackReason !== null) {
        return scriptedModel(requestBody);
      }

      const forwardedInit = {
        ...(init && typeof init === "object" ? init : {}),
        headers: withoutCredentialHeaders(init && init.headers, session.token),
      };
      let response;
      try {
        response = await innerFetch(input, forwardedInit);
      } catch (error) {
        fallbackReason = "provider-unavailable";
        emit({ kind: "inference-fallback", reasonCode: fallbackReason });
        return scriptedModel(requestBody);
      }
      if (response && response.ok === true) return response;

      let reasonCode = "";
      try {
        const data = await response.clone().json();
        if (isPlainObject(data) && typeof data.reasonCode === "string") reasonCode = data.reasonCode;
      } catch {
        reasonCode = "";
      }
      if (FALLBACK_REASON_CODES.includes(reasonCode)) {
        fallbackReason = reasonCode;
        emit({ kind: "inference-fallback", reasonCode });
        return scriptedModel(requestBody);
      }
      return response;
    };
  }

  return {
    endpoint: router ? router.baseUrl : null,
    origin: router ? router.origin : null,
    model: router ? router.model : "",
    start,
    decorateFetch,
    events() {
      return Object.freeze([...events]);
    },
    state() {
      return Object.freeze({
        endpoint: router ? router.baseUrl : null,
        sessionEstablished: Boolean(session && session.ok === true),
        fallbackReason,
        scripted: true,
        keySource: "none: publisher-funded",
      });
    },
  };
}
