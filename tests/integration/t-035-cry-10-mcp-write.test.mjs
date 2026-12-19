// IT-CRY-10 including the MCP write (spec S5 / T-035): a freshly certified session with no grant
// is denied on every protected operation, including the single MCP write. The certificate
// authenticates a key and nothing else: it is never an authorization, a capability or a grant.
//
// Clauses: CRY-10 (plan.md:417), IT-CRY-10 (plan.md:1865), `[P8]` condition (plan.md:2157);
// contracts docs/contracts.md INV-26 (no permission from a certificate) and INV-25 (a receipt is
// never an authorization); D-T028-1 (independent purpose and validation).
//
// Offline in Node against the real certificate endpoint handler and the real MCP backend handler
// with real Request objects; no network, no dependency.
// Runner: node --test tests/integration/t-035-cry-10-mcp-write.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { readCertificateFacts } from "../../adapters/key-lifecycle/index.js";
import {
  bookingArguments,
  callTool,
  createMcpFixture,
  mintAttenuatedAuthorization,
  requestDigestOf,
  validCallArguments,
} from "./helpers/mcp-harness.mjs";
import { createEndpointFixture, CERTIFICATE_ORIGIN } from "./helpers/t-035-harness.mjs";

function assertNothingRecorded(backend) {
  assert.equal(backend.state.effects, 0, "a refused write has no effect");
  assert.equal(backend.state.outcomes.size, 0, "a refused write stores no outcome");
  assert.equal(backend.state.writeStore.size, 0, "a refused write records no write nonce");
  assert.equal(backend.state.seenNonces.size, 0, "a refused write records no seen nonce");
}

test("IT-CRY-10 a freshly certified session with no grant is denied on the MCP write and the certificate never substitutes for a capability", async () => {
  const endpoint = await createEndpointFixture();
  const { session, obtained, verified, certificate } = await endpoint.certifiedSession();

  // The session really is certified, and the verified result carries no permission at all.
  assert.equal(verified.authenticates, "session-key-only");
  assert.equal(verified.permission, null);
  assert.equal(verified.confersPermission, false);
  assert.equal(verified.binding.origin, CERTIFICATE_ORIGIN);
  assert.equal(verified.binding.sessionKey, session.publicKeyJwk.x);
  assert.equal(verified.binding.sessionKeyThumbprint, session.thumbprint);
  for (const field of ["decision", "permits", "grant", "allowed", "permission"]) {
    if (field === "permission") {
      assert.equal(verified.permission, null);
    } else {
      assert.equal(Object.hasOwn(verified, field), false, "the verified certificate has no " + field + " field");
    }
  }
  const facts = readCertificateFacts(certificate, { rootKey: endpoint.rootPublicKey });
  assert.equal(facts.ok, true);
  assert.equal(facts.facts.certificate_purpose, "session-certificate");

  // The MCP backend pins the same root key; the certified session holds no grant.
  const { backend } = createMcpFixture({ rootKey: endpoint.root });
  const args = bookingArguments();
  const digest = requestDigestOf(args);

  // 1. No authorization at all, with the certificate attached and a client-side allowed claim:
  //    refused as authorization-missing; the certificate is never read as an authorization.
  const missing = await callTool(backend, {
    ...args,
    allowed: true,
    decision: "allow",
    certificate,
    session_certificate: certificate,
    session_public_key: session.publicKeyJwk,
  });
  assert.equal(missing.isError, true);
  assert.equal(missing.payload.ok, false);
  assert.equal(missing.payload.reasonCode, "authorization-missing");
  assertNothingRecorded(backend);

  // 2. The certificate presented as the authorization token: refused by the independent
  //    delegation validator (independent purpose and validation, D-T028-1), zero effects.
  const asAuthorization = await callTool(backend, { ...args, authorization: certificate, allowed: true });
  assert.equal(asAuthorization.isError, true);
  assert.equal(asAuthorization.payload.ok, false);
  assert.equal(asAuthorization.payload.decision, "deny");
  assert.equal(asAuthorization.payload.reasonCode, "chain-invalid");
  assert.equal(Object.hasOwn(asAuthorization.payload, "permits"), false);
  assertNothingRecorded(backend);

  // 3. The certificate record/response shape presented as the authorization is refused too.
  const asRecord = await callTool(backend, {
    ...args,
    authorization: {
      certificate,
      kid: obtained.kid,
      issuer: obtained.issuer,
      origin: obtained.origin,
      action: obtained.action,
      exp: obtained.exp,
      authenticated: false,
    },
    allowed: true,
  });
  assert.equal(asRecord.isError, true);
  assert.equal(asRecord.payload.ok, false);
  assertNothingRecorded(backend);

  // 4. The certificate bound to the write's own digest as a forged capability-like object is
  //    still refused: the certificate is not a capability and has no capability identifier.
  const asCapability = await callTool(backend, {
    ...args,
    authorization: {
      certificate,
      capabilityId: "cap-from-certificate",
      nonce: "nonce-from-certificate",
      requestDigest: digest,
    },
    allowed: true,
  });
  assert.equal(asCapability.isError, true);
  assert.equal(asCapability.payload.ok, false);
  assertNothingRecorded(backend);

  // 5. Only an explicit capability (a real attenuated authorization with its own grant) admits
  //    the write; the certified session's certificate was never needed for it.
  const granted = mintAttenuatedAuthorization(endpoint.root, {
    capabilityId: "cap-t035-granted",
    jti: "jti-t035-granted",
    requestDigest: digest,
  });
  const admitted = await callTool(backend, validCallArguments(granted.authorization, args));
  assert.equal(admitted.isError, false);
  assert.equal(admitted.payload.ok, true);
  assert.equal(backend.state.effects, 1);

  // The tool result never echoes the certificate or a key byte.
  assert.equal(admitted.text.includes(certificate), false);
  assert.equal(admitted.text.includes(session.publicKeyJwk.x), false);
});

test("IT-CRY-10 the certificate path is never consulted as permission by the MCP write gate", async () => {
  // Structural: the certificate endpoint module imports no policy or mediation module and
  // exposes no grant/decision surface.
  const { readFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const source = await readFile(
    path.join(process.cwd(), "scenario", "origin-b", "session-certificate-endpoint.js"),
    "utf8",
  );
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.equal(/from\s+["'][^"']*core\/policy/.test(code), false, "no policy decision import");
  assert.equal(/from\s+["'][^"']*adapters\/enforcement/.test(code), false, "no enforcement adapter import");
  assert.equal(/\bmediate\s*\(/.test(code), false, "no mediation call");
});
