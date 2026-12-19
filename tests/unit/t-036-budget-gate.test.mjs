// UT-BUDGET-01 — atomic, pre-call, fail-closed, cost-aware budget gate (spec S6 / plan T-036;
// NFR-13, INV-27, `[D7]`). The reservation equals the worst-case cost of the request (maximum
// admitted input 16,000 tokens at $0.10/M plus the output cap 400 tokens at $0.50/M = $0.0018),
// not a flat count of calls; it is made before the provider call and released or reconciled
// against the provider's reported usage; an unreadable or unwritable counter refuses with zero
// provider calls.
//
// Runner: node --test tests/unit/t-036-budget-gate.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";

import {
  INFERENCE_D1_SCHEMA,
  INFERENCE_REASON_CODES,
  MAX_INPUT_TOKENS,
  MAX_OUTPUT_TOKENS,
  PRIMARY_MODEL,
  WORST_CASE_RESERVATION_NANO,
  actualCostNano,
  worstCaseReservationNano,
} from "../../scenario/origin-b/inference-proxy.js";
import { createProxyFixture } from "../helpers/inference-harness.mjs";

const REASONS = INFERENCE_REASON_CODES;

test("UT-BUDGET-01 the reservation equals the worst-case cost of the request and precedes the provider call", async () => {
  // Worst case: 16,000 input tokens at $0.10/M + 400 output tokens at $0.50/M = $0.0018.
  assert.equal(WORST_CASE_RESERVATION_NANO, 1_800_000);
  assert.equal(WORST_CASE_RESERVATION_NANO, MAX_INPUT_TOKENS * 100 + MAX_OUTPUT_TOKENS * 500);
  assert.equal(worstCaseReservationNano(), WORST_CASE_RESERVATION_NANO);
  assert.equal(WORST_CASE_RESERVATION_NANO / 1_000_000_000, 0.0018);
  assert.equal(actualCostNano({ prompt_tokens: 1000, completion_tokens: 200 }), 1000 * 100 + 200 * 500);

  const seenDuringCall = [];
  const fixture = createProxyFixture();
  fixture.provider.onCall = () => {
    const rows = fixture.db.ledgerRows();
    seenDuringCall.push(rows);
  };
  fixture.provider.usage = { prompt_tokens: 10, completion_tokens: 5 };

  const { token } = await fixture.issueSession();
  const response = await fixture.chat({ token });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(fixture.provider.calls.length, 1);

  // The reservation was already committed BEFORE the provider call, at the worst-case amount.
  assert.equal(seenDuringCall.length, 1);
  assert.equal(seenDuringCall[0].length, 1, "one reservation row existed before the provider call");
  assert.equal(seenDuringCall[0][0].state, "reserved");
  assert.equal(seenDuringCall[0][0].reserved_nano, WORST_CASE_RESERVATION_NANO);
  assert.equal(seenDuringCall[0][0].amount_nano, WORST_CASE_RESERVATION_NANO);

  // After the call, the reservation is reconciled against the provider's reported usage:
  // 10 input tokens x 100 nano + 5 output tokens x 500 nano = 3,500 nano-USD.
  const rows = fixture.db.ledgerRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, "reconciled");
  assert.equal(rows[0].reserved_nano, WORST_CASE_RESERVATION_NANO);
  assert.equal(rows[0].amount_nano, 3500);
  assert.equal(fixture.db.committedNano(), 3500);
  assert.equal(body.usage.prompt_tokens, 10);
  assert.equal(body.usage.completion_tokens, 5);

  // Reported usage above the reservation is charged at the reported amount (never silently clamped).
  fixture.provider.usage = { prompt_tokens: 20000, completion_tokens: 500 };
  const second = await fixture.chat({ token });
  assert.equal(second.status, 200);
  await second.json();
  const secondRow = fixture.db.ledgerRows().find((row) => row.state === "reconciled" && row.amount_nano === 20000 * 100 + 500 * 500);
  assert.ok(secondRow, "an oversized reported usage is reconciled at the reported amount");
  fixture.db.close();
});

test("UT-BUDGET-01 the difference against reported usage is released back to the budget", async () => {
  // The cap fits exactly one worst-case reservation plus the actual cost of one small call
  // (3,500 nano). If the difference were not released after the first call, the second call
  // could not be admitted.
  const cap = WORST_CASE_RESERVATION_NANO + 3500;
  const fixture = createProxyFixture({ env: { INFERENCE_DAILY_BUDGET_NANO: String(cap) } });
  fixture.provider.usage = { prompt_tokens: 10, completion_tokens: 5 };
  const { token } = await fixture.issueSession();

  const first = await fixture.chat({ token });
  assert.equal(first.status, 200);
  await first.json();
  assert.equal(fixture.db.committedNano(), 3500, "the unused reservation is released back to the budget");

  const second = await fixture.chat({ token });
  assert.equal(second.status, 200, "the released difference lets the next request be admitted");
  await second.json();
  assert.equal(fixture.provider.calls.length, 2);
  assert.equal(fixture.db.committedNano(), 7000);

  // A third request would breach the cap and is refused before any provider call.
  const third = await fixture.chat({ token });
  assert.equal(third.status, 429);
  assert.deepEqual(await third.json(), { ok: false, decision: "deny", reasonCode: REASONS.DAILY_BUDGET_REACHED });
  assert.equal(fixture.provider.calls.length, 2, "the breaching request makes zero provider calls");
  assert.equal(fixture.db.ledgerRows().length, 2, "the breaching request reserves nothing");
  fixture.db.close();
});

test("UT-BUDGET-01 an unreadable or unwritable counter refuses with zero provider calls", async () => {
  // Unwritable counter: the one atomic gate statement throws on run.
  const unwritable = createProxyFixture({
    failure: (sql, phase) => phase === "run" && sql.includes("INSERT INTO budget_ledger"),
  });
  const { token } = await unwritable.issueSession();
  const refusedWrite = await unwritable.chat({ token });
  assert.equal(refusedWrite.status, 503);
  assert.deepEqual(await refusedWrite.json(), { ok: false, decision: "deny", reasonCode: REASONS.BUDGET_UNAVAILABLE });
  assert.equal(unwritable.provider.calls.length, 0, "no provider call when the counter cannot be written");
  assert.equal(unwritable.db.ledgerRows().length, 0);
  unwritable.db.close();

  // Unreadable counter: the gate statement cannot even be prepared.
  const unreadable = createProxyFixture({
    failure: (sql, phase) => phase === "prepare" && sql.includes("INSERT INTO budget_ledger"),
  });
  const t2 = (await unreadable.issueSession()).token;
  const refusedRead = await unreadable.chat({ token: t2 });
  assert.equal(refusedRead.status, 503);
  assert.deepEqual(await refusedRead.json(), { ok: false, decision: "deny", reasonCode: REASONS.BUDGET_UNAVAILABLE });
  assert.equal(unreadable.provider.calls.length, 0, "no provider call when the counter cannot be read");
  unreadable.db.close();

  // Missing D1 binding: fail closed, the provider call is refused, not attempted.
  const noDb = createProxyFixture();
  const t3 = (await noDb.issueSession()).token;
  const refusedNoDb = await noDb.chat({ token: t3, env: { INFERENCE_DB: undefined } });
  assert.equal(refusedNoDb.status, 503);
  assert.deepEqual(await refusedNoDb.json(), { ok: false, decision: "deny", reasonCode: REASONS.BUDGET_UNAVAILABLE });
  assert.equal(noDb.provider.calls.length, 0, "no provider call without a counter binding");
  noDb.db.close();

  // A refused gate whose diagnostic read also fails still refuses with zero provider calls.
  const noDiagnosis = createProxyFixture({
    env: { INFERENCE_DAILY_BUDGET_NANO: String(WORST_CASE_RESERVATION_NANO - 1) },
    failure: (sql, phase) => phase === "first" && sql.includes("FROM budget_ledger"),
  });
  const t4 = (await noDiagnosis.issueSession()).token;
  const refused = await noDiagnosis.chat({ token: t4 });
  assert.equal(refused.status, 503);
  assert.deepEqual(await refused.json(), { ok: false, decision: "deny", reasonCode: REASONS.BUDGET_UNAVAILABLE });
  assert.equal(noDiagnosis.provider.calls.length, 0);
  noDiagnosis.db.close();
});

test("UT-BUDGET-01 the D1 schema holds only budget counters and the reservation ledger", async () => {
  const schema = INFERENCE_D1_SCHEMA.join("\n");
  assert.ok(schema.includes("CREATE TABLE IF NOT EXISTS budget_ledger"));
  // [D7]: counters and the reservation ledger only — never personal data, authorizations,
  // credentials, conversations, prompt or message columns, and no IP address column.
  for (const forbidden of ["conversation", "message", "prompt", "authorization", "credential", "token", "email", "address", "ip_address"]) {
    assert.equal(new RegExp(forbidden, "i").test(schema), false, "the D1 schema holds no " + forbidden);
  }
  assert.ok(schema.includes("ip_hash"), "the per-IP counter is keyed by a hash of the client address");
  assert.ok(schema.includes("session_hash"), "the per-session turn counter is keyed by a session hash");
  assert.ok(schema.includes("reserved_nano") && schema.includes("amount_nano"), "the ledger records the reservation and the reconciled amount");
  assert.ok(schema.includes(PRIMARY_MODEL) === false, "no model or provider detail is part of the schema");
});
