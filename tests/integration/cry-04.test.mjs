// IT-CRY-04 — authorization binding to recipient origin, action and purpose along the fixed
// A→B→C delegation path (spec S4 / T-023).
// Catalogue: IT-CRY-04 (plan.md:412): "A token issued for origin C and action `quote` is refused
// at origin B or for action `book`". Clauses: CRY-04 (binding, plan.md:412), CRY-02/CRY-03 (the
// fixed attenuation hop of the A→B→C path, core/crypto/trust-model.js `FIXED_ATTENUATION_HOPS`),
// CRY-05 (expiry with declared clock skew), REV-01 (a revocation status that is `revoked` or
// `unknown` refuses). D-T009-2: the delegation token is a Biscuit token; no second format.
//
// Offline in Node against the vendored, unmodified runtime (`vendor/runtime/engine.js`) through
// the delegation harness (tests/integration/helpers/delegation-harness.mjs), which serves the
// shipped scenario `links.json` documents. No network, no clock: every instant is passed in.
// Runner: node --test tests/integration/cry-04.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { biscuit } from "../../core/attenuation/biscuit.js";
import {
  attenuate,
  capabilityId,
  permittedSet,
  revocationDigest,
  verifyChain,
} from "../../core/attenuation/index.js";
import {
  DELEGATION_REASON_CODES,
  attenuateAuthorization,
  installDelegation,
  issueAuthorization,
  resolvePeerIdentity,
  verifyAuthorization,
} from "../../adapters/delegation/index.js";
import {
  NETWORK_A,
  NETWORK_B,
  NETWORK_C,
  ORIGIN_A,
  ORIGIN_B,
  ORIGIN_C,
  PEER_B_IDENTITY,
  PEER_C_IDENTITY,
  createDelegationFixture,
} from "./helpers/delegation-harness.mjs";

const PEER_B = Object.freeze({ identity: PEER_B_IDENTITY, origin: ORIGIN_B, network: NETWORK_B });
const PEER_C = Object.freeze({ identity: PEER_C_IDENTITY, origin: ORIGIN_C, network: NETWORK_C });

const KID = "agent-sovereignty-2026-12-12345678";
const EXP = "2027-01-01T00:00:00Z";
const NBF = "2026-12-01T00:00:00Z";
const NOW = "2026-12-16T00:00:00Z";

const ROOT = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
const ROOT_PRIVATE_KEY = ROOT.getPrivateKey().toString();
const ROOT_PUBLIC_KEY = ROOT.getPublicKey().toString();

const GRANT_QUOTE = { origin: ORIGIN_C, action: "quote", purpose: "booking" };
const GRANT_BOOK = { origin: ORIGIN_C, action: "book", purpose: "booking" };

function issueForC(overrides = {}) {
  const result = issueAuthorization({
    issuerKey: ROOT_PRIVATE_KEY,
    kid: KID,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    grants: [GRANT_QUOTE, GRANT_BOOK],
    exp: EXP,
    nbf: NBF,
    jti: "jti-cry-04-0001",
    requestDigest: "digest-cry-04-0001",
    capabilityId: "cap-cry-04-0001",
    ...overrides,
  });
  assert.equal(result.ok, true, "the fixture authorization must be issued");
  return result;
}

/** A (grantor) issues one authorization bound to C; B attenuates it exactly once, for C. */
function attenuateOnce(issued, narrowing = { grants: [GRANT_QUOTE] }) {
  const step = attenuateAuthorization(issued.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    from: PEER_B,
    to: PEER_C,
    narrowing,
  });
  assert.equal(step.ok, true, "the one hop of the fixed A→B→C path is accepted");
  assert.equal(step.hops, 1);
  return step;
}

// --- the fixed A→B→C path: links.json symbolic refs through the engine ---

test("IT-CRY-04 the fixed A→B→C path resolves the published links.json symbolic refs to peer identities", async () => {
  const fixture = await createDelegationFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine(ORIGIN_A);
    controller = installDelegation(engine, { intentId: "intent-cry-04" });
    await engine.loadTop();

    // A's published links.json: the symbolic ref `relocation` is peer B.
    const target = await engine.resolveLink("relocation", engine.top.network, engine.top.base, null);
    assert.equal(target, PEER_B_IDENTITY);
    assert.equal(controller.peers.length, 1);
    const toB = controller.peers[0];
    assert.deepEqual(
      {
        identity: toB.identity,
        origin: toB.origin,
        network: toB.network,
        reference: toB.reference,
        sourceOrigin: toB.sourceOrigin,
      },
      {
        identity: PEER_B_IDENTITY,
        origin: ORIGIN_B,
        network: NETWORK_B,
        reference: "relocation",
        sourceOrigin: ORIGIN_A,
      },
    );

    // B's published links.json: the symbolic ref `transport` is peer C, at a distinct origin.
    const toC = resolvePeerIdentity(fixture.linksFor(ORIGIN_B), {
      sourceOrigin: ORIGIN_B,
      network: NETWORK_B,
      reference: "transport",
    });
    assert.equal(toC.ok, true);
    assert.deepEqual(toC.peer, PEER_C);
    assert.equal(toC.sourceOrigin, ORIGIN_B);
    assert.notEqual(toC.peer.origin, toB.origin);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

// --- one authorization issued by A, attenuated once by B, verified at C ---

test("IT-CRY-04 one authorization is issued by A, attenuated once by B and verified at C", async () => {
  const fixture = await createDelegationFixture();
  const peerB = resolvePeerIdentity(fixture.linksFor(ORIGIN_A), {
    sourceOrigin: ORIGIN_A,
    network: NETWORK_A,
    reference: "relocation",
  });
  const peerC = resolvePeerIdentity(fixture.linksFor(ORIGIN_B), {
    sourceOrigin: ORIGIN_B,
    network: NETWORK_B,
    reference: "transport",
  });
  assert.equal(peerB.ok, true);
  assert.equal(peerC.ok, true);

  const issued = issueAuthorization({
    issuerKey: ROOT_PRIVATE_KEY,
    kid: KID,
    recipient: peerC.peer,
    action: "quote",
    purpose: "booking",
    grants: [GRANT_QUOTE, GRANT_BOOK],
    exp: EXP,
    nbf: NBF,
    jti: "jti-cry-04-0002",
    requestDigest: "digest-cry-04-0002",
    capabilityId: "cap-cry-04-0002",
  });
  assert.equal(issued.ok, true);
  assert.deepEqual(issued.binding, { origin: ORIGIN_C, action: "quote", purpose: "booking" });
  assert.deepEqual(issued.peer, PEER_C);

  const grantor = permittedSet(issued.authorization, ROOT_PUBLIC_KEY);
  assert.equal(grantor.ok, true);
  assert.deepEqual(grantor.permits, [ORIGIN_C + "|book|booking", ORIGIN_C + "|quote|booking"]);

  const hop = attenuateAuthorization(issued.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    from: peerB.peer,
    to: peerC.peer,
    narrowing: { grants: [GRANT_QUOTE] },
    action: "quote",
    purpose: "booking",
  });
  assert.equal(hop.ok, true);
  assert.equal(hop.hops, 1);
  assert.deepEqual(hop.binding, { origin: ORIGIN_C, action: "quote", purpose: "booking" });

  const verified = verifyAuthorization(hop.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: peerC.peer,
    action: "quote",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.decision, "allow");
  assert.deepEqual(verified.binding, { origin: ORIGIN_C, action: "quote", purpose: "booking" });
  assert.deepEqual(verified.permits, [ORIGIN_C + "|quote|booking"]);
  assert.equal(verified.hops, 1);
  assert.equal(verified.capabilityDigest, revocationDigest("cap-cry-04-0002"));
  assert.deepEqual(verified.peer, PEER_C);

  // Attenuation narrowed only: every permit of the hop was a permit of the grantor, the
  // capability identifier survived the hop, and the chain is one Biscuit token.
  for (const permit of verified.permits) assert.ok(grantor.permits.includes(permit));
  assert.equal(capabilityId(hop.authorization), "cap-cry-04-0002");
  const chain = verifyChain(hop.authorization, ROOT_PUBLIC_KEY);
  assert.equal(chain.ok, true);
  assert.equal(chain.claims.format, "biscuit");
  assert.equal(chain.claims.hops, 1);
});

// --- CRY-04: refused at origin B, refused for another action or purpose ---

test("IT-CRY-04 a token issued for origin C and action quote is refused at origin B and for action book", () => {
  const issued = issueForC({ capabilityId: "cap-cry-04-0003" });
  const hop = attenuateOnce(issued);
  const digest = revocationDigest("cap-cry-04-0003");

  // At origin B (the intermediate hop): the authorization names recipient origin C.
  const atB = verifyAuthorization(hop.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_B,
    action: "quote",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(atB.ok, false);
  assert.equal(atB.decision, "deny");
  assert.equal(atB.reasonCode, DELEGATION_REASON_CODES.ORIGIN_MISMATCH);
  assert.equal(atB.permits, undefined, "a refused authorization grants nothing");
  assert.deepEqual(atB.receipt, {
    kind: "delegation-refusal",
    action: "verify",
    reasonCode: "origin-mismatch",
    destinationOrigin: ORIGIN_B,
    capabilityDigest: digest,
  });

  // At origin C for another action: the authorization names action `quote`.
  const forBook = verifyAuthorization(hop.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "book",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(forBook.ok, false);
  assert.equal(forBook.reasonCode, DELEGATION_REASON_CODES.ACTION_MISMATCH);
  assert.equal(forBook.permits, undefined);
  assert.deepEqual(forBook.receipt, {
    kind: "delegation-refusal",
    action: "verify",
    reasonCode: "action-mismatch",
    destinationOrigin: ORIGIN_C,
    capabilityDigest: digest,
  });

  // At origin C for another purpose: the authorization names purpose `booking`.
  const forSupport = verifyAuthorization(hop.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "quote",
    purpose: "support",
    now: NOW,
  });
  assert.equal(forSupport.ok, false);
  assert.equal(forSupport.reasonCode, DELEGATION_REASON_CODES.PURPOSE_MISMATCH);
  assert.equal(forSupport.permits, undefined);
  assert.deepEqual(forSupport.receipt, {
    kind: "delegation-refusal",
    action: "verify",
    reasonCode: "purpose-mismatch",
    destinationOrigin: ORIGIN_C,
    capabilityDigest: digest,
  });

  // The un-attenuated authorization (also issued for C and action `quote`) is refused the same
  // ways at B and for `book`: one hop is never needed to make the binding hold.
  const rawAtB = verifyAuthorization(issued.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_B,
    action: "quote",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(rawAtB.ok, false);
  assert.equal(rawAtB.reasonCode, DELEGATION_REASON_CODES.ORIGIN_MISMATCH);
  const rawForBook = verifyAuthorization(issued.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "book",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(rawForBook.ok, false);
  assert.equal(rawForBook.reasonCode, DELEGATION_REASON_CODES.ACTION_MISMATCH);

  // Positive control: the same token verifies at C for the bound action and purpose.
  const atC = verifyAuthorization(hop.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(atC.ok, true);
  assert.deepEqual(atC.binding, { origin: ORIGIN_C, action: "quote", purpose: "booking" });

  // The stored authorization is unchanged by the refused presentations.
  assert.equal(capabilityId(hop.authorization), "cap-cry-04-0003");
  assert.deepEqual(permittedSet(hop.authorization, ROOT_PUBLIC_KEY).permits, [ORIGIN_C + "|quote|booking"]);
});

// --- the attenuated permitted set gates the action at C ---

test("IT-CRY-04 a right the hop removed is refused at C even when the binding names it", () => {
  const issued = issueForC({ action: "book", purpose: "booking", capabilityId: "cap-cry-04-0004" });
  assert.equal(issued.ok, true);
  assert.deepEqual(issued.binding, { origin: ORIGIN_C, action: "book", purpose: "booking" });

  // B narrows the permitted set to `quote` only: the binding (immutable) still names `book`.
  const hop = attenuateOnce(issued, { grants: [GRANT_QUOTE] });
  assert.deepEqual(hop.binding, { origin: ORIGIN_C, action: "book", purpose: "booking" });

  const refused = verifyAuthorization(hop.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "book",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.reasonCode, DELEGATION_REASON_CODES.NOT_GRANTED);
  assert.equal(refused.permits, undefined);
  assert.deepEqual(refused.receipt, {
    kind: "delegation-refusal",
    action: "verify",
    reasonCode: "not-granted",
    destinationOrigin: ORIGIN_C,
    capabilityDigest: revocationDigest("cap-cry-04-0004"),
  });

  // The grantor's authorization still permitted `book`; after the hop it is gone for good.
  assert.deepEqual(permittedSet(issued.authorization, ROOT_PUBLIC_KEY).permits, [
    ORIGIN_C + "|book|booking",
    ORIGIN_C + "|quote|booking",
  ]);
  assert.deepEqual(permittedSet(hop.authorization, ROOT_PUBLIC_KEY).permits, [ORIGIN_C + "|quote|booking"]);
});

// --- expiry, validity window, hop budget and revocation status ---

test("IT-CRY-04 an authorization outside its validity window, beyond one hop or revoked is refused", () => {
  const digestOf = (id) => revocationDigest(id);

  // Expired: exp is before `now` by more than the declared clock skew.
  const expiredToken = issueForC({ exp: "2026-12-10T00:00:00Z", capabilityId: "cap-cry-04-0005" });
  const expired = verifyAuthorization(expiredToken.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.reasonCode, DELEGATION_REASON_CODES.EXPIRED);
  assert.deepEqual(expired.receipt, {
    kind: "delegation-refusal",
    action: "verify",
    reasonCode: "expired",
    destinationOrigin: ORIGIN_C,
    capabilityDigest: digestOf("cap-cry-04-0005"),
  });

  // Not yet valid: nbf is after `now` by more than the declared clock skew.
  const earlyToken = issueForC({ nbf: "2026-12-20T00:00:00Z", capabilityId: "cap-cry-04-0006" });
  const early = verifyAuthorization(earlyToken.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(early.ok, false);
  assert.equal(early.reasonCode, DELEGATION_REASON_CODES.NOT_YET_VALID);

  // Beyond the fixed hop budget: a two-hop chain built outside the adapter is refused.
  const issued = issueForC({ capabilityId: "cap-cry-04-0007" });
  const hop1 = attenuate(issued.authorization, { grants: [GRANT_QUOTE, GRANT_BOOK] }, ROOT_PUBLIC_KEY);
  assert.equal(hop1.ok, true);
  const hop2 = attenuate(hop1.authorization, { grants: [GRANT_QUOTE] }, ROOT_PUBLIC_KEY);
  assert.equal(hop2.ok, true);
  const tooDeep = verifyAuthorization(hop2.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(tooDeep.ok, false);
  assert.equal(tooDeep.reasonCode, DELEGATION_REASON_CODES.HOP_LIMIT_EXCEEDED);
  assert.equal(tooDeep.permits, undefined);

  // Revoked: the capability's digest is an entry of a fresh, signed-window list.
  const listed = {
    entries: [revocationDigest("cap-cry-04-0007")],
    issued_at: NOW,
    ttl: "PT1H",
    next_update: NOW,
  };
  const revoked = verifyAuthorization(hop1.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
    revocationList: listed,
  });
  assert.equal(revoked.ok, false);
  assert.equal(revoked.reasonCode, DELEGATION_REASON_CODES.REVOKED);

  // Unknown status: a stale (ttl-expired) list refuses as `status-unknown`, never as active.
  const stale = { entries: [], issued_at: "2026-12-01T00:00:00Z", ttl: "PT1H" };
  const unknown = verifyAuthorization(hop1.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
    revocationList: stale,
  });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reasonCode, DELEGATION_REASON_CODES.STATUS_UNKNOWN);
  assert.equal(unknown.permits, undefined);

  // Positive control: a fresh list without the digest is `active`.
  const active = verifyAuthorization(hop1.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    recipient: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
    revocationList: { entries: [], issued_at: NOW, ttl: "PT1H", next_update: NOW },
  });
  assert.equal(active.ok, true);
});
