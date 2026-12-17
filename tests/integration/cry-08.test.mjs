// IT-CRY-08 — session certificate: short-lived, narrowly scoped, bound to the session public key,
// issued by the single endpoint on the existing serverless MCP peer (spec S9 / T-028).
// Clause: CRY-08 (plan.md:416), catalogue IT-CRY-08 (plan.md:1863), 6.6.10 (plan.md:1357).
// Contracts: docs/contracts.md row `KeyLifecycle` (INV-26), §4 `[L20]` (the certificate binds a
// session key for one origin and one action within a short expiry and proves nothing about who
// is behind the browser), docs/decisions.md D-T028-1 and D-T009-2 (the certificate shares the
// Biscuit format with the delegation token and carries an **independent purpose and independent
// validations**).
//
// Offline in Node against the scripted single endpoint of the serverless MCP peer
// (tests/integration/helpers/key-lifecycle-harness.mjs); no network, no browser, no dependency.
// The publisher root key pair is generated at runtime and never committed.
// Runner: node --test tests/integration/cry-08.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { biscuit } from "../../core/attenuation/biscuit.js";
import { issueAuthorization, verifyAuthorization, handlePeerRequest } from "../../adapters/delegation/index.js";
import {
  CERTIFICATE_MAX_TTL_SECONDS,
  CERTIFICATE_NOTICE,
  CERTIFICATE_PURPOSE,
  CERTIFICATE_RESPONSE_FIELDS,
  KEY_LIFECYCLE_REASON_CODES,
  SESSION_CERTIFICATE_ENDPOINT_PATH,
  createSessionCertificateClient,
  generateSessionKey,
  readCertificateFacts,
  verifySessionCertificate,
} from "../../adapters/key-lifecycle/index.js";
import {
  CERTIFICATE_ACTION,
  CERTIFICATE_ORIGIN,
  ENDPOINT_URL,
  EXP,
  ISSUED_AT,
  ISSUER,
  NOW,
  ROOT,
  createKeyFixture,
  verifyInFixture,
} from "./helpers/key-lifecycle-harness.mjs";

const PEER = Object.freeze({ identity: CERTIFICATE_ORIGIN + "/site_net", origin: CERTIFICATE_ORIGIN, network: "site_net" });
const EVIDENCE_README = path.join(ROOT, "adapters", "key-lifecycle", "README.md");
const OTHER_ORIGIN = "http://localhost:8192";

/** Turn one adapter refusal into an assertion-friendly error with its reason code. */
function mustBeOk(result, label) {
  assert.equal(result.ok, true, label + ": " + JSON.stringify(result));
  return result;
}

// --- the single endpoint client and the certificate it obtains ---------------------------------

test("IT-CRY-08 the session-certificate client obtains a short-lived, narrowly scoped certificate bound to the session public key from the single endpoint of the MCP peer", async () => {
  const fixture = await createKeyFixture();
  const session = await generateSessionKey();
  const client = createSessionCertificateClient({
    endpoint: ENDPOINT_URL,
    fetchImpl: fixture.loader,
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
  });
  const obtained = mustBeOk(
    await client.requestCertificate({ sessionPublicKey: session.publicKeyJwk }),
    "the certificate request must succeed",
  );

  // The single endpoint of `[P8]` on the existing serverless MCP peer: one POST, one path.
  assert.equal(SESSION_CERTIFICATE_ENDPOINT_PATH, "/api/session-certificate");
  assert.equal(ENDPOINT_URL, "http://localhost:8193/api/session-certificate");
  assert.deepEqual(fixture.networkLog, [{ url: ENDPOINT_URL, method: "POST" }]);
  assert.deepEqual(JSON.parse(fixture.bodies[0].bodyText), {
    session_public_key: session.publicKeyJwk,
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
  });
  const sent = fixture.bodies[0].bodyText;
  assert.equal(sent.includes('"d"'), false, "the client never sends private key material");
  assert.equal(sent.includes("private"), false);

  // Short-lived (900 s, the frozen maximum) and narrowly scoped: one origin, one action.
  assert.equal(CERTIFICATE_MAX_TTL_SECONDS, 900);
  assert.equal(obtained.exp, EXP);
  assert.equal(Date.parse(obtained.exp) - Date.parse(ISSUED_AT), 900 * 1000);
  assert.equal(obtained.origin, CERTIFICATE_ORIGIN);
  assert.equal(obtained.action, CERTIFICATE_ACTION);
  assert.equal(obtained.issuer, ISSUER);
  assert.equal(obtained.kid, fixture.kid);
  assert.equal(obtained.session_key, session.publicKeyJwk.x);

  // The response schema states that no person was authenticated ([L20]).
  assert.deepEqual(Object.keys(obtained).sort(), ["ok", ...CERTIFICATE_RESPONSE_FIELDS].sort());
  assert.equal(CERTIFICATE_RESPONSE_FIELDS.includes("authenticated"), true);
  assert.equal(CERTIFICATE_RESPONSE_FIELDS.includes("notice"), true);
  assert.equal(obtained.authenticated, false);
  assert.equal(obtained.notice, CERTIFICATE_NOTICE);
  assert.equal(
    CERTIFICATE_NOTICE,
    "No person was authenticated: the certificate binds the session public key to the publisher root for one origin, one action and a short expiry, and confers no permission ([L20]).",
  );

  // The README carries the same statement, and the certificate is a key-binding step only.
  const readme = await readFile(EVIDENCE_README, "utf8");
  assert.ok(readme.includes("No person was authenticated"), "the README states that no person was authenticated");
  assert.ok(readme.includes("[L20]"), "the README names the `[L20]` limit");
  assert.ok(readme.includes("confers no permission"), "the README states that the certificate confers no permission");

  // The certificate verifies against the pinned root key and names the session public key.
  const verified = mustBeOk(
    await verifyInFixture(fixture, obtained.certificate, { sessionPublicKey: session.publicKeyJwk }),
    "the certificate must verify against the pinned root",
  );
  assert.equal(verified.authenticates, "session-key-only");
  assert.equal(verified.permission, null);
  assert.equal(verified.confersPermission, false);
  assert.equal(verified.binding.kid, fixture.kid);
  assert.equal(verified.binding.issuer, ISSUER);
  assert.equal(verified.binding.origin, CERTIFICATE_ORIGIN);
  assert.equal(verified.binding.action, CERTIFICATE_ACTION);
  assert.equal(verified.binding.sessionKey, session.publicKeyJwk.x);
  assert.equal(verified.binding.sessionKeyThumbprint, session.thumbprint);
  assert.equal(verified.binding.issuedAt, ISSUED_AT);
  assert.equal(verified.binding.exp, EXP);
  assert.equal(typeof verified.binding.certificateId, "string");

  // The token itself carries the certificate purpose and the bound session key, no grant fact.
  const facts = mustBeOk(
    readCertificateFacts(obtained.certificate, { rootKey: fixture.rootPublicKey }),
    "the certificate facts must be readable",
  );
  assert.equal(facts.purpose, CERTIFICATE_PURPOSE);
  assert.equal(CERTIFICATE_PURPOSE, "session-certificate");
  assert.equal(facts.facts.certificate_purpose, "session-certificate");
  assert.equal(facts.facts.certificate_session_key, session.publicKeyJwk.x);
  assert.equal(facts.facts.certificate_origin, CERTIFICATE_ORIGIN);
  assert.equal(facts.facts.certificate_action, CERTIFICATE_ACTION);
  assert.equal(facts.facts.certificate_kid, fixture.kid);
  assert.equal(facts.facts.certificate_exp, EXP);
  assert.equal(facts.facts.certificate_issued_at, ISSUED_AT);

  // The client never sends a private key: a CryptoKey or a JWK with `d` is refused before any fetch.
  const privateRefused = await client.requestCertificate({ sessionPublicKey: session.privateKey });
  assert.equal(privateRefused.ok, false);
  assert.equal(privateRefused.reasonCode, KEY_LIFECYCLE_REASON_CODES.SESSION_KEY_INVALID);
  const jwkRefused = await client.requestCertificate({
    sessionPublicKey: { kty: "OKP", crv: "Ed25519", x: session.publicKeyJwk.x, d: "AAAA" },
  });
  assert.equal(jwkRefused.ok, false);
  assert.equal(jwkRefused.reasonCode, "session-key-invalid");
  assert.equal(fixture.networkLog.length, 1, "a refused request makes zero fetches");
});

// --- refusals: another origin, another action, another key, expiry, tampering -------------------

test("IT-CRY-08 a certificate presented for another origin, action, session key or outside its short expiry is refused", async () => {
  const fixture = await createKeyFixture();
  const session = await generateSessionKey();
  const certificate = mustBeOk(fixture.mint({ sessionPublicKey: session.publicKeyJwk }), "mint").certificate;
  const otherSession = await generateSessionKey();

  // The boundary: 60 s past exp is inside the declared skew, 5 minutes past is expired.
  const insideSkew = await verifyInFixture(fixture, certificate, {
    sessionPublicKey: session.publicKeyJwk,
    now: "2026-12-16T12:16:00Z",
  });
  assert.equal(insideSkew.ok, true);

  const cases = [
    { id: "other origin", params: { sessionPublicKey: session.publicKeyJwk, origin: OTHER_ORIGIN }, reasonCode: "origin-mismatch" },
    { id: "other action", params: { sessionPublicKey: session.publicKeyJwk, action: "book" }, reasonCode: "action-mismatch" },
    { id: "other session key", params: { sessionPublicKey: otherSession.publicKeyJwk }, reasonCode: "session-key-mismatch" },
    { id: "expired", params: { sessionPublicKey: session.publicKeyJwk, now: "2026-12-16T12:20:00Z" }, reasonCode: "expired" },
    { id: "not yet valid", params: { sessionPublicKey: session.publicKeyJwk, now: "2026-12-16T11:50:00Z" }, reasonCode: "not-yet-valid" },
  ];
  for (const row of cases) {
    const refused = await verifyInFixture(fixture, certificate, row.params);
    assert.equal(refused.ok, false, row.id + ": must be refused");
    assert.equal(refused.decision, "deny", row.id);
    assert.equal(refused.reasonCode, row.reasonCode, row.id);
    assert.deepEqual(refused.receipt, {
      kind: "key-lifecycle-refusal",
      action: "verify-certificate",
      reasonCode: row.reasonCode,
    });
  }

  // A tampered token does not verify; the pinned keys are unchanged by any refusal.
  const tampered = certificate.slice(0, -1) + (certificate.endsWith("A") ? "B" : "A");
  const tamperedResult = await verifyInFixture(fixture, tampered, { sessionPublicKey: session.publicKeyJwk });
  assert.equal(tamperedResult.ok, false);
  assert.equal(tamperedResult.reasonCode, "certificate-invalid");
  assert.equal(fixture.registry.pinnedKeys().length, 1, "a refusal mutates no pinned key");

  // A certificate lifetime beyond the frozen maximum is refused at issuance, nothing minted.
  const tooLong = fixture.mint({ sessionPublicKey: session.publicKeyJwk, exp: "2026-12-16T14:00:00Z" });
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.decision, "deny");
  assert.equal(tooLong.reasonCode, "certificate-lifetime-exceeded");
  assert.deepEqual(tooLong.receipt, {
    kind: "key-lifecycle-refusal",
    action: "mint-certificate",
    reasonCode: "certificate-lifetime-exceeded",
  });

  // A rogue response schema (claiming a person was authenticated, or carrying a grant) is refused.
  const session2 = await generateSessionKey();
  for (const override of [
    { authenticated: true },
    { grant: { origin: CERTIFICATE_ORIGIN, action: CERTIFICATE_ACTION, purpose: "booking" } },
    { notice: "ok" },
  ]) {
    const rogue = createSessionCertificateClient({
      endpoint: ENDPOINT_URL,
      fetchImpl: async () => {
        const minted = fixture.mint({ sessionPublicKey: session2.publicKeyJwk });
        return Response.json({
          certificate: minted.certificate,
          kid: minted.kid,
          issuer: minted.issuer,
          origin: minted.origin,
          action: minted.action,
          exp: minted.exp,
          session_key: minted.sessionKey,
          authenticated: false,
          notice: CERTIFICATE_NOTICE,
          ...override,
        });
      },
      origin: CERTIFICATE_ORIGIN,
      action: CERTIFICATE_ACTION,
    });
    const refused = await rogue.requestCertificate({ sessionPublicKey: session2.publicKeyJwk });
    assert.equal(refused.ok, false, "rogue response " + JSON.stringify(override) + " must be refused");
    assert.equal(refused.reasonCode, "certificate-response-invalid");
  }

  // Any endpoint other than the single one of `[P8]` is refused before a fetch is made.
  let fetched = 0;
  const wrongEndpoint = createSessionCertificateClient({
    endpoint: "http://localhost:8193/api/other",
    fetchImpl: async () => {
      fetched += 1;
      return new Response("no", { status: 404 });
    },
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
  });
  const refusedEndpoint = await wrongEndpoint.requestCertificate({ sessionPublicKey: session2.publicKeyJwk });
  assert.equal(refusedEndpoint.ok, false);
  assert.equal(refusedEndpoint.reasonCode, "certificate-endpoint-invalid");
  assert.equal(fetched, 0);
});

// --- independence: same format, independent purpose and independent validations (D-T028-1) -----

test("IT-CRY-08 the certificate and the delegation token share the Biscuit format but carry independent purposes and independent validations", async () => {
  const fixture = await createKeyFixture();
  const session = await generateSessionKey();
  const certificate = mustBeOk(fixture.mint({ sessionPublicKey: session.publicKeyJwk }), "mint").certificate;

  // A genuine delegation token minted by the SAME publisher root key, same origin, same action.
  const issued = issueAuthorization({
    issuerKey: fixture.rootPrivateKey,
    kid: fixture.kid,
    recipient: PEER,
    action: CERTIFICATE_ACTION,
    purpose: "booking",
    grants: [{ origin: CERTIFICATE_ORIGIN, action: CERTIFICATE_ACTION, purpose: "booking" }],
    exp: EXP,
    jti: "jti-it-cry-08-01",
    requestDigest: "digest-it-cry-08-01",
    capabilityId: "cap-it-cry-08-01",
  });
  assert.equal(issued.ok, true, "the delegation token must be issued: " + JSON.stringify(issued));
  const delegationToken = issued.authorization;

  // Structural: one format (Biscuit), two independent purposes in the authority block.
  const publicHex = fixture.rootPublicKey.replace(/^ed25519\//, "");
  const rootPublic = biscuit.PublicKey.fromString(publicHex, biscuit.SignatureAlgorithm.Ed25519);
  const certificateSource = biscuit.Biscuit.fromBase64(certificate, rootPublic).getBlockSource(0);
  const delegationSource = biscuit.Biscuit.fromBase64(delegationToken, rootPublic).getBlockSource(0);
  assert.ok(certificateSource.includes('certificate_purpose("session-certificate")'));
  assert.equal(certificateSource.includes("grant("), false, "a certificate carries no grant fact");
  assert.equal(certificateSource.includes("capability_id("), false);
  assert.ok(delegationSource.includes('capability_id("cap-it-cry-08-01")'));
  assert.ok(delegationSource.includes('grant("'));
  assert.equal(delegationSource.includes("certificate_purpose"), false, "a delegation token carries no certificate purpose");

  // A delegation token is refused where a certificate is required (independent validation).
  const delegationAsCertificate = await verifyInFixture(fixture, delegationToken, {
    sessionPublicKey: session.publicKeyJwk,
  });
  assert.equal(delegationAsCertificate.ok, false);
  assert.equal(delegationAsCertificate.decision, "deny");
  assert.equal(delegationAsCertificate.reasonCode, "not-a-session-certificate");
  assert.deepEqual(delegationAsCertificate.receipt, {
    kind: "key-lifecycle-refusal",
    action: "verify-certificate",
    reasonCode: "not-a-session-certificate",
  });

  // A certificate is refused where a delegation token is required (independent validation): the
  // delegation validator only knows the authorization vocabulary, so the certificate is invalid.
  const certificateAsDelegation = verifyAuthorization(certificate, {
    rootKey: fixture.rootPublicKey,
    recipient: PEER,
    action: CERTIFICATE_ACTION,
    purpose: "booking",
    now: NOW,
  });
  assert.equal(certificateAsDelegation.ok, false);
  assert.equal(certificateAsDelegation.decision, "deny");
  assert.equal(certificateAsDelegation.reasonCode, "chain-invalid");
  assert.equal(Object.hasOwn(certificateAsDelegation, "permits"), false);

  // The same at the peer door of the delegation adapter: refused, no value, no permit.
  const doorRefused = handlePeerRequest(
    { kind: "authorization", authorization: certificate, recipient: PEER, action: CERTIFICATE_ACTION, purpose: "booking", now: NOW },
    { rootKey: fixture.rootPublicKey },
  );
  assert.equal(doorRefused.ok, false);
  assert.equal(doorRefused.decision, "deny");
  assert.equal(doorRefused.reasonCode, "chain-invalid");
  assert.equal(JSON.stringify(doorRefused).includes(session.publicKeyJwk.x), false);

  // The certificate validator refuses a token with the wrong purpose or with a mixed grant fact.
  const rootPrivate = biscuit.PrivateKey.fromString(fixture.rootPrivateKey);
  const x = session.publicKeyJwk.x;
  const baseFacts = [
    'certificate_issuer("' + ISSUER + '");',
    'certificate_kid("' + fixture.kid + '");',
    'certificate_session_key("' + x + '");',
    'certificate_origin("' + CERTIFICATE_ORIGIN + '");',
    'certificate_action("' + CERTIFICATE_ACTION + '");',
    'certificate_id("cap-it-cry-08-wrong");',
    'certificate_issued_at("' + ISSUED_AT + '");',
    'certificate_exp("' + EXP + '");',
  ];
  function build(facts) {
    const builder = new biscuit.BiscuitBuilder();
    builder.addCode(facts.join("\n"));
    return builder.build(rootPrivate).toBase64();
  }
  const wrongPurpose = build(['certificate_purpose("delegation-token");', ...baseFacts]);
  const wrongPurposeResult = await verifyInFixture(fixture, wrongPurpose, { sessionPublicKey: session.publicKeyJwk });
  assert.equal(wrongPurposeResult.ok, false);
  assert.equal(wrongPurposeResult.reasonCode, "not-a-session-certificate");

  const mixed = build([
    'certificate_purpose("session-certificate");',
    ...baseFacts,
    'grant("' + CERTIFICATE_ORIGIN + '", "' + CERTIFICATE_ACTION + '", "booking");',
  ]);
  const mixedResult = await verifyInFixture(fixture, mixed, { sessionPublicKey: session.publicKeyJwk });
  assert.equal(mixedResult.ok, false);
  assert.equal(mixedResult.reasonCode, "not-a-session-certificate");

  // The frozen purpose constant and code vocabulary are distinct from the delegation vocabulary.
  assert.equal(KEY_LIFECYCLE_REASON_CODES.NOT_A_SESSION_CERTIFICATE, "not-a-session-certificate");
  assert.equal(KEY_LIFECYCLE_REASON_CODES.CHAIN_INVALID, "chain-invalid");
});
