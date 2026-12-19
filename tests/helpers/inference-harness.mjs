// tests/helpers/inference-harness.mjs — offline fixture for the T-036 inference proxy tests
// (spec S6). The real controller of `scenario/origin-b/inference-proxy.js` runs behind real
// `Request` / `Response` objects with an `env` object shaped like the deployed Pages Function
// bindings (`OPENCODE_API_KEY`, `INFERENCE_SESSION_SIGNING_KEY`, `INFERENCE_KILL_SWITCH`,
// `INFERENCE_DB`, optional limit overrides, `INFERENCE_NOW`), a D1-shaped fake and a counting
// fake provider fetch.
//
// The provider key and signing key used here are throwaway test values. They are not a provider
// credential and must never resemble one (SEC-SECRET-01 scans for key-shaped literals).

import {
  INFERENCE_D1_SCHEMA,
  createInferenceProxy,
  configFromEnv,
} from "../../scenario/origin-b/inference-proxy.js";
import { createFakeD1 } from "./d1-fake.mjs";

export const PROXY_ORIGIN = "https://agent-sovereignty-origin-b.pages.dev";
export const SESSION_URL = PROXY_ORIGIN + "/api/inference/session";
export const CHAT_URL = PROXY_ORIGIN + "/api/inference/chat/completions";
export const PROVIDER_KEY = "test-provider-key-not-a-credential";
export const SIGNING_KEY = "t036-test-signing-key-0123456789abcdef";
export const CLIENT_IP = "203.0.113.7";
export const NOW = "2026-12-17T12:00:00Z";
export const NOW_MS = Date.parse(NOW);

/** One fake provider response carrying the reported usage. */
export function completionPayload(usage = { prompt_tokens: 10, completion_tokens: 5 }) {
  return {
    id: "chatcmpl-test",
    object: "chat.completion",
    created: Math.floor(NOW_MS / 1000),
    model: "claude-haiku-5-5",
    choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
    usage: { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens, total_tokens: usage.prompt_tokens + usage.completion_tokens },
  };
}

/**
 * A counting fake provider fetch: records every call and answers with a chat completion.
 * @param {{usage?: object, delayMs?: number, status?: number, onCall?: Function, fail?: boolean}} [options]
 */
export function createProviderFetch(options = {}) {
  const calls = [];
  const state = {
    calls,
    usage: options.usage || { prompt_tokens: 10, completion_tokens: 5 },
    status: options.status || 200,
    delayMs: options.delayMs || 0,
    fail: options.fail === true,
    onCall: typeof options.onCall === "function" ? options.onCall : null,
  };
  state.fetch = async (url, init = {}) => {
    const call = {
      index: calls.length,
      url: String(url),
      method: init.method || "GET",
      headers: Object.fromEntries(new Headers(init.headers || {}).entries()),
      body: typeof init.body === "string" ? init.body : "",
    };
    calls.push(call);
    if (state.onCall) await state.onCall(call);
    if (state.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    if (state.fail) throw new Error("provider network down");
    const payload = completionPayload(state.usage);
    return new Response(JSON.stringify(payload), {
      status: state.status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return state;
}

/**
 * Build one proxy fixture: default env bindings, a D1-shaped fake, a counting provider fetch.
 * @param {{env?: object, failure?: Function, yieldMs?: number, provider?: object, db?: object}} [options]
 */
export function createProxyFixture(options = {}) {
  const db = options.db || createFakeD1({ schema: INFERENCE_D1_SCHEMA, failure: options.failure, yieldMs: options.yieldMs });
  const provider = options.provider || createProviderFetch();
  const env = {
    OPENCODE_API_KEY: PROVIDER_KEY,
    INFERENCE_SESSION_SIGNING_KEY: SIGNING_KEY,
    INFERENCE_KILL_SWITCH: "0",
    INFERENCE_NOW: NOW,
    INFERENCE_DB: db,
    ...(options.env || {}),
  };
  const proxy = createInferenceProxy({
    resolveConfig(context) {
      return configFromEnv(context && context.env);
    },
    fetchImpl: provider.fetch,
  });
  const context = (envOverrides) => ({ env: { ...env, ...(envOverrides || {}) } });
  return {
    db,
    provider,
    env,
    proxy,
    context,
    request(path, init) {
      return proxy.handleRequest(new Request(PROXY_ORIGIN + path, init), context());
    },
    async postJson(path, body, { token, ip = CLIENT_IP, env: envOverrides } = {}) {
      const headers = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
      if (token) headers["x-inference-session"] = token;
      const request = new Request(PROXY_ORIGIN + path, {
        method: "POST",
        headers,
        body: JSON.stringify(body === undefined ? {} : body),
      });
      return proxy.handleRequest(request, context(envOverrides));
    },
    async issueSession({ ip = CLIENT_IP, env: envOverrides } = {}) {
      const response = await this.postJson("/api/inference/session", {}, { ip, env: envOverrides });
      const body = await response.json();
      return { response, body, token: body.token, ip };
    },
    async chat({ token, ip = CLIENT_IP, body, env: envOverrides }) {
      const payload = body || {
        model: "claude-haiku-5-5",
        messages: [{ role: "user", content: "hello" }],
        max_tokens: 400,
      };
      return this.postJson("/api/inference/chat/completions", payload, { token, ip, env: envOverrides });
    },
  };
}
