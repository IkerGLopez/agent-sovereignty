// Offline harness for the T-028 key-lifecycle integration tests (IT-CRY-08, IT-CRY-10).
//
// It serves the **single** session-certificate endpoint of `[P8]` on the existing serverless MCP
// peer origin (`http://localhost:8193`, the same origin the mediation harness uses for the
// scripted MCP endpoint) with an injected fetch loader — no network, no browser, no dependency.
//
// The publisher root key pair is **generated at runtime** in this process (`biscuit.KeyPair`,
// Ed25519) and never written to a file: no private key material is committed anywhere. The
// scripted endpoint is the stand-in for the T-035 Pages Function: it receives the session public
// key JWK and mints one short-lived, narrowly scoped session certificate with the root key.
//
// No runtime file is edited; the loader records every request in `networkLog` so a test can
// assert that the client used exactly one endpoint and sent no private key material.
import { biscuit } from "../../../core/attenuation/biscuit.js";
import {
  CERTIFICATE_NOTICE,
  SESSION_CERTIFICATE_ENDPOINT_PATH,
  createKeyRegistry,
  createSessionCertificateClient,
  deriveKid,
  generateSessionKey,
  mintSessionCertificate,
  verifySessionCertificate,
} from "../../../adapters/key-lifecycle/index.js";
import { MCP_ORIGIN, ROOT, SITE } from "./mediation-harness.mjs";

export { MCP_ORIGIN, ROOT, SITE };

/** The publisher root's origin (the site that roots the delegation chain). */
export const ISSUER = SITE;

/** The single endpoint of `[P8]` lives on the existing serverless MCP peer origin. */
export const ENDPOINT_ORIGIN = MCP_ORIGIN;
export const ENDPOINT_URL = MCP_ORIGIN + SESSION_CERTIFICATE_ENDPOINT_PATH;

export const CERTIFICATE_ORIGIN = SITE;
export const CERTIFICATE_ACTION = "quote";

export const ISSUED_AT = "2026-12-16T12:00:00Z";
export const NOW = "2026-12-16T12:05:00Z";
export const EXP = "2026-12-16T12:15:00Z";
export const KID_NOT_BEFORE = "2026-12-01T00:00:00Z";
export const KID_NOT_AFTER = "2027-01-01T00:00:00Z";

/** Generate one publisher root key pair at runtime (never persisted, never committed). */
export async function createRootKey({ year = 2026, month = 12 } = {}) {
  const pair = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
  const privateKey = pair.getPrivateKey().toString();
  const publicKey = pair.getPublicKey().toString();
  const kid = await deriveKid(publicKey, { year, month });
  return Object.freeze({ privateKey, publicKey, kid });
}

/**
 * Create one fixture: a runtime-generated root key, a key registry pinning its `kid`, and the
 * scripted single certificate endpoint served through the injected loader.
 */
export async function createKeyFixture(options = {}) {
  const root = options.root ?? (await createRootKey());
  const registry = createKeyRegistry({ issuer: ISSUER });
  const pinned = await registry.pin({
    kid: root.kid,
    publicKey: root.publicKey,
    notBefore: options.notBefore ?? KID_NOT_BEFORE,
    notAfter: options.notAfter ?? KID_NOT_AFTER,
  });
  if (!pinned.ok) throw new Error("fixture root key could not be pinned: " + pinned.reasonCode);

  const networkLog = [];
  const bodies = [];

  function respond(url, method, bodyText) {
    if (method === "POST" && url === ENDPOINT_URL) {
      let body;
      try {
        body = JSON.parse(bodyText || "{}");
      } catch {
        return Response.json({ error: "malformed" }, { status: 400 });
      }
      const minted = mintSessionCertificate({
        rootKey: root.privateKey,
        kid: root.kid,
        issuer: ISSUER,
        sessionPublicKey: body.session_public_key,
        origin: body.origin,
        action: body.action,
        issuedAt: options.issuedAt ?? ISSUED_AT,
        exp: options.exp ?? EXP,
      });
      if (!minted.ok) return Response.json({ error: minted.reasonCode }, { status: 400 });
      return Response.json({
        certificate: minted.certificate,
        kid: minted.kid,
        issuer: minted.issuer,
        origin: minted.origin,
        action: minted.action,
        exp: minted.exp,
        session_key: minted.sessionKey,
        authenticated: false,
        notice: CERTIFICATE_NOTICE,
      });
    }
    return new Response("not found: " + url, { status: 404 });
  }

  async function loader(input, init) {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw).href;
    const method = (init && init.method) || (input && input.method) || "GET";
    const bodyText = init && typeof init.body === "string" ? init.body : null;
    networkLog.push({ url, method });
    if (bodyText !== null) bodies.push({ url, method, bodyText });
    return respond(url, method, bodyText);
  }

  return {
    root,
    kid: root.kid,
    rootPrivateKey: root.privateKey,
    rootPublicKey: root.publicKey,
    registry,
    networkLog,
    bodies,
    loader,
    endpoint: ENDPOINT_URL,
    issuedAt: options.issuedAt ?? ISSUED_AT,
    exp: options.exp ?? EXP,
    now: options.now ?? NOW,
    /** Mint one certificate directly with the fixture's root key (for unit-style assertions). */
    mint(overrides = {}) {
      return mintSessionCertificate({
        rootKey: root.privateKey,
        kid: root.kid,
        issuer: ISSUER,
        issuedAt: ISSUED_AT,
        exp: EXP,
        origin: CERTIFICATE_ORIGIN,
        action: CERTIFICATE_ACTION,
        ...overrides,
      });
    },
  };
}

/** Verify one certificate against the fixture's registry and pinned root key. */
export async function verifyInFixture(fixture, certificate, params = {}) {
  return verifySessionCertificate(certificate, {
    pinnedKeys: fixture.registry.pinnedKeys(),
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
    now: fixture.now,
    ...params,
  });
}

/**
 * A freshly certified session: an ephemeral non-extractable session key, one certificate
 * obtained from the single endpoint, and its verification against the pinned root (key binding
 * only — the verified result carries no permission).
 */
export async function createCertifiedSession(fixture) {
  const session = await generateSessionKey();
  const client = createSessionCertificateClient({
    endpoint: fixture.endpoint,
    fetchImpl: fixture.loader,
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
  });
  const obtained = await client.requestCertificate({ sessionPublicKey: session.publicKeyJwk });
  if (!obtained.ok) throw new Error("certificate request refused: " + obtained.reasonCode);
  const verified = await verifyInFixture(fixture, obtained.certificate, {
    sessionPublicKey: session.publicKeyJwk,
  });
  if (!verified.ok) throw new Error("certificate verification refused: " + verified.reasonCode);
  return { session, client, obtained, verified, certificate: obtained.certificate };
}
