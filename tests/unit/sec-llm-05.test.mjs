// SEC-LLM-05 — the model provider is a declared recipient subject to the same disclosure policy:
// the threat model lists the provider as a recipient, a captured prompt for a refused field
// holds no value, and the contractual-only nature of provider retention is stated in the README
// (spec S6 / T-025). Clauses: LLM-05 (plan.md:435), LLM-01 (plan.md:431), LLM-03 (plan.md:433);
// catalogue SEC-LLM-05 (plan.md:1850); threat model 6.6.1 (docs/threat-model.md:23) and limit
// `[L12]` (docs/threat-model.md:221).
//
// Runner: node --test tests/unit/sec-llm-05.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createVault } from "../../core/vault/index.js";
import {
  LLM_GUARD_REASON_CODES,
  LlmGuardRefusal,
  PROVIDER_RECIPIENT,
  createLlmGuard,
} from "../../adapters/llm-guard/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PROVIDER_ORIGIN = "http://localhost:8194";
const LLM_URL = PROVIDER_ORIGIN + "/v1/chat/completions";

const PII_VALUE = "secret-42";
const PUBLIC_VALUE = "public-1";

/** A policy that lets the provider receive a reference token of a public field only. */
const PROVIDER_PUBLIC_ONLY_POLICY = Object.freeze({
  version: 1,
  rules: Object.freeze([
    Object.freeze({ match: Object.freeze({ operation: "infer", labels: ["public"] }), decision: "allow" }),
    Object.freeze({
      match: Object.freeze({ operation: "infer", labels: ["pii"] }),
      decision: "deny",
      reasonCode: "provider-disclosure-denied",
    }),
  ]),
});

/** A policy with no rule for the provider at all: deny by default (INV-4). */
const NO_PROVIDER_RULE_POLICY = Object.freeze({
  version: 1,
  rules: Object.freeze([Object.freeze({ match: Object.freeze({ operation: "read" }), decision: "allow" })]),
});

function scriptedLlm(captured) {
  return {
    baseUrl: LLM_URL,
    async chat(request) {
      captured.push(request);
      return { content: "ok", toolCalls: [], finishReason: "stop" };
    },
  };
}

test("SEC-LLM-05 the provider is a declared recipient and the threat model and README state that retention is contractual only", () => {
  assert.equal(Object.isFrozen(PROVIDER_RECIPIENT), true);
  assert.deepEqual(PROVIDER_RECIPIENT, {
    role: "declared-recipient",
    disclosurePolicy: "same-policy-as-any-destination",
    retention: "contractual-only",
    architecturallyVerifiable: "local-inference-only",
    threatModel: "docs/threat-model.md",
  });

  const threatModel = readFileSync(path.join(ROOT, "docs", "threat-model.md"), "utf8");
  const providerRow = threatModel.split("\n").find((line) => line.startsWith("| Model provider |"));
  assert.ok(providerRow, "the threat model lists the model provider as an asset");
  assert.ok(providerRow.includes("declared recipient"), "the provider is a declared recipient");
  assert.ok(providerRow.includes("LLM-05"), "the row names LLM-05");
  assert.ok(providerRow.includes("contractual only"), "provider retention is contractual only");
  assert.ok(
    threatModel.includes("A value placed in a prompt is disclosed to the model provider; provider retention is contractual only"),
    "the `[L12]` limit states the disclosure and contractual retention",
  );

  const readme = readFileSync(path.join(ROOT, "adapters", "llm-guard", "README.md"), "utf8");
  assert.ok(readme.includes("declared recipient"), "the README names the provider as a declared recipient");
  assert.ok(readme.includes("retention is contractual only"), "the README states retention is contractual only");
  assert.ok(readme.includes("[L12]"), "the README names the limit entry");
});

test("SEC-LLM-05 a captured prompt for a refused field holds no value", async () => {
  const vault = createVault();
  const piiRef = vault.store(PII_VALUE, ["pii"], "secret_score");
  const publicRef = vault.store(PUBLIC_VALUE, ["public"], "public_tag");
  const captured = [];
  const guard = createLlmGuard({
    vault,
    policy: PROVIDER_PUBLIC_ONLY_POLICY,
    intentId: "intent-sec-llm-05",
    providerOrigin: PROVIDER_ORIGIN,
    context: [
      { field: "secret_score", ref: piiRef },
      { field: "public_tag", ref: publicRef },
    ],
  });
  const llm = scriptedLlm(captured);
  guard.wrapLlm(llm);

  const result = await llm.chat({ model: "scripted-model", messages: [{ role: "user", content: "hi" }] });

  assert.equal(captured.length, 1);
  const sent = JSON.stringify(captured[0]);
  assert.equal(sent.includes(PII_VALUE), false, "the refused value is not in the prompt");
  assert.equal(sent.includes(piiRef), false, "the refused field is omitted from the prompt entirely");
  assert.equal(sent.includes("secret_score"), false, "not even the refused field name is sent");
  assert.ok(sent.includes(publicRef), "the permitted field is sent as its reference token");
  assert.equal(sent.includes(PUBLIC_VALUE), false, "the permitted value is sent as a reference only");

  // The refusal receipt carries the field name, label names and reason code — never a value.
  assert.deepEqual(guard.refusals, [
    {
      kind: "context-refused",
      decision: "deny",
      reasonCode: "provider-disclosure-denied",
      labelsInvolved: ["pii"],
      intentId: "intent-sec-llm-05",
      operation: "infer",
      action: "context-field",
      destinationOrigin: PROVIDER_ORIGIN,
      field: "secret_score",
    },
  ]);
  assert.equal(JSON.stringify(guard.refusals).includes(PII_VALUE), false);

  // The prompt record and the output label reflect the disclosed context only.
  assert.equal(guard.prompts.length, 1);
  assert.deepEqual(guard.prompts[0].labels, ["public"]);
  assert.deepEqual(guard.prompts[0].references.map((entry) => entry.ref), [publicRef]);
  assert.equal(JSON.stringify(guard.prompts).includes(PII_VALUE), false);
  assert.deepEqual(result.label, ["public"]);
  assert.equal(JSON.stringify(guard.outputLabels).includes(PII_VALUE), false);
});

test("SEC-LLM-05 a prompt whose label set the provider may not receive is refused and never sent", async () => {
  const vault = createVault();
  const piiRef = vault.store(PII_VALUE, ["pii"], "secret_score");
  const captured = [];
  const guard = createLlmGuard({
    vault,
    policy: NO_PROVIDER_RULE_POLICY,
    intentId: "intent-sec-llm-05-denied",
    providerOrigin: PROVIDER_ORIGIN,
    context: [{ field: "secret_score", ref: piiRef }],
  });
  const llm = scriptedLlm(captured);
  guard.wrapLlm(llm);

  await assert.rejects(
    () => llm.chat({ model: "scripted-model", messages: [{ role: "user", content: "hi" }] }),
    (error) => {
      assert.equal(error instanceof LlmGuardRefusal, true);
      assert.equal(error.code, "LLM_GUARD_REFUSED");
      assert.equal(error.reasonCode, "default-deny");
      assert.deepEqual(error.receipt, {
        kind: "prompt-refused",
        decision: "deny",
        reasonCode: "default-deny",
        labelsInvolved: [],
        intentId: "intent-sec-llm-05-denied",
        operation: "infer",
        action: "chat",
        destinationOrigin: PROVIDER_ORIGIN,
        field: null,
      });
      assert.equal(JSON.stringify(error.receipt).includes(PII_VALUE), false);
      assert.equal(error.message.includes(PII_VALUE), false);
      return true;
    },
  );
  assert.equal(captured.length, 0, "the refused prompt never reached the provider");
  assert.equal(guard.prompts.length, 0);
  assert.deepEqual(guard.refusals.map((receipt) => receipt.kind), ["context-refused", "prompt-refused"]);
  assert.equal(guard.refusals[0].field, "secret_score");
  assert.equal(JSON.stringify(guard.refusals).includes(PII_VALUE), false);

  // A labelled literal entering the prompt from history raises the prompt label; with a policy
  // that refuses that label to the provider, the prompt is refused, not redacted-and-sent.
  const secondCaptured = [];
  const second = createLlmGuard({
    vault,
    policy: PROVIDER_PUBLIC_ONLY_POLICY,
    intentId: "intent-sec-llm-05-history",
    providerOrigin: PROVIDER_ORIGIN,
    context: [],
  });
  const secondLlm = scriptedLlm(secondCaptured);
  second.wrapLlm(secondLlm);
  await assert.rejects(
    () =>
      secondLlm.chat({
        model: "scripted-model",
        messages: [
          { role: "system", content: "you are the fixture front agent." },
          { role: "tool", name: "peer_net", tool_call_id: "call_1", content: `peer returned ${PII_VALUE}` },
          { role: "user", content: "what did the peer say?" },
        ],
      }),
    (error) => {
      assert.equal(error instanceof LlmGuardRefusal, true);
      assert.equal(error.reasonCode, "provider-disclosure-denied");
      assert.deepEqual(error.receipt.labelsInvolved, ["pii"]);
      assert.equal(error.receipt.action, "chat");
      assert.equal(error.receipt.field, null);
      return true;
    },
  );
  assert.equal(secondCaptured.length, 0);
  assert.equal(JSON.stringify(second.refusals).includes(PII_VALUE), false);
});

test("SEC-LLM-05 a prompt without an attributable intent is refused fail-closed and never sent", async () => {
  const vault = createVault();
  const piiRef = vault.store(PII_VALUE, ["pii"], "secret_score");
  const captured = [];
  const guard = createLlmGuard({
    vault,
    policy: PROVIDER_PUBLIC_ONLY_POLICY,
    providerOrigin: PROVIDER_ORIGIN,
    context: [{ field: "secret_score", ref: piiRef }],
  });
  const llm = scriptedLlm(captured);
  guard.wrapLlm(llm);

  await assert.rejects(
    () => llm.chat({ model: "scripted-model", messages: [{ role: "user", content: "hi" }] }),
    (error) => {
      assert.equal(error instanceof LlmGuardRefusal, true);
      assert.equal(error.reasonCode, "unparsable-input");
      assert.deepEqual(error.receipt, {
        kind: "prompt-refused",
        decision: "deny",
        reasonCode: "unparsable-input",
        labelsInvolved: [],
        intentId: "",
        operation: "infer",
        action: "chat",
        destinationOrigin: PROVIDER_ORIGIN,
        field: null,
      });
      assert.equal(JSON.stringify(error.receipt).includes(PII_VALUE), false);
      return true;
    },
  );
  assert.equal(captured.length, 0);
  assert.equal(guard.prompts.length, 0);
  assert.equal(guard.refusals[0].reasonCode, "unparsable-input");
  assert.equal(guard.refusals[0].action, "context-field");
  assert.equal(JSON.stringify(guard.refusals).includes(PII_VALUE), false);
  assert.equal(typeof LLM_GUARD_REASON_CODES.ADAPTER_ERROR, "string");
});
