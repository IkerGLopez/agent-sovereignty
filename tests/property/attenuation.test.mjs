// Property tests for the attenuation operator (core/attenuation), spec S4 / T-013.
// Catalogue: PT-ATT-01..03 (plan.md:1889-1891). Contracts: docs/contracts.md row `Capability`,
// INV-8 (the result permits a subset of the input permits), INV-9 (`status` is separate).
// Runner: node --test tests/property/attenuation.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { biscuit } from "../../core/attenuation/biscuit.js";
import {
  ATTENUATION_REASON_CODES,
  attenuate,
  capabilityId,
  mintAuthorization,
  permittedSet,
  revocationDigest,
  verifyChain,
} from "../../core/attenuation/index.js";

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

const CASES = 100;
const SEED = 0x0a77e001;

const ORIGINS = Object.freeze(["https://a.example", "https://b.example", "https://c.example"]);
const ACTIONS = Object.freeze(["read", "write", "quote", "book"]);
const PURPOSES = Object.freeze(["quote", "booking", "support"]);

/** The whole small grant universe: 3 origins x 4 actions x 3 purposes. */
const UNIVERSE = Object.freeze(
  ORIGINS.flatMap((origin) =>
    ACTIONS.flatMap((action) => PURPOSES.map((purpose) => ({ origin, action, purpose }))),
  ),
);

const EXP = "2027-01-01T00:00:00Z";
const KID = "agent-sovereignty-2026-12-12345678";

// One issuer key pair for the whole file: the keys are not what these properties vary.
const ROOT = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
const ROOT_PRIVATE_KEY = ROOT.getPrivateKey().toString();
const ROOT_PUBLIC_KEY = ROOT.getPublicKey().toString();

function grantKey(grant) {
  return grant.origin + "|" + grant.action + "|" + grant.purpose;
}

/** Deduplicated random grant set: duplicates are deliberate (sets, not lists). */
function randomGrants(rng, count) {
  const chosen = new Map();
  for (let i = 0; i < count; i += 1) {
    const grant = pick(rng, UNIVERSE);
    chosen.set(grantKey(grant), grant);
  }
  return [...chosen.values()];
}

let mintCounter = 0;

function mint(grants, exp) {
  mintCounter += 1;
  const authorization = mintAuthorization({
    issuerKey: ROOT_PRIVATE_KEY,
    kid: KID,
    grants,
    exp: exp || EXP,
    nbf: "2026-12-01T00:00:00Z",
    jti: "jti-" + String(mintCounter).padStart(4, "0"),
    requestDigest: "digest-" + String(mintCounter).padStart(4, "0"),
    action: "quote",
    purpose: "support",
    origin: "https://a.example",
    capabilityId: "cap-" + String(mintCounter).padStart(4, "0"),
  });
  assert.equal(typeof authorization, "string", "mintAuthorization must return a token string");
  return authorization;
}

// --- PT-ATT-01: the attenuated permitted set is a subset of the grantor's ---

test("PT-ATT-01 the attenuated permitted set is a subset of the grantor's permitted set", () => {
  const rng = makeRng(SEED);
  const codes = new Set(Object.values(ATTENUATION_REASON_CODES));
  for (let i = 0; i < CASES; i += 1) {
    const grants = randomGrants(rng, intBetween(rng, 1, 6));
    const authorization = mint(grants);
    const grantor = permittedSet(authorization, ROOT_PUBLIC_KEY);
    assert.equal(grantor.ok, true);
    assert.ok(Object.isFrozen(grantor));
    assert.ok(Object.isFrozen(grantor.permits));

    const subset = grants.filter(() => rng() < 0.6);
    const result = attenuate(authorization, { grants: subset }, ROOT_PUBLIC_KEY);
    assert.equal(result.ok, true, "a subset narrowing is accepted: " + (codes.has(result.reasonCode) ? result.reasonCode : "?"));
    assert.ok(Object.isFrozen(result));

    const narrowed = permittedSet(result.authorization, ROOT_PUBLIC_KEY);
    assert.equal(narrowed.ok, true);
    for (const permit of narrowed.permits) {
      assert.ok(grantor.permits.includes(permit), "the result permits a right the grantor did not permit: " + permit);
    }
    assert.ok(narrowed.permits.length <= grantor.permits.length);
    assert.deepEqual(verifyChain(result.authorization, ROOT_PUBLIC_KEY).claims.permits, narrowed.permits);
  }
});

// --- PT-ATT-02: no sequence of attenuations restores a removed right ---

test("PT-ATT-02 no sequence of attenuations restores a removed right", () => {
  const rng = makeRng(SEED + 1);
  for (let i = 0; i < CASES; i += 1) {
    const grants = randomGrants(rng, intBetween(rng, 2, 6));
    let authorization = mint(grants);
    let current = grants;
    const removed = new Set();
    const hops = intBetween(rng, 2, 3);

    for (let hop = 1; hop <= hops; hop += 1) {
      const keep = current.filter(() => rng() < 0.7);
      for (const grant of current) {
        if (!keep.includes(grant)) removed.add(grantKey(grant));
      }
      const step = attenuate(authorization, { grants: keep }, ROOT_PUBLIC_KEY);
      assert.equal(step.ok, true, "hop " + hop + " of a narrowing chain is accepted");
      authorization = step.authorization;
      current = keep;

      const view = permittedSet(authorization, ROOT_PUBLIC_KEY);
      assert.equal(view.ok, true);
      assert.equal(verifyChain(authorization, ROOT_PUBLIC_KEY).claims.hops, hop);
      for (const key of removed) {
        assert.ok(!view.permits.includes(key), "a removed right was restored: " + key);
      }
      for (const permit of view.permits) {
        assert.ok(grants.some((grant) => grantKey(grant) === permit));
      }
    }
  }
});

// --- PT-ATT-03: a widening request is refused, not clamped, and is recordable ---

test("PT-ATT-03 a widening request is refused, not clamped, and the refusal is recordable", () => {
  const rng = makeRng(SEED + 2);
  const codes = new Set(Object.values(ATTENUATION_REASON_CODES));
  assert.equal(codes.size, Object.keys(ATTENUATION_REASON_CODES).length, "reason codes are distinct");

  for (let i = 0; i < CASES; i += 1) {
    const grants = randomGrants(rng, intBetween(rng, 1, 5));
    const authorization = mint(grants, EXP);
    const grantor = permittedSet(authorization, ROOT_PUBLIC_KEY);
    assert.equal(grantor.ok, true);

    const outside = UNIVERSE.map((grant) => ({ grant, key: grantKey(grant) })).filter(
      (entry) => !grantor.permits.includes(entry.key),
    );
    assert.ok(outside.length > 0);
    const widening = pick(rng, outside).grant;
    const keep = grants.filter(() => rng() < 0.5);
    const request = { grants: [...keep, widening] };

    const before = capabilityId(authorization);
    assert.equal(typeof before, "string");

    const result = attenuate(authorization, request, ROOT_PUBLIC_KEY);
    assert.equal(result.ok, false, "a widening request is refused");
    assert.equal(result.authorization, undefined, "a refused attenuation returns no authorization");
    assert.equal(result.reasonCode, ATTENUATION_REASON_CODES.WIDENING_REFUSED);
    assert.notEqual(ATTENUATION_REASON_CODES.WIDENING_REFUSED, ATTENUATION_REASON_CODES.CHAIN_INVALID);
    assert.ok(Object.isFrozen(result));

    const record = result.recordable;
    assert.ok(record !== null && typeof record === "object");
    assert.ok(Object.isFrozen(record));
    assert.equal(record.kind, "attenuation-refusal");
    assert.equal(record.reasonCode, ATTENUATION_REASON_CODES.WIDENING_REFUSED);
    assert.equal(record.capabilityDigest, revocationDigest(before));
    assert.ok(Object.isFrozen(record.narrowing));
    assert.ok(Object.isFrozen(record.permits));
    assert.deepEqual(record.permits, grantor.permits);
    const expected = [...new Set([...keep, widening].map(grantKey))].sort();
    assert.deepEqual(record.narrowing, expected);

    // The input authorization is untouched: nothing was clamped into it.
    const after = permittedSet(authorization, ROOT_PUBLIC_KEY);
    assert.equal(after.ok, true);
    assert.deepEqual(after.permits, grantor.permits);

    // A later expiry widens the validity window and is refused the same way.
    if (i % 5 === 0) {
      const later = attenuate(authorization, { grants, exp: "2028-01-01T00:00:00Z" }, ROOT_PUBLIC_KEY);
      assert.equal(later.ok, false);
      assert.equal(later.reasonCode, ATTENUATION_REASON_CODES.WIDENING_REFUSED);
      assert.equal(later.recordable.kind, "attenuation-refusal");
    }
  }
});
