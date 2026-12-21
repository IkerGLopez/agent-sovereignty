// Unit tests for core/revocation — revocation predicates (spec S5 / T-014).
// Catalogue: UT-REV-01 (REV-01, plan.md:395) chain validity and status at time T are two separate
// predicates with distinct reason codes; UT-REV-04 (REV-02/REV-04, plan.md:396,398) unparsable
// list / unknown authorization id denies, injected failure of each kind produces deny; UT-REV-06
// (REV-05, plan.md:399) expiry with the declared 120 s clock skew, plus the same boundary for `nbf`
// and the list `ttl`. Contracts: docs/contracts.md row `Capability` (INV-9, INV-10) and §5.
// Runner: node --test tests/unit/revocation.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_STALENESS_SECONDS,
  REVOCATION_REASON_CODES as R,
  checkExpiry,
  checkStatus,
  evaluate,
} from "../../core/revocation/index.js";

const NOW = "2026-12-16T12:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const ISSUER = "https://issuer.example";
const ROOT = "root-key";
const DIGEST = "5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ";
const KID = "agent-sovereignty-2026-12-0123abcd";

const iso = (ms) => new Date(ms).toISOString();

/** A revocation list document that is fresh at NOW (issued 60 s ago, ttl 1 h). */
function freshList(overrides = {}) {
  return {
    issuer: ISSUER,
    kid: KID,
    serial: 2,
    issued_at: iso(NOW_MS - 60_000),
    next_update: iso(NOW_MS + 3_600_000),
    ttl: "PT1H",
    entries: [],
    signature: "c2ln",
    ...overrides,
  };
}

/** An authorization object exposing the digest and a valid `exp` claim. */
const AUTH = Object.freeze({
  revocationDigest: DIGEST,
  exp: iso(NOW_MS + 600_000),
});

const okChain = () => ({ ok: true });

test("UT-REV-01 chain validity and status at T are separate predicates with distinct reason codes", () => {
  // Frozen policy profile and frozen, all-distinct reason-code map with the required codes.
  assert.equal(typeof MAX_STALENESS_SECONDS, "number");
  assert.ok(MAX_STALENESS_SECONDS > 0);
  assert.equal(Object.isFrozen(R), true);
  const codes = Object.values(R);
  assert.equal(new Set(codes).size, codes.length);
  for (const required of [
    "revoked",
    "status-unknown",
    "list-stale",
    "list-ttl-missing",
    "list-unreachable",
    "list-malformed",
    "list-issuer-mismatch",
    "expired",
    "not-yet-valid",
    "chain-invalid",
  ]) {
    assert.ok(codes.includes(required), "missing reason code: " + required);
  }

  // A chain that verifies but whose status is revoked is refused with `revoked`.
  const revoked = evaluate({
    authorization: AUTH,
    rootKey: ROOT,
    list: freshList({ entries: [DIGEST] }),
    now: NOW,
    expectedIssuer: ISSUER,
    verifyChain: okChain,
  });
  assert.deepEqual(revoked.chain, { ok: true });
  assert.deepEqual(revoked.status, { ok: false, reasonCode: "revoked" });
  assert.equal(revoked.decision, "deny");
  assert.equal(Object.isFrozen(revoked), true);
  assert.equal(Object.isFrozen(revoked.chain), true);
  assert.equal(Object.isFrozen(revoked.status), true);

  // A chain with fresh status but an invalid signature is refused with `chain-invalid`.
  const broken = evaluate({
    authorization: AUTH,
    rootKey: ROOT,
    list: freshList(),
    now: NOW,
    expectedIssuer: ISSUER,
    verifyChain: () => ({ ok: false, reasonCode: "chain-invalid" }),
  });
  assert.equal(broken.chain.ok, false);
  assert.equal(broken.chain.reasonCode, "chain-invalid");
  assert.deepEqual(broken.status, { ok: true, status: "active" });
  assert.equal(broken.decision, "deny");

  // A code-less refusal of the chain predicate also reports `chain-invalid`.
  const codeless = evaluate({
    authorization: AUTH,
    rootKey: ROOT,
    list: freshList(),
    now: NOW,
    expectedIssuer: ISSUER,
    verifyChain: () => ({ ok: false }),
  });
  assert.deepEqual(codeless.chain, { ok: false, reasonCode: "chain-invalid" });
  assert.equal(codeless.decision, "deny");

  // The two reason codes are distinct and the two results never collapse into one.
  assert.notEqual(revoked.status.reasonCode, broken.chain.reasonCode);
  assert.equal(revoked.status.reasonCode, "revoked");
  assert.equal(broken.chain.reasonCode, "chain-invalid");
  assert.equal(revoked.chain.ok, true);
  assert.equal(broken.status.ok, true);

  // A throwing verifier and a non-object verdict fail closed on the chain predicate only.
  const threw = evaluate({
    authorization: AUTH,
    rootKey: ROOT,
    list: freshList(),
    now: NOW,
    expectedIssuer: ISSUER,
    verifyChain: () => {
      throw new Error("boom");
    },
  });
  assert.deepEqual(threw.chain, { ok: false, reasonCode: R.CHAIN_INVALID });
  assert.deepEqual(threw.status, { ok: true, status: "active" });
  assert.equal(threw.decision, "deny");

  // Both predicates pass -> allow.
  const allowed = evaluate({
    authorization: AUTH,
    rootKey: ROOT,
    list: freshList(),
    now: NOW,
    expectedIssuer: ISSUER,
    verifyChain: okChain,
  });
  assert.deepEqual(allowed.chain, { ok: true });
  assert.deepEqual(allowed.status, { ok: true, status: "active" });
  assert.equal(allowed.decision, "allow");
});

test("UT-REV-04 / IT-REV-05 fail-closed on unknown state: every injected failure denies, never an implicit allow", () => {
  const base = {
    authorization: AUTH,
    rootKey: ROOT,
    now: NOW,
    expectedIssuer: ISSUER,
    verifyChain: okChain,
  };
  const staleList = freshList({
    issued_at: iso(NOW_MS - 7_200_000),
    next_update: iso(NOW_MS - 6_000_000),
    ttl: 600,
  });

  // Status-predicate failures: each yields deny with its own distinct reason code.
  const statusCases = [
    ["unreachable list (null)", "list-unreachable", { ...base, list: null }],
    ["unreachable list (undefined)", "list-unreachable", { ...base, list: undefined }],
    ["ttl-less list", "list-ttl-missing", { ...base, list: freshList({ ttl: undefined }) }],
    ["stale list", "list-stale", { ...base, list: staleList }],
    ["rolled-back list", "list-stale", { ...base, list: freshList({ serial: 4 }), lastSerial: 5 }],
    ["malformed list (string)", "list-malformed", { ...base, list: "{not a list" }],
    ["malformed list (entries)", "list-malformed", { ...base, list: freshList({ entries: "abc" }) }],
    ["malformed list (no issued_at)", "list-malformed", { ...base, list: freshList({ issued_at: undefined }) }],
    ["malformed list (no next_update)", "list-malformed", { ...base, list: freshList({ next_update: null }) }],
    ["third-party issuer", "list-issuer-mismatch", { ...base, list: freshList({ issuer: "https://third-party.example" }) }],
    ["absent digest", "status-unknown", { ...base, list: freshList(), authorization: { exp: AUTH.exp } }],
    ["no authorization", "status-unknown", { ...base, list: freshList(), authorization: undefined }],
  ];
  const observed = new Set();
  for (const [name, expected, options] of statusCases) {
    const result = evaluate(options);
    assert.equal(result.decision, "deny", name);
    assert.equal(result.chain.ok, true, name + " chain should still verify");
    assert.equal(result.status.ok, false, name);
    assert.equal(result.status.reasonCode, expected, name + " -> " + JSON.stringify(result));
    observed.add(result.status.reasonCode);
  }
  // A stale, a ttl-less and an unreachable list each carry their own distinct code.
  for (const code of ["list-stale", "list-ttl-missing", "list-unreachable"]) {
    assert.ok(observed.has(code), code);
  }
  assert.equal(observed.size, new Set(statusCases.map(([, expected]) => expected)).size);

  // checkStatus is total on an unparsable list, an unknown digest and missing options.
  assert.deepEqual(
    checkStatus({ revocationDigest: DIGEST, list: "nope", now: NOW, expectedIssuer: ISSUER }),
    { ok: false, reasonCode: "list-malformed" },
  );
  assert.deepEqual(
    checkStatus({ revocationDigest: "", list: freshList(), now: NOW, expectedIssuer: ISSUER }),
    { ok: false, reasonCode: "status-unknown" },
  );
  assert.equal(checkStatus(null).ok, false);
  assert.equal(checkStatus({ revocationDigest: DIGEST, list: freshList(), now: "later", expectedIssuer: ISSUER }).ok, false);

  // Missing verifyChain fails the chain predicate closed and denies.
  const noVerifier = evaluate({ ...base, list: freshList(), verifyChain: undefined });
  assert.equal(noVerifier.decision, "deny");
  assert.equal(noVerifier.chain.ok, false);
  assert.equal(noVerifier.chain.reasonCode, "chain-invalid");
  assert.equal(noVerifier.status.ok, true);

  // evaluate is total: no options and garbage options deny, never throw.
  assert.equal(evaluate().decision, "deny");
  assert.equal(evaluate(null).decision, "deny");
  assert.equal(evaluate({ ...base, list: freshList(), authorization: "garbage" }).decision, "deny");
});

test("UT-REV-06 expiry, nbf and the list ttl follow the declared 120 s clock skew", () => {
  // An expired authorization is refused.
  assert.deepEqual(checkExpiry({ exp: iso(NOW_MS - 3_600_000) }, NOW), { ok: false, reasonCode: "expired" });
  assert.deepEqual(checkExpiry({ exp: iso(NOW_MS + 600_000) }, NOW), { ok: true });

  // Boundary inside the 120 s skew accepted, one millisecond outside refused.
  assert.deepEqual(checkExpiry({ exp: iso(NOW_MS - 120_000) }, NOW), { ok: true });
  assert.deepEqual(checkExpiry({ exp: iso(NOW_MS - 120_001) }, NOW), { ok: false, reasonCode: "expired" });

  // A missing or unparsable exp refuses, and so does a malformed `now`.
  assert.deepEqual(checkExpiry({}, NOW), { ok: false, reasonCode: "exp-missing" });
  assert.deepEqual(checkExpiry({ exp: "tomorrow" }, NOW), { ok: false, reasonCode: "malformed-input" });
  assert.deepEqual(checkExpiry({ exp: iso(NOW_MS + 1_000) }, "not-a-time"), {
    ok: false,
    reasonCode: "malformed-input",
  });
  assert.equal(checkExpiry(null, NOW).ok, false);

  // nbf: inside the skew accepted, outside it refused with `not-yet-valid`.
  assert.deepEqual(checkExpiry({ exp: iso(NOW_MS + 600_000), nbf: iso(NOW_MS - 60_000) }, NOW), { ok: true });
  assert.deepEqual(checkExpiry({ exp: iso(NOW_MS + 600_000), nbf: iso(NOW_MS + 120_000) }, NOW), { ok: true });
  assert.deepEqual(checkExpiry({ exp: iso(NOW_MS + 600_000), nbf: iso(NOW_MS + 120_001) }, NOW), {
    ok: false,
    reasonCode: "not-yet-valid",
  });

  // An expired authorization is refused through evaluate even with a fresh list and a good chain.
  const expired = evaluate({
    authorization: { revocationDigest: DIGEST, exp: iso(NOW_MS - 121_000) },
    rootKey: ROOT,
    list: freshList(),
    now: NOW,
    expectedIssuer: ISSUER,
    verifyChain: okChain,
  });
  assert.equal(expired.decision, "deny");
  assert.equal(expired.chain.ok, false);
  assert.equal(expired.chain.reasonCode, "expired");
  assert.deepEqual(expired.status, { ok: true, status: "active" });

  // List ttl boundary: issued_at + ttl at exactly the skew accepted, one second outside refused.
  const ttlList = (issuedAtMs, ttl, nextUpdateMs) =>
    freshList({ issued_at: iso(issuedAtMs), ttl, next_update: iso(nextUpdateMs) });
  const statusArgs = (list) => ({
    revocationDigest: DIGEST,
    list,
    now: NOW,
    expectedIssuer: ISSUER,
    lastSerial: 2,
  });
  assert.deepEqual(
    checkStatus(statusArgs(ttlList(NOW_MS - 3_720_000, 3600, NOW_MS + 600_000))),
    { ok: true, status: "active" },
  );
  assert.deepEqual(checkStatus(statusArgs(ttlList(NOW_MS - 3_721_000, 3600, NOW_MS + 600_000))), {
    ok: false,
    reasonCode: "list-stale",
  });

  // next_update boundary: at exactly the skew accepted, one second past it refused.
  assert.deepEqual(
    checkStatus(statusArgs(ttlList(NOW_MS - 60_000, 7200, NOW_MS - 120_000))),
    { ok: true, status: "active" },
  );
  assert.deepEqual(checkStatus(statusArgs(ttlList(NOW_MS - 60_000, 7200, NOW_MS - 121_000))), {
    ok: false,
    reasonCode: "list-stale",
  });

  // Our declared max-staleness profile caps a long publisher ttl and is applied on top of it.
  assert.deepEqual(
    checkStatus(statusArgs(ttlList(NOW_MS - MAX_STALENESS_SECONDS * 1000 - 120_000, 86400, NOW_MS + 600_000))),
    { ok: true, status: "active" },
  );
  assert.deepEqual(
    checkStatus(statusArgs(ttlList(NOW_MS - MAX_STALENESS_SECONDS * 1000 - 121_000, 86400, NOW_MS + 600_000))),
    { ok: false, reasonCode: "list-stale" },
  );
});
