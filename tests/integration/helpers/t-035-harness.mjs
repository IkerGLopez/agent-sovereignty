// Offline harness for the T-035 session-certificate endpoint and its acceptance tests.
//
// It runs the real handler of `scenario/origin-b/session-certificate-endpoint.js` behind real
// `Request` / `Response` objects, with the publisher root key pair generated at runtime in this
// process and never written to a file or committed. The endpoint is configured from an `env`
// object shaped like the deployed Pages Function bindings, so the exact configuration path of
// `functions/api/session-certificate.js` is exercised offline.
import { ROOT, createRootKey } from "./key-lifecycle-harness.mjs";

export { ROOT };
import {
  createKeyRegistry,
  createSessionCertificateClient,
  generateSessionKey,
  verifySessionCertificate,
} from "../../../adapters/key-lifecycle/index.js";
import {
  SESSION_CERTIFICATE_ENDPOINT_PATH,
  sessionCertificateConfigFromEnv,
} from "../../../scenario/origin-b/session-certificate-endpoint.js";

export const ISSUER = "https://agent-sovereignty-origin-a.pages.dev";
export const ENDPOINT_ORIGIN = "https://agent-sovereignty-origin-b.pages.dev";
export const ENDPOINT_URL = ENDPOINT_ORIGIN + SESSION_CERTIFICATE_ENDPOINT_PATH;
export const CERTIFICATE_ORIGIN = ISSUER;
export const CERTIFICATE_ACTION = "quote";
export const NOW = "2026-12-16T12:00:00Z";
export const KID_NOT_BEFORE = "2026-12-01T00:00:00Z";
export const KID_NOT_AFTER = "2027-01-01T00:00:00Z";

/**
 * Build one endpoint fixture with a runtime-generated publisher root key and a pinned registry.
 * @param {{now?: string, ttlSeconds?: number, envOverrides?: object, omitConfig?: string[]}} options
 */
export async function createEndpointFixture(options = {}) {
  const { createSessionCertificateEndpoint } = await import(
    "../../../scenario/origin-b/session-certificate-endpoint.js"
  );
  const root = await createRootKey();
  const registry = createKeyRegistry({ issuer: ISSUER });
  const pinned = await registry.pin({
    kid: root.kid,
    publicKey: root.publicKey,
    notBefore: KID_NOT_BEFORE,
    notAfter: KID_NOT_AFTER,
  });
  if (!pinned.ok) throw new Error("fixture root key could not be pinned: " + pinned.reasonCode);

  const env = {
    SESSION_CERTIFICATE_ROOT_PRIVATE_KEY: root.privateKey,
    SESSION_CERTIFICATE_KID: root.kid,
    SESSION_CERTIFICATE_ISSUER: ISSUER,
    SESSION_CERTIFICATE_NOW: options.now ?? NOW,
    ...(options.ttlSeconds !== undefined
      ? { SESSION_CERTIFICATE_TTL_SECONDS: String(options.ttlSeconds) }
      : {}),
    ...(options.envOverrides ?? {}),
  };
  for (const name of options.omitConfig ?? []) delete env[name];

  const endpoint = createSessionCertificateEndpoint({
    resolveConfig(context) {
      return sessionCertificateConfigFromEnv(context && context.env ? context.env : env);
    },
  });

  const networkLog = [];
  const bodies = [];

  async function endpointFetch(url, init) {
    const method = (init && init.method) || "GET";
    networkLog.push({ url, method });
    if (init && typeof init.body === "string") bodies.push({ url, method, bodyText: init.body });
    const request = new Request(url, {
      method,
      headers: init && init.headers ? init.headers : {},
      body: method === "GET" || method === "OPTIONS" ? undefined : init && init.body,
      redirect: init && init.redirect,
    });
    return await endpoint.handleRequest(request, { env });
  }

  const client = createSessionCertificateClient({
    endpoint: ENDPOINT_URL,
    fetchImpl: endpointFetch,
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
  });

  async function verify(certificate, overrides = {}) {
    return await verifySessionCertificate(certificate, {
      pinnedKeys: registry.pinnedKeys(),
      sessionPublicKey: overrides.sessionPublicKey,
      origin: overrides.origin ?? CERTIFICATE_ORIGIN,
      action: overrides.action ?? CERTIFICATE_ACTION,
      now: overrides.now ?? (options.now ?? NOW),
    });
  }

  return {
    root,
    kid: root.kid,
    rootPrivateKey: root.privateKey,
    rootPublicKey: root.publicKey,
    registry,
    env,
    endpoint,
    endpointFetch,
    client,
    networkLog,
    bodies,
    verify,
    now: options.now ?? NOW,
    async certifiedSession() {
      const session = await generateSessionKey();
      const obtained = await client.requestCertificate({ sessionPublicKey: session.publicKeyJwk });
      if (!obtained.ok) throw new Error("certificate request refused: " + obtained.reasonCode);
      const verified = await verify(obtained.certificate, { sessionPublicKey: session.publicKeyJwk });
      if (!verified.ok) throw new Error("certificate verification refused: " + verified.reasonCode);
      return { session, obtained, verified, certificate: obtained.certificate };
    },
  };
}
