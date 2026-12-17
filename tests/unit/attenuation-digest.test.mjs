// T1 (odd/tasks/phase2-debts.md, S1) — the attenuation operator's digests equal Node's sha256.
// index.js no longer imports node:crypto; these are the reference values an external producer
// (a revocation list authored with node:crypto, a hop digest written by another issuer) holds.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { biscuit } from "../../core/attenuation/biscuit.js";
import { attenuate, mintAuthorization, revocationDigest } from "../../core/attenuation/index.js";

function referenceSha256(text, encoding) {
  return createHash("sha256").update(text, "utf8").digest(encoding);
}

test("S1: revocationDigest equals node sha256 base64url for boundary inputs", () => {
  const inputs = ["x", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "ñandú-✓-🙂", "cap-web-0001"];
  for (const input of inputs) {
    assert.equal(revocationDigest(input), referenceSha256(input, "base64url"), "input length " + input.length);
  }
});

test("S1: the hop chain digest equals node sha256 hex of the preceding block sources", () => {
  const keyPair = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
  const token = mintAuthorization({
    issuerKey: keyPair.getPrivateKey().toString(),
    kid: "agent-sovereignty-2026-12-12345678",
    grants: [
      { origin: "https://a.example", action: "read", purpose: "quote" },
      { origin: "https://b.example", action: "read", purpose: "quote" },
    ],
    exp: "2027-01-01T00:00:00Z",
    jti: "jti-chain-digest",
    requestDigest: "digest-chain-digest",
    action: "read",
    purpose: "quote",
    origin: "https://a.example",
  });
  const narrowed = attenuate(
    token,
    { grants: [{ origin: "https://a.example", action: "read", purpose: "quote" }] },
    keyPair.getPublicKey().toString(),
  );
  assert.equal(narrowed.ok, true);
  const parsed = biscuit.Biscuit.fromBase64(narrowed.authorization, keyPair.getPublicKey());
  const source0 = parsed.getBlockSource(0);
  const expected = referenceSha256(source0, "hex");
  assert.ok(parsed.getBlockSource(1).includes('hop(1, "' + expected + '");'));
});
