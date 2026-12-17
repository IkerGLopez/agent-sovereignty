// adapters/key-lifecycle — the key lifecycle over the reference runtime (spec S9 / T-028).
// Clauses: CRY-07 (ephemeral in-browser session key with `extractable: false`, kept as a
// non-extractable `CryptoKey`, never in `localStorage` bytes, a cookie or a URL; storage guard),
// CRY-08 (short-lived, narrowly scoped session certificate over the single endpoint of `[P8]`),
// CRY-09 (`kid` rotation with overlapping validity, session loss, root key loss and recovery) and
// CRY-10 (obtaining a certificate confers no permission — the owner's condition on `[P8]`,
// invariant INV-26). Contracts: docs/contracts.md row `KeyLifecycle` (INV-21, INV-22, INV-23,
// INV-26) and §4 `[L20]`; docs/decisions.md D-T028-1 and D-T009-2.
//
// ---------------------------------------------------------------------------------------------
// WHAT THIS ADAPTER DOES
//
//   1. `session.js` — `generateSessionKey()` (WebCrypto Ed25519, `extractable: false`), the
//      non-extractable custody (`createSessionKeyStore`: memory or an IndexedDB structured
//      clone), and the storage guard (`installKeyStorageGuard`) that refuses key material in
//      `localStorage`, `sessionStorage`, cookies, `location` and `history` before anything is
//      stored.
//   2. `certificate.js` — the session certificate in the shared **Biscuit** format with its own
//      purpose (`session-certificate`) and its own validator (D-T028-1), the server-side
//      `mintSessionCertificate` the T-035 endpoint deploys, and the client for the single
//      endpoint of `[P8]` (`POST <mcp peer>/api/session-certificate`).
//   3. `registry.js` — the publisher root key registry: `deriveKid`, overlapping `kid` rotation,
//      retirement and the recorded recovery step of CRY-09 (public keys only; the root private
//      key lives only in the platform secret store).
//   4. `installKeyLifecycle(engine, options)` — installs the session on the reachable engine
//      instance (idempotent per instance, INV-14; it wraps no runtime module byte and no
//      mediation surface): generates the ephemeral session key, attaches the storage guard,
//      certifies the session at the single endpoint and returns the key-binding proof.
//
// THE CERTIFICATE IS NEVER A PERMISSION (CRY-10, INV-26). This adapter imports no policy module
// and exposes no decision, permit or grant surface: verification returns
// `{authenticates: "session-key-only", permission: null, confersPermission: false}`. Every
// protected operation still requires its own `mediate()` decision and its own explicit grant.
//
// DENY BY DEFAULT. Every export is total and returns a frozen result: a refusal, never a throw
// (the argument checks of `installKeyLifecycle` / `deriveKid` and the documented
// `KeyLifecycleRefusal` of the storage guard aside). `core/` never imports this adapter
// (`constitution.md §2.II`).
//
// LIMITS (declared, not hidden):
//   - `core/attenuation` has no Node-only API (docs/evidence/T-013-attenuation.md), so
//     certificate minting and verification are web-loadable, but the consumer binds the process's
//     single wasm instance first: in Node by importing `core/attenuation/biscuit.js`, in a browser
//     or Worker with `instantiateBiscuit(glue, bytes)` from `core/attenuation/biscuit-core.js`.
//   - The certificate endpoint here is the scripted stand-in of T-028's harness; the deployed
//     Pages Function and the secret-store binding are T-035. The client accepts an injected
//     `fetchImpl`; wired to the browser `window.fetch`, the request is a network request like any
//     other and is mediated by `adapters/enforcement` (no exemption).
//   - The storage guard wraps the objects it is handed (`[L5]`/`[L19]`); a channel outside them
//     is not intercepted, though the custody rule still keeps the key a non-extractable CryptoKey.
//   - `docs/threat-model.md` and the README limits of a later task (T-043) are outside this task;
//     the `[L20]` statement lives in the response schema, `adapters/key-lifecycle/README.md` and
//     `docs/evidence/T-028-key-lifecycle.md`.
//   - The revocation list signing and verification of the `KeyLifecycle` contract row are
//     T-018's (`core/revocation/list.js`) and are re-exported here, not restated.
// ---------------------------------------------------------------------------------------------

import { CLOCK_SKEW_SECONDS, SIGNATURE_ENCODING } from "../../core/crypto/trust-model.js";
import { createSessionCertificateClient, verifySessionCertificate } from "./certificate.js";
import {
  KEY_LIFECYCLE_REASON_CODES,
  KeyLifecycleRefusal,
  INSTALLED,
  boundedPush,
  refuse,
} from "./reasons.js";
import {
  RECOVERY_REQUIRES_REDEPLOYMENT,
  RECOVERY_STEPS,
  createKeyRegistry,
  deriveKid,
} from "./registry.js";
import {
  SESSION_KEY_ALGORITHM,
  createSessionKeyStore,
  exportSessionPublicKey,
  generateSessionKey,
  installKeyStorageGuard,
  sessionKeyThumbprint,
} from "./session.js";

export {
  CERTIFICATE_FACT_NAMES,
  CERTIFICATE_MAX_TTL_SECONDS,
  CERTIFICATE_NOTICE,
  CERTIFICATE_PURPOSE,
  CERTIFICATE_REQUEST_FIELDS,
  CERTIFICATE_RESPONSE_FIELDS,
  SESSION_CERTIFICATE_ENDPOINT_PATH,
  createSessionCertificateClient,
  mintSessionCertificate,
  readCertificateFacts,
  verifySessionCertificate,
} from "./certificate.js";
export {
  KEY_LIFECYCLE_REASON_CODES,
  KeyLifecycleRefusal,
} from "./reasons.js";
export {
  RECOVERY_REQUIRES_REDEPLOYMENT,
  RECOVERY_STEPS,
  createKeyRegistry,
  deriveKid,
} from "./registry.js";
export {
  SESSION_KEY_ALGORITHM,
  createSessionKeyStore,
  exportSessionPublicKey,
  generateSessionKey,
  installKeyStorageGuard,
  sessionKeyThumbprint,
} from "./session.js";
export { signRevocationList, verifyRevocationList } from "../../core/revocation/list.js";
export { CLOCK_SKEW_SECONDS, SIGNATURE_ENCODING };

const REASONS = KEY_LIFECYCLE_REASON_CODES;

/**
 * Install the key lifecycle on one runtime engine instance (INV-14 idempotent, reachable instance
 * surface only): generate the ephemeral non-extractable session key, keep it in the custody store
 * (memory or an IndexedDB structured clone), install the storage guard, and certify the session
 * at the single endpoint of `[P8]`. The controller exposes key-binding surfaces only — never a
 * permission (CRY-10, INV-26).
 *
 * @param {object} engine the reachable `Engine` instance (never a module binding)
 * @param {object} [options] `{origin, action, endpoint, fetchImpl?, registry?, indexedDB?,
 *   storage?: {localStorage?, sessionStorage?, document?, location?, history?}, intentId?}`
 * @returns {Promise<object>} controller with `session`, `certificate`, `records`, `keyStore`,
 *   `storageGuard`, `registry`, `client`, `certify({now})`, `proof()`, `installed`, `uninstall()`
 */
export async function installKeyLifecycle(engine, options = {}) {
  if (!engine || typeof engine !== "object") {
    throw new TypeError("installKeyLifecycle: a runtime engine instance is required.");
  }
  const existing = engine[INSTALLED];
  if (existing && existing.installed) return existing;

  const settings = options !== null && typeof options === "object" ? options : {};
  const session = await generateSessionKey();
  const keyStore = createSessionKeyStore({ indexedDB: settings.indexedDB ?? null });
  if (settings.indexedDB === undefined || settings.indexedDB === null) keyStore.store(session);
  else await keyStore.persist(session);

  const storage = settings.storage !== null && typeof settings.storage === "object" ? settings.storage : {};
  const storageGuard = installKeyStorageGuard({
    localStorage: storage.localStorage,
    sessionStorage: storage.sessionStorage,
    document: storage.document,
    location: storage.location,
    history: storage.history,
    sessions: [session],
    intentId: typeof settings.intentId === "string" ? settings.intentId : "",
  });

  const client = createSessionCertificateClient({
    endpoint: settings.endpoint,
    fetchImpl: settings.fetchImpl,
    origin: settings.origin,
    action: settings.action,
  });
  const registry = settings.registry ?? null;
  const records = [];
  let certificate = null;
  let keyBinding = null;

  /**
   * Obtain and verify one session certificate for this session's public key. The result is a
   * key binding only (`authenticates: "session-key-only"`, `permission: null`); on a refusal
   * nothing is stored and the refusal is receipted.
   */
  async function certify(params = {}) {
    const obtained = await client.requestCertificate({ sessionPublicKey: session.publicKeyJwk });
    if (!obtained.ok) {
      boundedPush(records, obtained.receipt);
      return obtained;
    }
    if (registry === null || typeof registry.pinnedKeys !== "function") {
      const refused = refuse("certify", REASONS.MALFORMED_INPUT);
      boundedPush(records, refused.receipt);
      return refused;
    }
    const verified = await verifySessionCertificate(obtained.certificate, {
      pinnedKeys: registry.pinnedKeys(),
      sessionPublicKey: session.publicKeyJwk,
      origin: settings.origin,
      action: settings.action,
      now: params !== null && typeof params === "object" ? params.now : undefined,
    });
    if (!verified.ok) {
      boundedPush(records, verified.receipt);
      return verified;
    }
    certificate = obtained.certificate;
    keyBinding = verified.binding;
    // A key binding only: the certified session carries no permission (`CRY-10`, `INV-26`).
    return Object.freeze({
      ok: true,
      certificate,
      authenticates: verified.authenticates,
      permission: verified.permission,
      confersPermission: verified.confersPermission,
      purpose: verified.purpose,
      keyBinding,
    });
  }

  /** The key-binding proof of the certified session: authenticates the key, never a permission. */
  function proof() {
    if (certificate === null || keyBinding === null) return refuse("prove-session", REASONS.CERTIFICATE_MISSING);
    return Object.freeze({
      ok: true,
      kind: "session-binding",
      authenticates: "session-key-only",
      permission: null,
      confersPermission: false,
      certificate,
      binding: keyBinding,
    });
  }

  let installed = true;

  const controller = {
    session,
    keyStore,
    storageGuard,
    client,
    registry,
    records,
    certify,
    proof,
    get certificate() {
      return certificate;
    },
    get installed() {
      return installed;
    },
    uninstall() {
      if (!installed) return;
      installed = false;
      storageGuard.uninstall();
      keyStore.clear();
      certificate = null;
      keyBinding = null;
      if (engine[INSTALLED] === controller) delete engine[INSTALLED];
    },
  };

  engine[INSTALLED] = controller;
  return controller;
}
