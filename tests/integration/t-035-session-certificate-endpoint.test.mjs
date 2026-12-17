// IT-CRY-08 against the deployed endpoint shape (spec S5 / T-035): the session-certificate
// endpoint on the existing serverless MCP peer issues a short-lived, narrowly scoped certificate
// bound to the session public key, verifies against the pinned root key, refuses another origin
// or action, and its response schema states that no person was authenticated ([L20]).
//
// Clauses: CRY-08 (plan.md:416), IT-CRY-08 (plan.md:1863), `[P8]` (plan.md:2157), D-T028-1 and
// D-T009-2 (Biscuit format with an independent purpose and independent validation), contracts
// docs/contracts.md row `KeyLifecycle` (INV-26) and §4 `[L20]`.
//
// Offline in Node against the real Pages Function handler module (`handleRequest` with real
// Request/Response objects and `env` bindings); the live deployed origin is exercised by
// scripts/t-035-live-probe.mjs and recorded in docs/evidence/T-035-*.md.
// Runner: node --test tests/integration/t-035-session-certificate-endpoint.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  CERTIFICATE_MAX_TTL_SECONDS,
  CERTIFICATE_NOTICE,
  CERTIFICATE_PURPOSE,
  CERTIFICATE_RESPONSE_FIELDS,
  KEY_LIFECYCLE_REASON_CODES,
  SESSION_CERTIFICATE_ENDPOINT_PATH,
  readCertificateFacts,
} from "../../adapters/key-lifecycle/index.js";
import {
  CERTIFICATE_ACTION,
  CERTIFICATE_ORIGIN,
  ENDPOINT_URL,
  ISSUER,
  NOW,
  ROOT,
  createEndpointFixture,
} from "./helpers/t-035-harness.mjs";
import { generateSessionKey } from "../../adapters/key-lifecycle/index.js";

test("IT-CRY-08 the deployed endpoint issues a short-lived, narrowly scoped certificate bound to the session public key that verifies against the pinned root", async () => {
  const fixture = await createEndpointFixture();
  const { session, obtained, verified } = await fixture.certifiedSession();

  // The single endpoint of `[P8]` on the existing serverless MCP peer: one POST, one path.
  assert.equal(SESSION_CERTIFICATE_ENDPOINT_PATH, "/api/session-certificate");
  assert.equal(ENDPOINT_URL, "https://agent-sovereignty-origin-b.pages.dev/api/session-certificate");
  assert.deepEqual(fixture.networkLog, [{ url: ENDPOINT_URL, method: "POST" }]);
  assert.deepEqual(JSON.parse(fixture.bodies[0].bodyText), {
    session_public_key: session.publicKeyJwk,
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
  });
  assert.equal(fixture.bodies[0].bodyText.includes('"d"'), false, "the client sends no private key material");

  // Short-lived (the frozen 900 s maximum) and narrowly scoped: one origin, one action.
  assert.equal(CERTIFICATE_MAX_TTL_SECONDS, 900);
  assert.equal(Date.parse(obtained.exp) - Date.parse(NOW), 900 * 1000);
  assert.equal(obtained.origin, CERTIFICATE_ORIGIN);
  assert.equal(obtained.action, CERTIFICATE_ACTION);
  assert.equal(obtained.issuer, ISSUER);
  assert.equal(obtained.kid, fixture.kid);
  assert.equal(obtained.session_key, session.publicKeyJwk.x);

  // The response schema is exactly the frozen one and states that no person was authenticated.
  assert.deepEqual(Object.keys(obtained).sort(), ["ok", ...CERTIFICATE_RESPONSE_FIELDS].sort());
  assert.equal(obtained.authenticated, false);
  assert.equal(obtained.notice, CERTIFICATE_NOTICE);
  assert.equal(obtained.notice.includes("No person was authenticated"), true);
  assert.equal(obtained.notice.includes("[L20]"), true);

  // Verifies against the pinned publisher root key and names the session public key.
  assert.equal(verified.ok, true, JSON.stringify(verified));
  assert.equal(verified.authenticates, "session-key-only");
  assert.equal(verified.permission, null);
  assert.equal(verified.confersPermission, false);
  assert.equal(verified.binding.kid, fixture.kid);
  assert.equal(verified.binding.issuer, ISSUER);
  assert.equal(verified.binding.origin, CERTIFICATE_ORIGIN);
  assert.equal(verified.binding.action, CERTIFICATE_ACTION);
  assert.equal(verified.binding.sessionKey, session.publicKeyJwk.x);
  assert.equal(verified.binding.sessionKeyThumbprint, session.thumbprint);
  assert.equal(verified.binding.exp, obtained.exp);

  // The token carries the certificate purpose and no grant fact; the response carries no grant.
  const facts = readCertificateFacts(obtained.certificate, { rootKey: fixture.rootPublicKey });
  assert.equal(facts.ok, true);
  assert.equal(facts.purpose, CERTIFICATE_PURPOSE);
  assert.equal(facts.facts.certificate_purpose, "session-certificate");
  assert.equal(facts.facts.certificate_session_key, session.publicKeyJwk.x);
  assert.equal(facts.facts.certificate_origin, CERTIFICATE_ORIGIN);
  assert.equal(facts.facts.certificate_action, CERTIFICATE_ACTION);
  assert.equal(facts.facts.certificate_kid, fixture.kid);
  assert.equal(JSON.stringify(obtained).includes("grant"), false);
  assert.equal(JSON.stringify(obtained).includes("permit"), false);
  assert.equal(JSON.stringify(obtained).includes("decision"), false);

  // The response never leaks the root private key or any key material.
  const response = await fixture.endpointFetch(ENDPOINT_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      session_public_key: session.publicKeyJwk,
      origin: CERTIFICATE_ORIGIN,
      action: CERTIFICATE_ACTION,
    }),
  });
  const responseText = await response.text();
  assert.equal(response.status, 200);
  assert.equal(responseText.includes(fixture.rootPrivateKey), false);
  assert.equal(responseText.includes("ed25519-private"), false);
  assert.equal(responseText.includes("ROOT_PRIVATE"), false);
});

test("IT-CRY-08 the certificate is refused for another origin, another action or another session key, and the root key never comes from the request", async () => {
  const fixture = await createEndpointFixture();
  const { session, certificate } = await fixture.certifiedSession();

  const otherOrigin = await fixture.verify(certificate, {
    sessionPublicKey: session.publicKeyJwk,
    origin: "https://agent-sovereignty-origin-c.pages.dev",
  });
  assert.equal(otherOrigin.ok, false);
  assert.equal(otherOrigin.reasonCode, KEY_LIFECYCLE_REASON_CODES.ORIGIN_MISMATCH);

  const otherAction = await fixture.verify(certificate, {
    sessionPublicKey: session.publicKeyJwk,
    action: "book",
  });
  assert.equal(otherAction.ok, false);
  assert.equal(otherAction.reasonCode, KEY_LIFECYCLE_REASON_CODES.ACTION_MISMATCH);

  const otherSession = await generateSessionKey();
  const otherKey = await fixture.verify(certificate, { sessionPublicKey: otherSession.publicKeyJwk });
  assert.equal(otherKey.ok, false);
  assert.equal(otherKey.reasonCode, KEY_LIFECYCLE_REASON_CODES.SESSION_KEY_MISMATCH);

  // The root key, kid, issuer, expiry and clock are never taken from the request: any extra
  // field is refused before a certificate is minted and no state is created.
  const before = fixture.networkLog.length;
  for (const extra of [
    { rootKey: fixture.rootPrivateKey },
    { root_private_key: fixture.rootPrivateKey },
    { kid: "agent-sovereignty-2026-12-00000000" },
    { issuer: "https://attacker.example" },
    { exp: "2030-01-01T00:00:00Z" },
    { now: "2030-01-01T00:00:00Z" },
  ]) {
    const response = await fixture.endpointFetch(ENDPOINT_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        session_public_key: session.publicKeyJwk,
        origin: CERTIFICATE_ORIGIN,
        action: CERTIFICATE_ACTION,
        ...extra,
      }),
    });
    const json = await response.json();
    assert.equal(response.status, 400, JSON.stringify(extra));
    assert.equal(json.ok, false);
    assert.equal(json.reasonCode, "malformed-input");
    assert.equal(Object.hasOwn(json, "certificate"), false);
  }
  assert.equal(fixture.networkLog.length, before + 6);

  // A private key presented as the session key is refused before minting.
  const privateJwk = await fixture.endpointFetch(ENDPOINT_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      session_public_key: { kty: "OKP", crv: "Ed25519", x: session.publicKeyJwk.x, d: "AAAA" },
      origin: CERTIFICATE_ORIGIN,
      action: CERTIFICATE_ACTION,
    }),
  });
  const privateJson = await privateJwk.json();
  assert.equal(privateJwk.status, 400);
  assert.equal(privateJson.reasonCode, KEY_LIFECYCLE_REASON_CODES.SESSION_KEY_INVALID);

  // A malformed body and an unknown field are refused fail-closed.
  const malformed = await fixture.endpointFetch(ENDPOINT_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).reasonCode, "malformed-input");
});

test("IT-CRY-08 the endpoint fails closed without its configured root key binding and clamps the lifetime to 900 s", async () => {
  // Missing root private key: no certificate is minted, the refusal leaks nothing.
  const unconfigured = await createEndpointFixture({
    omitConfig: ["SESSION_CERTIFICATE_ROOT_PRIVATE_KEY"],
  });
  const session = await generateSessionKey();
  const refused = await unconfigured.client.requestCertificate({ sessionPublicKey: session.publicKeyJwk });
  assert.equal(refused.ok, false);
  assert.equal(refused.reasonCode, KEY_LIFECYCLE_REASON_CODES.CERTIFICATE_RESPONSE_INVALID);
  const raw = await unconfigured.endpointFetch(ENDPOINT_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      session_public_key: session.publicKeyJwk,
      origin: CERTIFICATE_ORIGIN,
      action: CERTIFICATE_ACTION,
    }),
  });
  assert.equal(raw.status, 503);
  const rawJson = await raw.json();
  assert.equal(rawJson.ok, false);
  assert.equal(rawJson.reasonCode, "config-missing");
  assert.equal(JSON.stringify(rawJson).includes("ed25519"), false);

  // A configured lifetime over 900 s is never issued: the frozen maximum wins.
  const clamped = await createEndpointFixture({ ttlSeconds: 100000 });
  const clampedSession = await clamped.certifiedSession();
  assert.equal(Date.parse(clampedSession.obtained.exp) - Date.parse(NOW), 900 * 1000);

  // A shorter configured lifetime is honoured.
  const short = await createEndpointFixture({ ttlSeconds: 60 });
  const shortSession = await short.certifiedSession();
  assert.equal(Date.parse(shortSession.obtained.exp) - Date.parse(NOW), 60 * 1000);
});

test("IT-CRY-08 a refusal is a sanitised, fixed-shape refusal and the endpoint never exposes internal parsing state", async () => {
  const body = {
    session_public_key: (await generateSessionKey()).publicKeyJwk,
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
  };
  const post = async (fixture) => {
    const response = await fixture.endpointFetch(ENDPOINT_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await response.json();
    return { status: response.status, json, text: JSON.stringify(json) };
  };
  const assertFixedShape = (result, reasonCode) => {
    assert.deepEqual(Object.keys(result.json).sort(), ["decision", "ok", "reasonCode"]);
    assert.equal(result.json.ok, false);
    assert.equal(result.json.decision, "deny");
    assert.equal(result.json.reasonCode, reasonCode);
    for (const leaked of ["checks", "stage", "privateKey", "ed25519", "parses", "rootKey", "stack"]) {
      assert.equal(result.text.includes(leaked), false, "a refusal never carries " + leaked);
    }
  };

  // An unusable root key binding is a server configuration failure: it fails closed before
  // minting and the refusal carries no key format, parse result or other internal detail.
  const unusable = await createEndpointFixture({
    envOverrides: { SESSION_CERTIFICATE_ROOT_PRIVATE_KEY: "not-a-biscuit-private-key" },
  });
  const refused = await post(unusable);
  assert.equal(refused.status, 503);
  assertFixedShape(refused, "config-missing");

  // A mint-time refusal is the same fixed shape.
  const healthy = await createEndpointFixture();
  const mintRefusal = await healthy.endpointFetch(ENDPOINT_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, session_public_key: { kty: "OKP", crv: "Ed25519", x: body.session_public_key.x, d: "AAAA" } }),
  });
  const mintJson = await mintRefusal.json();
  assert.equal(mintRefusal.status, 400);
  assertFixedShape({ status: mintRefusal.status, json: mintJson, text: JSON.stringify(mintJson) }, KEY_LIFECYCLE_REASON_CODES.SESSION_KEY_INVALID);

  // The endpoint metadata describes the public contract only: no binding or parsing diagnostics.
  const meta = await healthy.endpointFetch(ENDPOINT_URL, { method: "GET" });
  const metaJson = await meta.json();
  assert.equal(meta.status, 200);
  assert.equal(Object.hasOwn(metaJson, "diagnostics"), false, "the endpoint exposes no configuration diagnostics");
  assert.deepEqual(Object.keys(metaJson).sort(), [
    "authenticated",
    "confersPermission",
    "endpoint",
    "method",
    "notice",
    "request_fields",
    "response_fields",
  ]);
  assert.equal(JSON.stringify(metaJson).includes("ed25519"), false);
});

test("IT-CRY-08 the deployable Function entry reuses the worker's single bound wasm instance and reads the root key from context.env only", async () => {
  const entry = await readFile(path.join(ROOT, "functions", "api", "session-certificate.js"), "utf8");
  const loader = await readFile(path.join(ROOT, "functions", "_lib", "biscuit.js"), "utf8");

  assert.ok(entry.includes("createSessionCertificateEndpoint"), "the Function reuses the offline-tested endpoint");
  assert.ok(entry.includes("ensureBiscuit"), "the Function reuses the worker's single bound wasm instance");
  assert.ok(entry.includes("SESSION_CERTIFICATE_ROOT_PRIVATE_KEY"), "the root key arrives from context.env");
  assert.ok(entry.includes("context.env"), "configuration is read from context.env");
  assert.ok(/export\s+async\s+function\s+onRequestPost/.test(entry), "the Function exports onRequestPost");
  assert.ok(/export\s+async\s+function\s+onRequestGet/.test(entry), "the Function exports onRequestGet");
  assert.ok(/export\s+async\s+function\s+onRequestOptions/.test(entry), "the Function exports onRequestOptions");
  assert.equal(/ed25519-private\/[0-9a-fA-F]{8,}/.test(entry), false, "no private key literal in the Function");
  assert.equal(entry.includes("rootKey:"), false, "the root key is never taken from the request");

  assert.ok(loader.includes("biscuit_bg.wasm"), "the shared worker loader instantiates the published wasm by hand");
  assert.ok(loader.includes("instantiateBiscuit"), "the shared worker loader uses the core hand loader");
  assert.ok(loader.includes("getBiscuit"), "the shared loader reuses an already-bound worker instance");
  assert.equal(/ed25519-private\/[0-9a-fA-F]{8,}/.test(loader), false, "no private key literal in the loader");
});
