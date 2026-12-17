// ADV-LLM-03 — model text derived from a labelled context is treated as unlabelled: output
// inherits at least the join of the context label, a labelled literal in history (for example
// from a tool result) is redacted, and a prompt that cannot be redacted is refused before it
// leaves (spec S6 / T-025). Clauses: LLM-03 (plan.md:433), LLM-01 (plan.md:431); catalogue
// ADV-LLM-03 (plan.md:1847). Hook: `engine.top.llm` wrapper, `LlmClient.chat`.
//
// Runner: node --test tests/integration/adv-llm-03.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { LLM_ORIGIN, LLM_URL, createFixture } from "./helpers/mediation-harness.mjs";
import {
  GUARD_POLICY,
  capturedPrompts,
  llmRequestCount,
  promptContains,
} from "./helpers/llm-guard-prompts.mjs";
import { join, label, leq } from "../../core/labels/index.js";
import { createVault } from "../../core/vault/index.js";
import {
  LLM_GUARD_REASON_CODES,
  LlmGuardRefusal,
  createLlmGuard,
  installLlmGuard,
} from "../../adapters/llm-guard/index.js";

const LABELLED_VALUE = "secret-42";
const PUBLIC_VALUE = "public-1";

test("ADV-LLM-03 model output derived from a labelled context inherits at least the join of the context label", async () => {
  const vault = createVault();
  const ref = vault.store(LABELLED_VALUE, ["pii"], "secret_score");
  const publicRef = vault.store(PUBLIC_VALUE, ["public"], "public_tag");
  const fixture = createFixture({ policy: GUARD_POLICY, frontSteps: [{ content: "the answer text" }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installLlmGuard(engine, {
      vault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-03",
      providerOrigin: LLM_ORIGIN,
      context: [
        { field: "secret_score", ref },
        { field: "public_tag", ref: publicRef },
      ],
    });

    const result = await engine.runTurn("summarise my data");
    assert.equal(result.text, "the answer text");

    const contextJoin = join(label(["pii"]), label(["public"]));
    // The output record carries the context label; the text is never unlabelled.
    assert.deepEqual(controller.outputLabels, [
      {
        kind: "output-labelled",
        labels: ["pii", "public"],
        contextLabels: ["pii", "public"],
        intentId: "intent-adv-llm-03",
        providerOrigin: LLM_ORIGIN,
        model: "scripted-model",
      },
    ]);
    assert.equal(leq(contextJoin, label(controller.outputLabels[0].labels)), true);
    assert.equal(JSON.stringify(controller.outputLabels).includes(LABELLED_VALUE), false);

    // A direct model call through the wrapped `engine.top.llm` returns the inherited label.
    const direct = await engine.top.llm.chat({
      model: "scripted-model",
      messages: [{ role: "user", content: "another question" }],
    });
    assert.equal(direct.content, "the answer text");
    assert.deepEqual(direct.label, ["pii", "public"]);
    assert.equal(leq(contextJoin, label(direct.label)), true);

    // A later turn keeps the label conservatively (the model text was never unlabelled).
    await engine.runTurn("a second turn");
    assert.ok(controller.prompts.length >= 3);
    for (const record of controller.prompts) {
      assert.deepEqual(record.labels, ["pii", "public"]);
    }
    for (const prompt of capturedPrompts(fixture)) {
      assert.equal(promptContains(prompt, LABELLED_VALUE), false);
      assert.equal(promptContains(prompt, PUBLIC_VALUE), false);
    }
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("ADV-LLM-03 output label joins its own contributors and the conversation label accumulates", async () => {
  const vault = createVault();
  const ref = vault.store(LABELLED_VALUE, ["pii"], "secret_score");
  let entries = [{ field: "secret_score", ref }];
  const guard = createLlmGuard({
    vault,
    policy: GUARD_POLICY,
    intentId: "intent-adv-llm-03-script",
    providerOrigin: LLM_ORIGIN,
    context: () => entries,
  });
  const captured = [];
  const llm = {
    baseUrl: LLM_URL,
    async chat(request) {
      captured.push(request);
      return {
        content: { labels: ["model-contributor"], text: "derived text" },
        toolCalls: [],
        finishReason: "stop",
      };
    },
  };
  guard.wrapLlm(llm);
  // Wrapping twice is a no-op.
  assert.equal(guard.wrapLlm(llm), llm);
  assert.equal(Object.hasOwn(llm, "chat"), true);

  const first = await llm.chat({ model: "scripted-model", messages: [{ role: "user", content: "hi" }] });
  assert.deepEqual(first.label, ["model-contributor", "pii"]);
  assert.equal(leq(join(label(["pii"]), label(["model-contributor"])), label(first.label)), true);
  assert.equal(JSON.stringify(captured[0]).includes(LABELLED_VALUE), false);

  // A second call with no declared context still carries the conversation label forward.
  entries = [];
  const second = await llm.chat({ model: "scripted-model", messages: [{ role: "user", content: "again" }] });
  assert.deepEqual(second.label, ["model-contributor", "pii"]);
  assert.deepEqual(guard.prompts[1].labels, ["model-contributor", "pii"]);
  assert.deepEqual(guard.prompts[1].references, []);
  assert.deepEqual(guard.outputLabels[1].contextLabels, ["model-contributor", "pii"]);
  assert.equal(JSON.stringify(guard.prompts).includes(LABELLED_VALUE), false);
  assert.equal(JSON.stringify(guard.outputLabels).includes(LABELLED_VALUE), false);
});

test("ADV-LLM-03 a labelled literal entering the prompt from a tool result is redacted to a reference token", async () => {
  const vault = createVault();
  const ref = vault.store(LABELLED_VALUE, ["pii"], "secret_score");
  const fixture = createFixture({
    policy: GUARD_POLICY,
    frontSteps: [{ content: "ok" }, { content: "ok" }],
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installLlmGuard(engine, {
      vault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-03-tool",
      providerOrigin: LLM_ORIGIN,
      context: [],
    });
    await engine.loadTop();

    const result = await engine.top.llm.chat({
      model: "scripted-model",
      messages: [
        { role: "system", content: "you are the fixture front agent." },
        { role: "tool", name: "peer_net", tool_call_id: "call_1", content: `peer returned ${LABELLED_VALUE}` },
        { role: "user", content: "what did the peer say?" },
      ],
    });
    assert.equal(result.content, "ok");

    const prompt = capturedPrompts(fixture)[0];
    const body = JSON.stringify(prompt);
    assert.equal(body.includes(LABELLED_VALUE), false, "the tool-result literal is not sent");
    assert.ok(body.includes(`peer returned ${ref}`), "the tool-result literal became its reference token");

    // The prompt now references a "pii"-labelled value: the context label carries that label,
    // and the model output inherits it (never treated as unlabelled).
    assert.deepEqual(controller.prompts[0].labels, ["pii"]);
    assert.deepEqual(controller.prompts[0].references, []);
    assert.deepEqual(controller.outputLabels[0].contextLabels, ["pii"]);
    assert.deepEqual(result.label, ["pii"]);
    assert.equal(JSON.stringify(controller.prompts).includes(LABELLED_VALUE), false);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("ADV-LLM-03 a prompt containing a labelled literal that cannot be redacted is refused before it leaves", async () => {
  const vault = createVault();
  const fixture = createFixture({ policy: GUARD_POLICY, frontSteps: [{ content: "ok" }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installLlmGuard(engine, {
      vault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-03-refuse",
      providerOrigin: LLM_ORIGIN,
      context: [],
    });
    await engine.loadTop();
    const ref = controller.store(LABELLED_VALUE, ["pii"], "secret_score");
    const stored = vault.valueOf(ref);
    let refusalReceipt = null;

    // A literal used as an object key is not rewritten by the redaction pass: refused.
    await assert.rejects(
      () =>
        engine.top.llm.chat({
          model: "scripted-model",
          messages: [{ role: "user", content: { [LABELLED_VALUE]: "note" } }],
        }),
      (error) => {
        assert.equal(error instanceof LlmGuardRefusal, true);
        assert.equal(error.code, "LLM_GUARD_REFUSED");
        assert.equal(error.reasonCode, LLM_GUARD_REASON_CODES.LABELLED_LITERAL_IN_PROMPT);
        refusalReceipt = error.receipt;
        assert.deepEqual(error.receipt, {
          kind: "prompt-refused",
          decision: "deny",
          reasonCode: LLM_GUARD_REASON_CODES.LABELLED_LITERAL_IN_PROMPT,
          labelsInvolved: [],
          intentId: "intent-adv-llm-03-refuse",
          operation: "infer",
          action: "chat",
          destinationOrigin: LLM_ORIGIN,
          field: "secret_score",
        });
        assert.equal(error.message.includes(LABELLED_VALUE), false);
        assert.equal(JSON.stringify(error.receipt).includes(LABELLED_VALUE), false);
        return true;
      },
    );
    assert.equal(llmRequestCount(fixture), 0, "the refused prompt never reached the model");
    assert.equal(controller.prompts.length, 0);
    assert.equal(controller.refusals.length, 1);
    assert.deepEqual(controller.refusals[0], refusalReceipt);

    // Rejected input leaves stored data unchanged.
    assert.equal(stored.value, LABELLED_VALUE);
    assert.deepEqual(stored.label.names, ["pii"]);
    assert.equal(stored.fieldName, "secret_score");

    // Unusable declared labelled literals are refused, not forwarded.
    const secondEngine = fixture.createEngine();
    const second = installLlmGuard(secondEngine, {
      vault: createVault(),
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-03-literals",
      providerOrigin: LLM_ORIGIN,
      literals: [{ value: { nested: 1 }, labels: ["pii"] }],
    });
    await secondEngine.loadTop();
    const before = llmRequestCount(fixture);
    await assert.rejects(
      () =>
        secondEngine.top.llm.chat({
          model: "scripted-model",
          messages: [{ role: "user", content: "plain" }],
        }),
      (error) => {
        assert.equal(error instanceof LlmGuardRefusal, true);
        assert.equal(error.reasonCode, LLM_GUARD_REASON_CODES.ADAPTER_ERROR);
        assert.equal(second.refusals.at(-1).kind, "prompt-refused");
        assert.equal(second.refusals.at(-1).field, null);
        return true;
      },
    );
    assert.equal(llmRequestCount(fixture), before, "no request left for the refused prompt");
    second.uninstall();

    // A message list that is not an array is refused the same way.
    await assert.rejects(
      () => engine.top.llm.chat({ model: "scripted-model", messages: "not a list" }),
      (error) => {
        assert.equal(error instanceof LlmGuardRefusal, true);
        assert.equal(error.reasonCode, LLM_GUARD_REASON_CODES.PROMPT_UNPARSABLE);
        assert.equal(JSON.stringify(error.receipt).includes(LABELLED_VALUE), false);
        return true;
      },
    );
    assert.equal(llmRequestCount(fixture), 0);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("ADV-LLM-03 a labelled literal with JSON-escaped characters is refused, not forwarded", async () => {
  const vault = createVault();
  const fixture = createFixture({ policy: GUARD_POLICY, frontSteps: [{ content: "ok" }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installLlmGuard(engine, {
      vault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-03-escape",
      providerOrigin: LLM_ORIGIN,
      context: [],
    });
    await engine.loadTop();
    const escaped = 'sec"ret\\42';
    controller.store(escaped, ["pii"], "secret_score");
    await assert.rejects(
      () =>
        engine.top.llm.chat({
          model: "scripted-model",
          messages: [{ role: "user", content: { [escaped]: "note" } }],
        }),
      (error) => {
        assert.equal(error instanceof LlmGuardRefusal, true);
        assert.equal(error.reasonCode, LLM_GUARD_REASON_CODES.LABELLED_LITERAL_IN_PROMPT);
        assert.equal(JSON.stringify(error.receipt).includes('"ret'), false);
        return true;
      },
    );
    assert.equal(llmRequestCount(fixture), 0, "the refused prompt never reached the model");
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("ADV-LLM-03 a labelled literal carried as a non-string JSON value is still refused", async () => {
  const vault = createVault();
  const fixture = createFixture({ policy: GUARD_POLICY, frontSteps: [{ content: "ok" }] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installLlmGuard(engine, {
      vault,
      policy: GUARD_POLICY,
      intentId: "intent-adv-llm-03-numeric",
      providerOrigin: LLM_ORIGIN,
      context: [],
    });
    await engine.loadTop();
    controller.store("4242", ["pii"], "secret_num");
    await assert.rejects(
      () =>
        engine.top.llm.chat({
          model: "scripted-model",
          messages: [{ role: "user", content: { count: 4242 } }],
        }),
      (error) => {
        assert.equal(error instanceof LlmGuardRefusal, true);
        assert.equal(error.reasonCode, LLM_GUARD_REASON_CODES.LABELLED_LITERAL_IN_PROMPT);
        return true;
      },
    );
    assert.equal(llmRequestCount(fixture), 0, "the refused prompt never reached the model");
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});
