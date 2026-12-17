// adapters/key-lifecycle/registry.js — publisher root key registry: `kid` naming, overlapping
// rotation, retirement and the recorded recovery step (spec S9 / T-028; clause CRY-09,
// plan.md:418; 6.6.10; contracts docs/contracts.md §5.1 and INV-21…INV-23).
//
// WHAT THIS MODULE DOES
//
//   1. `deriveKid(publicKey, {year, month})` — the frozen `kid` naming scheme
//      `agent-sovereignty-<yyyy>-<mm>-<first 8 lowercase hex of the SHA-256 of the raw 32-byte
//      Ed25519 public key>` (CRY-01). Derived from key material only, never from a subject or a
//      label. `pin` refuses a `kid` whose hash does not derive from the pinned public key.
//   2. `createKeyRegistry({issuer})` — pins **public** keys only (no private key ever reaches
//      the registry: the publisher root private key lives in the platform secret store). Each
//      entry carries `not_before`/`not_after`, checked with `CLOCK_SKEW_SECONDS` (CRY-01/CRY-05).
//      `pinnedKeys()` returns the entries `verifySessionCertificate` consumes.
//   3. Overlapping rotation (CRY-09): `rotate` pins the new `kid` with its own window while the
//      previous `kid` stays valid until its `not_after`, so two overlapping `kid`s verify during
//      the overlap; `retire` ends a `kid` at an instant, after which it verifies nothing.
//   4. Recovery from the loss of the publisher root key (CRY-09): `recovery()` returns the
//      written-down step `RECOVERY_STEPS` and `requiresRedeployment: true`; `recover` retires
//      every previous `kid` and pins the new root's public key — the new root itself is
//      generated offline and redeployed into the platform secret store, which this module cannot
//      do and does not pretend to.
//
// DENY BY DEFAULT. Every export is total and returns a frozen result: a refusal, never a throw
// (the two documented argument errors of `deriveKid` aside). Losing the ephemeral session key
// costs only that session: nothing here is touched by a session clear.
// ---------------------------------------------------------------------------------------------

import { CLOCK_SKEW_SECONDS, KID_PATTERN } from "../../core/crypto/trust-model.js";
import { KEY_LIFECYCLE_REASON_CODES, refuse } from "./reasons.js";

const REASONS = KEY_LIFECYCLE_REASON_CODES;

/**
 * The recorded recovery step for the loss or retirement of the publisher root key (CRY-09):
 * generate a new root offline, redeploy it into the platform secret store, publish the new
 * public key and re-issue. A redeployment is required; nothing in the browser can rotate the root.
 * @type {readonly string[]}
 */
export const RECOVERY_STEPS = Object.freeze([
  "generate-new-root-offline",
  "redeploy-into-platform-secret-store",
  "publish-new-public-key",
  "re-issue",
]);

/** The recovery of the publisher root key requires a redeployment (CRY-09). */
export const RECOVERY_REQUIRES_REDEPLOYMENT = Object.freeze(true);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** An explicit instant as epoch milliseconds: number or ISO 8601 string. Never the clock. */
function instantMs(value) {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Keep the instant as given when it parses (ISO string or epoch ms), otherwise `null`. */
function normalizeInstant(value) {
  if (value === undefined || value === null) return null;
  if (instantMs(value) === null) return null;
  return value;
}

/** A public key as `ed25519/<64 lowercase hex>`, or `null` for anything else. */
function normalizePublicKey(publicKey) {
  let text = null;
  if (typeof publicKey === "string") text = publicKey;
  else if (publicKey !== null && typeof publicKey === "object" && typeof publicKey.toString === "function") {
    const printed = String(publicKey);
    if (printed.startsWith("ed25519/")) text = printed;
  }
  if (text === null) return null;
  const hex = text.startsWith("ed25519/") ? text.slice("ed25519/".length) : text;
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  return "ed25519/" + hex.toLowerCase();
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function keyHash(publicKey) {
  const hex = publicKey.slice("ed25519/".length);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", hexToBytes(hex)));
  return [...digest.slice(0, 4)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The frozen `kid` naming scheme (CRY-01): `agent-sovereignty-<yyyy>-<mm>-<first 8 lowercase hex
 * of the SHA-256 of the raw 32-byte public key>`. Derived from key material only.
 * @param {unknown} publicKey `ed25519/<hex>` or bare hex
 * @param {{year: number, month: number}} options
 * @returns {Promise<string>}
 */
export async function deriveKid(publicKey, options = {}) {
  const normalized = normalizePublicKey(publicKey);
  if (normalized === null) throw new TypeError("deriveKid: an Ed25519 public key is required.");
  const settings = isPlainObject(options) ? options : {};
  const { year, month } = settings;
  if (!Number.isInteger(year) || year < 2000 || year > 9999) {
    throw new TypeError("deriveKid: year must be a four-digit year.");
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new TypeError("deriveKid: month must be 1..12.");
  }
  const hash = await keyHash(normalized);
  return "agent-sovereignty-" + String(year) + "-" + String(month).padStart(2, "0") + "-" + hash;
}

/** Does the `kid` hash derive from the public key? (`KID_PATTERN` shape checked by the caller.) */
async function kidMatchesKey(kid, publicKey) {
  const match = /^([a-z-]+)-(\d{4})-(\d{2})-([0-9a-f]{8})$/.exec(kid);
  if (match === null || !KID_PATTERN.test(kid)) return false;
  return match[4] === (await keyHash(publicKey));
}

/**
 * The publisher root key registry: pinned public keys by `kid`, their validity windows,
 * overlapping rotation, retirement and recovery. Private keys never enter it.
 * @param {{issuer?: string}} [options]
 */
export function createKeyRegistry(options = {}) {
  const settings = isPlainObject(options) ? options : {};
  const issuer = typeof settings.issuer === "string" ? settings.issuer : "";
  const entries = new Map();
  const skewMs = CLOCK_SKEW_SECONDS * 1000;

  function freezeEntry(entry) {
    return Object.freeze({
      kid: entry.kid,
      publicKey: entry.publicKey,
      notBefore: entry.notBefore,
      notAfter: entry.notAfter,
      retired: entry.retired,
      retiredAt: entry.retiredAt,
    });
  }

  async function pinEntry(params, action) {
    if (!isPlainObject(params)) return refuse(action, REASONS.MALFORMED_INPUT);
    const { kid, publicKey, notBefore, notAfter } = params;
    const normalized = normalizePublicKey(publicKey);
    if (normalized === null) return refuse(action, REASONS.MALFORMED_INPUT);
    if (typeof kid !== "string" || !KID_PATTERN.test(kid)) return refuse(action, REASONS.KID_INVALID);
    if (!(await kidMatchesKey(kid, normalized))) return refuse(action, REASONS.KID_INVALID);
    const existing = entries.get(kid);
    if (existing !== undefined) {
      if (existing.retired) return refuse(action, REASONS.KID_RETIRED);
      if (existing.publicKey !== normalized) return refuse(action, REASONS.KID_INVALID);
    }
    const nb = normalizeInstant(notBefore);
    const na = normalizeInstant(notAfter);
    if ((notBefore !== undefined && notBefore !== null && nb === null) || (notAfter !== undefined && notAfter !== null && na === null)) {
      return refuse(action, REASONS.MALFORMED_INPUT);
    }
    entries.set(
      kid,
      freezeEntry({ kid, publicKey: normalized, notBefore: nb, notAfter: na, retired: false, retiredAt: null }),
    );
    return Object.freeze({ ok: true, kid });
  }

  /** The pinned public keys valid at `now`, sorted: the overlapping set during a rotation. */
  function validKids(now) {
    const nowMs = instantMs(now);
    if (nowMs === null) return Object.freeze([]);
    const kids = [];
    for (const entry of entries.values()) {
      if (entry.retired) continue;
      const nb = instantMs(entry.notBefore);
      const na = instantMs(entry.notAfter);
      if (nb !== null && nowMs < nb - skewMs) continue;
      if (na !== null && nowMs > na + skewMs) continue;
      kids.push(entry.kid);
    }
    return Object.freeze(kids.sort());
  }

  return {
    issuer,
    /** Pin one publisher root public key under its derived `kid` (async: the hash is derived). */
    async pin(params) {
      return await pinEntry(params, "pin-key");
    },
    /** Rotate: pin the new `kid` while the previous ones stay valid until their `not_after`. */
    async rotate(params) {
      if (!isPlainObject(params)) return refuse("rotate", REASONS.MALFORMED_INPUT);
      const now = normalizeInstant(params.now);
      if (now === null) return refuse("rotate", REASONS.MALFORMED_INPUT);
      const pinned = await pinEntry(params, "rotate");
      if (!pinned.ok) return refuse("rotate", pinned.reasonCode);
      return Object.freeze({ ok: true, kid: params.kid, overlapAt: now, active: validKids(now) });
    },
    /**
     * Retire one `kid` at an instant: nothing under it verifies afterwards, before or after it.
     * Refused for an unknown `kid`; the pinned set is unchanged on refusal.
     */
    retire(kid, retireOptions = {}) {
      if (typeof kid !== "string" || !KID_PATTERN.test(kid)) return refuse("retire", REASONS.KID_INVALID);
      const existing = entries.get(kid);
      if (existing === undefined) return refuse("retire", REASONS.UNKNOWN_KID);
      if (existing.retired) return refuse("retire", REASONS.KID_RETIRED);
      const at = normalizeInstant(isPlainObject(retireOptions) ? retireOptions.now : undefined);
      if (at === null) return refuse("retire", REASONS.MALFORMED_INPUT);
      entries.set(kid, freezeEntry({ ...existing, retired: true, retiredAt: at }));
      return Object.freeze({ ok: true, kid, retiredAt: at });
    },
    /** The written-down recovery step and its redeployment requirement (CRY-09). */
    recovery() {
      return Object.freeze({ steps: RECOVERY_STEPS, requiresRedeployment: RECOVERY_REQUIRES_REDEPLOYMENT });
    },
    /**
     * Exercise the recovery once: retire every previous `kid` and pin the new root's public key.
     * The new root is generated offline and redeployed into the platform secret store; the
     * result states `requiresRedeployment: true`. A refused recovery changes nothing.
     */
    async recover(params) {
      if (!isPlainObject(params)) return refuse("recover", REASONS.MALFORMED_INPUT);
      const { kid, publicKey, notBefore, notAfter } = params;
      const normalized = normalizePublicKey(publicKey);
      if (normalized === null) return refuse("recover", REASONS.MALFORMED_INPUT);
      if (typeof kid !== "string" || !KID_PATTERN.test(kid)) return refuse("recover", REASONS.KID_INVALID);
      if (!(await kidMatchesKey(kid, normalized))) return refuse("recover", REASONS.KID_INVALID);
      const at = normalizeInstant(params.now);
      const nb = normalizeInstant(notBefore);
      const na = normalizeInstant(notAfter);
      if (at === null) return refuse("recover", REASONS.MALFORMED_INPUT);
      if ((notBefore !== undefined && notBefore !== null && nb === null) || (notAfter !== undefined && notAfter !== null && na === null)) {
        return refuse("recover", REASONS.MALFORMED_INPUT);
      }
      if (entries.has(kid) && !entries.get(kid).retired) return refuse("recover", REASONS.KID_INVALID);
      const retired = [];
      for (const entry of entries.values()) {
        if (entry.retired) continue;
        entries.set(entry.kid, freezeEntry({ ...entry, retired: true, retiredAt: at }));
        retired.push(entry.kid);
      }
      entries.set(kid, freezeEntry({ kid, publicKey: normalized, notBefore: nb, notAfter: na, retired: false, retiredAt: null }));
      return Object.freeze({
        ok: true,
        requiresRedeployment: RECOVERY_REQUIRES_REDEPLOYMENT,
        steps: RECOVERY_STEPS,
        retired: Object.freeze(retired.sort()),
        active: validKids(at),
      });
    },
    /** The frozen pinned entries `verifySessionCertificate` consumes (public keys only). */
    pinnedKeys() {
      return Object.freeze([...entries.values()].map((entry) => entry));
    },
    validKids,
  };
}
