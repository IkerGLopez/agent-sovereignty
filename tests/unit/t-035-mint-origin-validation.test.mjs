// T-035 follow-up — mintSessionCertificate validates the origin as an absolute http(s) origin.
// Spec S5 (CRY-08, D-T028-1): a certificate is scoped to one origin, so mint refuses any origin
// string that is not a canonical http(s) origin (no path, query, fragment or credentials).
import test from "node:test";
import assert from "node:assert/strict";

import { biscuit } from "../../core/attenuation/biscuit.js";
import {
  KEY_LIFECYCLE_REASON_CODES,
  deriveKid,
  generateSessionKey,
  mintSessionCertificate,
} from "../../adapters/key-lifecycle/index.js";

const ISSUER = "https://agent-sovereignty-origin-b.pages.dev";
const ACTION = "quote";
const ISSUED_AT = "2026-12-16T12:00:00Z";
const EXP = "2026-12-16T12:15:00Z";

async function fixture() {
  const pair = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
  const publicKey = pair.getPublicKey().toString();
  const privateKey = pair.getPrivateKey().toString();
  const kid = await deriveKid(publicKey, { year: 2026, month: 12 });
  const session = await generateSessionKey();
  return { privateKey, kid, session };
}

function mint(root, origin) {
  return mintSessionCertificate({
    rootKey: root.privateKey,
    kid: root.kid,
    issuer: ISSUER,
    sessionPublicKey: root.session.publicKeyJwk,
    origin,
    action: ACTION,
    issuedAt: ISSUED_AT,
    exp: EXP,
  });
}

test("T-035 mint refuses an origin that is not an absolute http(s) origin", async () => {
  const root = await fixture();
  for (const origin of [
    "not-a-url",
    "https://origin-a.example/path",
    "https://origin-a.example/",
    "ftp://origin-a.example",
    "https://user@origin-a.example",
    "localhost:8181",
  ]) {
    const minted = mint(root, origin);
    assert.equal(minted.ok, false, origin + " must be refused");
    assert.equal(minted.reasonCode, KEY_LIFECYCLE_REASON_CODES.MALFORMED_INPUT, origin);
  }
  assert.equal(mint(root, "https://origin-a.example").ok, true, "a canonical https origin still mints");
  assert.equal(mint(root, "http://localhost:8181").ok, true, "a localhost origin still mints");
});
