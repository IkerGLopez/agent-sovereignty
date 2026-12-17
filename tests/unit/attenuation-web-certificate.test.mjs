// T1 (odd/tasks/phase2-debts.md, S1) — the session-certificate path on the web loader.
// This file binds the wasm through core/attenuation/biscuit-core.js from bytes it supplied and
// never imports the Node entry core/attenuation/biscuit.js: the certificate adapter
// (adapters/key-lifecycle/certificate.js) must mint, read and verify on that binding alone.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import * as glue from "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.js";

test("S1: certificate mint, read and verify run on the web-bound wasm", async () => {
  const wasmBytes = readFileSync(
    new URL("../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.wasm", import.meta.url),
  );
  const { instantiateBiscuit } = await import("../../core/attenuation/biscuit-core.js");
  await instantiateBiscuit(glue, wasmBytes);

  const { mintSessionCertificate, readCertificateFacts, verifySessionCertificate } = await import(
    "../../adapters/key-lifecycle/certificate.js"
  );
  const { createKeyRegistry, deriveKid, generateSessionKey } = await import("../../adapters/key-lifecycle/index.js");

  const pair = new glue.KeyPair(glue.SignatureAlgorithm.Ed25519);
  const privateKey = pair.getPrivateKey().toString();
  const publicKey = pair.getPublicKey().toString();
  const kid = await deriveKid(publicKey, { year: 2026, month: 12 });
  const session = await generateSessionKey();
  const issuer = "https://origin-a.example";
  const origin = "https://origin-a.example";
  const action = "quote";

  const minted = mintSessionCertificate({
    rootKey: privateKey,
    kid,
    issuer,
    sessionPublicKey: session.publicKeyJwk,
    origin,
    action,
    issuedAt: "2026-12-16T12:00:00Z",
    exp: "2026-12-16T12:15:00Z",
  });
  assert.equal(minted.ok, true);
  assert.equal(minted.confersPermission, false);

  const facts = readCertificateFacts(minted.certificate, { rootKey: publicKey });
  assert.equal(facts.ok, true);

  const registry = createKeyRegistry({ issuer });
  const pinned = await registry.pin({
    kid,
    publicKey,
    notBefore: "2026-12-01T00:00:00Z",
    notAfter: "2027-01-01T00:00:00Z",
  });
  assert.equal(pinned.ok, true);
  const verified = await verifySessionCertificate(minted.certificate, {
    pinnedKeys: registry.pinnedKeys(),
    sessionPublicKey: session.publicKeyJwk,
    origin,
    action,
    now: "2026-12-16T12:05:00Z",
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.confersPermission, false);
});
