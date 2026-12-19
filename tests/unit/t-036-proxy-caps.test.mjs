// UT-PROXY-01 — inference abuse caps (spec S6 / plan T-036; NFR-11, `[P2]`, `[P9]`, `[D7]`,
// `[O12]`, S-w). Every control refuses BEFORE any provider call with a reason code: output over
// 400 tokens, input over 16,000 tokens, a 9th turn, a 7th tool call, the per-IP counter at its
// limit, the global daily counter at its limit and the kill switch on. The global counter never
// overshoots under concurrency. The signed short-lived session token issued on page load is
// required and short-lived.
//
// Runner: node --test tests/unit/t-036-proxy-caps.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PER_IP_DAILY_LIMIT,
  DEFAULT_SESSION_TTL_SECONDS,
  INFERENCE_REASON_CODES,
  MAX_INPUT_TOKENS,
  MAX_OUTPUT_TOKENS,
  MAX_TOOL_CALLS_PER_SESSION,
  MAX_TURNS_PER_SESSION,
  PRIMARY_MODEL,
  FALLBACK_MODEL,
  WORST_CASE_RESERVATION_NANO,
} from "../../scenario/origin-b/inference-proxy.js";
import {
  CLIENT_IP,
  NOW_MS,
  SIGNING_KEY,
  createProxyFixture,
} from "../helpers/inference-harness.mjs";

const REASONS = INFERENCE_REASON_CODES;

/** A refusal is the fixed sanitised shape: three fields and nothing else. */
async function assertRefusal(response, status, reasonCode) {
  assert.equal(response.status, status, "status for " + reasonCode);
  const body = await response.json();
  assert.deepEqual(body, { ok: false, decision: "deny", reasonCode });
  return body;
}

function useBody(extra = {}) {
  return {
    model: PRIMARY_MODEL,
    messages: [{ role: "user", content: "hello" }],
    max_tokens: 400,
    ...extra,
  };
}

test("UT-PROXY-01 each hard cap refuses before any provider call with a reason code", async () => {
  const fixture = createProxyFixture();
  const { token } = await fixture.issueSession();
  assert.ok(token, "a signed session token was issued");

  // Output cap: over 400 tokens.
  await assertRefusal(await fixture.chat({ token, body: useBody({ max_tokens: MAX_OUTPUT_TOKENS + 1 }) }), 400, REASONS.OUTPUT_CAP_EXCEEDED);
  assert.equal(fixture.provider.calls.length, 0, "no provider call on the output cap");
  assert.equal(fixture.db.ledgerRows().length, 0, "no reservation on the output cap");

  // Input cap: over 16,000 estimated input tokens.
  const huge = "a".repeat(MAX_INPUT_TOKENS * 4 + 400);
  await assertRefusal(
    await fixture.chat({ token, body: useBody({ messages: [{ role: "user", content: huge }] }) }),
    400,
    REASONS.INPUT_CAP_EXCEEDED,
  );
  assert.equal(fixture.provider.calls.length, 0, "no provider call on the input cap");
  assert.equal(fixture.db.ledgerRows().length, 0, "no reservation on the input cap");

  // A model outside the two declared ids is refused before any provider call.
  await assertRefusal(
    await fixture.chat({ token, body: useBody({ model: "alibaba/qwen3.8-flash" }) }),
    400,
    REASONS.MODEL_NOT_ALLOWED,
  );
  assert.equal(fixture.provider.calls.length, 0, "no provider call on an unknown model");

  // Tool-call cap: a 7th tool call is refused.
  const sevenTools = [
    { role: "user", content: "go" },
    ...Array.from({ length: MAX_TOOL_CALLS_PER_SESSION + 1 }, (_, index) => ({
      role: "tool",
      tool_call_id: "call-" + index,
      content: "ok",
    })),
  ];
  await assertRefusal(
    await fixture.chat({ token, body: useBody({ messages: sevenTools }) }),
    400,
    REASONS.TOOL_CALL_CAP_EXCEEDED,
  );
  assert.equal(fixture.provider.calls.length, 0, "no provider call on the tool-call cap");

  // Turn cap: 8 admitted turns pass, the 9th is refused before any provider call.
  for (let turn = 0; turn < MAX_TURNS_PER_SESSION; turn += 1) {
    const ok = await fixture.chat({ token });
    assert.equal(ok.status, 200, "turn " + (turn + 1) + " is admitted");
    await ok.json();
  }
  assert.equal(fixture.provider.calls.length, MAX_TURNS_PER_SESSION);
  assert.equal(fixture.db.ledgerRows().length, MAX_TURNS_PER_SESSION);

  await assertRefusal(await fixture.chat({ token }), 429, REASONS.SESSION_TURN_CAP);
  assert.equal(fixture.provider.calls.length, MAX_TURNS_PER_SESSION, "the 9th turn makes no provider call");
  assert.equal(fixture.db.ledgerRows().length, MAX_TURNS_PER_SESSION, "the 9th turn reserves nothing");
  fixture.db.close();
});

test("UT-PROXY-01 the kill switch refuses before any provider call", async () => {
  const fixture = createProxyFixture();
  const { token } = await fixture.issueSession();

  // With the kill switch on, a session is not even issued and a chat request is refused.
  const killed = await fixture.issueSession({ env: { INFERENCE_KILL_SWITCH: "1" } });
  assert.equal(killed.response.status, 503);
  assert.deepEqual(killed.body, { ok: false, decision: "deny", reasonCode: REASONS.KILL_SWITCH_ON });

  const refused = await fixture.chat({ token, env: { INFERENCE_KILL_SWITCH: "1" } });
  await assertRefusal(refused, 503, REASONS.KILL_SWITCH_ON);
  assert.equal(fixture.provider.calls.length, 0, "the kill switch makes zero provider calls");
  assert.equal(fixture.db.ledgerRows().length, 0, "the kill switch reserves nothing");

  // With the kill switch off the same token is admitted.
  const ok = await fixture.chat({ token });
  assert.equal(ok.status, 200);
  await ok.json();
  assert.equal(fixture.provider.calls.length, 1);
  fixture.db.close();
});

test("UT-PROXY-01 the per-IP application counter refuses at its limit", async () => {
  const fixture = createProxyFixture({ env: { INFERENCE_PER_IP_DAILY_LIMIT: "3" } });
  assert.ok(DEFAULT_PER_IP_DAILY_LIMIT >= 3);
  const { token } = await fixture.issueSession({ ip: CLIENT_IP });

  for (let index = 0; index < 3; index += 1) {
    const ok = await fixture.chat({ token, ip: CLIENT_IP });
    assert.equal(ok.status, 200);
    await ok.json();
  }
  assert.equal(fixture.provider.calls.length, 3);

  await assertRefusal(await fixture.chat({ token, ip: CLIENT_IP }), 429, REASONS.PER_IP_LIMIT_REACHED);
  assert.equal(fixture.provider.calls.length, 3, "the per-IP limit refuses before any provider call");

  // Another client address has its own counter and is admitted.
  const other = await fixture.issueSession({ ip: "198.51.100.9" });
  const ok = await fixture.chat({ token: other.token, ip: "198.51.100.9" });
  assert.equal(ok.status, 200);
  await ok.json();
  assert.equal(fixture.provider.calls.length, 4);
  fixture.db.close();
});

test("UT-PROXY-01 the global daily counter refuses at its limit", async () => {
  const cap = 3 * WORST_CASE_RESERVATION_NANO;
  const worstCaseUsage = { prompt_tokens: MAX_INPUT_TOKENS, completion_tokens: MAX_OUTPUT_TOKENS };
  const fixture = createProxyFixture({
    env: { INFERENCE_DAILY_BUDGET_NANO: String(cap) },
    provider: undefined,
  });
  fixture.provider.usage = worstCaseUsage;
  const { token } = await fixture.issueSession();

  for (let index = 0; index < 3; index += 1) {
    const ok = await fixture.chat({ token });
    assert.equal(ok.status, 200, "admitted within the daily cap");
    await ok.json();
  }
  assert.equal(fixture.provider.calls.length, 3);
  assert.equal(fixture.db.committedNano(), cap, "the daily counter reached the cap exactly");

  await assertRefusal(await fixture.chat({ token }), 429, REASONS.DAILY_BUDGET_REACHED);
  assert.equal(fixture.provider.calls.length, 3, "the daily cap refuses before any provider call");
  assert.equal(fixture.db.committedNano(), cap, "no reservation past the cap");
  fixture.db.close();
});

test("UT-PROXY-01 the global daily counter never overshoots under concurrency", async () => {
  const cap = 3 * WORST_CASE_RESERVATION_NANO;
  const provider = {
    usage: { prompt_tokens: MAX_INPUT_TOKENS, completion_tokens: MAX_OUTPUT_TOKENS },
    calls: [],
    delayMs: 15,
    onCall: null,
    fetch: null,
  };
  provider.fetch = async (url, init) => {
    provider.calls.push({ url: String(url), init });
    await new Promise((resolve) => setTimeout(resolve, provider.delayMs));
    return new Response(
      JSON.stringify({
        id: "chatcmpl-concurrent",
        object: "chat.completion",
        model: PRIMARY_MODEL,
        choices: [{ index: 0, message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
        usage: { prompt_tokens: provider.usage.prompt_tokens, completion_tokens: provider.usage.completion_tokens, total_tokens: 16400 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const fixture = createProxyFixture({ env: { INFERENCE_DAILY_BUDGET_NANO: String(cap) }, provider });
  const { token } = await fixture.issueSession();

  const responses = await Promise.all(
    Array.from({ length: 12 }, (_, index) => fixture.chat({ token, body: useBody({ messages: [{ role: "user", content: "req " + index }] }) })),
  );
  const bodies = await Promise.all(responses.map(async (response) => ({ status: response.status, body: await response.json() })));

  const admitted = bodies.filter((entry) => entry.status === 200);
  const refused = bodies.filter((entry) => entry.status !== 200);
  assert.equal(admitted.length, 3, "exactly three requests fit the cap");
  assert.equal(refused.length, 9, "the other nine were refused");
  for (const entry of refused) {
    assert.equal(entry.status, 429);
    assert.deepEqual(entry.body, { ok: false, decision: "deny", reasonCode: REASONS.DAILY_BUDGET_REACHED });
  }
  assert.equal(provider.calls.length, admitted.length, "no refused request reached the provider");
  const rows = fixture.db.ledgerRows();
  assert.equal(rows.length, 3, "one reservation per admitted request");
  assert.equal(fixture.db.committedNano(), cap, "the counter never overshoots the cap");
  fixture.db.close();
});

test("UT-PROXY-01 the signed short-lived session token issued on page load is required and short-lived", async () => {
  const fixture = createProxyFixture();
  const issued = await fixture.issueSession();
  assert.equal(issued.response.status, 200);
  const body = issued.body;
  assert.equal(body.ok, true);
  assert.equal(body.ttl_seconds, DEFAULT_SESSION_TTL_SECONDS);
  assert.equal(Date.parse(body.expires_at), NOW_MS + DEFAULT_SESSION_TTL_SECONDS * 1000);
  assert.deepEqual(body.caps, {
    max_input_tokens: MAX_INPUT_TOKENS,
    max_output_tokens: MAX_OUTPUT_TOKENS,
    max_turns: MAX_TURNS_PER_SESSION,
    max_tool_calls: MAX_TOOL_CALLS_PER_SESSION,
  });
  assert.deepEqual(body.models, { primary: PRIMARY_MODEL, fallback: FALLBACK_MODEL });

  // The token is signed with the key from context.env: three parts, no credential, no personal data.
  const parts = issued.token.split(".");
  assert.equal(parts.length, 3);
  assert.equal(parts[0], "v1");
  const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  assert.deepEqual(Object.keys(payload).sort(), ["exp", "iat", "iph", "sid", "v"]);
  assert.equal(payload.exp - payload.iat, DEFAULT_SESSION_TTL_SECONDS);
  assert.equal(JSON.stringify(body).includes(SIGNING_KEY), false, "the signing key never reaches the client");
  assert.equal(JSON.stringify(payload).includes(CLIENT_IP), false, "the client address is hashed, never stored or sent raw");

  // Missing, malformed and tampered tokens refuse before any provider call.
  await assertRefusal(await fixture.chat({ token: null }), 401, REASONS.SESSION_TOKEN_MISSING);
  await assertRefusal(await fixture.chat({ token: "not-a-token" }), 401, REASONS.SESSION_TOKEN_INVALID);
  const tamperedPayload = Buffer.from(JSON.stringify({ ...payload, sid: "0".repeat(32) })).toString("base64url");
  await assertRefusal(await fixture.chat({ token: `v1.${tamperedPayload}.${parts[2]}` }), 401, REASONS.SESSION_TOKEN_INVALID);
  await assertRefusal(await fixture.chat({ token: issued.token, ip: "198.51.100.9" }), 403, REASONS.SESSION_IP_MISMATCH);

  // Expired: after the short lifetime the same token is refused.
  const later = new Date(NOW_MS + (DEFAULT_SESSION_TTL_SECONDS + 1) * 1000).toISOString();
  await assertRefusal(
    await fixture.chat({ token: issued.token, env: { INFERENCE_NOW: later } }),
    401,
    REASONS.SESSION_TOKEN_EXPIRED,
  );
  assert.equal(fixture.provider.calls.length, 0, "every session refusal makes zero provider calls");
  assert.equal(fixture.db.ledgerRows().length, 0, "every session refusal reserves nothing");
  fixture.db.close();
});
