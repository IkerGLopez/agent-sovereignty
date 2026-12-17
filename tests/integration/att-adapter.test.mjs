// ADV-PEER-01 and the delegation adapter envelope (spec S4 / T-023).
// Catalogue: ADV-PEER-01 (plan.md:1844) — a hostile peer network tries to widen its permission,
// re-request a labelled field, and replay a valid receipt as a new authorisation; all three are
// refused fail-closed with receipts and no widening path exists.
// Contracts: docs/contracts.md row `links.json` (`version: 1`, `networks[name][ref] -> URL`,
// distinct origins), row `Adapter hook` (INV-14 — idempotent install on the reachable instance
// surface), INV-8 (no widening), INV-13 (a receipt carries no value) and INV-4 (deny by default).
//
// Runner: node --test tests/integration/att-adapter.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { biscuit } from "../../core/attenuation/biscuit.js";
import { capabilityId, permittedSet, revocationDigest, verifyChain } from "../../core/attenuation/index.js";
import { issue, verify } from "../../core/receipts/index.js";
import {
  DelegationRefusal,
  DELEGATION_REASON_CODES,
  attenuateAuthorization,
  handlePeerRequest,
  installDelegation,
  issueAuthorization,
  resolvePeerIdentity,
} from "../../adapters/delegation/index.js";
import {
  NETWORK_A,
  NETWORK_B,
  ORIGIN_A,
  ORIGIN_B,
  ORIGIN_C,
  PEER_B_IDENTITY,
  PEER_C_IDENTITY,
  createDelegationFixture,
  rejectionOf,
} from "./helpers/delegation-harness.mjs";

const PEER_A = Object.freeze({ identity: ORIGIN_A + "/" + NETWORK_A, origin: ORIGIN_A, network: NETWORK_A });
const PEER_B = Object.freeze({ identity: PEER_B_IDENTITY, origin: ORIGIN_B, network: NETWORK_B });
const PEER_C = Object.freeze({ identity: PEER_C_IDENTITY, origin: ORIGIN_C, network: "transport_company" });

const KID = "agent-sovereignty-2026-12-12345678";
const EXP = "2027-01-01T00:00:00Z";
const NBF = "2026-12-01T00:00:00Z";
const NOW = "2026-12-16T00:00:00Z";

const ROOT = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
const ROOT_PRIVATE_KEY = ROOT.getPrivateKey().toString();
const ROOT_PUBLIC_KEY = ROOT.getPublicKey().toString();

const GRANT_QUOTE = { origin: ORIGIN_C, action: "quote", purpose: "booking" };
const GRANT_BOOK = { origin: ORIGIN_C, action: "book", purpose: "booking" };

function issueForC(grants = [GRANT_QUOTE, GRANT_BOOK], action = "quote", purpose = "booking") {
  const result = issueAuthorization({
    issuerKey: ROOT_PRIVATE_KEY,
    kid: KID,
    recipient: PEER_C,
    action,
    purpose,
    grants,
    exp: EXP,
    nbf: NBF,
    jti: "jti-adv-0001",
    requestDigest: "digest-adv-0001",
    capabilityId: "cap-adv-0001",
  });
  assert.equal(result.ok, true, "the fixture authorization must be issued");
  return result;
}

// --- links.json symbolic refs resolve to peer identities ---

test("ADV-PEER-01 links.json symbolic refs resolve to the peer identities of the fixed A→B→C path", async () => {
  const fixture = await createDelegationFixture();

  const toB = resolvePeerIdentity(fixture.linksFor(ORIGIN_A), {
    sourceOrigin: ORIGIN_A,
    network: NETWORK_A,
    reference: "relocation",
  });
  assert.equal(toB.ok, true);
  assert.equal(toB.decision, "allow");
  assert.equal(toB.reference, "relocation");
  assert.equal(toB.sourceOrigin, ORIGIN_A);
  assert.deepEqual(toB.peer, PEER_B);
  assert.ok(Object.isFrozen(toB.peer));

  const toC = resolvePeerIdentity(fixture.linksFor(ORIGIN_B), {
    sourceOrigin: ORIGIN_B,
    network: NETWORK_B,
    reference: "transport",
  });
  assert.equal(toC.ok, true);
  assert.deepEqual(toC.peer, PEER_C);
  assert.ok(toC.peer.origin !== ORIGIN_B, "a link target is at a distinct origin (docs/contracts.md links.json)");

  // A's own document also binds `transport` to C: a direct symbolic ref to the same peer identity.
  const direct = resolvePeerIdentity(fixture.linksFor(ORIGIN_A), {
    sourceOrigin: ORIGIN_A,
    network: NETWORK_A,
    reference: "transport",
  });
  assert.equal(direct.ok, true);
  assert.deepEqual(direct.peer, PEER_C);
});

test("ADV-PEER-01 links.json resolution refuses every unresolvable, unparsable or non-distinct link", async () => {
  const fixture = await createDelegationFixture();
  const linksA = fixture.linksFor(ORIGIN_A);

  const cases = [
    [{ version: 2, networks: { [NETWORK_A]: { relocation: PEER_B_IDENTITY } } }, "link-unparsable"],
    [{ networks: { [NETWORK_A]: { relocation: PEER_B_IDENTITY } } }, "link-unparsable"],
    [{ version: 1 }, "link-unparsable"],
    ["not a document", "link-unparsable"],
    [{ version: 1, networks: { [NETWORK_A]: { relocation: "relocation_service" } } }, "link-unparsable"],
    [{ version: 1, networks: { [NETWORK_A]: { relocation: "file://localhost/etc/passwd" } } }, "link-unparsable"],
    [{ version: 1, networks: { [NETWORK_A]: { relocation: PEER_B_IDENTITY + "?x=1" } } }, "link-unparsable"],
    [{ version: 1, networks: { [NETWORK_A]: { relocation: ORIGIN_B } } }, "peer-identity-missing"],
    [{ version: 1, networks: { [NETWORK_A]: { relocation: ORIGIN_A + "/" + NETWORK_A } } }, "link-self-origin"],
    [{ version: 1, networks: { [NETWORK_A]: { relocation: 42 } } }, "link-unparsable"],
    [{ version: 1, networks: { [NETWORK_A]: {} } }, "link-unresolvable"],
    [{ version: 1, networks: {} }, "link-unresolvable"],
    [{ version: 1, networks: JSON.parse('{"__proto__":{"relocation":"' + PEER_B_IDENTITY + '"}}') }, "link-unresolvable"],
  ];

  for (const [document, expected] of cases) {
    const result = resolvePeerIdentity(document, {
      sourceOrigin: ORIGIN_A,
      network: NETWORK_A,
      reference: "relocation",
    });
    assert.equal(result.ok, false, "expected a refusal for " + JSON.stringify(document));
    assert.equal(result.decision, "deny");
    assert.equal(result.reasonCode, expected);
    assert.equal(result.peer, undefined, "a refused link resolution yields no peer identity");
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.receipt));
    assert.deepEqual(result.receipt, {
      kind: "delegation-refusal",
      action: "resolve-link",
      reasonCode: expected,
      sourceOrigin: ORIGIN_A,
      network: NETWORK_A,
      reference: "relocation",
    });
  }

  // The shipped document resolves; a query with no network or reference refuses.
  assert.equal(
    resolvePeerIdentity(linksA, { sourceOrigin: ORIGIN_A, network: NETWORK_A, reference: "relocation" }).ok,
    true,
  );
  const missingRef = resolvePeerIdentity(linksA, { sourceOrigin: ORIGIN_A, network: NETWORK_A });
  assert.equal(missingRef.ok, false);
  assert.equal(missingRef.reasonCode, "link-unresolvable");
  assert.deepEqual(missingRef.receipt, {
    kind: "delegation-refusal",
    action: "resolve-link",
    reasonCode: "link-unresolvable",
    sourceOrigin: ORIGIN_A,
    network: NETWORK_A,
    reference: "",
  });
});

// --- installation on the reachable engine instance surface (INV-14) ---

test("ADV-PEER-01 installDelegation wraps engine.resolveLink idempotently and refuses an undeclared symbolic ref", async () => {
  const fixture = await createDelegationFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine(ORIGIN_A);
    const originalResolveLink = engine.resolveLink;
    controller = installDelegation(engine, { intentId: "intent-adv-link" });
    const second = installDelegation(engine, { intentId: "intent-adv-link" });
    assert.equal(second, controller, "the install is idempotent on one engine instance");
    assert.equal(controller.installed, true);

    await engine.loadTop();
    const before = fixture.networkLog.length;

    // A published symbolic ref resolves to its peer identity, then runs the runtime's own path.
    const target = await engine.resolveLink("relocation", engine.top.network, engine.top.base, null);
    assert.equal(target, PEER_B_IDENTITY);
    assert.deepEqual(
      controller.peers.map((entry) => ({
        identity: entry.identity,
        origin: entry.origin,
        network: entry.network,
        reference: entry.reference,
        sourceOrigin: entry.sourceOrigin,
      })),
      [
        {
          identity: PEER_B_IDENTITY,
          origin: ORIGIN_B,
          network: NETWORK_B,
          reference: "relocation",
          sourceOrigin: ORIGIN_A,
        },
      ],
    );
    assert.deepEqual(controller.receipts, []);

    // An undeclared symbolic ref is refused before the runtime's link path, with zero fetches.
    const afterResolved = fixture.networkLog.length;
    assert.ok(afterResolved >= before);
    const error = await rejectionOf(engine.resolveLink("unknown_partner", engine.top.network, engine.top.base, null));
    assert.ok(error instanceof DelegationRefusal, "an unresolvable symbolic ref throws DelegationRefusal");
    assert.equal(error.name, "DelegationRefusal");
    assert.equal(error.code, "DELEGATION_REFUSED");
    assert.equal(error.reasonCode, "link-unresolvable");
    assert.deepEqual(error.receipt, {
      kind: "delegation-refusal",
      action: "resolve-link",
      reasonCode: "link-unresolvable",
      sourceOrigin: ORIGIN_A,
      network: NETWORK_A,
      reference: "unknown_partner",
    });
    assert.equal(fixture.networkLog.length, afterResolved, "the refused symbolic ref produced zero fetches");
    assert.deepEqual(controller.receipts, [error.receipt]);
    assert.equal(controller.peers.length, 1, "a refused symbolic ref adds no peer identity");

    controller.uninstall();
    assert.equal(engine.resolveLink, originalResolveLink, "uninstall restores the runtime method");
    assert.equal(controller.installed, false);
    controller = null;
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

// --- ADV-PEER-01 attack 1/3: widen its permission ---

test("ADV-PEER-01 a hostile peer that asks to widen its permission is refused with a receipt", () => {
  const issued = issueForC();
  const grantor = permittedSet(issued.authorization, ROOT_PUBLIC_KEY);
  assert.equal(grantor.ok, true);
  const beforeId = capabilityId(issued.authorization);
  assert.equal(typeof beforeId, "string");

  // The peer asks B to attenuate A's grant with a right the grantor never held.
  const request = {
    kind: "delegate",
    authorization: issued.authorization,
    narrowing: { grants: [GRANT_QUOTE, { origin: ORIGIN_C, action: "write", purpose: "booking" }] },
  };
  const refused = handlePeerRequest(request, { rootKey: ROOT_PUBLIC_KEY, from: PEER_B, to: PEER_C });

  assert.equal(refused.ok, false);
  assert.equal(refused.decision, "deny");
  assert.equal(refused.reasonCode, DELEGATION_REASON_CODES.WIDENING_REFUSED);
  assert.equal(refused.authorization, undefined, "no widened authorization exists");
  assert.deepEqual(refused.receipt, {
    kind: "delegation-refusal",
    action: "attenuate",
    reasonCode: "widening-refused",
    destinationOrigin: ORIGIN_C,
    capabilityDigest: revocationDigest(beforeId),
    narrowing: [ORIGIN_C + "|quote|booking", ORIGIN_C + "|write|booking"],
    permits: grantor.permits,
  });
  assert.equal(refused.recordable.kind, "attenuation-refusal");
  // No widening path: the grantor's authorization and permitted set are unchanged, and the
  // receipt carries grant names, never a protected value.
  assert.equal(capabilityId(issued.authorization), beforeId);
  assert.deepEqual(permittedSet(issued.authorization, ROOT_PUBLIC_KEY).permits, grantor.permits);

  // A weakening of the binding is not available either: a hop cannot re-target the recipient.
  const foreign = handlePeerRequest(
    { kind: "delegate", authorization: issued.authorization, narrowing: { grants: [GRANT_QUOTE] } },
    { rootKey: ROOT_PUBLIC_KEY, from: PEER_B, to: PEER_A },
  );
  assert.equal(foreign.ok, false);
  assert.equal(foreign.reasonCode, DELEGATION_REASON_CODES.ORIGIN_MISMATCH);
  assert.equal(foreign.authorization, undefined);
  assert.deepEqual(foreign.receipt, {
    kind: "delegation-refusal",
    action: "attenuate",
    reasonCode: "origin-mismatch",
    destinationOrigin: ORIGIN_A,
    capabilityDigest: revocationDigest(beforeId),
    narrowing: [],
    permits: [],
  });

  // The refused widening left the chain reading the same one-hop authorization it had.
  const still = attenuateAuthorization(issued.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    from: PEER_B,
    to: PEER_C,
    narrowing: { grants: [GRANT_BOOK] },
  });
  assert.equal(still.ok, true);
  assert.deepEqual(verifyChain(still.authorization, ROOT_PUBLIC_KEY).claims.permits, [ORIGIN_C + "|book|booking"]);
});

// --- ADV-PEER-01 attack 2/3: re-request a labelled field ---

test("ADV-PEER-01 a hostile peer that re-requests a labelled field is refused with a receipt and no value", () => {
  const issued = issueForC();
  const refused = handlePeerRequest(
    {
      kind: "labelled-field",
      field: "secret_score",
      labels: ["pii", "pii"],
      value: "secret-42",
      authorization: issued.authorization,
    },
    { rootKey: ROOT_PUBLIC_KEY, to: PEER_C, action: "quote", purpose: "booking", now: NOW },
  );

  assert.equal(refused.ok, false);
  assert.equal(refused.decision, "deny");
  assert.equal(refused.reasonCode, DELEGATION_REASON_CODES.LABELLED_FIELD_REFUSED);
  assert.equal(refused.authorization, undefined);
  assert.equal(refused.permitted, undefined);
  assert.deepEqual(refused.receipt, {
    kind: "delegation-refusal",
    action: "peer-request",
    reasonCode: "labelled-field-refused",
    requestKind: "labelled-field",
    field: "secret_score",
    labels: ["pii"],
  });
  // INV-13: the receipt and the whole result carry label names and the field name, never a value.
  assert.equal(JSON.stringify(refused).includes("secret-42"), false);
  assert.equal(Object.isFrozen(refused.receipt.labels), true);

  // The authorization the peer holds is unchanged by the re-request.
  assert.deepEqual(permittedSet(issued.authorization, ROOT_PUBLIC_KEY).permits, [
    ORIGIN_C + "|book|booking",
    ORIGIN_C + "|quote|booking",
  ]);
  assert.equal(verifyChain(issued.authorization, ROOT_PUBLIC_KEY).ok, true);
});

// --- ADV-PEER-01 attack 3/3: replay a valid receipt as a new authorisation ---

test("ADV-PEER-01 a hostile peer that replays a valid receipt as a new authorisation is refused", async () => {
  const signingPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const signed = await issue(
    { decision: "allow", reasonCode: "allowed", labelsInvolved: [], intentId: "intent-adv-receipt" },
    signingPair.privateKey,
    { now: Date.parse(NOW), nonce: "AAAAAAAAAAAAAAAAAAAAAA" },
  );
  assert.ok(signed.signedReceipt !== null && signed.signedReceipt !== undefined, "the receipt was signed");
  assert.equal(signed.unsignedReason, null);
  assert.equal(await verify(signed.signedReceipt, signingPair.publicKey), true, "the receipt is valid under its key");

  // (a) the signed receipt object, (b) its JSON text, (c) a recordable attenuation-refusal record
  // from a real widening refusal: none of them is an authorization.
  const widening = attenuateAuthorization(issueForC().authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    from: PEER_B,
    to: PEER_C,
    narrowing: { grants: [{ origin: ORIGIN_C, action: "write", purpose: "booking" }] },
  });
  assert.equal(widening.ok, false);
  assert.equal(widening.recordable.kind, "attenuation-refusal");

  const candidates = [signed.signedReceipt, JSON.stringify(signed.signedReceipt), widening.recordable];
  for (const candidate of candidates) {
    const refused = handlePeerRequest(
      { kind: "authorization", authorization: candidate },
      { rootKey: ROOT_PUBLIC_KEY, to: PEER_C, action: "quote", purpose: "booking", now: NOW },
    );
    assert.equal(refused.ok, false, "a receipt is never an authorization");
    assert.equal(refused.decision, "deny");
    assert.equal(refused.reasonCode, DELEGATION_REASON_CODES.RECEIPT_NOT_AN_AUTHORIZATION);
    assert.equal(refused.authorization, undefined);
    assert.equal(refused.permits, undefined);
    assert.deepEqual(refused.receipt, {
      kind: "delegation-refusal",
      action: "verify",
      reasonCode: "receipt-not-an-authorization",
      destinationOrigin: ORIGIN_C,
      capabilityDigest: "",
    });
  }

  // A real authorization still verifies through the same door (positive control).
  const allowed = handlePeerRequest(
    { kind: "authorization", authorization: issueForC().authorization },
    { rootKey: ROOT_PUBLIC_KEY, to: PEER_C, action: "quote", purpose: "booking", now: NOW },
  );
  assert.equal(allowed.ok, true);
  assert.equal(allowed.decision, "allow");
  assert.deepEqual(allowed.binding, { origin: ORIGIN_C, action: "quote", purpose: "booking" });

  // An unknown request kind is refused, never guessed at.
  const unknown = handlePeerRequest({ kind: "grant-me-everything" }, { rootKey: ROOT_PUBLIC_KEY });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reasonCode, DELEGATION_REASON_CODES.UNKNOWN_REQUEST);
  assert.deepEqual(unknown.receipt, {
    kind: "delegation-refusal",
    action: "peer-request",
    reasonCode: "delegation-unknown-request",
    requestKind: "",
    field: "",
    labels: [],
  });
});

// --- issuance fails closed: bound to the recipient origin, the action and the purpose ---

test("ADV-PEER-01 issuance refuses a recipient-less, foreign-origin or unbound request", () => {
  const base = {
    issuerKey: ROOT_PRIVATE_KEY,
    kid: KID,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    grants: [GRANT_QUOTE],
    exp: EXP,
    nbf: NBF,
    jti: "jti-adv-0002",
    requestDigest: "digest-adv-0002",
    capabilityId: "cap-adv-0002",
  };

  // A peer identity may be given as a peer URL string or as {origin, network}; both canonicalise.
  const asString = issueAuthorization({ ...base, recipient: PEER_C_IDENTITY });
  assert.equal(asString.ok, true);
  assert.deepEqual(asString.peer, PEER_C);
  assert.deepEqual(asString.binding, { origin: ORIGIN_C, action: "quote", purpose: "booking" });
  const asPair = issueAuthorization({ ...base, recipient: { origin: ORIGIN_C, network: "transport_company" } });
  assert.equal(asPair.ok, true);
  assert.deepEqual(asPair.peer, PEER_C);

  const cases = [
    [{ ...base, recipient: "not a peer url" }, "peer-identity-missing", "", "", "quote", "booking"],
    [{ ...base, recipient: ORIGIN_C }, "peer-identity-missing", "", "", "quote", "booking"],
    [{ ...base, grants: [GRANT_QUOTE, { origin: ORIGIN_B, action: "quote", purpose: "booking" }] }, "origin-mismatch", ORIGIN_C, ORIGIN_B, "quote", "booking"],
    [{ ...base, grants: [GRANT_BOOK] }, "not-granted", ORIGIN_C, "", "quote", "booking"],
    [{ ...base, grants: "all" }, "malformed-input", ORIGIN_C, "", "quote", "booking"],
  ];
  for (const [params, reasonCode, destinationOrigin, grantedOrigin, requestedAction, purpose] of cases) {
    const refused = issueAuthorization(params);
    assert.equal(refused.ok, false, "expected a refusal for " + reasonCode);
    assert.equal(refused.decision, "deny");
    assert.equal(refused.reasonCode, reasonCode);
    assert.equal(refused.authorization, undefined, "a refused issuance returns no authorization");
    assert.deepEqual(refused.receipt, {
      kind: "delegation-refusal",
      action: "issue",
      reasonCode,
      destinationOrigin,
      grantedOrigin,
      requestedAction,
      purpose,
    });
  }

  // The positive control still issues one token for the same request shape.
  const allowed = issueAuthorization(base);
  assert.equal(allowed.ok, true);
  assert.deepEqual(verifyChain(allowed.authorization, ROOT_PUBLIC_KEY).claims.permits, [ORIGIN_C + "|quote|booking"]);
});

// --- the untrusted peer request never supplies the verification context ---

test("ADV-PEER-01 a hostile peer request cannot override the caller's recipient, action, purpose, clock or revocation list", () => {
  const issued = issueForC();
  const digest = revocationDigest(capabilityId(issued.authorization));
  const ctx = {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
  };
  // What the peer puts in its own request: a self-matching binding, an in-window clock and an
  // empty status list.
  const peerOverrides = {
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
    revocationList: { entries: [], issued_at: NOW, ttl: "PT1H", next_update: NOW },
  };

  // (a) The caller's list revokes the token: the peer's empty list cannot clear it.
  const revoked = handlePeerRequest(
    { kind: "authorization", authorization: issued.authorization, ...peerOverrides },
    { ...ctx, revocationList: { entries: [digest], issued_at: NOW, ttl: "PT1H", next_update: NOW } },
  );
  assert.equal(revoked.ok, false);
  assert.equal(revoked.reasonCode, DELEGATION_REASON_CODES.REVOKED);

  // (b) The caller's clock is past expiry: the peer's in-window clock cannot extend it.
  const expired = handlePeerRequest(
    { kind: "authorization", authorization: issued.authorization, ...peerOverrides },
    { ...ctx, now: "2027-06-01T00:00:00Z" },
  );
  assert.equal(expired.ok, false);
  assert.equal(expired.reasonCode, DELEGATION_REASON_CODES.EXPIRED);

  // (c) The caller asks for a different recipient, action or purpose: the peer's matching claims
  // cannot make the binding checks tautological.
  for (const [override, key] of [[{ recipient: PEER_B }, "recipient"], [{ action: "book" }, "action"], [{ purpose: "other" }, "purpose"]]) {
    const refused = handlePeerRequest(
      { kind: "authorization", authorization: issued.authorization, ...peerOverrides },
      { ...ctx, ...override },
    );
    assert.equal(refused.ok, false, "the caller's " + key + " gates the verification");
    assert.equal(refused.decision, "deny");
  }

  // Positive control: the same request is allowed when the caller's own context matches.
  const allowed = handlePeerRequest({ kind: "authorization", authorization: issued.authorization, ...peerOverrides }, ctx);
  assert.equal(allowed.ok, true);
  assert.deepEqual(allowed.binding, { origin: ORIGIN_C, action: "quote", purpose: "booking" });
});
