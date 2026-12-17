// The three origins' manifests declare the publisher-funded inference proxy and the confirmed
// provider model ids (spec S6 / plan T-036; D-T008-1, D-T008-2, `[P2]`, `[P9]`, NFR-11).
// The exact model ids and the gateway path were confirmed against the live gateway at T-036:
// `claude-haiku-5-5` and `gpt-6-luna` are the ids the gateway accepts (the model list's
// canonical id `openai/gpt-6-luna` is refused by OpenCode Go as not included).
//
// Runner: node --test tests/unit/t-036-manifests.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  FALLBACK_MODEL,
  MAX_INPUT_TOKENS,
  MAX_OUTPUT_TOKENS,
  MAX_TOOL_CALLS_PER_SESSION,
  MAX_TURNS_PER_SESSION,
  PRIMARY_MODEL,
  PROVIDER_CHAT_URL,
  PROVIDER_SESSION_HEADER,
  INFERENCE_PROXY_PATHS,
  SESSION_TOKEN_VERSION,
} from "../../scenario/origin-b/inference-proxy.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PROXY_BASE_URL = "https://agent-sovereignty-origin-b.pages.dev/api/inference";

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function readText(file) {
  return readFile(file, "utf8");
}

test("the provider gateway, model ids and hard caps match D-T008-1 as confirmed live at T-036", () => {
  assert.equal(PROVIDER_CHAT_URL, "https://opencode.ai/inference/go/openai/v1/chat/completions");
  assert.equal(PROVIDER_SESSION_HEADER, "x-opencode-session");
  assert.equal(PRIMARY_MODEL, "claude-haiku-5-5");
  assert.equal(FALLBACK_MODEL, "gpt-6-luna");
  assert.equal(MAX_OUTPUT_TOKENS, 400);
  assert.equal(MAX_INPUT_TOKENS, 16000);
  assert.equal(MAX_TURNS_PER_SESSION, 8);
  assert.equal(MAX_TOOL_CALLS_PER_SESSION, 6);
  assert.equal(SESSION_TOKEN_VERSION, "v1");
  assert.deepEqual(INFERENCE_PROXY_PATHS, {
    base: "/api/inference",
    session: "/api/inference/session",
    chat: "/api/inference/chat/completions",
  });
});

test("the three manifests point their publisher-funded router at the proxy with the confirmed model ids", async () => {
  for (const origin of ["origin-a", "origin-b", "origin-c"]) {
    const manifest = await readJson(path.join(ROOT, "scenario", origin, "agent-manifest.json"));
    const router = manifest.llm_router;
    assert.equal(router.publisher_funded, true, origin + ": the site pays, the visitor needs no key");
    assert.equal(router.base_url, PROXY_BASE_URL, origin + ": the default router is the inference proxy");
    assert.equal(router.mock, false, origin + ": the proxy is a real router");
    assert.equal(router.model, PRIMARY_MODEL, origin + ": the primary model id is declared");
    assert.equal(router.fallback_model, FALLBACK_MODEL, origin + ": the fallback model id is declared");
    assert.notEqual(router.byok_router, router.base_url, origin + ": a visitor key never reaches the site's proxy");
    assert.equal(router.byok_router, "https://api.otari.ai/api/v1", origin + ": the visitor BYOK router is unchanged");

    for (const file of ["agent-manifest.json", "agent-mcp.json", path.join(".well-known", "nsdeploy-agent.json"), path.join(".well-known", "nsdeploy.json")]) {
      const text = await readText(path.join(ROOT, "scenario", origin, file));
      assert.equal(text.includes("alibaba/qwen3.8-flash"), false, origin + "/" + file + " carries no placeholder model");
      assert.equal(text.includes("openai/gpt-6-luna"), false, origin + "/" + file + " carries the accepted fallback id only");
    }
  }
});

test("the deployable inference proxy Function is a route module with no provider key literal", async () => {
  const entry = await readText(path.join(ROOT, "functions", "api", "inference", "[[path]].js"));
  assert.ok(entry.includes("createInferenceProxy"));
  assert.ok(entry.includes("configFromEnv"));
  assert.ok(entry.includes("context.env"));
  assert.equal(/oc_sk_[A-Za-z0-9]{8,}/.test(entry), false, "no provider key literal");
  assert.equal(/biscuit_bg\.wasm|__wbg_set_wasm/.test(entry), false, "the proxy instantiates no wasm of its own");
});
