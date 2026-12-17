// T1 (odd/tasks/phase2-debts.md, S1) — the browser/Workers path of core/attenuation.
// A browser or a Worker has no `node:*` module, no `Buffer` and no `process`. This file checks
// two things: (1) the files the web path loads import no Node-only API; (2) the wasm is
// instantiated from caller-supplied bytes through core/attenuation/biscuit-core.js and the
// attenuation operator works on the result. The Node entry core/attenuation/biscuit.js is never
// imported here: node --test runs each file in its own process, so this file's glue module is
// unbound until the test binds it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import * as glue from "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.js";

const WEB_GRAPH = [
  "core/attenuation/index.js",
  "core/attenuation/biscuit-core.js",
  "core/attenuation/digest.js",
  "adapters/delegation/index.js",
  "adapters/key-lifecycle/certificate.js",
];

// Identifiers a browser or a Worker does not have. Comment lines are skipped: they may name the
// Node-only API the file avoids.
function codeWithoutComments(source) {
  return source
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      return !trimmed.startsWith("//") && !trimmed.startsWith("*") && !trimmed.startsWith("/*");
    })
    .join("\n");
}

test("S1: exports that need the library fail loudly when no instance is bound", async () => {
  const index = await import("../../core/attenuation/index.js");
  const certificate = await import("../../adapters/key-lifecycle/certificate.js");
  const bound = /no Biscuit wasm instance is bound/;
  assert.throws(() => index.mintAuthorization({}), bound);
  assert.throws(() => index.verifyChain("x", "y"), bound);
  assert.throws(() => index.permittedSet("x", "y"), bound);
  assert.throws(() => index.attenuate("x", {}, "y"), bound);
  assert.throws(() => certificate.readCertificateFacts("x"), bound);
  assert.throws(() => certificate.mintSessionCertificate({}), bound);
  await assert.rejects(() => certificate.verifySessionCertificate("x", {}), bound);
  // The exports that do not need the wasm library stay total without a binding.
  assert.deepEqual(index.capabilityId("nope"), { ok: false, reasonCode: "malformed-input" });
  assert.equal(index.status("nope", {}, "2026-01-01T00:00:00Z"), "unknown");
});

test("S1: the web path files use no Node-only API", () => {
  const offenders = [];
  for (const relative of WEB_GRAPH) {
    const source = codeWithoutComments(readFileSync(new URL("../../" + relative, import.meta.url), "utf8"));
    for (const [name, pattern] of [
      ["node: specifier", /["']node:/],
      ["Buffer", /\bBuffer\b/],
      ["process", /\bprocess\s*[.[]/],
      ["require()", /\brequire\s*\(/],
    ]) {
      if (pattern.test(source)) offenders.push(relative + " uses " + name);
    }
  }
  assert.deepEqual(offenders, []);
});

test("S1: the wasm loads from caller-supplied bytes and the operator works on it", async () => {
  const wasmBytes = readFileSync(
    new URL("../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.wasm", import.meta.url),
  );
  // What a browser or a Worker has after fetch(...).arrayBuffer(): an ArrayBuffer, not a Buffer.
  const arrayBuffer = wasmBytes.buffer.slice(wasmBytes.byteOffset, wasmBytes.byteOffset + wasmBytes.byteLength);
  const { instantiateBiscuit } = await import("../../core/attenuation/biscuit-core.js");
  // Two concurrent callers must not both bind: the single instance is claimed before the first await.
  const raced = await Promise.allSettled([
    instantiateBiscuit(glue, arrayBuffer),
    instantiateBiscuit(glue, arrayBuffer),
  ]);
  assert.equal(raced.filter((outcome) => outcome.status === "fulfilled").length, 1);
  const refused = raced.find((outcome) => outcome.status === "rejected");
  assert.match(String(refused && refused.reason), /one instance per process/);
  const bound = raced.find((outcome) => outcome.status === "fulfilled").value;
  assert.equal(bound, glue);

  const { mintAuthorization, verifyChain } = await import("../../core/attenuation/index.js");
  const keyPair = new glue.KeyPair(glue.SignatureAlgorithm.Ed25519);
  const token = mintAuthorization({
    issuerKey: keyPair.getPrivateKey().toString(),
    kid: "agent-sovereignty-2026-12-12345678",
    grants: [{ origin: "https://a.example", action: "read", purpose: "quote" }],
    exp: "2027-01-01T00:00:00Z",
    jti: "jti-web-path",
    requestDigest: "digest-web-path",
    action: "read",
    purpose: "quote",
    origin: "https://a.example",
    capabilityId: "cap-web-path-0001",
  });
  assert.equal(typeof token, "string");
  const verified = verifyChain(token, keyPair.getPublicKey().toString());
  assert.equal(verified.ok, true);
  assert.deepEqual(verified.claims.permits, ["https://a.example|read|quote"]);
});

test("S1: a second instantiation of the same glue is refused (one instance per process)", async () => {
  const { instantiateBiscuit } = await import("../../core/attenuation/biscuit-core.js");
  const wasmBytes = readFileSync(
    new URL("../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.wasm", import.meta.url),
  );
  await assert.rejects(() => instantiateBiscuit(glue, wasmBytes), /one instance per process/);
});
