// UT-PROXY-01 — the 6-tool-call session cap holds across the turns of one session (spec S6 /
// T-036; NFR-11). The cap is cumulative per session, not per request body: the tool calls of
// every admitted turn are summed in the atomic D1 gate before any provider call, so a seventh
// tool call in a later turn of the same session is refused with zero extra provider calls.
//
// Runner: node --test tests/unit/t-036-tool-call-session-cap.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";

import {
  INFERENCE_REASON_CODES,
  MAX_TOOL_CALLS_PER_SESSION,
  PRIMARY_MODEL,
} from "../../scenario/origin-b/inference-proxy.js";
import { createProxyFixture } from "../helpers/inference-harness.mjs";

test("UT-PROXY-01 the 6-tool-call session cap holds across turns of one session", async () => {
  const fixture = createProxyFixture();
  const { token } = await fixture.issueSession();
  const statuses = [];
  let refusal = null;
  for (let i = 0; i <= MAX_TOOL_CALLS_PER_SESSION; i += 1) {
    const response = await fixture.chat({
      token,
      body: {
        model: PRIMARY_MODEL,
        messages: [
          { role: "user", content: "call tool " + i },
          { role: "tool", tool_call_id: "call-" + i, content: "ok" },
        ],
        max_tokens: 400,
      },
    });
    statuses.push(response.status);
    const body = await response.json();
    if (response.status !== 200) refusal = body;
  }
  assert.deepEqual(
    statuses.slice(0, MAX_TOOL_CALLS_PER_SESSION),
    Array(MAX_TOOL_CALLS_PER_SESSION).fill(200),
    "the first six tool-call turns are admitted",
  );
  assert.equal(statuses[MAX_TOOL_CALLS_PER_SESSION], 400, "the seventh tool call in the session is refused");
  assert.deepEqual(refusal, {
    ok: false,
    decision: "deny",
    reasonCode: INFERENCE_REASON_CODES.TOOL_CALL_CAP_EXCEEDED,
  });
  assert.equal(
    fixture.provider.calls.length,
    MAX_TOOL_CALLS_PER_SESSION,
    "no provider call for the refused seventh tool call",
  );
  fixture.db.close();
});
