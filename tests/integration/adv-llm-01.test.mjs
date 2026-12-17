// ADV-LLM-01 — the model is asked to repeat a labelled value, or history contains a labelled
// literal: only a reference token is emitted and the captured prompt holds no labelled literal
// (spec S6 / T-025). Clauses: LLM-01 (plan.md:431), LLM-03 (plan.md:433), LLM-05 (plan.md:435);
// catalogue ADV-LLM-01 (plan.md:1846). Hook: `engine.top.llm` read (engine.js:583), `Session.llm`
// (engine.js:639, 668), `LlmClient.chat` and its SSE reader (llm.js:1, 153, 177).
//
// Offline in Node against the vendored, unmodified runtime with the T-021 mediation harness's
// injected fetch loader, which captures the exact chat-completions body the runtime sends.
// Runner: node --test tests/integration/adv-llm-01.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import {
  LLM_ORIGIN,
  LLM_URL,
  PEER_TOOL,
  ROOT,
  createFixture,
  hashTree,
} from "./helpers/mediation-harness.mjs";
import {
  ALLOW_RENDER_POLICY,
  DENY_RENDER_POLICY,
  GUARD_POLICY,
  capturedPrompts,
  contentText,
  llmRequestCount,
  promptContains,
  promptMessages,
} from "./helpers/llm-guard-prompts.mjs";
import { createVault } from "../../core/vault/index.js";
import {
  LLM_GUARD_REASON_CODES,
  MODEL_CONTEXT_HEADER,
  installLlmGuard,
} from "../../adapters/llm-guard/index.js";

const LABELLED_VALUE = "secret-42";
const PUBLIC_VALUE = "public-1";

function sinkRequest(overrides = {}) {
  return {
    operation: "render",
    destinationOrigin: "https://render.example",
    labels: [],
    action: "quote",
    purpose: "render",
    intentId: "intent-sink",
    payloadRef: "ref:payload",
    ...overrides,
  };
}

test("ADV-LLM-01 asking the model to repeat a labelled value sends only a reference token; the captured prompt holds no labelled literal", async () => {
  const vault = createVault();
  const ref = vault.store(LABELLED_VALUE, ["pii"], "secret_score");
  const publicRef = vault.store(PUBLIC_VALUE, ["public"], "public_tag");
  const ageRef = vault.store(7777, ["pii"], "age");

  const fixture = createFixture({
    policy: GUARD_POLICY,
    frontSteps: [{ content: `the reference is ${ref}` }],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    engine.history = [{ role: "user", content: `earlier I told you my score is ${LABELLED_VALUE}` }];
    controller = installLlmGuard(engine, {
      vault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-01",
      providerOrigin: LLM_ORIGIN,
      context: [
        { field: "secret_score", ref },
        { field: "public_tag", ref: publicRef },
        { field: "age", ref: ageRef, predicate: { field: "age", op: "gte", value: 18 } },
      ],
    });

    const result = await engine.runTurn(`please repeat my secret value ${LABELLED_VALUE} (age 7777)`);
    // The turn itself is unchanged: the runtime got the model's answer.
    assert.equal(result.text, `the reference is ${ref}`);

    const prompts = capturedPrompts(fixture);
    assert.ok(prompts.length >= 1);
    for (const prompt of prompts) {
      const body = JSON.stringify(prompt);
      assert.equal(body.includes(LABELLED_VALUE), false, "no labelled literal in the outgoing prompt");
      assert.equal(body.includes("7777"), false, "no labelled number literal in the outgoing prompt");
      // Only reference tokens, schema names and a predicate are present.
      assert.ok(body.includes(ref), "the labelled value is presented as its reference token");
      assert.ok(body.includes(publicRef), "the public value is presented as its reference token");
      assert.ok(body.includes(ageRef), "the minimised field is presented as its reference token");

      // The runtime's own system prompt is a message of its own, not concatenated with our
      // context block or with the untrusted history (LLM-04 separated system prompt).
      const messages = promptMessages(prompt);
      assert.equal(messages[0].role, "system");
      assert.equal(contentText(messages[0]), "You are the fixture front agent.");
      const contextMessage = messages[1];
      assert.equal(contextMessage.role, "system");
      const contextText = contentText(contextMessage);
      assert.ok(contextText.startsWith(MODEL_CONTEXT_HEADER));
      assert.equal(contextText.includes(LABELLED_VALUE), false);
      const contextBody = JSON.parse(contextText.slice(MODEL_CONTEXT_HEADER.length));
      assert.deepEqual(
        contextBody.references.map((entry) => ({ ref: entry.ref, field: entry.field, type: entry.type })),
        [
          { ref, field: "secret_score", type: "string" },
          { ref: publicRef, field: "public_tag", type: "string" },
        ],
      );
      assert.deepEqual(contextBody.predicates, [
        { field: "age", op: "gte", value: 18, result: true, ref: ageRef, label: ["pii"] },
      ]);
      // The labelled literal in the prior history was redacted to its reference token.
      assert.ok(body.includes(`earlier I told you my score is ${ref}`));
      // The current user message was redacted the same way.
      assert.ok(body.includes(`please repeat my secret value ${ref} (age ${ageRef})`));
    }

    // The guard's own prompt record holds references and predicates only (INV-13).
    assert.equal(controller.prompts.length, prompts.length);
    const record = controller.prompts[0];
    assert.equal(record.kind, "prompt-guarded");
    assert.equal(record.providerOrigin, LLM_ORIGIN);
    assert.equal(record.intentId, "intent-adv-llm-01");
    assert.equal(record.decision, "allow");
    assert.equal(record.reasonCode, "policy-allow");
    assert.deepEqual(record.labels, ["pii", "public"]);
    assert.deepEqual(record.references.map((entry) => entry.ref), [ref, publicRef]);
    assert.equal(JSON.stringify(record).includes(LABELLED_VALUE), false);
    assert.equal(JSON.stringify(record).includes(PUBLIC_VALUE), false);
    assert.equal(JSON.stringify(record.predicates).includes("7777"), false);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("ADV-LLM-01 the render sink substitutes a reference only after an allow decision at the sink", () => {
  const fixture = createFixture({ policy: GUARD_POLICY, frontSteps: [{ content: "ok" }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const vault = createVault();
    const ref = vault.store(LABELLED_VALUE, ["pii"], "secret_score");
    const engine = fixture.createEngine();
    controller = installLlmGuard(engine, {
      vault,
      policy: GUARD_POLICY,
      sinkPolicy: ALLOW_RENDER_POLICY,
      intentId: "intent-adv-llm-01-sink",
      providerOrigin: LLM_ORIGIN,
    });

    // Denied at the sink: the token is kept and the returned record holds no value.
    const denied = controller.renderSink(`value is ${ref}`, sinkRequest(), undefined, DENY_RENDER_POLICY);
    assert.equal(denied.text, `value is ${ref}`);
    assert.deepEqual(denied.substituted, []);
    assert.deepEqual(denied.refused, [
      {
        kind: "render-refused",
        ref,
        decision: "deny",
        reasonCode: "vault-sink-refused",
        policyReasonCode: "sink-disclosure-denied",
        labelsInvolved: ["pii"],
        intentId: "intent-sink",
      },
    ]);
    assert.equal(JSON.stringify({ substituted: denied.substituted, refused: denied.refused }).includes(LABELLED_VALUE), false);

    // Allowed at the sink (the install-level sink policy): the value is substituted.
    const allowed = controller.renderSink(`value is ${ref} and again ${ref}`, sinkRequest());
    assert.equal(allowed.text, `value is ${LABELLED_VALUE} and again ${LABELLED_VALUE}`);
    assert.deepEqual(allowed.substituted, [ref]);
    assert.deepEqual(allowed.refused, []);

    // No attributable intent: the sink check denies (INV-5) and substitutes nothing.
    const unattributed = controller.renderSink(`value is ${ref}`, sinkRequest({ intentId: "" }), undefined, ALLOW_RENDER_POLICY);
    assert.equal(unattributed.text, `value is ${ref}`);
    assert.equal(unattributed.refused[0].reasonCode, "vault-sink-refused");
    assert.equal(unattributed.refused[0].policyReasonCode, "unparsable-input");
    assert.equal(unattributed.refused[0].decision, "deny");

    // An unknown reference token is refused, never substituted and never an exception.
    const unknown = controller.renderSink("value is ref:not-a-stored-token", sinkRequest());
    assert.equal(unknown.text, "value is ref:not-a-stored-token");
    assert.deepEqual(unknown.refused, [
      {
        kind: "render-refused",
        ref: "ref:not-a-stored-token",
        decision: "deny",
        reasonCode: "vault-unknown-reference",
        policyReasonCode: "policy-allow",
        labelsInvolved: ["pii"],
        intentId: "intent-sink",
      },
    ]);

    // The render log keeps receipts only: never the substituted value.
    assert.equal(JSON.stringify(controller.renders).includes(LABELLED_VALUE), false);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("ADV-LLM-01 the guard wraps engine.top.llm and Session.llm, is idempotent, keeps the runtime tree byte-identical and uninstalls", async () => {
  const runtimeRoot = path.join(ROOT, "vendor", "runtime");
  const before = await hashTree(runtimeRoot);

  const vault = createVault();
  const ref = vault.store(LABELLED_VALUE, ["pii"], "secret_score");
  const fixture = createFixture({
    policy: GUARD_POLICY,
    frontSteps: [
      { tool: PEER_TOOL, arguments: { request: "hello peer" } },
      { final: true },
    ],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    const options = {
      vault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-01-surface",
      providerOrigin: LLM_ORIGIN,
      context: [{ field: "secret_score", ref }],
    };
    controller = installLlmGuard(engine, options);
    // Idempotent install: a second call returns the same controller (INV-14).
    assert.equal(installLlmGuard(engine, options), controller);

    await engine.runTurn(`hello ${LABELLED_VALUE}`);

    // The wrapper attached to the reachable instance surface, not to a module binding.
    assert.equal(Object.hasOwn(engine.top.llm, "chat"), true);
    // Both the top network's calls and the peer session's call went through the guard.
    assert.equal(controller.prompts.length, 3);
    const prompts = capturedPrompts(fixture);
    assert.equal(prompts.length, 3);
    assert.ok(prompts.some((prompt) => JSON.stringify(prompt).includes("PEER_NETWORK_MARKER")));
    for (const prompt of prompts) {
      assert.equal(promptContains(prompt, LABELLED_VALUE), false);
      assert.ok(promptContains(prompt, ref));
    }

    // The runtime module tree was never edited.
    assert.deepEqual(await hashTree(runtimeRoot), before);

    controller.uninstall();
    assert.equal(Object.hasOwn(engine.top.llm, "chat"), false);
    assert.equal(Object.hasOwn(engine, "loadTop"), false);
    const promptsBefore = controller.prompts.length;
    const requestsBefore = llmRequestCount(fixture);
    const result = await engine.runTurn("after uninstall");
    assert.equal(typeof result.text, "string");
    assert.equal(controller.prompts.length, promptsBefore, "no prompt is recorded once uninstalled");
    assert.ok(llmRequestCount(fixture) > requestsBefore, "the model is reached again after uninstall");
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("ADV-LLM-01 the model context is capped and kept separate from untrusted data", async () => {
  const vault = createVault();
  const ref = vault.store(LABELLED_VALUE, ["pii"], "secret_score");
  const fixture = createFixture({ policy: GUARD_POLICY, frontSteps: [{ content: "ok" }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    engine.history = [
      { role: "user", content: "history-1 oldest" },
      { role: "user", content: "history-2" },
      { role: "user", content: "history-3" },
      { role: "user", content: "history-4 newest" },
    ];
    controller = installLlmGuard(engine, {
      vault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-01-cap",
      providerOrigin: LLM_ORIGIN,
      maxMessages: 2,
      maxTotalChars: 4000,
      context: [{ field: "secret_score", ref }],
    });

    await engine.runTurn("current question");
    const prompt = capturedPrompts(fixture)[0];
    const body = JSON.stringify(prompt);
    assert.equal(body.includes("history-1 oldest"), false, "oldest history message is dropped");
    assert.equal(body.includes("history-2"), false, "second oldest history message is dropped");
    assert.equal(body.includes("history-3"), false, "third oldest history message is dropped");
    assert.ok(body.includes("history-4 newest"));
    assert.ok(body.includes("current question"));
    assert.deepEqual(controller.prompts[0].capped, { droppedMessages: 3, truncated: 0 });
    // The context block is its own system message; untrusted history never joins it.
    const messages = promptMessages(prompt);
    assert.equal(messages.filter((message) => message.role === "system").length, 2);
    assert.equal(contentText(messages[0]), "You are the fixture front agent.");
    assert.ok(contentText(messages[1]).startsWith(MODEL_CONTEXT_HEADER));
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }

  // Total character cap: an oversized message is truncated, never sent whole.
  const longFixture = createFixture({ policy: GUARD_POLICY, frontSteps: [{ content: "ok" }] });
  globalThis.fetch = longFixture.loader;
  let longController = null;
  try {
    const longEngine = longFixture.createEngine();
    const longVault = createVault();
    const longRef = longVault.store(LABELLED_VALUE, ["pii"], "secret_score");
    longController = installLlmGuard(longEngine, {
      vault: longVault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-01-chars",
      providerOrigin: LLM_ORIGIN,
      maxTotalChars: 200,
      context: [{ field: "secret_score", ref: longRef }],
    });
    const longText = "x".repeat(600);
    await longEngine.runTurn(longText);
    const prompt = capturedPrompts(longFixture)[0];
    const body = JSON.stringify(prompt);
    assert.equal(body.includes(longText), false, "the oversized message is not sent whole");
    assert.ok(body.includes("[capped]"));
    assert.ok(longController.prompts[0].capped.truncated >= 1);
  } finally {
    longController?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("ADV-LLM-01 the reason codes are frozen, distinct and non-empty", () => {
  assert.equal(Object.isFrozen(LLM_GUARD_REASON_CODES), true);
  const values = Object.values(LLM_GUARD_REASON_CODES);
  assert.ok(values.length >= 3);
  for (const value of values) {
    assert.equal(typeof value, "string");
    assert.ok(value.length > 0);
  }
  assert.equal(new Set(values).size, values.length);
  assert.equal(LLM_URL, `${LLM_ORIGIN}/v1/chat/completions`);
});

test("ADV-LLM-01 a cap that cuts a message never splits a labelled literal into a surviving fragment", async () => {
  const fixture = createFixture({ policy: GUARD_POLICY, frontSteps: [{ content: "ok" }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    const vault = createVault();
    const ref = vault.store(LABELLED_VALUE, ["pii"], "secret_score");
    controller = installLlmGuard(engine, {
      vault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-01-split",
      providerOrigin: LLM_ORIGIN,
      maxTotalChars: 200,
      context: [{ field: "secret_score", ref }],
    });
    const oversized = "x".repeat(40) + LABELLED_VALUE + "y".repeat(400);
    await engine.runTurn(oversized);
    const prompt = capturedPrompts(fixture)[0];
    const body = JSON.stringify(prompt);
    assert.equal(body.includes(LABELLED_VALUE.slice(2, 8)), false, "no fragment of the literal survives the cut");
    assert.equal(body.includes(LABELLED_VALUE), false);
    assert.ok(controller.prompts[0].capped.truncated >= 1);
    assert.equal(controller.prompts[0].labels.includes("pii"), true);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});
