// IT-PROXY-02 — provider key custody and refusal cost (spec S6 / plan T-036; `[P2]`, NFR-11,
// CON-08, `[P7]`, `[D7]`). No provider key material exists in any client bundle, published
// artifact or repository file: the key is an encrypted binding of the Pages Function read only
// from `context.env`, and the Function is the only caller of the provider. A refused request
// makes zero provider calls, proven through the deployable Function entry with a counting
// provider fetch.
//
// Runner: node --test tests/integration/t-036-proxy-key-custody.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  INFERENCE_D1_SCHEMA,
  INFERENCE_REASON_CODES,
  PRIMARY_MODEL,
  PROVIDER_CHAT_URL,
  createInferenceProxy,
  configFromEnv,
} from "../../scenario/origin-b/inference-proxy.js";
import { createFakeD1 } from "../helpers/d1-fake.mjs";
import { createProviderFetch } from "../helpers/inference-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SKIP_DIRS = new Set([".git", "node_modules", ".wrangler", ".codegraph", ".atl"]);
const BINARY_EXTENSIONS = new Set([".wasm", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".zip"]);
const ENTRY_RELATIVE = "functions/api/inference/[[path]].js";
const ENTRY_URL = pathToFileURL(path.join(ROOT, ENTRY_RELATIVE)).href;

const PROVIDER_KEY_PATTERNS = [
  ["provider-key", /\boc_sk_[A-Za-z0-9_-]{12,}/],
  ["provider-key-assignment", /OPENCODE_API_KEY\s*=\s*["'][A-Za-z0-9_-]{8,}/],
  ["opencode-session-literal", /\bses_[A-Za-z0-9]{16,}/],
];

async function walk(relative, files) {
  const entries = await readdir(path.join(ROOT, relative), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walk(path.join(relative, entry.name), files);
      continue;
    }
    if (BINARY_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
    files.push(path.join(relative, entry.name).split(path.sep).join("/"));
  }
}

test("IT-PROXY-02 no provider key material exists in any repository file or client bundle", async () => {
  const files = [];
  await walk(".", files);
  assert.ok(files.length > 100, "the scan walked the repository (" + files.length + " files)");
  assert.ok(files.includes(ENTRY_RELATIVE), "the deployable inference proxy Function exists");

  const findings = [];
  for (const file of files) {
    let text;
    try {
      text = await readFile(path.join(ROOT, file), "utf8");
    } catch {
      continue;
    }
    for (const [pattern, regexp] of PROVIDER_KEY_PATTERNS) {
      if (regexp.test(text)) findings.push({ file, pattern });
    }
  }
  assert.deepEqual(findings, [], "no provider key material in the repository or in a client bundle");

  // The client bundle directories hold no provider credential path: the browser has no key and
  // no route to the provider other than the proxy. The one server-side controller module that
  // runs inside the Function (`scenario/origin-b/inference-proxy.js`) is the only file under
  // scenario/ allowed to name the binding `OPENCODE_API_KEY`; it holds no key value, and no
  // file under scenario/ names the provider gateway or the provider session header.
  const SERVER_CONTROLLER = "scenario/origin-b/inference-proxy.js";
  for (const root of ["scenario/origin-a", "scenario/origin-b", "scenario/origin-c"]) {
    const clientFiles = files.filter((file) => file.startsWith(root + "/"));
    assert.ok(clientFiles.length > 0, "the scan covered " + root);
    for (const file of clientFiles) {
      const text = await readFile(path.join(ROOT, file), "utf8");
      if (file !== SERVER_CONTROLLER) {
        assert.equal(text.includes("OPENCODE_API_KEY"), false, file + " names no provider key binding");
        assert.equal(text.includes("x-opencode-session"), false, file + " sends no provider session header");
        assert.equal(text.includes("go/openai/v1"), false, file + " does not call the provider gateway directly");
      }
    }
  }

  // The provider key is read from context.env only, inside the single Function / its controller.
  const entry = await readFile(path.join(ROOT, ENTRY_RELATIVE), "utf8");
  assert.ok(entry.includes("context.env"), "the Function reads its bindings from context.env");
  assert.ok(entry.includes("configFromEnv"), "the Function maps its env bindings through the offline-tested mapper");
  assert.ok(entry.includes("createInferenceProxy"), "the Function reuses the offline-tested controller");
  assert.ok(/export\s+function\s+onRequestPost/.test(entry), "the Function exports onRequestPost");
  assert.ok(/export\s+function\s+onRequestGet/.test(entry), "the Function exports onRequestGet");
  assert.ok(/export\s+function\s+onRequestOptions/.test(entry), "the Function exports onRequestOptions");
  const controller = await readFile(path.join(ROOT, "scenario", "origin-b", "inference-proxy.js"), "utf8");
  assert.ok(controller.includes("export function configFromEnv(env)"), "the controller maps the env binding object");
  assert.ok(controller.includes("source.OPENCODE_API_KEY"), "the controller reads the provider key from the env binding");
  assert.ok(controller.includes("context.env"), "the binding is documented as read from context.env");
  assert.equal(/oc_sk_[A-Za-z0-9]{8,}/.test(entry + controller), false, "no provider key literal in the Function");
});

test("IT-PROXY-02 a refused request makes zero provider calls through the deployable Function entry", async () => {
  const entry = await import(ENTRY_URL);
  const db = createFakeD1({ schema: INFERENCE_D1_SCHEMA });
  const provider = createProviderFetch();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  const countingFetch = async (...args) => {
    fetchCalls += 1;
    return provider.fetch(...args);
  };
  globalThis.fetch = countingFetch;
  const env = {
    OPENCODE_API_KEY: "test-provider-key-not-a-credential",
    INFERENCE_SESSION_SIGNING_KEY: "t036-test-signing-key-0123456789abcdef",
    INFERENCE_KILL_SWITCH: "0",
    INFERENCE_NOW: "2026-12-17T12:00:00Z",
    INFERENCE_DB: db,
  };
  const post = (pathname, body, headers = {}) =>
    entry.onRequestPost({
      request: new Request("https://agent-sovereignty-origin-b.pages.dev" + pathname, {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7", ...headers },
        body: JSON.stringify(body),
      }),
      env,
    });

  try {
    // Page load: the session endpoint issues a signed short-lived token.
    const sessionResponse = await post("/api/inference/session", {});
    assert.equal(sessionResponse.status, 200);
    const session = await sessionResponse.json();
    assert.ok(session.token);

    const chatBody = { model: PRIMARY_MODEL, messages: [{ role: "user", content: "hello" }], max_tokens: 400 };
    const refusals = [
      { name: "no session token", headers: {}, body: chatBody, reason: INFERENCE_REASON_CODES.SESSION_TOKEN_MISSING },
      { name: "output cap", headers: { "x-inference-session": session.token }, body: { ...chatBody, max_tokens: 401 }, reason: INFERENCE_REASON_CODES.OUTPUT_CAP_EXCEEDED },
      { name: "unknown model", headers: { "x-inference-session": session.token }, body: { ...chatBody, model: "alibaba/qwen3.8-flash" }, reason: INFERENCE_REASON_CODES.MODEL_NOT_ALLOWED },
    ];
    for (const refusal of refusals) {
      const response = await post("/api/inference/chat/completions", refusal.body, refusal.headers);
      assert.equal(response.status >= 400, true, refusal.name + " is refused");
      assert.deepEqual(await response.json(), { ok: false, decision: "deny", reasonCode: refusal.reason });
    }
    // Kill switch on: refused before any provider call.
    const killedResponse = await post("/api/inference/chat/completions", chatBody, { "x-inference-session": session.token });
    assert.equal(killedResponse.status, 200, "the control request is admitted");
    await killedResponse.json();
    assert.equal(provider.calls.length, 1, "the one admitted request is the only provider call");

    globalThis.fetch = countingFetch;
    const killEnv = { ...env, INFERENCE_KILL_SWITCH: "1" };
    const killed = await entry.onRequestPost({
      request: new Request("https://agent-sovereignty-origin-b.pages.dev/api/inference/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7", "x-inference-session": session.token },
        body: JSON.stringify(chatBody),
      }),
      env: killEnv,
    });
    assert.equal(killed.status, 503);
    assert.deepEqual(await killed.json(), { ok: false, decision: "deny", reasonCode: INFERENCE_REASON_CODES.KILL_SWITCH_ON });

    assert.equal(provider.calls.length, 1, "no refused request made a provider call");

    // The admitted call went to the declared gateway with the provider key from the binding and
    // the mandatory session header the proxy adds; the response leaks neither.
    const admitted = provider.calls[0];
    assert.equal(admitted.url, PROVIDER_CHAT_URL);
    assert.equal(admitted.headers.authorization, "Bearer test-provider-key-not-a-credential");
    assert.match(admitted.headers["x-opencode-session"], /^ses_[0-9a-f]{24}$/);
    const forwarded = JSON.parse(admitted.body);
    assert.equal(forwarded.stream, false);
    assert.equal(forwarded.max_tokens <= 400, true);

    const okResponse = await post("/api/inference/chat/completions", chatBody, { "x-inference-session": session.token });
    const okText = await okResponse.text();
    assert.equal(okResponse.status, 200);
    assert.equal(okText.includes("test-provider-key-not-a-credential"), false, "the response carries no provider key");
    assert.equal(okText.includes("x-opencode-session"), false, "the response carries no provider session header");
    assert.equal(JSON.stringify([...okResponse.headers]).includes("ses_"), false);
    assert.equal(provider.calls.length, 2, "the second admitted request is the second provider call");
    assert.equal(fetchCalls >= 2, true);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test("IT-PROXY-02 an unconfigured proxy fails closed: no provider key binding means no provider call", async () => {
  const provider = createProviderFetch();
  const db = createFakeD1({ schema: INFERENCE_D1_SCHEMA });
  const proxy = createInferenceProxy({
    resolveConfig(context) {
      return configFromEnv(context && context.env);
    },
    fetchImpl: provider.fetch,
  });
  const env = {
    INFERENCE_SESSION_SIGNING_KEY: "t036-test-signing-key-0123456789abcdef",
    INFERENCE_KILL_SWITCH: "0",
    INFERENCE_NOW: "2026-12-17T12:00:00Z",
    INFERENCE_DB: db,
  };
  const sessionResponse = await proxy.handleRequest(
    new Request("https://agent-sovereignty-origin-b.pages.dev/api/inference/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7" },
      body: "{}",
    }),
    { env },
  );
  const session = await sessionResponse.json();
  const response = await proxy.handleRequest(
    new Request("https://agent-sovereignty-origin-b.pages.dev/api/inference/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7", "x-inference-session": session.token },
      body: JSON.stringify({ model: PRIMARY_MODEL, messages: [{ role: "user", content: "hello" }], max_tokens: 400 }),
    }),
    { env },
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, decision: "deny", reasonCode: INFERENCE_REASON_CODES.CONFIG_MISSING });
  assert.equal(provider.calls.length, 0, "no provider call without the provider key binding");
  db.close();
});
