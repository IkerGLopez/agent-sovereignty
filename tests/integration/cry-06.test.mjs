// IT-CRY-06 — replay protection: a replayed authorization nonce inside the validity window is
// refused when the seen-nonce cache survived (spec S3 / T-032; CRY-06 plan.md:414; contracts
// docs/contracts.md row `MCP validator`, INV-20; `[L16]` expiry-bounded read replay in a
// stateless function).
//
// Offline in Node against the Pages Function handler module invoked with real Request objects;
// no network, no deployment, no dependency. Runner: node --test tests/integration/cry-06.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  bookingArguments,
  callTool,
  createMcpFixture,
  mintAttenuatedAuthorization,
  requestDigestOf,
  validCallArguments,
} from "./helpers/mcp-harness.mjs";

test("IT-CRY-06: replaying the same authorization inside the validity window is refused and leaves one effect", async () => {
  const { rootKey, backend } = createMcpFixture();
  const args = bookingArguments();
  const digest = requestDigestOf(args);
  const minted = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-cry-06-replay",
    jti: "jti-cry-06-replay",
    requestDigest: digest,
  });
  const request = validCallArguments(minted.authorization, args);

  const first = await callTool(backend, request);
  assert.equal(first.isError, false);
  assert.equal(first.payload.ok, true);
  assert.equal(backend.state.effects, 1);
  assert.equal(backend.state.seenNonces.size, 1, "the seen-nonce cache recorded the admitted invocation");

  // The same authorization (same jti and request digest) replayed inside its validity window.
  const replay = await callTool(backend, request);
  assert.equal(replay.isError, true);
  assert.equal(replay.payload.ok, false);
  assert.equal(replay.payload.decision, "deny");
  assert.equal(replay.payload.reasonCode, "nonce-replayed");
  assert.equal(backend.state.effects, 1, "the replay produced no second effect");
  assert.equal(backend.state.outcomes.size, 1);
  assert.equal(backend.state.writeStore.size, 1, "no second write nonce was recorded");
  assert.equal(backend.state.seenNonces.size, 1);

  // The same nonce with a different request digest is refused as well, and the store is unchanged.
  const otherArgs = bookingArguments({ visit_date: "2027-03-16" });
  const changedDigest = await callTool(backend, validCallArguments(minted.authorization, otherArgs));
  assert.equal(changedDigest.isError, true);
  assert.equal(changedDigest.payload.reasonCode, "request-digest-mismatch");
  assert.equal(backend.state.effects, 1);
  assert.equal(backend.state.writeStore.size, 1);

  // The documented stateless limit [L16]: the cache is module-scope in-memory state and is lost
  // on cold start. A fresh backend instance (a new isolate) still bounds replay by expiry and
  // binds the nonce to the request digest; it does not claim durable cross-isolate replay
  // protection. The same token is bound to its request digest, so the changed digest is refused.
  const freshIsolate = createMcpFixture({ rootKey });
  const changedInFresh = await callTool(freshIsolate.backend, validCallArguments(minted.authorization, otherArgs));
  assert.equal(changedInFresh.isError, true);
  assert.equal(changedInFresh.payload.reasonCode, "request-digest-mismatch");
  assert.equal(freshIsolate.backend.state.effects, 0);
});
