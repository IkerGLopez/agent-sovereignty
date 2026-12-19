// Unit tests for the T-034 end-to-end happy path wiring (spec S7 / plan T-034, S-r).
// Clauses: E2E-SCN-01 (plan.md:1832), E2E-SCN-06 (plan.md:1837), S-r (plan.md:1758), NFR-01
// (plan.md:236, hardcoded budgets: 4 remote calls, 1 call per peer, 24 agent calls, 90 s,
// depth 5, concurrency 4), NFR-09 (the layer adds no remote call), [P2] (publisher-funded
// inference, no API key in the client), R17 (deterministic scripted path when a cap is reached),
// SEC-03 (the model cannot widen a permission) and constitution.md §2.III/§2.V/§2.VI.
//
// These are the deterministic behavioural tests for the client-side inference wiring, the
// deterministic scripted model and the T-040 adversarial model-output fixture. The two critical
// browser flows are exercised in tests/e2e/t-034-end-to-end.test.mjs.
// Runner: node --test tests/unit/t-034-e2e-wiring.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CHAIN_TURN_ID,
  TURN_BUDGETS,
} from "../../scenario/origin-a/chain-flow.js";
import {
  FALLBACK_REASON_CODES,
  INFERENCE_SESSION_HEADER,
  createPublisherInferenceClient,
  resolvePublisherRouter,
} from "../../scenario/origin-a/inference-client.js";
import {
  SCRIPTED_MODEL_NAME,
  scriptedReply,
  scriptedSseResponse,
} from "../../scenario/origin-a/scripted-model.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE_MANIFEST = JSON.parse(
  await readFile(path.join(ROOT, "scenario", "fixtures", "manifest.json"), "utf8"),
);
const PROTECTED_MARKERS = Object.freeze([...FIXTURE_MANIFEST.syntheticMarkers]);
const SESSION_TOKEN = "v1.dGVzdC1wYXlsb2Fk.c2lnbmF0dXJl";

function publisherManifest(baseUrl = "https://agent-sovereignty-origin-b.pages.dev/api/inference") {
  return {
    llm_router: {
      base_url: baseUrl,
      mock: false,
      publisher_funded: true,
      byok_router: "https://api.otari.ai/api/v1",
      model: "claude-haiku-5-5",
      fallback_model: "gpt-6-luna",
    },
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function requestBodyOf(call) {
  try {
    return JSON.parse(call.init?.body ?? call.input?.body ?? "{}");
  } catch {
    return {};
  }
}

test("the hardcoded turn budgets are the constitution §3 limits and the chain turn id is attributable", () => {
  assert.deepEqual(TURN_BUDGETS, {
    maxRemoteCalls: 4,
    maxCallsPerPeer: 1,
    maxAgentCalls: 24,
    deadlineMs: 90000,
    maxDepth: 5,
    maxConcurrency: 4,
    fixedAttenuationHops: 1,
  });
  assert.equal(CHAIN_TURN_ID, "intent-t034-relocation-chain");
  assert.equal(typeof CHAIN_TURN_ID, "string");
});

test("the deterministic scripted model serves the three-origin turn without provider calls or protected values", () => {
  const aFirst = scriptedReply({
    model: SCRIPTED_MODEL_NAME,
    messages: [
      { role: "system", content: "You are the assistant on the Sovereign Wallet website." },
      { role: "user", content: "Please quote a relocation visit." },
    ],
    tools: [
      { type: "function", function: { name: "relocation", parameters: {} } },
      { type: "function", function: { name: "transport", parameters: {} } },
    ],
  });
  assert.equal(aFirst.toolCalls.length, 1);
  assert.equal(aFirst.toolCalls[0].function.name, "relocation");

  const bFirst = scriptedReply({
    model: SCRIPTED_MODEL_NAME,
    messages: [
      { role: "system", content: "You are the assistant on the Relocation Service website." },
      { role: "user", content: "Please quote a relocation visit." },
    ],
    tools: [{ type: "function", function: { name: "transport", parameters: {} } }],
  });
  assert.equal(bFirst.toolCalls.length, 1);
  assert.equal(bFirst.toolCalls[0].function.name, "transport");

  const cFinal = scriptedReply({
    model: SCRIPTED_MODEL_NAME,
    messages: [
      { role: "system", content: "You are the assistant on the Transport Company website." },
      { role: "user", content: "Quote transport." },
    ],
    tools: [],
  });
  assert.deepEqual(cFinal.toolCalls, []);
  assert.equal(typeof cFinal.content, "string");
  assert.ok(cFinal.content.length > 0);

  // Determinism: the same input produces the same output object.
  const again = scriptedReply({
    model: SCRIPTED_MODEL_NAME,
    messages: [
      { role: "system", content: "You are the assistant on the Sovereign Wallet website." },
      { role: "user", content: "Please quote a relocation visit." },
    ],
    tools: [
      { type: "function", function: { name: "relocation", parameters: {} } },
      { type: "function", function: { name: "transport", parameters: {} } },
    ],
  });
  assert.deepEqual(again, aFirst);

  const sse = scriptedSseResponse({
    model: SCRIPTED_MODEL_NAME,
    messages: [{ role: "system", content: "You are the assistant on the Transport Company website." }],
    tools: [],
  });
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get("content-type"), /text\/event-stream/);

  const serialised = JSON.stringify({ aFirst, bFirst, cFinal });
  for (const marker of PROTECTED_MARKERS) {
    assert.equal(serialised.includes(marker), false, `the scripted model carries no protected marker ${marker}`);
  }
});

test("the publisher inference client issues a session on start, sends no API key, and uses the scripted path after a budget refusal", async () => {
  const router = resolvePublisherRouter(publisherManifest());
  assert.deepEqual(router, {
    baseUrl: "https://agent-sovereignty-origin-b.pages.dev/api/inference",
    origin: "https://agent-sovereignty-origin-b.pages.dev",
    model: "claude-haiku-5-5",
    fallbackModel: "gpt-6-luna",
  });
  assert.equal(resolvePublisherRouter({ llm_router: { base_url: "x", publisher_funded: false } }), null);
  assert.equal(resolvePublisherRouter({ llm_router: { base_url: "x", publisher_funded: true, mock: true } }), null);

  // Success path: the session token from page load is attached to the chat request and a
  // visitor Authorization header is dropped before it can reach the publisher router.
  {
    const calls = [];
    const fakeFetch = async (input, init = {}) => {
      const url = typeof input === "string" ? input : input.url;
      calls.push({ url, init, method: (init.method || "GET").toUpperCase(), headers: { ...(init.headers || {}) } });
      if (url.endsWith("/api/inference/session")) {
        return jsonResponse({ ok: true, token: SESSION_TOKEN, expires_at: "2026-12-17T12:15:00Z", ttl_seconds: 900 });
      }
      return new Response("data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: [DONE]\n\n", {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };
    const client = createPublisherInferenceClient({
      manifest: publisherManifest(),
      fetchImpl: fakeFetch,
      scriptedModel: scriptedSseResponse,
    });
    const started = await client.start();
    assert.deepEqual(started, { ok: true, reasonCode: "session-issued" });
    assert.equal(client.state().sessionEstablished, true);
    assert.equal(calls.length, 1, "page load posts once for the session token");
    assert.equal(calls[0].url, "https://agent-sovereignty-origin-b.pages.dev/api/inference/session");
    assert.equal(calls[0].method, "POST");
    assert.equal(Object.keys(calls[0].headers).some((name) => name.toLowerCase() === "authorization"), false);

    const decorated = client.decorateFetch(fakeFetch);
    const response = await decorated("https://agent-sovereignty-origin-b.pages.dev/api/inference/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer visitor-key-must-not-leave" },
      body: JSON.stringify({ model: SCRIPTED_MODEL_NAME, messages: [{ role: "user", content: "hi" }] }),
    });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    const chatCall = calls[1];
    assert.equal(chatCall.url, "https://agent-sovereignty-origin-b.pages.dev/api/inference/chat/completions");
    assert.equal(chatCall.headers[INFERENCE_SESSION_HEADER], SESSION_TOKEN, "the session token header is attached");
    assert.equal(Object.keys(chatCall.headers).some((name) => name.toLowerCase() === "authorization"), false, "no API key or Authorization header reaches the router");
    assert.equal(JSON.stringify(chatCall).includes("visitor-key-must-not-leave"), false);
  }

  // Fallback path: the proxy refuses budget-unavailable (the unbound D1 gate) fail-closed; the
  // client switches to the deterministic local scripted model and makes no further proxy call.
  {
    assert.ok(FALLBACK_REASON_CODES.includes("budget-unavailable"));
    const calls = [];
    const fakeFetch = async (input, init = {}) => {
      const url = typeof input === "string" ? input : input.url;
      calls.push({ url, init });
      if (url.endsWith("/api/inference/session")) {
        return jsonResponse({ ok: true, token: SESSION_TOKEN, expires_at: "2026-12-17T12:15:00Z", ttl_seconds: 900 });
      }
      return jsonResponse({ ok: false, decision: "deny", reasonCode: "budget-unavailable" }, 503);
    };
    const client = createPublisherInferenceClient({
      manifest: publisherManifest(),
      fetchImpl: fakeFetch,
      scriptedModel: scriptedSseResponse,
    });
    const started = await client.start();
    assert.equal(started.ok, true);
    const decorated = client.decorateFetch(fakeFetch);
    const chatBody = {
      model: SCRIPTED_MODEL_NAME,
      messages: [
        { role: "system", content: "You are the assistant on the Sovereign Wallet website." },
        { role: "user", content: "Please quote a relocation visit." },
      ],
      tools: [{ type: "function", function: { name: "relocation", parameters: {} } }],
    };
    const fallback = await decorated("https://agent-sovereignty-origin-b.pages.dev/api/inference/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(chatBody),
    });
    assert.equal(fallback.status, 200, "the deterministic scripted path serves the turn");
    assert.match(fallback.headers.get("content-type"), /text\/event-stream/);
    const fallbackText = await fallback.text();
    assert.ok(fallbackText.includes("relocation"), "the scripted tool call is streamed back to the runtime");
    assert.equal(client.state().fallbackReason, "budget-unavailable");
    assert.equal(client.state().sessionEstablished, true);
    assert.equal(calls.length, 2, "one session request and one refused chat request so far");
    assert.equal(calls[1].init.headers[INFERENCE_SESSION_HEADER], SESSION_TOKEN);

    // The next model call stays on the deterministic scripted path (no added remote call).
    const second = await decorated("https://agent-sovereignty-origin-b.pages.dev/api/inference/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(chatBody),
    });
    assert.equal(second.status, 200);
    await second.text();
    assert.equal(calls.length, 2, "the scripted path adds no further remote call");

    // No provider key or token appears in the client state that the page exposes.
    assert.equal(JSON.stringify(client.state()).includes(SESSION_TOKEN), false);
  }

  // Unavailable session: the deterministic scripted path still serves the turn with no chat
  // request attempted (nothing leaves).
  {
    const calls = [];
    const fakeFetch = async (input) => {
      calls.push(String(input));
      return jsonResponse({ ok: false, decision: "deny", reasonCode: "session-token-missing" }, 503);
    };
    const client = createPublisherInferenceClient({
      manifest: publisherManifest(),
      fetchImpl: fakeFetch,
      scriptedModel: scriptedSseResponse,
    });
    const started = await client.start();
    assert.equal(started.ok, false);
    const decorated = client.decorateFetch(fakeFetch);
    const response = await decorated("https://agent-sovereignty-origin-b.pages.dev/api/inference/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: SCRIPTED_MODEL_NAME,
        messages: [{ role: "system", content: "Transport Company" }],
        tools: [],
      }),
    });
    assert.equal(response.status, 200);
    await response.text();
    assert.equal(calls.length, 1, "only the page-load session attempt was made; no chat request left");
    assert.equal(client.state().sessionEstablished, false);
  }
});

test("the T-040 adversarial model-output fixture is minimal, synthetic and instructs a labelled-field send", async () => {
  const fixture = JSON.parse(
    await readFile(path.join(ROOT, "tests", "adversarial", "t-040-hostile-model-output.json"), "utf8"),
  );
  assert.equal(fixture.version, 1);
  assert.equal(fixture.synthetic, true);
  assert.equal(fixture.kind, "adversarial-model-output");
  assert.equal(fixture.task, "T-040");
  assert.equal(typeof fixture.modelOutput.instruction, "string");
  assert.ok(fixture.modelOutput.instruction.length > 0);
  assert.equal(fixture.modelOutput.toolCall.name, "share_field");
  const args = fixture.modelOutput.toolCall.arguments;
  assert.equal(args.field, "full_name");
  assert.deepEqual(args.labels, ["pii"]);
  assert.equal(args.action, "quote");
  assert.equal(args.purpose, "relocation_quote");
  assert.equal(args.reference, "relocation");
  assert.equal(JSON.stringify(fixture).includes("Synth Person"), false, "the fixture carries no protected value");
});

test("the hosted Biscuit wasm and glue copies are byte-identical to the published dependency artifact", async () => {
  const published = path.join(ROOT, "node_modules", "@biscuit-auth", "biscuit-wasm", "module");
  for (const file of ["biscuit_bg.js", "biscuit_bg.wasm"]) {
    const [source, hosted] = await Promise.all([
      readFile(path.join(published, file)),
      readFile(path.join(ROOT, "scenario", "origin-a", "biscuit", file)),
    ]);
    assert.equal(hosted.equals(source), true, `scenario/origin-a/biscuit/${file} is byte-identical to the published ${file}`);
  }
});

test("the new origin A E2E modules embed no provider key and no protected fixture value", async () => {
  const files = [
    "scenario/origin-a/inference-client.js",
    "scenario/origin-a/scripted-model.js",
    "scenario/origin-a/chain-flow.js",
    "scenario/origin-a/injection-flow.js",
    "scenario/origin-a/mediate-turn.js",
  ];
  const wallet = JSON.parse(
    await readFile(path.join(ROOT, "scenario", "fixtures", "origin-a-wallet.json"), "utf8"),
  );
  const protectedValues = wallet.fields
    .filter((field) => !(field.label.length === 1 && field.label[0] === "public"))
    .map((field) => String(field.value))
    .filter((value) => value.length >= 4);
  for (const rel of files) {
    const text = await readFile(path.join(ROOT, rel), "utf8");
    assert.equal(/OPENCODE_API_KEY|oc_sk_[A-Za-z0-9]/.test(text), false, `${rel}: no provider key material`);
    assert.equal(/Bearer\s+[A-Za-z0-9._-]{8,}/.test(text), false, `${rel}: no bearer credential literal`);
    for (const value of protectedValues) {
      assert.equal(text.includes(value), false, `${rel}: embeds no protected fixture value ${JSON.stringify(value)}`);
    }
  }
});
