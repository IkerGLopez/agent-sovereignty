// IT-REV-09 — write replay protection at the single MCP write (spec S5 / T-035; REV-09,
// plan.md:403; catalogue IT-REV-09, plan.md:1860; contracts docs/contracts.md row `MCP validator`,
// INV-24, INV-20; S-k one idempotent write keyed by the capability identifier; `[L21]` no durable
// replay store).
//
// Cases: a replayed write inside the validity window returns the original outcome with exactly
// one effect; the same nonce with a different request digest is refused; a non-idempotent write
// with no durable store is denied; a replayed read still proceeds under expiry.
// Offline in Node against the Pages Function handler module invoked with real Request objects.
// Runner: node --test tests/integration/rev-09.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { admitRead } from "../../core/policy/index.js";
import {
  bookingArguments,
  callTool,
  createMcpFixture,
  mintAttenuatedAuthorization,
  requestDigestOf,
  validCallArguments,
} from "./helpers/mcp-harness.mjs";

test("IT-REV-09 a replayed write returns the original outcome with exactly one effect, and a non-idempotent write is denied", async () => {
  const { rootKey, backend } = createMcpFixture();
  const args = bookingArguments();
  const digest = requestDigestOf(args);

  const first = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-rev-09-write",
    jti: "jti-rev-09-write-1",
    requestDigest: digest,
  });
  const firstCall = await callTool(backend, validCallArguments(first.authorization, args));
  assert.equal(firstCall.isError, false);
  assert.equal(firstCall.payload.ok, true);
  assert.equal(firstCall.payload.decision, "allow");
  assert.equal(firstCall.payload.outcome.status, "booked");
  assert.equal(backend.state.effects, 1, "the first write has exactly one effect");
  assert.equal(backend.state.outcomes.size, 1);
  assert.equal(backend.state.writeStore.size, 1);

  // A fresh authorization for the same capability identifier (fresh nonce, same idempotent
  // operation keyed by the capability id) returns the original outcome with no second effect.
  const reissued = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-rev-09-write",
    jti: "jti-rev-09-write-2",
    requestDigest: digest,
  });
  const reissuedCall = await callTool(backend, validCallArguments(reissued.authorization, args));
  assert.equal(reissuedCall.isError, false);
  assert.equal(reissuedCall.payload.ok, true);
  assert.deepEqual(reissuedCall.payload, firstCall.payload, "the original outcome is returned unchanged");
  assert.equal(backend.state.effects, 1, "the replay has exactly one effect");
  assert.equal(backend.state.outcomes.size, 1);
  assert.equal(backend.state.outcomes.get("cap-rev-09-write").outcome.booking_reference,
    firstCall.payload.outcome.booking_reference);

  // Replaying the same authorization inside the validity window is refused and changes nothing.
  const replay = await callTool(backend, validCallArguments(first.authorization, args));
  assert.equal(replay.isError, true);
  assert.equal(replay.payload.ok, false);
  assert.equal(replay.payload.reasonCode, "nonce-replayed");
  assert.equal(backend.state.effects, 1);
  assert.equal(backend.state.outcomes.size, 1);
  assert.equal(backend.state.writeStore.size, 2, "the fresh nonce was admitted once; the replay added nothing");

  // The same nonce with a different request digest is refused and changes nothing.
  const otherArgs = bookingArguments({ visit_date: "2027-04-01" });
  const changedDigest = await callTool(backend, validCallArguments(first.authorization, otherArgs));
  assert.equal(changedDigest.isError, true);
  assert.equal(changedDigest.payload.ok, false);
  assert.equal(changedDigest.payload.reasonCode, "request-digest-mismatch");
  assert.equal(backend.state.effects, 1);
  assert.equal(backend.state.writeStore.size, 2);

  // A non-idempotent write with no durable store is denied fail-closed, leaving no effect and
  // no new store entry.
  const nonIdempotentId = "cap-rev-09-non-idempotent";
  const operation = { effect: "write", idempotentByConstruction: false, key: nonIdempotentId };
  const nonIdempotentArgs = bookingArguments({ operation });
  const nonIdempotent = mintAttenuatedAuthorization(rootKey, {
    capabilityId: nonIdempotentId,
    jti: "jti-rev-09-non-idempotent",
    requestDigest: requestDigestOf(nonIdempotentArgs),
  });
  const denied = await callTool(backend, validCallArguments(nonIdempotent.authorization, nonIdempotentArgs));
  assert.equal(denied.isError, true);
  assert.equal(denied.payload.ok, false);
  assert.equal(denied.payload.decision, "deny");
  assert.equal(denied.payload.reasonCode, "non-idempotent-write");
  assert.equal(backend.state.effects, 1, "the denied write has no effect");
  assert.equal(backend.state.outcomes.size, 1);
  assert.equal(backend.state.writeStore.size, 2);
  assert.equal(backend.state.seenNonces.has("jti-rev-09-non-idempotent"), false);

  // A write keyed by anything other than the capability identifier is denied too.
  const wrongKeyId = "cap-rev-09-wrong-key";
  const wrongKeyArgs = bookingArguments({
    operation: { effect: "write", idempotentByConstruction: true, key: "cap-not-the-capability" },
  });
  const wrongKey = mintAttenuatedAuthorization(rootKey, {
    capabilityId: wrongKeyId,
    jti: "jti-rev-09-wrong-key",
    requestDigest: requestDigestOf(wrongKeyArgs),
  });
  const wrongKeyDenied = await callTool(backend, validCallArguments(wrongKey.authorization, wrongKeyArgs));
  assert.equal(wrongKeyDenied.isError, true);
  assert.equal(wrongKeyDenied.payload.reasonCode, "write-not-keyed-by-capability");
  assert.equal(backend.state.effects, 1);
});

test("IT-REV-09 a replayed read is refused inside the window and proceeds under expiry", () => {
  const store = new Map();
  const digest = "digest-rev-09-read";

  // Inside the validity window: first read admitted, replay refused.
  const first = admitRead("jti-rev-09-read", digest, store, 1000, 2000);
  assert.equal(first.ok, true);
  assert.equal(store.size, 1);
  const replay = admitRead("jti-rev-09-read", digest, store, 1500, 2000);
  assert.equal(replay.ok, false);
  assert.equal(replay.reasonCode, "nonce-replayed");
  assert.equal(store.size, 1);

  // Past expiry the entry is forgotten: expiry is the outer bound of the read risk ([L16]).
  const afterExpiry = admitRead("jti-rev-09-read", digest, store, 2500, 2000);
  assert.equal(afterExpiry.ok, true, "a read proceeds under expiry");
  assert.equal(store.size, 1, "an expired read is not recorded again");
});

test("IT-REV-09 the MCP backend requires MCP_ORIGIN and never falls back to the request origin", async () => {
  const { createMcpBackend } = await import("../../scenario/origin-b/mcp-backend.js");
  const { rootKey, list } = createMcpFixture();
  const backend = createMcpBackend({
    rootPublicKey: rootKey.publicKey,
    issuer: "http://localhost:8181",
    revocationList: list,
    action: "book",
    purpose: "booking",
    now: "2026-12-16T12:00:00Z",
  });
  const args = bookingArguments();
  const minted = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-rev-09-no-origin",
    jti: "jti-rev-09-no-origin",
    requestDigest: requestDigestOf(args),
  });
  const request = new Request("https://agent-sovereignty-origin-b.pages.dev/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "book_relocation_visit", arguments: validCallArguments(minted.authorization, args) },
    }),
  });
  const response = await backend.onRequestPost({ request });
  const json = await response.json();
  const payload = JSON.parse(json.result.content[0].text);
  assert.equal(payload.ok, false);
  assert.equal(payload.reasonCode, "config-missing");
  assert.equal(backend.state.effects, 0);
  assert.equal(backend.state.outcomes.size, 0);
});
