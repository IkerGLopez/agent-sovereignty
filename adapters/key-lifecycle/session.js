// adapters/key-lifecycle/session.js — the ephemeral in-browser session key, its non-extractable
// custody and the storage guard (spec S9 / T-028; clause CRY-07, plan.md:415; 6.6.10).
//
// WHAT THIS MODULE DOES
//
//   1. `generateSessionKey()` — WebCrypto `generateKey({name: "Ed25519"}, false, ["sign",
//      "verify"])`: the private half is a non-extractable `CryptoKey` (`extractable === false`),
//      so it can sign but never be exported to bytes. Standard implementations only
//      (`[CONST §2.VII]`); no in-house cryptography. The public half exports as the frozen RFC
//      8037 OKP JWK `{kty: "OKP", crv: "Ed25519", x}` (public key material only) and its
//      thumbprint is `sha256(raw 32-byte public key)` in `base64url-unpadded`
//      (`SIGNATURE_ENCODING`).
//   2. `createSessionKeyStore()` — custody of the session key as a `CryptoKey`, in memory or in
//      an IndexedDB **structured clone** (`persist`/`load`). Bytes, strings, JWKs and plain
//      objects are never accepted as a session key; a refused store leaves the custody unchanged.
//   3. `installKeyStorageGuard()` — the storage guard: the one place where `localStorage`,
//      `sessionStorage`, `document.cookie`, `location` and `history` are wrapped so key material
//      is refused **before** anything is stored, with a receipt holding the channel, the key name
//      and the reason code only. A benign value passes through untouched.
//
// DENY BY DEFAULT. Every export is total and returns a frozen result (or throws the documented
// `KeyLifecycleRefusal` of the storage guard), never a passthrough on malformed input. `core/`
// never imports this adapter, and this adapter imports `core/` only (`constitution.md §2.II`).
//
// LIMITS (declared, not hidden):
//   - The storage guard wraps the objects it is given (`localStorage`, `sessionStorage`,
//     `document.cookie`, a `location`/`history` object with accessors or methods). A storage API
//     outside those objects (`indexedDB`, a captured native `setItem`, a cookie written by a
//     response header) is not intercepted: the custody rule above still keeps the key a
//     non-extractable `CryptoKey` there, and `[L5]`/`[L19]` bound this row.
//   - `crypto.subtle` is required (a secure context); the support floor is `[L9]`/`[L17]`.
//   - The session key is ephemeral by design: losing it (a reload, `clear()`) costs only that
//     session (CRY-09) and the next load generates a new key and a new certificate.
// ---------------------------------------------------------------------------------------------

import {
  KEY_LIFECYCLE_REASON_CODES,
  KeyLifecycleRefusal,
  boundedPush,
  refuse,
} from "./reasons.js";

const REASONS = KEY_LIFECYCLE_REASON_CODES;

/** The one session-key algorithm (Ed25519 through WebCrypto; `[P3]` probe, T-003). */
export const SESSION_KEY_ALGORITHM = Object.freeze("Ed25519");

/** One private-key shape recognition pattern, used by the storage guard only. */
const PEM_PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const BISCUIT_PRIVATE_KEY = /ed25519-private\/[0-9a-f]{8,}/;
const PRIVATE_JWK = /"kty"\s*:\s*"OKP"\s*,\s*"crv"\s*:\s*"Ed25519"\s*,\s*"d"\s*:/;

/** The single URL path of the session-certificate endpoint, for the URL guard (`[P8]`). */
const MAX_TEXT = 200;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(text) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function sha256Base64Url(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return bytesToBase64Url(new Uint8Array(digest));
}

/** A raw 32-byte Ed25519 public key in base64url-unpadded (the RFC 8037 OKP JWK `x`). */
function isPublicKeyX(value) {
  if (typeof value !== "string" || value.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  try {
    return base64UrlToBytes(value).byteLength === 32;
  } catch {
    return false;
  }
}

function isCryptoKeyLike(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof value.type === "string" &&
    (value.type === "private" || value.type === "public") &&
    typeof value.extractable === "boolean" &&
    typeof value.algorithm === "object"
  );
}

/**
 * Generate the ephemeral session key pair in-browser (CRY-07): WebCrypto `generateKey` with
 * `extractable: false`, so the private half can sign but never be exported to bytes.
 * @returns {Promise<object>} frozen `{kind: "session-key", algorithm, privateKey, publicKey,
 *   publicKeyJwk, thumbprint}`
 */
export async function generateSessionKey() {
  const pair = await crypto.subtle.generateKey({ name: SESSION_KEY_ALGORITHM }, false, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const publicKeyJwk = Object.freeze({ kty: "OKP", crv: "Ed25519", x: bytesToBase64Url(raw) });
  const thumbprint = await sha256Base64Url(raw);
  return Object.freeze({
    kind: "session-key",
    algorithm: SESSION_KEY_ALGORITHM,
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    publicKeyJwk,
    thumbprint,
  });
}

/**
 * The public key of a session as the frozen three-field RFC 8037 OKP JWK, or `null` for anything
 * that is not a public key (a private key is never exported here).
 * @param {unknown} source a session record, a public `CryptoKey`, or a public JWK
 * @returns {Promise<object | null>}
 */
export async function exportSessionPublicKey(source) {
  try {
    if (isPlainObject(source) && source.privateKey === undefined && source.kty === "OKP" && source.crv === "Ed25519") {
      if (Object.hasOwn(source, "d") || !isPublicKeyX(source.x)) return null;
      return Object.freeze({ kty: "OKP", crv: "Ed25519", x: source.x });
    }
    const publicKey = isPlainObject(source) && source.publicKey !== undefined ? source.publicKey : source;
    if (!isCryptoKeyLike(publicKey) || publicKey.type !== "public") return null;
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
    if (raw.byteLength !== 32) return null;
    return Object.freeze({ kty: "OKP", crv: "Ed25519", x: bytesToBase64Url(raw) });
  } catch {
    return null;
  }
}

/**
 * The thumbprint of a session public key: `sha256(raw 32-byte public key)` in
 * `base64url-unpadded`, or `null` for anything that is not a public key.
 * @param {unknown} source a session record, a public `CryptoKey`, a public JWK or its `x` string
 * @returns {Promise<string | null>}
 */
export async function sessionKeyThumbprint(source) {
  try {
    let x = null;
    if (typeof source === "string") x = isPublicKeyX(source) ? source : null;
    else {
      const jwk = await exportSessionPublicKey(source);
      x = jwk === null ? null : jwk.x;
    }
    if (x === null) return null;
    return await sha256Base64Url(base64UrlToBytes(x));
  } catch {
    return null;
  }
}

/** A session record is a frozen object holding two real `CryptoKey`s and no bytes. */
function isSessionKey(value) {
  return (
    isPlainObject(value) &&
    value.kind === "session-key" &&
    value.algorithm === SESSION_KEY_ALGORITHM &&
    isCryptoKeyLike(value.privateKey) &&
    value.privateKey.type === "private" &&
    value.privateKey.extractable === false &&
    isCryptoKeyLike(value.publicKey) &&
    value.publicKey.type === "public" &&
    isPlainObject(value.publicKeyJwk) &&
    isPublicKeyX(value.publicKeyJwk.x) &&
    typeof value.thumbprint === "string"
  );
}

function freezeSession(record) {
  return Object.freeze({
    kind: "session-key",
    algorithm: SESSION_KEY_ALGORITHM,
    privateKey: record.privateKey,
    publicKey: record.publicKey,
    publicKeyJwk: Object.freeze({ kty: "OKP", crv: "Ed25519", x: record.publicKeyJwk.x }),
    thumbprint: record.thumbprint,
  });
}

/**
 * Custody of the ephemeral session key (CRY-07): in memory by default, or in an IndexedDB
 * structured clone when an `indexedDB` factory is given. The stored record holds the two
 * `CryptoKey` objects; bytes, strings, JWKs and plain objects are refused and leave the custody
 * unchanged.
 * @param {{indexedDB?: object, storeName?: string}} [options]
 */
export function createSessionKeyStore(options = {}) {
  const settings = isPlainObject(options) ? options : {};
  const indexedDB = settings.indexedDB ?? null;
  const storeName = typeof settings.storeName === "string" ? settings.storeName : "session-key";
  const channel = indexedDB !== null ? "indexeddb" : "memory";
  const db = indexedDB !== null && typeof indexedDB.open === "function" ? indexedDB.open() : null;
  let current = null;

  return {
    channel,
    get storeName() {
      return storeName;
    },
    /**
     * Store a session record in memory. Refuses anything that is not a non-extractable session
     * key (bytes, strings, JWKs, plain objects) leaving the custody unchanged.
     */
    store(value) {
      if (!isSessionKey(value)) return refuse("store-key", REASONS.PRIVATE_KEY_MATERIAL_NOT_ACCEPTED);
      current = value;
      return Object.freeze({ ok: true, channel, thumbprint: value.thumbprint });
    },
    /**
     * Persist a session record as an IndexedDB structured clone. The record holds the
     * `CryptoKey` objects, so no private key bytes are ever serialised.
     */
    async persist(value) {
      if (!isSessionKey(value)) return refuse("store-key", REASONS.PRIVATE_KEY_MATERIAL_NOT_ACCEPTED);
      if (db === null) return refuse("store-key", REASONS.MALFORMED_INPUT);
      await db.put(storeName, {
        kind: "session-key-record",
        algorithm: SESSION_KEY_ALGORITHM,
        privateKey: value.privateKey,
        publicKey: value.publicKey,
        publicKeyJwk: { kty: "OKP", crv: "Ed25519", x: value.publicKeyJwk.x },
        thumbprint: value.thumbprint,
      });
      current = value;
      return Object.freeze({ ok: true, channel, thumbprint: value.thumbprint });
    },
    /** Load the session key from memory (synchronously) or from the IndexedDB structured clone. */
    load() {
      if (current !== null) return Object.freeze({ ok: true, session: current });
      if (db !== null) {
        return db.get(storeName).then(
          (record) => {
            if (record !== null && isPlainObject(record) && isSessionKey({ ...record, kind: "session-key" })) {
              const session = freezeSession(record);
              current = session;
              return Object.freeze({ ok: true, session });
            }
            return refuse("load-key", REASONS.SESSION_KEY_MISSING);
          },
          () => refuse("load-key", REASONS.SESSION_KEY_MISSING),
        );
      }
      return refuse("load-key", REASONS.SESSION_KEY_MISSING);
    },
    /** Session loss: the custody is cleared and the session is gone (CRY-09). */
    clear() {
      current = null;
      if (db !== null && typeof db.delete === "function") db.delete(storeName);
      return Object.freeze({ ok: true, cleared: true });
    },
  };
}

/**
 * The key-material storage guard (CRY-07): wraps `localStorage`, `sessionStorage`,
 * `document.cookie`, `location` and `history` so any write carrying key material — a `CryptoKey`,
 * a tracked session's public key or thumbprint, a PEM/private-key marker, a JWK with `d` — is
 * refused **before** anything is stored, with a receipt holding the channel, the key name and the
 * reason code only. A benign value passes through untouched.
 *
 * @param {object} [options] `{localStorage?, sessionStorage?, document?, location?, history?,
 *   sessions?, intentId?}`
 * @returns {object} controller `{records, installed, track(session), uninstall()}`
 */
export function installKeyStorageGuard(options = {}) {
  const settings = isPlainObject(options) ? options : {};
  const intentId = typeof settings.intentId === "string" ? settings.intentId : "";
  const tracked = new Set();
  const records = [];
  const restores = [];
  let installed = true;

  function track(session) {
    if (!isPlainObject(session)) return false;
    const jwk = session.publicKeyJwk;
    if (isPlainObject(jwk) && isPublicKeyX(jwk.x)) tracked.add(jwk.x);
    if (typeof session.thumbprint === "string" && session.thumbprint.length > 0) tracked.add(session.thumbprint);
    return true;
  }
  if (Array.isArray(settings.sessions)) for (const session of settings.sessions) track(session);

  /** Does this value carry key material this guard must refuse? */
  function containsKeyMaterial(value, depth = 0) {
    if (value === null || value === undefined) return false;
    if (typeof value === "object") {
      if (isCryptoKeyLike(value)) return true;
      if (depth >= 3) return false;
      if (Array.isArray(value)) return value.some((entry) => containsKeyMaterial(entry, depth + 1));
      for (const key of Object.keys(value)) {
        if (containsKeyMaterial(value[key], depth + 1)) return true;
      }
      return false;
    }
    if (typeof value !== "string" || value.length === 0) return false;
    if (PEM_PRIVATE_KEY.test(value) || BISCUIT_PRIVATE_KEY.test(value) || PRIVATE_JWK.test(value)) return true;
    for (const marker of tracked) if (value.includes(marker)) return true;
    return false;
  }

  function refuseWrite(channel, key, value) {
    if (!containsKeyMaterial(value)) return;
    const receipt = Object.freeze({
      kind: "key-storage-refused",
      reasonCode: REASONS.KEY_STORAGE_FORBIDDEN,
      channel,
      key: typeof key === "string" ? key.slice(0, MAX_TEXT) : "",
      intentId,
    });
    boundedPush(records, receipt);
    throw new KeyLifecycleRefusal(receipt, channel);
  }

  function wrapStorage(store, channel) {
    if (!store || typeof store.setItem !== "function") return;
    const original = store.setItem;
    store.setItem = function setItem(key, value) {
      refuseWrite(channel, String(key), value);
      return original.call(this, key, value);
    };
    restores.push(() => {
      store.setItem = original;
    });
  }

  function wrapCookieAccessor(doc) {
    if (!doc || typeof doc !== "object") return;
    const descriptor = Object.getOwnPropertyDescriptor(doc, "cookie");
    if (!descriptor || typeof descriptor.get !== "function" || typeof descriptor.set !== "function") return;
    Object.defineProperty(doc, "cookie", {
      configurable: true,
      enumerable: descriptor.enumerable,
      get() {
        return descriptor.get.call(this);
      },
      set(value) {
        const text = String(value);
        refuseWrite("cookies", text.split("=")[0].trim(), text);
        descriptor.set.call(this, value);
      },
    });
    restores.push(() => {
      Object.defineProperty(doc, "cookie", descriptor);
    });
  }

  function wrapLocation(location) {
    if (!location || typeof location !== "object") return;
    const descriptor = Object.getOwnPropertyDescriptor(location, "href");
    if (descriptor && typeof descriptor.get === "function" && typeof descriptor.set === "function") {
      Object.defineProperty(location, "href", {
        configurable: true,
        enumerable: descriptor.enumerable,
        get() {
          return descriptor.get.call(this);
        },
        set(value) {
          refuseWrite("location", "href", String(value));
          descriptor.set.call(this, value);
        },
      });
      restores.push(() => {
        Object.defineProperty(location, "href", descriptor);
      });
    }
    for (const method of ["assign", "replace"]) {
      if (typeof location[method] !== "function") continue;
      const original = location[method];
      location[method] = function navigate(url) {
        refuseWrite("location", method, String(url));
        return original.call(this, url);
      };
      restores.push(() => {
        location[method] = original;
      });
    }
  }

  function wrapHistory(history) {
    if (!history || typeof history !== "object") return;
    for (const method of ["pushState", "replaceState"]) {
      if (typeof history[method] !== "function") continue;
      const original = history[method];
      history[method] = function stateChange(state, title, url) {
        refuseWrite("history", method, String(url ?? ""));
        refuseWrite("history", method, state);
        return original.call(this, state, title, url);
      };
      restores.push(() => {
        history[method] = original;
      });
    }
  }

  wrapStorage(settings.localStorage, "localStorage");
  wrapStorage(settings.sessionStorage, "sessionStorage");
  wrapCookieAccessor(settings.document);
  wrapLocation(settings.location);
  wrapHistory(settings.history);

  return {
    records,
    track,
    containsKeyMaterial,
    get installed() {
      return installed;
    },
    uninstall() {
      if (!installed) return;
      installed = false;
      while (restores.length > 0) restores.pop()();
    },
  };
}
