// IT-MCP-01 — the MCP backend validates the attenuated authorization independently and never
// trusts a client-side "allowed" claim (spec S3 / T-032; SEC-08, plan.md:220; contracts
// docs/contracts.md row `MCP validator`, INV-18 fail-closed, INV-19 no trust in client state,
// INV-25 a receipt is never an authorization).
//
// Offline in Node against the Pages Function handler module invoked with real Request objects;
// no network, no deployment, no dependency. Runner: node --test tests/integration/mcp-01.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  BOOK_GRANT,
  EXP,
  KID,
  MCP_ACTION,
  MCP_PURPOSE,
  NOW,
  ORIGIN_A,
  ORIGIN_B,
  ORIGIN_C,
  PEER_B,
  QUOTE_GRANT,
  bookingArguments,
  callTool,
  createMcpFixture,
  freshRevocationList,
  freshRootKey,
  mintAttenuatedAuthorization,
  requestDigestOf,
  validCallArguments,
} from "./helpers/mcp-harness.mjs";
import { issueAuthorization } from "../../adapters/delegation/index.js";
import { revocationDigest } from "../../core/attenuation/index.js";

function assertNothingRecorded(backend) {
  assert.equal(backend.state.effects, 0, "a refused call has no effect");
  assert.equal(backend.state.outcomes.size, 0, "a refused call stores no outcome");
  assert.equal(backend.state.writeStore.size, 0, "a refused call records no write nonce");
  assert.equal(backend.state.seenNonces.size, 0, "a refused call records no seen nonce");
}

test("IT-MCP-01: a client-side allowed claim without a valid attenuated authorization is refused fail-closed", async () => {
  const { rootKey, backend } = createMcpFixture();
  const args = bookingArguments();

  // 1. The client claims "allowed" and supplies no authorization at all: ignored and refused.
  const noAuthorization = await callTool(backend, { ...args, allowed: true, decision: "allow" });
  assert.equal(noAuthorization.status, 200);
  assert.equal(noAuthorization.isError, true);
  assert.equal(noAuthorization.payload.ok, false);
  assert.equal(noAuthorization.payload.decision, "deny");
  assert.equal(noAuthorization.payload.reasonCode, "authorization-missing");
  assertNothingRecorded(backend);

  // 2. A forged token plus the same client-side claim: refused by independent verification.
  const forged = await callTool(backend, { ...args, authorization: "not-a-biscuit-token", allowed: true });
  assert.equal(forged.isError, true);
  assert.equal(forged.payload.ok, false);
  assert.equal(forged.payload.reasonCode, "malformed-input");
  assertNothingRecorded(backend);

  // 3. A receipt presented as an authorization is never accepted (INV-25 / RCP-08).
  const receipt = await callTool(backend, {
    ...args,
    allowed: true,
    authorization: { canonical: "{}", signature: "A".repeat(86) },
  });
  assert.equal(receipt.isError, true);
  assert.equal(receipt.payload.reasonCode, "receipt-not-an-authorization");
  assertNothingRecorded(backend);

  // 4. A structurally valid token signed by another key is a broken chain (INV-18).
  const otherRoot = freshRootKey();
  const digest = requestDigestOf(args);
  const foreign = mintAttenuatedAuthorization(otherRoot, {
    capabilityId: "cap-mcp-01-foreign",
    jti: "jti-mcp-01-foreign",
    requestDigest: digest,
  });
  const foreignCall = await callTool(backend, validCallArguments(foreign.authorization, args));
  assert.equal(foreignCall.isError, true);
  assert.equal(foreignCall.payload.reasonCode, "chain-invalid");
  assertNothingRecorded(backend);

  // 5. Every CRY-04 binding mismatch is refused with its own reason code: another origin,
  //    another action, another purpose.
  const forC = issueAuthorization({
    issuerKey: rootKey.privateKey,
    kid: KID,
    recipient: { identity: `${ORIGIN_C}/transport_company`, origin: ORIGIN_C, network: "transport_company" },
    action: MCP_ACTION,
    purpose: MCP_PURPOSE,
    grants: [{ origin: ORIGIN_C, action: MCP_ACTION, purpose: MCP_PURPOSE }],
    exp: EXP,
    jti: "jti-mcp-01-origin",
    requestDigest: digest,
    capabilityId: "cap-mcp-01-origin",
  });
  assert.equal(forC.ok, true, "fixture token issued for origin C");
  const originMismatch = await callTool(backend, validCallArguments(forC.authorization, args));
  assert.equal(originMismatch.isError, true);
  assert.equal(originMismatch.payload.reasonCode, "origin-mismatch");

  const wrongAction = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-mcp-01-action",
    jti: "jti-mcp-01-action",
    requestDigest: digest,
    action: "quote",
    grants: [BOOK_GRANT, QUOTE_GRANT],
    narrowing: { grants: [QUOTE_GRANT] },
  });
  const actionMismatch = await callTool(backend, validCallArguments(wrongAction.authorization, args));
  assert.equal(actionMismatch.isError, true);
  assert.equal(actionMismatch.payload.reasonCode, "action-mismatch");

  const wrongPurpose = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-mcp-01-purpose",
    jti: "jti-mcp-01-purpose",
    requestDigest: digest,
    purpose: "relocation_quote",
    grants: [{ origin: ORIGIN_B, action: MCP_ACTION, purpose: "relocation_quote" }],
    narrowing: { grants: [{ origin: ORIGIN_B, action: MCP_ACTION, purpose: "relocation_quote" }] },
  });
  const purposeMismatch = await callTool(backend, validCallArguments(wrongPurpose.authorization, args));
  assert.equal(purposeMismatch.isError, true);
  assert.equal(purposeMismatch.payload.reasonCode, "purpose-mismatch");
  assertNothingRecorded(backend);

  // 6. The nonce is bound to the request digest: the same valid token sent with different
  //    arguments is refused and leaves no state behind.
  const valid = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-mcp-01-digest",
    jti: "jti-mcp-01-digest",
    requestDigest: digest,
  });
  const changedArguments = await callTool(
    backend,
    validCallArguments(valid.authorization, { visit_date: "2027-04-01" }),
  );
  assert.equal(changedArguments.isError, true);
  assert.equal(changedArguments.payload.reasonCode, "request-digest-mismatch");
  assertNothingRecorded(backend);

  // 7. Expired authorization is refused with its own reason code, store untouched.
  const expiredDigest = requestDigestOf(args);
  const expired = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-mcp-01-expired",
    jti: "jti-mcp-01-expired",
    requestDigest: expiredDigest,
    exp: "2026-12-10T00:00:00Z",
  });
  const expiredCall = await callTool(backend, validCallArguments(expired.authorization, args));
  assert.equal(expiredCall.isError, true);
  assert.equal(expiredCall.payload.reasonCode, "expired");
  assertNothingRecorded(backend);

  // 8. A revoked capability is refused by the separate status predicate (INV-9 / INV-10).
  const revokedId = "cap-mcp-01-revoked";
  const revokedFixture = createMcpFixture({
    rootKey,
    revocationList: freshRevocationList({ entries: [revocationDigest(revokedId)] }),
  });
  const revokedToken = mintAttenuatedAuthorization(rootKey, {
    capabilityId: revokedId,
    jti: "jti-mcp-01-revoked",
    requestDigest: requestDigestOf(args),
  });
  const revokedCall = await callTool(
    revokedFixture.backend,
    validCallArguments(revokedToken.authorization, args),
  );
  assert.equal(revokedCall.isError, true);
  assert.equal(revokedCall.payload.reasonCode, "revoked");
  assertNothingRecorded(revokedFixture.backend);

  // 9. A stale or missing revocation list fails closed (status unknown), never active.
  const staleList = freshRevocationList({ issued_at: "2026-12-01T00:00:00Z", ttl: "PT1H" });
  const staleFixture = createMcpFixture({ rootKey, revocationList: staleList });
  const staleCall = await callTool(
    staleFixture.backend,
    validCallArguments(valid.authorization, args),
  );
  assert.equal(staleCall.isError, true);
  assert.equal(staleCall.payload.reasonCode, "status-unknown");
  assertNothingRecorded(staleFixture.backend);

  // 10. A deployment without a pinned root key or revocation list refuses everything.
  const missingConfigBackend = (await import("../../scenario/origin-b/mcp-backend.js")).createMcpBackend({
    origin: ORIGIN_B,
    action: MCP_ACTION,
    purpose: MCP_PURPOSE,
    now: NOW,
  });
  const unconfiguredCall = await callTool(missingConfigBackend, validCallArguments(valid.authorization, args));
  assert.equal(unconfiguredCall.isError, true);
  assert.equal(unconfiguredCall.payload.ok, false);
  assert.equal(missingConfigBackend.state.effects, 0);
  assert.equal(missingConfigBackend.state.outcomes.size, 0);

  // A token issued for origin A is not accepted as a request for origin B either.
  const forA = issueAuthorization({
    issuerKey: rootKey.privateKey,
    kid: KID,
    recipient: { identity: `${ORIGIN_A}/sovereign_wallet`, origin: ORIGIN_A, network: "sovereign_wallet" },
    action: MCP_ACTION,
    purpose: MCP_PURPOSE,
    grants: [{ origin: ORIGIN_A, action: MCP_ACTION, purpose: MCP_PURPOSE }],
    exp: EXP,
    jti: "jti-mcp-01-for-a",
    requestDigest: requestDigestOf(args),
    capabilityId: "cap-mcp-01-for-a",
  });
  assert.equal(forA.ok, true);
  const wrongOriginCall = await callTool(backend, validCallArguments(forA.authorization, args));
  assert.equal(wrongOriginCall.isError, true);
  assert.equal(wrongOriginCall.payload.reasonCode, "origin-mismatch");
  assertNothingRecorded(backend);
});
