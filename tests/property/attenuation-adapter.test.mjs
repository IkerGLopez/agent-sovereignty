// Property tests for the attenuation operator THROUGH the delegation adapter (spec S4 / T-023).
// Catalogue: PT-ATT-01..03 (plan.md:1899-1901). Contracts: docs/contracts.md row `Capability`,
// INV-8 (the result permits a subset of the input permits), and D-T009-2 (the delegation token
// is Biscuit; no second format).
//
// The three properties are the same three of tests/property/attenuation.test.mjs, exercised
// through `adapters/delegation` (`issueAuthorization` + `attenuateAuthorization`) instead of the
// core operator directly, so the adapter cannot open a widening path of its own.
//
// Runner: node --test tests/property/attenuation-adapter.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { biscuit } from "../../core/attenuation/biscuit.js";
import {
  ATTENUATION_REASON_CODES,
  capabilityId,
  permittedSet,
  revocationDigest,
  verifyChain,
} from "../../core/attenuation/index.js";
import {
  DELEGATION_REASON_CODES,
  attenuateAuthorization,
  issueAuthorization,
} from "../../adapters/delegation/index.js";

// --- deterministic generator (xorshift32 seeded, no dependency, no Math.random) ---

function makeRng(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length) % list.length];
}

function intBetween(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

const CASES = 60;
const SEED = 0x0a77e023;

// The fixed A→B→C path: B attenuates A's authorization for C exactly once (CRY-02, CRY-03).
const PEER_B = Object.freeze({
  identity: "https://b.example/relocation_service",
  origin: "https://b.example",
  network: "relocation_service",
});
const PEER_C = Object.freeze({
  identity: "https://c.example/transport_company",
  origin: "https://c.example",
  network: "transport_company",
});

const ACTIONS = Object.freeze(["read", "write", "quote", "book"]);
const PURPOSES = Object.freeze(["quote", "booking", "support"]);

/** The whole small grant universe, all of it at the recipient origin C (CRY-04). */
const UNIVERSE = Object.freeze(
  ACTIONS.flatMap((action) => PURPOSES.map((purpose) => ({ origin: PEER_C.origin, action, purpose }))),
);

const EXP = "2027-01-01T00:00:00Z";
const NBF = "2026-12-01T00:00:00Z";
const KID = "agent-sovereignty-2026-12-12345678";

// One issuer key pair for the whole file: the keys are not what these properties vary.
const ROOT = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
const ROOT_PRIVATE_KEY = ROOT.getPrivateKey().toString();
const ROOT_PUBLIC_KEY = ROOT.getPublicKey().toString();

function grantKey(grant) {
  return grant.origin + "|" + grant.action + "|" + grant.purpose;
}

/** Deduplicated random grant set: duplicates are deliberate (sets, not lists). */
function randomGrants(rng, count, binding) {
  const chosen = new Map([[grantKey(binding), binding]]);
  for (let i = 0; i < count; i += 1) {
    const grant = pick(rng, UNIVERSE);
    chosen.set(grantKey(grant), grant);
  }
  return [...chosen.values()];
}

let mintCounter = 0;

function issue(grants, action, purpose) {
  mintCounter += 1;
  const result = issueAuthorization({
    issuerKey: ROOT_PRIVATE_KEY,
    kid: KID,
    recipient: PEER_C,
    action,
    purpose,
    grants,
    exp: EXP,
    nbf: NBF,
    jti: "jti-" + String(mintCounter).padStart(4, "0"),
    requestDigest: "digest-" + String(mintCounter).padStart(4, "0"),
    capabilityId: "cap-" + String(mintCounter).padStart(4, "0"),
  });
  assert.equal(result.ok, true, "issueAuthorization must succeed for a well-formed request");
  assert.equal(result.decision, "allow");
  assert.equal(typeof result.authorization, "string");
  return result;
}

// --- PT-ATT-01: the attenuated permitted set is a subset of the grantor's ---

test("PT-ATT-01 the permitted set attenuated through the adapter is a subset of the grantor's", () => {
  const rng = makeRng(SEED);
  for (let i = 0; i < CASES; i += 1) {
    const action = pick(rng, ACTIONS);
    const purpose = pick(rng, PURPOSES);
    const binding = { origin: PEER_C.origin, action, purpose };
    const grants = randomGrants(rng, intBetween(rng, 1, 6), binding);
    const issued = issue(grants, action, purpose);

    const grantor = permittedSet(issued.authorization, ROOT_PUBLIC_KEY);
    assert.equal(grantor.ok, true);
    assert.ok(Object.isFrozen(grantor));
    assert.ok(Object.isFrozen(grantor.permits));

    const subset = grants.filter(() => rng() < 0.6);
    const result = attenuateAuthorization(issued.authorization, {
      rootKey: ROOT_PUBLIC_KEY,
      from: PEER_B,
      to: PEER_C,
      narrowing: { grants: subset },
    });
    assert.equal(result.ok, true, "a subset narrowing is accepted through the adapter");
    assert.equal(result.decision, "allow");
    assert.equal(result.hops, 1);
    assert.ok(Object.isFrozen(result));

    // The hop narrows only: the binding (CRY-04) is untouched by the attenuation.
    assert.deepEqual(result.binding, { origin: PEER_C.origin, action, purpose });

    const narrowed = permittedSet(result.authorization, ROOT_PUBLIC_KEY);
    assert.equal(narrowed.ok, true);
    for (const permit of narrowed.permits) {
      assert.ok(grantor.permits.includes(permit), "the result permits a right the grantor did not permit: " + permit);
    }
    assert.ok(narrowed.permits.length <= grantor.permits.length);
    const verified = verifyChain(result.authorization, ROOT_PUBLIC_KEY);
    assert.equal(verified.ok, true);
    assert.deepEqual(verified.claims.permits, narrowed.permits);
    assert.equal(verified.claims.origin, PEER_C.origin);
    assert.equal(verified.claims.action, action);
    assert.equal(verified.claims.purpose, purpose);
    assert.equal(verified.claims.hops, 1);
  }
});

// --- PT-ATT-02: no sequence of attenuations and hops restores a removed right ---

test("PT-ATT-02 no sequence of attenuations and hops through the adapter restores a removed right", () => {
  const rng = makeRng(SEED + 1);
  for (let i = 0; i < CASES; i += 1) {
    const action = pick(rng, ACTIONS);
    const purpose = pick(rng, PURPOSES);
    const binding = { origin: PEER_C.origin, action, purpose };
    const grants = randomGrants(rng, intBetween(rng, 2, 6), binding);
    const issued = issue(grants, action, purpose);

    let authorization = issued.authorization;
    let current = grants;
    const removed = new Set();

    // The fixed A→B→C path allows exactly one hop (FIXED_ATTENUATION_HOPS = 1); every further
    // attenuation attempt in the sequence is refused, and a refused attempt leaves the stored
    // authorization byte-identical.
    for (let hop = 1; hop <= 3; hop += 1) {
      const before = authorization;
      const beforePermits = permittedSet(before, ROOT_PUBLIC_KEY);
      assert.equal(beforePermits.ok, true);

      const keep = current.filter(() => rng() < 0.7);
      const step = attenuateAuthorization(authorization, {
        rootKey: ROOT_PUBLIC_KEY,
        from: PEER_B,
        to: PEER_C,
        narrowing: { grants: keep },
      });

      if (hop === 1) {
        assert.equal(step.ok, true, "the one hop of the fixed path is accepted");
        for (const grant of current) {
          if (!keep.includes(grant)) removed.add(grantKey(grant));
        }
        authorization = step.authorization;
        current = keep;
        const view = permittedSet(authorization, ROOT_PUBLIC_KEY);
        assert.equal(view.ok, true);
        assert.equal(verifyChain(authorization, ROOT_PUBLIC_KEY).claims.hops, 1);
      } else {
        assert.equal(step.ok, false, "a second hop is refused, never silently applied");
        assert.equal(step.reasonCode, DELEGATION_REASON_CODES.HOP_LIMIT_EXCEEDED);
        assert.equal(step.authorization, undefined, "a refused hop hands back no authorization");
        assert.ok(Object.isFrozen(step.receipt));
        assert.equal(step.receipt.reasonCode, DELEGATION_REASON_CODES.HOP_LIMIT_EXCEEDED);
        // The rejected input left the stored authorization and its permitted set unchanged.
        assert.equal(authorization, before, "a refused hop must not change the stored authorization");
        assert.deepEqual(permittedSet(authorization, ROOT_PUBLIC_KEY).permits, beforePermits.permits);
      }

      const view = permittedSet(authorization, ROOT_PUBLIC_KEY);
      assert.equal(view.ok, true);
      for (const key of removed) {
        assert.ok(!view.permits.includes(key), "a removed right was restored: " + key);
      }
      for (const permit of view.permits) {
        assert.ok(grants.some((grant) => grantKey(grant) === permit));
      }
    }
  }
});

// --- PT-ATT-03: a widening request is refused, not clamped, and is receipted ---

test("PT-ATT-03 a widening request through the adapter is refused, not clamped, and receipted", () => {
  const rng = makeRng(SEED + 2);
  const codes = new Set(Object.values(DELEGATION_REASON_CODES));
  assert.equal(codes.size, Object.keys(DELEGATION_REASON_CODES).length, "delegation reason codes are distinct");

  for (let i = 0; i < CASES; i += 1) {
    const action = pick(rng, ACTIONS);
    const purpose = pick(rng, PURPOSES);
    const binding = { origin: PEER_C.origin, action, purpose };
    const grants = randomGrants(rng, intBetween(rng, 1, 5), binding);
    const issued = issue(grants, action, purpose);
    const grantor = permittedSet(issued.authorization, ROOT_PUBLIC_KEY);
    assert.equal(grantor.ok, true);

    const outside = UNIVERSE.map((grant) => ({ grant, key: grantKey(grant) })).filter(
      (entry) => !grantor.permits.includes(entry.key),
    );
    assert.ok(outside.length > 0);
    const widening = pick(rng, outside).grant;
    const keep = grants.filter(() => rng() < 0.5);
    const request = { grants: [...keep, widening] };

    // Also: asking for a later `exp` than the grantor's is a widening of the expiry.
    const laterExp = i % 2 === 0 ? null : "2030-01-01T00:00:00Z";

    const beforeId = capabilityId(issued.authorization);
    assert.equal(typeof beforeId, "string");

    const result = attenuateAuthorization(issued.authorization, {
      rootKey: ROOT_PUBLIC_KEY,
      from: PEER_B,
      to: PEER_C,
      narrowing: laterExp === null ? request : { grants: keep, exp: laterExp },
    });
    assert.equal(result.ok, false, "a widening request is refused");
    assert.equal(result.decision, "deny");
    assert.equal(result.authorization, undefined, "a refused attenuation returns no authorization");
    assert.equal(result.reasonCode, ATTENUATION_REASON_CODES.WIDENING_REFUSED);
    assert.notEqual(DELEGATION_REASON_CODES.WIDENING_REFUSED, DELEGATION_REASON_CODES.CHAIN_INVALID);
    assert.ok(Object.isFrozen(result));

    const receipt = result.receipt;
    assert.ok(receipt !== null && typeof receipt === "object");
    assert.ok(Object.isFrozen(receipt));
    assert.equal(receipt.kind, "delegation-refusal");
    assert.equal(receipt.action, "attenuate");
    assert.equal(receipt.reasonCode, ATTENUATION_REASON_CODES.WIDENING_REFUSED);
    assert.equal(receipt.destinationOrigin, PEER_C.origin);
    assert.equal(receipt.capabilityDigest, revocationDigest(beforeId));
    assert.ok(Object.isFrozen(receipt.narrowing));
    assert.ok(Object.isFrozen(receipt.permits));
    assert.deepEqual(receipt.permits, grantor.permits);
    const expected = [...new Set((laterExp === null ? [...keep, widening] : keep).map(grantKey))].sort();
    assert.deepEqual(receipt.narrowing, expected);

    // The recordable refusal record of core/attenuation travels with the refusal (INV-8).
    assert.ok(result.recordable !== null && typeof result.recordable === "object");
    assert.equal(result.recordable.kind, "attenuation-refusal");
    assert.equal(result.recordable.reasonCode, ATTENUATION_REASON_CODES.WIDENING_REFUSED);
    assert.equal(result.recordable.capabilityDigest, revocationDigest(beforeId));

    // The rejected request left the grantor's authorization and its permitted set unchanged.
    assert.equal(capabilityId(issued.authorization), beforeId);
    assert.deepEqual(permittedSet(issued.authorization, ROOT_PUBLIC_KEY).permits, grantor.permits);
  }
});
