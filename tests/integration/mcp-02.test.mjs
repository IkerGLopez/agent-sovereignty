// IT-MCP-02 — with a valid attenuated authorization the single MCP tool succeeds; the write is
// idempotent by construction and keyed by the capability identifier, and any non-idempotent write
// is denied by the write gate (spec S3 / T-032; SEC-08, S-p, S-k; REV-09, INV-24).
//
// Offline in Node against the Pages Function handler module invoked with real Request objects;
// no network, no deployment, no dependency. Runner: node --test tests/integration/mcp-02.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  MCP_ACTION,
  MCP_PROTOCOL_VERSION,
  MCP_PURPOSE,
  MCP_TOOL_NAME,
  bookingArguments,
  callTool,
  createMcpFixture,
  mintAttenuatedAuthorization,
  requestDigestOf,
  rpc,
  validCallArguments,
} from "./helpers/mcp-harness.mjs";

test("IT-MCP-02: a valid attenuated authorization succeeds at the MCP tool", async () => {
  const { rootKey, backend } = createMcpFixture();
  const args = bookingArguments();
  const digest = requestDigestOf(args);
  const minted = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-mcp-02-valid",
    jti: "jti-mcp-02-valid",
    requestDigest: digest,
  });

  // The fixture authorization is genuinely attenuated: one hop, narrowed permitted set.
  assert.equal(minted.claims.hops, 1);
  assert.deepEqual(minted.claims.permits, [`${"http://localhost:8082"}|${MCP_ACTION}|${MCP_PURPOSE}`]);

  const call = await callTool(backend, validCallArguments(minted.authorization, args));
  assert.equal(call.status, 200);
  assert.equal(call.isError, false);
  assert.equal(call.payload.ok, true);
  assert.equal(call.payload.decision, "allow");
  assert.equal(call.payload.outcome.status, "booked");
  assert.equal(call.payload.outcome.visit_date, args.visit_date);
  assert.equal(call.payload.outcome.destination_city, args.destination_city);
  assert.equal(backend.state.effects, 1, "exactly one effect");
  assert.equal(backend.state.outcomes.size, 1);
  assert.equal(backend.state.writeStore.size, 1);
  assert.equal(backend.state.seenNonces.size, 1);
  // The result carries no label value and no token bytes.
  assert.equal(call.text.includes(minted.authorization), false, "the tool text never echoes the authorization");
});

test("the MCP endpoint speaks JSON-RPC and exposes exactly one tool (S-p: one MCP tool only)", async () => {
  const { backend } = createMcpFixture();

  const initialized = await rpc(backend, "initialize", {
    protocolVersion: MCP_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "test-client", version: "1.0.0" },
  });
  assert.equal(initialized.status, 200);
  assert.equal(initialized.json?.result?.protocolVersion, MCP_PROTOCOL_VERSION);
  assert.equal(typeof initialized.json?.result?.serverInfo?.name, "string");

  const notified = await rpc(backend, "notifications/initialized", {}, { notification: true });
  assert.ok(notified.status === 202 || notified.status === 204, "the initialized notification is accepted");

  const listed = await rpc(backend, "tools/list", {});
  assert.equal(listed.status, 200);
  const tools = listed.json?.result?.tools;
  assert.ok(Array.isArray(tools), "tools/list returns a tools array");
  assert.equal(tools.length, 1, "exactly one MCP tool exists");
  assert.equal(tools[0].name, MCP_TOOL_NAME);
  assert.equal(typeof tools[0].description, "string");
  assert.equal(tools[0].inputSchema?.type, "object");
  assert.ok(tools[0].inputSchema?.properties?.authorization, "the one tool schema names the authorization");
  assert.ok(tools[0].inputSchema?.properties?.visit_date, "the one tool schema names the booking date");
  assert.ok(tools[0].inputSchema?.properties?.destination_city, "the one tool schema names the destination city");

  // Any other tool name is refused: there is no second handler.
  const second = await rpc(backend, "tools/call", { name: "other_tool", arguments: {} });
  assert.equal(second.json?.result?.isError, true);
  const refusal = JSON.parse(second.json.result.content[0].text);
  assert.equal(refusal.ok, false);
  assert.equal(refusal.reasonCode, "unknown-tool");
  assert.equal(backend.state.effects, 0);
});

test("the single write is idempotent by construction keyed by the capability identifier", async () => {
  const { rootKey, backend } = createMcpFixture();
  const args = bookingArguments();
  const digest = requestDigestOf(args);

  const first = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-mcp-02-idempotent",
    jti: "jti-mcp-02-idempotent-1",
    requestDigest: digest,
  });
  const firstCall = await callTool(backend, validCallArguments(first.authorization, args));
  assert.equal(firstCall.isError, false);
  assert.equal(firstCall.payload.ok, true);
  assert.equal(backend.state.effects, 1);

  // A second authorization for the same capability identifier (fresh nonce, same operation
  // keyed by capability id) returns the original outcome and creates no second effect.
  const second = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-mcp-02-idempotent",
    jti: "jti-mcp-02-idempotent-2",
    requestDigest: digest,
  });
  const secondCall = await callTool(backend, validCallArguments(second.authorization, args));
  assert.equal(secondCall.isError, false);
  assert.equal(secondCall.payload.ok, true);
  assert.deepEqual(secondCall.payload, firstCall.payload, "the original outcome is returned unchanged");
  assert.equal(backend.state.effects, 1, "the capability's write has exactly one effect");
  assert.equal(backend.state.outcomes.size, 1);
});

test("a non-idempotent write is denied by the write gate and leaves no effect", async () => {
  const { rootKey, backend } = createMcpFixture();
  const capabilityId = "cap-mcp-02-non-idempotent";
  const operation = {
    effect: "write",
    idempotentByConstruction: false,
    key: capabilityId,
  };
  const args = bookingArguments({ operation });
  const digest = requestDigestOf(args);
  const minted = mintAttenuatedAuthorization(rootKey, {
    capabilityId,
    jti: "jti-mcp-02-non-idempotent",
    requestDigest: digest,
  });

  const call = await callTool(backend, validCallArguments(minted.authorization, args));
  assert.equal(call.isError, true);
  assert.equal(call.payload.ok, false);
  assert.equal(call.payload.decision, "deny");
  assert.equal(call.payload.reasonCode, "non-idempotent-write");
  assert.equal(backend.state.effects, 0);
  assert.equal(backend.state.outcomes.size, 0);
  assert.equal(backend.state.writeStore.size, 0);
  assert.equal(backend.state.seenNonces.size, 0);

  // A write keyed by something other than the capability identifier is refused too.
  const wrongKey = "cap-some-other-key";
  const mismatchArgs = bookingArguments({
    operation: { effect: "write", idempotentByConstruction: true, key: wrongKey },
  });
  const mismatchMinted = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-mcp-02-wrong-key",
    jti: "jti-mcp-02-wrong-key",
    requestDigest: requestDigestOf(mismatchArgs),
  });
  const mismatch = await callTool(backend, validCallArguments(mismatchMinted.authorization, mismatchArgs));
  assert.equal(mismatch.isError, true);
  assert.equal(mismatch.payload.reasonCode, "write-not-keyed-by-capability");
  assert.equal(backend.state.effects, 0);
  assert.equal(backend.state.writeStore.size, 0);
});

test("bounded caches are fail-closed at capacity: no outcome eviction and exactly one effect per capability", async () => {
  const { rootKey, backend } = createMcpFixture({ backend: { maxRecords: 4 } });
  const args = bookingArguments();
  const digest = requestDigestOf(args);

  const admit = async (capabilityId, jti) => {
    const minted = mintAttenuatedAuthorization(rootKey, { capabilityId, jti, requestDigest: digest });
    return callTool(backend, validCallArguments(minted.authorization, args));
  };

  const first = await admit("cap-bounded-a", "jti-bounded-a");
  assert.equal(first.payload.ok, true);
  assert.equal(first.payload.outcome.status, "booked");
  assert.equal((await admit("cap-bounded-b", "jti-bounded-b")).payload.ok, true);
  assert.equal(backend.state.effects, 2);

  // A fresh authorization for an already-admitted capability returns the original outcome
  // (idempotent by construction), not a second booking.
  const reissued = await admit("cap-bounded-a", "jti-bounded-a2");
  assert.equal(reissued.payload.ok, true);
  assert.deepEqual(reissued.payload, first.payload);
  assert.equal(backend.state.effects, 2);
  assert.equal(backend.state.outcomes.size, 2);

  // Fill the bounded caches to capacity (4): one more capability is admitted.
  assert.equal((await admit("cap-bounded-c", "jti-bounded-c")).payload.ok, true);
  assert.equal(backend.state.effects, 3);
  assert.equal(backend.state.seenNonces.size, 4);
  assert.equal(backend.state.writeStore.size, 4);

  // At capacity the next distinct capability is refused fail-closed: nothing evicted, no effect.
  const refused = await admit("cap-bounded-d", "jti-bounded-d");
  assert.equal(refused.payload.ok, false);
  assert.equal(refused.payload.reasonCode, "capacity-exceeded");
  assert.equal(backend.state.effects, 3);
  assert.equal(backend.state.outcomes.size, 3);
  assert.equal(backend.state.seenNonces.size, 4);
  assert.equal(backend.state.writeStore.size, 4);

  // The recorded replay entry and outcome of the first capability were not evicted: its
  // original token is still refused as a nonce replay and its outcome is still the original.
  const original = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-bounded-a",
    jti: "jti-bounded-a",
    requestDigest: digest,
  });
  const replay = await callTool(backend, validCallArguments(original.authorization, args));
  assert.equal(replay.payload.ok, false);
  assert.equal(replay.payload.reasonCode, "nonce-replayed");
  assert.equal(backend.state.outcomes.get("cap-bounded-a")?.outcome?.status, "booked");
  assert.equal(backend.state.effects, 3);
});

test("expired cache entries are pruned so the bounded capacity is reusable", async () => {
  let currentNow = "2026-12-16T12:00:00Z";
  const { rootKey, backend } = createMcpFixture({
    backend: { maxRecords: 2, now: () => currentNow },
  });
  const args = bookingArguments();
  const digest = requestDigestOf(args);

  const shortLived = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-expiry-a",
    jti: "jti-expiry-a",
    requestDigest: digest,
    exp: "2026-12-16T12:30:00Z",
  });
  const first = await callTool(backend, validCallArguments(shortLived.authorization, args));
  assert.equal(first.payload.ok, true);
  assert.equal(backend.state.effects, 1);
  assert.equal(backend.state.seenNonces.size, 1);
  assert.equal(backend.state.writeStore.size, 1);

  // Past the short-lived token's expiry the token is refused and its expired cache entries are
  // pruned, so the bounded capacity is available to the next distinct capability.
  currentNow = "2026-12-16T13:00:00Z";
  const expired = await callTool(backend, validCallArguments(shortLived.authorization, args));
  assert.equal(expired.payload.ok, false);
  assert.equal(expired.payload.reasonCode, "expired");

  const next = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-expiry-b",
    jti: "jti-expiry-b",
    requestDigest: digest,
    exp: "2026-12-17T12:00:00Z",
  });
  const second = await callTool(backend, validCallArguments(next.authorization, args));
  assert.equal(second.payload.ok, true);
  assert.equal(backend.state.effects, 2);
  assert.equal(backend.state.seenNonces.size, 1);
  assert.equal(backend.state.writeStore.size, 1);
  assert.equal(backend.state.seenNonces.has("jti-expiry-a"), false);
});

