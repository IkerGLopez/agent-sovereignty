// UT-CRY-09 — key lifecycle: overlapping `kid` rotation, loss of the ephemeral session key, loss
// or retirement of the publisher root key (spec S9 / T-028).
// Clause: CRY-09 (plan.md:418), catalogue UT-CRY-09 (plan.md:1864), 6.6.10 (plan.md:1357).
// Contracts: docs/contracts.md §5.1 (`kid` naming scheme, `keys[]` overlapping during a rotation,
// `not_before`/`not_after` with `CLOCK_SKEW_SECONDS`), INV-21 (non-extractable session key),
// INV-26 (a certificate authenticates a key and confers no permission).
//
// The test asserts every observable effect of each rule: two overlapping `kid`s verify during
// rotation and the expired one verifies nothing afterwards; clearing the session key yields a
// new session whose certificate is refused against the old key and no privilege carried over;
// a retired root `kid` verifies nothing newly issued; the recovery step is written down and
// exercised once, requires redeployment, and a refused recovery leaves the registry unchanged.
//
// Runner: node --test tests/unit/cry-09.test.mjs (Node 22 built-in, WebCrypto global).
import test from "node:test";
import assert from "node:assert/strict";

import { biscuit } from "../../core/attenuation/biscuit.js";
import {
  KEY_LIFECYCLE_REASON_CODES,
  RECOVERY_REQUIRES_REDEPLOYMENT,
  RECOVERY_STEPS,
  createKeyRegistry,
  createSessionKeyStore,
  deriveKid,
  generateSessionKey,
  mintSessionCertificate,
  verifySessionCertificate,
} from "../../adapters/key-lifecycle/index.js";

const ISSUER = "http://localhost:8191";
const ORIGIN = "http://localhost:8191";
const ACTION = "quote";

const ISSUED_AT = "2026-12-16T12:00:00Z";
const EXP = "2026-12-16T12:15:00Z";
const NOW = "2026-12-16T12:05:00Z";

async function rootKey({ year = 2026, month = 12 } = {}) {
  const pair = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
  const publicKey = pair.getPublicKey().toString();
  const privateKey = pair.getPrivateKey().toString();
  const kid = await deriveKid(publicKey, { year, month });
  return { privateKey, publicKey, kid };
}

async function mintWith(root, session, overrides = {}) {
  const minted = mintSessionCertificate({
    rootKey: root.privateKey,
    kid: root.kid,
    issuer: ISSUER,
    sessionPublicKey: session.publicKeyJwk,
    origin: ORIGIN,
    action: ACTION,
    issuedAt: ISSUED_AT,
    exp: EXP,
    ...overrides,
  });
  assert.equal(minted.ok, true, "the fixture certificate must be minted: " + minted.reasonCode);
  return minted.certificate;
}

function verifyWith(registry, certificate, session, overrides = {}) {
  return verifySessionCertificate(certificate, {
    pinnedKeys: registry.pinnedKeys(),
    sessionPublicKey: session.publicKeyJwk,
    origin: ORIGIN,
    action: ACTION,
    now: NOW,
    ...overrides,
  });
}

// --- overlapping kid rotation ------------------------------------------------------------------

test("UT-CRY-09 overlapping kid rotation verifies under both kids during the overlap", async () => {
  const rootA = await rootKey({ year: 2026, month: 11 });
  const rootB = await rootKey({ year: 2026, month: 12 });
  assert.match(rootA.kid, /^agent-sovereignty-2026-11-[0-9a-f]{8}$/);
  assert.match(rootB.kid, /^agent-sovereignty-2026-12-[0-9a-f]{8}$/);

  // The kid hash is derived from the raw public key only (CRY-01): sha256(raw)[0..8].
  const publicHex = rootA.publicKey.replace(/^ed25519\//, "");
  const raw = new Uint8Array(publicHex.length / 2);
  for (let index = 0; index < raw.length; index += 1) {
    raw[index] = parseInt(publicHex.slice(index * 2, index * 2 + 2), 16);
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  const expectedHash = [...digest.slice(0, 4)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  assert.equal(rootA.kid.endsWith("-" + expectedHash), true, "the kid hash derives from key material");

  const registry = createKeyRegistry({ issuer: ISSUER });
  assert.equal(
    (await registry.pin({
      kid: rootA.kid,
      publicKey: rootA.publicKey,
      notBefore: "2026-12-16T11:00:00Z",
      notAfter: "2026-12-16T12:10:00Z",
    })).ok,
    true,
  );

  // A kid that does not derive from the public key is refused and pins nothing.
  const badKid = "agent-sovereignty-2026-12-00000000";
  const refusedPin = await registry.pin({
    kid: badKid,
    publicKey: rootB.publicKey,
    notBefore: "2026-12-16T12:00:00Z",
    notAfter: "2026-12-16T13:00:00Z",
  });
  assert.equal(refusedPin.ok, false);
  assert.equal(refusedPin.reasonCode, KEY_LIFECYCLE_REASON_CODES.KID_INVALID);
  assert.equal(refusedPin.reasonCode, "kid-invalid");
  assert.deepEqual(registry.pinnedKeys().map((entry) => entry.kid), [rootA.kid]);

  // Rotation publishes the second kid with an overlapping validity window (CRY-09).
  const rotated = await registry.rotate({
    kid: rootB.kid,
    publicKey: rootB.publicKey,
    notBefore: "2026-12-16T12:00:00Z",
    notAfter: "2026-12-16T13:00:00Z",
    now: "2026-12-16T12:00:00Z",
  });
  assert.equal(rotated.ok, true);
  assert.deepEqual(rotated.overlapAt, "2026-12-16T12:00:00Z");
  assert.deepEqual(rotated.active, [rootA.kid, rootB.kid].sort());

  // During the overlap both kids are valid and both certificates verify.
  assert.deepEqual(registry.validKids("2026-12-16T12:05:00Z"), [rootA.kid, rootB.kid].sort());
  const session = await generateSessionKey();
  const certA = await mintWith(rootA, session);
  const certB = await mintWith(rootB, session);
  for (const [certificate, kid] of [[certA, rootA.kid], [certB, rootB.kid]]) {
    const verified = await verifyWith(registry, certificate, session, { now: "2026-12-16T12:05:00Z" });
    assert.equal(verified.ok, true, "kid " + kid + " must verify inside the overlap");
    assert.equal(verified.binding.kid, kid);
  }

  // After the older kid's not_after the old kid is refused and only the new kid verifies.
  assert.deepEqual(registry.validKids("2026-12-16T12:25:00Z"), [rootB.kid]);
  const certA2 = await mintWith(rootA, session, { issuedAt: "2026-12-16T12:20:00Z", exp: "2026-12-16T12:30:00Z" });
  const oldKid = await verifyWith(registry, certA2, session, { now: "2026-12-16T12:25:00Z" });
  assert.equal(oldKid.ok, false);
  assert.equal(oldKid.decision, "deny");
  assert.equal(oldKid.reasonCode, "kid-expired");
  assert.deepEqual(oldKid.receipt, {
    kind: "key-lifecycle-refusal",
    action: "verify-certificate",
    reasonCode: "kid-expired",
  });

  const certB2 = await mintWith(rootB, session, { issuedAt: "2026-12-16T12:20:00Z", exp: "2026-12-16T12:30:00Z" });
  const newKid = await verifyWith(registry, certB2, session, { now: "2026-12-16T12:25:00Z" });
  assert.equal(newKid.ok, true);
  assert.equal(newKid.binding.kid, rootB.kid);

  // Before the new kid's not_before the new kid is refused (not-yet-valid), with the skew rule.
  const certB3 = await mintWith(rootB, session, { issuedAt: "2026-12-16T11:25:00Z", exp: "2026-12-16T11:35:00Z" });
  const early = await verifyWith(registry, certB3, session, { now: "2026-12-16T11:30:00Z" });
  assert.equal(early.ok, false);
  assert.equal(early.reasonCode, "kid-not-yet-valid");
});

// --- session loss costs only the session ---------------------------------------------------------

test("UT-CRY-09 loss of the ephemeral session key costs only the session and carries no privilege over", async () => {
  const root = await rootKey();
  const registry = createKeyRegistry({ issuer: ISSUER });
  await registry.pin({
    kid: root.kid,
    publicKey: root.publicKey,
    notBefore: "2026-12-16T11:00:00Z",
    notAfter: "2026-12-16T13:00:00Z",
  });

  const store = createSessionKeyStore();
  const session1 = await generateSessionKey();
  store.store(session1);
  const cert1 = await mintWith(root, session1);
  const verified1 = await verifyWith(registry, cert1, session1);
  assert.equal(verified1.ok, true);

  // Loss of the session key: the custody is cleared and the session is gone.
  const cleared = store.clear();
  assert.deepEqual(cleared, { ok: true, cleared: true });
  const afterClear = store.load();
  assert.equal(afterClear.ok, false);
  assert.equal(afterClear.reasonCode, KEY_LIFECYCLE_REASON_CODES.SESSION_KEY_MISSING);
  assert.equal(afterClear.reasonCode, "session-key-missing");

  // A new session key is generated on reload and bound again: a different key, nothing carried over.
  const session2 = await generateSessionKey();
  store.store(session2);
  assert.notEqual(session2.thumbprint, session1.thumbprint);
  const staleUse = await verifyWith(registry, cert1, session2);
  assert.equal(staleUse.ok, false);
  assert.equal(staleUse.reasonCode, "session-key-mismatch");
  assert.deepEqual(staleUse.receipt, {
    kind: "key-lifecycle-refusal",
    action: "verify-certificate",
    reasonCode: "session-key-mismatch",
  });

  // The publisher root and its pinned kid are untouched: only the session was lost.
  assert.deepEqual(registry.pinnedKeys().map((entry) => entry.kid), [root.kid]);
  const cert2 = await mintWith(root, session2);
  const verified2 = await verifyWith(registry, cert2, session2);
  assert.equal(verified2.ok, true);
  assert.equal(verified2.binding.sessionKeyThumbprint, session2.thumbprint);
  assert.equal(verified2.authenticates, "session-key-only");
  assert.equal(verified2.permission, null);
  assert.equal(verified2.confersPermission, false);
  assert.equal(Object.hasOwn(verified2, "decision"), false, "verification is a key binding, never a permission");
  assert.equal(Object.hasOwn(verified2, "permits"), false);
  assert.equal(Object.hasOwn(verified2, "grant"), false);
});

// --- retirement of the publisher root kid --------------------------------------------------------

test("UT-CRY-09 a retired root kid verifies nothing newly issued", async () => {
  const rootA = await rootKey({ year: 2026, month: 11 });
  const rootB = await rootKey({ year: 2026, month: 12 });
  const registry = createKeyRegistry({ issuer: ISSUER });
  await registry.pin({
    kid: rootA.kid,
    publicKey: rootA.publicKey,
    notBefore: "2026-12-16T11:00:00Z",
    notAfter: "2026-12-16T13:00:00Z",
  });
  await registry.rotate({
    kid: rootB.kid,
    publicKey: rootB.publicKey,
    notBefore: "2026-12-16T12:00:00Z",
    notAfter: "2026-12-16T13:00:00Z",
    now: "2026-12-16T12:00:00Z",
  });
  const session = await generateSessionKey();
  const certBeforeRetirement = await mintWith(rootA, session);
  assert.equal((await verifyWith(registry, certBeforeRetirement, session)).ok, true);

  // Retire the old root kid: nothing under it verifies afterwards, before or after the instant.
  const retired = registry.retire(rootA.kid, { now: "2026-12-16T12:05:00Z" });
  assert.equal(retired.ok, true);
  assert.equal(retired.kid, rootA.kid);
  assert.equal(retired.retiredAt, "2026-12-16T12:05:00Z");
  assert.deepEqual(registry.validKids("2026-12-16T12:05:00Z"), [rootB.kid]);

  const retiredBefore = await verifyWith(registry, certBeforeRetirement, session);
  assert.equal(retiredBefore.ok, false);
  assert.equal(retiredBefore.reasonCode, "kid-retired");

  // A freshly issued certificate under the retired kid (its private key still exists) verifies nothing.
  const certNewlyIssued = await mintWith(rootA, session, {
    issuedAt: "2026-12-16T12:20:00Z",
    exp: "2026-12-16T12:30:00Z",
  });
  const retiredNewlyIssued = await verifyWith(registry, certNewlyIssued, session, { now: "2026-12-16T12:25:00Z" });
  assert.equal(retiredNewlyIssued.ok, false);
  assert.equal(retiredNewlyIssued.decision, "deny");
  assert.equal(retiredNewlyIssued.reasonCode, "kid-retired");

  // The current kid still verifies.
  const certB = await mintWith(rootB, session);
  assert.equal((await verifyWith(registry, certB, session)).ok, true);

  // Retiring an unknown kid is a refusal and changes nothing (the pinned set is bounded, frozen).
  const unknown = registry.retire("agent-sovereignty-2026-12-deadbeef", { now: "2026-12-16T12:05:00Z" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reasonCode, "unknown-kid");
  assert.equal(registry.validKids("2026-12-16T12:05:00Z").length, 1);
});

// --- loss of the publisher root key: recorded recovery, exercised once ---------------------------

test("UT-CRY-09 publisher root key loss recovery is written down, needs redeployment and is exercised once", async () => {
  assert.deepEqual(RECOVERY_STEPS, [
    "generate-new-root-offline",
    "redeploy-into-platform-secret-store",
    "publish-new-public-key",
    "re-issue",
  ]);
  assert.equal(Object.isFrozen(RECOVERY_STEPS), true);
  assert.equal(RECOVERY_REQUIRES_REDEPLOYMENT, true);

  const rootA = await rootKey({ year: 2026, month: 11 });
  const rootB = await rootKey({ year: 2026, month: 12 });
  const registry = createKeyRegistry({ issuer: ISSUER });
  await registry.pin({
    kid: rootA.kid,
    publicKey: rootA.publicKey,
    notBefore: "2026-12-16T11:00:00Z",
    notAfter: "2027-01-01T00:00:00Z",
  });
  await registry.rotate({
    kid: rootB.kid,
    publicKey: rootB.publicKey,
    notBefore: "2026-12-16T12:00:00Z",
    notAfter: "2027-01-01T00:00:00Z",
    now: "2026-12-16T12:00:00Z",
  });

  const recorded = registry.recovery();
  assert.equal(recorded.requiresRedeployment, true);
  assert.deepEqual(recorded.steps, RECOVERY_STEPS);
  assert.equal(Object.isFrozen(recorded), true);

  // A recovery whose kid does not derive from the new public key is refused and changes nothing.
  const refused = await registry.recover({
    kid: "agent-sovereignty-2027-01-00000000",
    publicKey: rootA.publicKey,
    notBefore: "2026-12-16T12:00:00Z",
    notAfter: "2027-06-01T00:00:00Z",
    now: "2026-12-16T12:20:00Z",
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.reasonCode, "kid-invalid");
  assert.deepEqual(registry.validKids("2026-12-16T12:25:00Z"), [rootA.kid, rootB.kid].sort());

  // The recovery is exercised once: a new root is generated offline, its public key published,
  // old kids retired; the registry offers no way to mint with a retired root.
  const rootNew = await rootKey({ year: 2027, month: 1 });
  const recovered = await registry.recover({
    kid: rootNew.kid,
    publicKey: rootNew.publicKey,
    notBefore: "2026-12-16T12:00:00Z",
    notAfter: "2027-06-01T00:00:00Z",
    now: "2026-12-16T12:20:00Z",
  });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.requiresRedeployment, true);
  assert.deepEqual(recovered.retired, [rootA.kid, rootB.kid].sort());
  assert.deepEqual(recovered.active, [rootNew.kid]);
  assert.deepEqual(registry.validKids("2026-12-16T12:25:00Z"), [rootNew.kid]);

  const session = await generateSessionKey();
  // Every chain under the old root is invalid now, including one freshly issued by its old key.
  const oldCert = await mintWith(rootB, session, {
    issuedAt: "2026-12-16T12:20:00Z",
    exp: "2026-12-16T12:30:00Z",
  });
  const refusedOld = await verifyWith(registry, oldCert, session, { now: "2026-12-16T12:25:00Z" });
  assert.equal(refusedOld.ok, false);
  assert.equal(refusedOld.reasonCode, "kid-retired");

  // The re-issued certificate under the new root verifies.
  const newCert = await mintWith(rootNew, session, {
    issuedAt: "2026-12-16T12:20:00Z",
    exp: "2026-12-16T12:30:00Z",
  });
  const verified = await verifyWith(registry, newCert, session, { now: "2026-12-16T12:25:00Z" });
  assert.equal(verified.ok, true);
  assert.equal(verified.binding.kid, rootNew.kid);
});
