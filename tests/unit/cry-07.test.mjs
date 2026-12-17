// UT-CRY-07 — session key generation and storage (spec S9 / T-028).
// Clause: CRY-07 (plan.md:415), catalogue UT-CRY-07 (plan.md:1862), 6.6.10 (plan.md:1357).
// Contracts: docs/contracts.md row `KeyLifecycle` (INV-21: a non-extractable session key, never
// serialised; INV-22: never in repository, build or published artifacts; INV-26: a certificate
// confers no permission). `[CONST §2.VII]`: standard implementations only, no in-house crypto.
//
// The test asserts every observable effect of the rule: `generateKey` yields `extractable ===
// false` and the private half refuses every export; the key is kept as a non-extractable
// CryptoKey in memory or an IndexedDB structured clone, never as bytes; the storage guard
// refuses key material in localStorage/sessionStorage/cookies/URLs leaving the stored data
// unchanged; and a scan of every shipped artefact finds no private key material.
//
// Runner: node --test tests/unit/cry-07.test.mjs (Node 22 built-in, WebCrypto global).
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  KEY_LIFECYCLE_REASON_CODES,
  KeyLifecycleRefusal,
  SESSION_KEY_ALGORITHM,
  createSessionKeyStore,
  exportSessionPublicKey,
  generateSessionKey,
  installKeyStorageGuard,
  sessionKeyThumbprint,
} from "../../adapters/key-lifecycle/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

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

/** A browser Storage shim with visible contents. */
function createStorage() {
  const data = new Map();
  return {
    data,
    getItem(key) {
      return data.has(String(key)) ? data.get(String(key)) : null;
    },
    setItem(key, value) {
      data.set(String(key), String(value));
    },
  };
}

/** A document shim with the browser `document.cookie` accessor over a backing string. */
function createDocument() {
  let cookieText = "";
  const doc = { backing: () => cookieText };
  Object.defineProperty(doc, "cookie", {
    configurable: true,
    enumerable: true,
    get() {
      return cookieText;
    },
    set(value) {
      cookieText = String(value);
    },
  });
  return doc;
}

/** A location shim whose `href` is an accessor, as the browser Location object behaves. */
function createLocation(initial) {
  let href = initial;
  const loc = { backing: () => href };
  Object.defineProperty(loc, "href", {
    configurable: true,
    enumerable: true,
    get() {
      return href;
    },
    set(value) {
      href = String(value);
    },
  });
  return loc;
}

function createHistory() {
  const calls = [];
  return {
    calls,
    pushState(state, title, url) {
      calls.push(url);
    },
    replaceState(state, title, url) {
      calls.push(url);
    },
  };
}

/** A minimal IndexedDB shim: one store that holds structured clones, as a browser IDB does. */
function createIndexedDb() {
  const records = new Map();
  const db = {
    records,
    open() {
      return {
        async put(storeName, value) {
          records.set(storeName, structuredClone(value));
        },
        async get(storeName) {
          return records.has(storeName) ? structuredClone(records.get(storeName)) : null;
        },
        async delete(storeName) {
          records.delete(storeName);
        },
      };
    },
  };
  return db;
}

// --- generation: extractable === false and no export of the private half ------------------------

test("UT-CRY-07 the ephemeral session key is generated with extractable: false and cannot be exported", async () => {
  const session = await generateSessionKey();

  assert.equal(session.kind, "session-key");
  assert.equal(session.algorithm, SESSION_KEY_ALGORITHM);
  assert.equal(SESSION_KEY_ALGORITHM, "Ed25519");
  assert.equal(session.privateKey.type, "private");
  assert.equal(session.privateKey.extractable, false, "the private half must not be extractable");
  assert.equal(session.publicKey.type, "public");

  // No export of the private half, in any format: the key can sign but never leave the process.
  for (const format of ["pkcs8", "jwk", "raw"]) {
    await assert.rejects(
      () => crypto.subtle.exportKey(format, session.privateKey),
      (error) => error.name === "InvalidAccessException",
      "exporting the private key as " + format + " must be refused",
    );
  }
  const signature = await crypto.subtle.sign("Ed25519", session.privateKey, new TextEncoder().encode("session"));
  assert.equal(signature.byteLength, 64, "the non-extractable key is still usable for signing");
  assert.equal(await crypto.subtle.verify("Ed25519", session.publicKey, signature, new TextEncoder().encode("session")), true);

  // The public key exports as the frozen RFC 8037 OKP JWK: three fields, 32 raw bytes, no d.
  const jwk = await exportSessionPublicKey(session);
  assert.deepEqual(Object.keys(jwk).sort(), ["crv", "kty", "x"]);
  assert.equal(jwk.kty, "OKP");
  assert.equal(jwk.crv, "Ed25519");
  assert.equal(jwk.x.length, 43);
  assert.equal(base64UrlToBytes(jwk.x).byteLength, 32);
  assert.equal(Object.hasOwn(jwk, "d"), false);

  // The recorded thumbprint is sha256 over the raw 32-byte public key, base64url-unpadded.
  const digest = await crypto.subtle.digest("SHA-256", base64UrlToBytes(jwk.x));
  assert.equal(session.thumbprint, bytesToBase64Url(new Uint8Array(digest)));
  assert.equal(await sessionKeyThumbprint(jwk), session.thumbprint);

  // The frozen session record exposes no byte-export surface at all (INV-21).
  assert.equal(Object.isFrozen(session), true);
  assert.deepEqual(Object.keys(session).sort(), [
    "algorithm",
    "kind",
    "privateKey",
    "publicKey",
    "publicKeyJwk",
    "thumbprint",
  ]);
});

// --- custody: non-extractable CryptoKey in memory or an IndexedDB structured clone --------------

test("UT-CRY-07 the key is kept as a non-extractable CryptoKey in memory or an IndexedDB structured clone, never as bytes", async () => {
  const session = await generateSessionKey();

  // Memory channel: the CryptoKey object itself, usable and still non-extractable.
  const memory = createSessionKeyStore();
  assert.equal(memory.channel, "memory");
  assert.equal(memory.store(session).ok, true);
  const loaded = memory.load();
  assert.equal(loaded.ok, true);
  assert.equal(typeof loaded.session.privateKey, "object");
  assert.equal(loaded.session.privateKey.extractable, false);
  assert.equal(loaded.session.thumbprint, session.thumbprint);
  assert.equal(await crypto.subtle.verify(
    "Ed25519",
    loaded.session.publicKey,
    await crypto.subtle.sign("Ed25519", loaded.session.privateKey, new TextEncoder().encode("kept")),
    new TextEncoder().encode("kept"),
  ), true);

  // Bytes, strings, JWKs and plain objects are never accepted as a session key.
  for (const bad of [session.publicKeyJwk.x, session.publicKeyJwk, JSON.stringify(session.publicKeyJwk), new Uint8Array(32)]) {
    const refused = memory.store(bad);
    assert.equal(refused.ok, false);
    assert.equal(refused.reasonCode, KEY_LIFECYCLE_REASON_CODES.PRIVATE_KEY_MATERIAL_NOT_ACCEPTED);
    assert.equal(memory.load().session.thumbprint, session.thumbprint, "a refused store leaves the custody unchanged");
  }

  // IndexedDB channel: structured clone of the CryptoKey, never bytes.
  const indexedDB = createIndexedDb();
  const idbStore = createSessionKeyStore({ indexedDB });
  assert.equal(idbStore.channel, "indexeddb");
  const persisted = await idbStore.persist(session);
  assert.equal(persisted.ok, true);
  const raw = indexedDB.records.get("session-key");
  assert.equal(typeof raw.privateKey, "object", "an IndexedDB record holds the CryptoKey, not bytes");
  assert.equal(raw.privateKey.type, "private");
  assert.equal(raw.privateKey.extractable, false);
  assert.equal(Object.hasOwn(raw.privateKey, "d"), false);
  const serialised = JSON.stringify(raw);
  assert.equal(serialised.includes(session.publicKeyJwk.x), true, "only the public JWK is serialisable");
  assert.equal(serialised.includes("ed25519-private"), false, "no private key bytes exist to serialise");
  assert.equal(/"d"\s*:/.test(serialised), false);
  const reloaded = await idbStore.load();
  assert.equal(reloaded.ok, true);
  assert.equal(reloaded.session.privateKey.extractable, false);
  assert.equal(
    await crypto.subtle.verify(
      "Ed25519",
      reloaded.session.publicKey,
      await crypto.subtle.sign("Ed25519", reloaded.session.privateKey, new TextEncoder().encode("idb")),
      new TextEncoder().encode("idb"),
    ),
    true,
    "the structured-cloned key still signs after reload",
  );
});

// --- the storage guard: no key bytes in localStorage, cookies or URLs ---------------------------

test("UT-CRY-07 the storage guard refuses key material in storage, cookies and URLs, leaving stored data unchanged", async () => {
  const session = await generateSessionKey();
  const localStorage = createStorage();
  const sessionStorage = createStorage();
  const document = createDocument();
  const location = createLocation("https://site.example/index.html");
  const history = createHistory();
  const guard = installKeyStorageGuard({
    localStorage,
    sessionStorage,
    document,
    location,
    history,
    sessions: [session],
    intentId: "intent-ut-cry-07",
  });

  const x = session.publicKeyJwk.x;
  const expectRefusal = (fn, channel, key) =>
    assert.throws(fn, (error) => {
      assert.ok(error instanceof KeyLifecycleRefusal);
      assert.equal(error.name, "KeyLifecycleRefusal");
      assert.equal(error.code, "KEY_LIFECYCLE_REFUSED");
      assert.equal(error.reasonCode, KEY_LIFECYCLE_REASON_CODES.KEY_STORAGE_FORBIDDEN);
      assert.equal(error.reasonCode, "key-storage-forbidden");
      assert.equal(error.message, "key lifecycle refused: key-storage-forbidden (" + channel + ")");
      assert.deepEqual(error.receipt, {
        kind: "key-storage-refused",
        reasonCode: "key-storage-forbidden",
        channel,
        key,
        intentId: "intent-ut-cry-07",
      });
      return true;
    });

  expectRefusal(() => localStorage.setItem("session_key", session.privateKey), "localStorage", "session_key");
  expectRefusal(() => localStorage.setItem("session_pub", x), "localStorage", "session_pub");
  expectRefusal(() => sessionStorage.setItem("session_thumb", session.thumbprint), "sessionStorage", "session_thumb");
  expectRefusal(() => sessionStorage.setItem("pem", "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----"), "sessionStorage", "pem");
  expectRefusal(() => {
    document.cookie = "session_key=" + x + "; Path=/";
  }, "cookies", "session_key");
  expectRefusal(() => {
    location.href = "https://site.example/index.html?session=" + session.thumbprint;
  }, "location", "href");
  expectRefusal(() => history.pushState({}, "", "/?session=" + x), "history", "pushState");

  // A rejected input left stored data unchanged: nothing persisted anywhere.
  assert.equal(localStorage.data.size, 0);
  assert.equal(sessionStorage.data.size, 0);
  assert.equal(document.backing(), "");
  assert.equal(location.backing(), "https://site.example/index.html");
  assert.deepEqual(history.calls, []);

  // A benign value is still persisted normally (the guard guards, it does not block storage).
  localStorage.setItem("theme", "dark");
  sessionStorage.setItem("locale", "en");
  document.cookie = "theme=dark; Path=/";
  location.href = "https://site.example/index.html?page=2";
  history.pushState({}, "", "/index.html?page=2");
  assert.equal(localStorage.getItem("theme"), "dark");
  assert.equal(sessionStorage.getItem("locale"), "en");
  assert.equal(document.backing(), "theme=dark; Path=/");
  assert.equal(location.backing(), "https://site.example/index.html?page=2");
  assert.deepEqual(history.calls, ["/index.html?page=2"]);

  // No key bytes in any storage, cookie or URL, and no refusal receipt ever echoes a key byte.
  const stored = JSON.stringify([
    [...localStorage.data],
    [...sessionStorage.data],
    document.backing(),
    location.backing(),
    history.calls,
  ]);
  assert.equal(stored.includes(x), false);
  assert.equal(stored.includes(session.thumbprint), false);
  assert.equal(guard.records.length, 7);
  const receipts = JSON.stringify(guard.records);
  assert.equal(receipts.includes(x), false, "receipts hold the channel and key name only");
  assert.equal(receipts.includes(session.thumbprint), false);
  assert.equal(receipts.includes("BEGIN PRIVATE KEY"), false);

  guard.uninstall();
  assert.equal(guard.installed, false);
});

// --- no private key material in any shipped artefact -------------------------------------------

test("UT-CRY-07 a scan of every shipped artefact finds no private key material", async () => {
  const roots = ["adapters", "core", "functions", "scenario", "scripts"];
  const files = [];
  async function walk(relative) {
    const entries = await readdir(path.join(ROOT, relative), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === "node_modules") continue;
      const next = path.join(relative, entry.name);
      if (entry.isDirectory()) await walk(next);
      else files.push(next.split(path.sep).join("/"));
    }
  }
  for (const root of roots) await walk(root);

  const patterns = [
    ["pem-private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ["biscuit-private-key", /ed25519-private\/[0-9a-f]{16}/],
    ["private-jwk", /"kty"\s*:\s*"OKP"\s*,\s*"crv"\s*:\s*"Ed25519"\s*,\s*"d"\s*:/],
  ];
  const findings = [];
  for (const file of files) {
    const text = await readFile(path.join(ROOT, file), "utf8");
    for (const [pattern, regexp] of patterns) {
      if (regexp.test(text)) findings.push({ file, pattern });
    }
  }
  assert.ok(files.length > 50, "the scan walked every shipped artefact (found " + files.length + " files)");
  assert.deepEqual(findings, [], "no private key material in any shipped artefact (CRY-07)");
  for (const root of roots) {
    assert.ok(files.some((file) => file.startsWith(root + "/")), "the scan covered " + root);
  }
});
