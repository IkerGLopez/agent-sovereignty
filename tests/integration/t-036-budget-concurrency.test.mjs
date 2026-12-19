// IT-BUDGET-02 — budget gate under concurrency (spec S6 / plan T-036; NFR-13, INV-27, `[D7]`).
// Parallel requests issued against the same budget through the deployable inference proxy
// Function: the cap is never exceeded and no request that would breach it is executed — every
// breaching request receives a refusal and makes no provider call. The check and the reservation
// are one atomic statement on the D1 binding, never a check-then-use window between two
// JavaScript statements.
//
// Runner: node --test tests/integration/t-036-budget-concurrency.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  INFERENCE_D1_SCHEMA,
  INFERENCE_REASON_CODES,
  MAX_INPUT_TOKENS,
  MAX_OUTPUT_TOKENS,
  PRIMARY_MODEL,
  WORST_CASE_RESERVATION_NANO,
} from "../../scenario/origin-b/inference-proxy.js";
import { createFakeD1 } from "../helpers/d1-fake.mjs";
import { createProviderFetch } from "../helpers/inference-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ENTRY_RELATIVE = "functions/api/inference/[[path]].js";
const ENTRY_URL = pathToFileURL(path.join(ROOT, ENTRY_RELATIVE)).href;

const ORIGIN = "https://agent-sovereignty-origin-b.pages.dev";
const CLIENT_IP = "203.0.113.7";

function makeEnv(db, overrides = {}) {
  return {
    OPENCODE_API_KEY: "test-provider-key-not-a-credential",
    INFERENCE_SESSION_SIGNING_KEY: "t036-test-signing-key-0123456789abcdef",
    INFERENCE_KILL_SWITCH: "0",
    INFERENCE_NOW: "2026-12-17T12:00:00Z",
    INFERENCE_DB: db,
    ...overrides,
  };
}

async function issueSession(entry, env) {
  const response = await entry.onRequestPost({
    request: new Request(ORIGIN + "/api/inference/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": CLIENT_IP },
      body: "{}",
    }),
    env,
  });
  assert.equal(response.status, 200);
  return (await response.json()).token;
}

function chatCall(entry, env, token, index) {
  return entry.onRequestPost({
    request: new Request(ORIGIN + "/api/inference/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": CLIENT_IP,
        "x-inference-session": token,
      },
      body: JSON.stringify({
        model: PRIMARY_MODEL,
        messages: [{ role: "user", content: "parallel request " + index }],
        max_tokens: 400,
      }),
    }),
    env,
  });
}

test("IT-BUDGET-02 parallel requests against the same budget never exceed the cap and no breaching request is executed", async () => {
  const entry = await import(ENTRY_URL);
  const cap = 4 * WORST_CASE_RESERVATION_NANO;
  const db = createFakeD1({ schema: INFERENCE_D1_SCHEMA, yieldMs: 1 });
  const provider = createProviderFetch({
    usage: { prompt_tokens: MAX_INPUT_TOKENS, completion_tokens: MAX_OUTPUT_TOKENS },
    delayMs: 10,
  });
  const observedDuringCall = [];
  provider.onCall = async () => {
    observedDuringCall.push(db.committedNano());
    await new Promise((resolve) => setTimeout(resolve, 10));
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (...args) => provider.fetch(...args);
  const env = makeEnv(db, { INFERENCE_DAILY_BUDGET_NANO: String(cap) });

  try {
    const token = await issueSession(entry, env);
    const responses = await Promise.all(Array.from({ length: 16 }, (_, index) => chatCall(entry, env, token, index)));
    const outcomes = await Promise.all(
      responses.map(async (response) => ({ status: response.status, body: await response.json() })),
    );

    const admitted = outcomes.filter((outcome) => outcome.status === 200);
    const refused = outcomes.filter((outcome) => outcome.status !== 200);

    // Exactly four worst-case reservations fit the cap; every other request is refused.
    assert.equal(admitted.length, 4, "exactly four requests were admitted against the cap");
    assert.equal(refused.length, 12, "every request that would breach the cap was refused");
    for (const outcome of refused) {
      assert.equal(outcome.status, 429);
      assert.deepEqual(outcome.body, { ok: false, decision: "deny", reasonCode: INFERENCE_REASON_CODES.DAILY_BUDGET_REACHED });
    }

    // No breaching request was executed: the provider saw exactly the admitted requests.
    assert.equal(provider.calls.length, 4, "the provider was called once per admitted request and never for a refusal");
    assert.equal(db.ledgerRows().length, 4, "one reservation row per admitted request");
    assert.equal(db.committedNano(), cap, "the committed budget equals the cap, never above it");
    for (const committed of observedDuringCall) {
      assert.ok(committed <= cap, "committed budget never overshoots the cap during any provider call");
    }

    // The gate is one conditional statement: no read-then-write pair on the ledger.
    const gateStatements = db
      .statementLog()
      .filter((entryLog) => entryLog.sql.includes("INSERT INTO budget_ledger"));
    assert.equal(gateStatements.length, 16, "each request performed exactly one atomic gate statement");
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test("IT-BUDGET-02 a budget below one worst-case reservation refuses every parallel request before any provider call", async () => {
  const entry = await import(ENTRY_URL);
  const db = createFakeD1({ schema: INFERENCE_D1_SCHEMA, yieldMs: 1 });
  const provider = createProviderFetch({ delayMs: 5 });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (...args) => provider.fetch(...args);
  const env = makeEnv(db, { INFERENCE_DAILY_BUDGET_NANO: String(WORST_CASE_RESERVATION_NANO - 1) });

  try {
    const token = await issueSession(entry, env);
    const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => chatCall(entry, env, token, index)));
    const outcomes = await Promise.all(
      responses.map(async (response) => ({ status: response.status, body: await response.json() })),
    );
    for (const outcome of outcomes) {
      assert.equal(outcome.status, 429);
      assert.deepEqual(outcome.body, { ok: false, decision: "deny", reasonCode: INFERENCE_REASON_CODES.DAILY_BUDGET_REACHED });
    }
    assert.equal(provider.calls.length, 0, "no request that would breach the cap is executed");
    assert.equal(db.ledgerRows().length, 0, "no reservation is recorded for a refused request");
    assert.equal(db.committedNano(), 0);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});
