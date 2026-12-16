// Unit tests for the signed revocation list and its authenticated update (spec S9 / T-018).
// Catalogue: UT-REV-07 (REV-07, plan.md:1847) a list verifies only under the pinned issuer key,
// resolved by `kid`; entries are digests of random capability identifiers; a third-party origin
// or an error body is never accepted. UT-REV-08 (REV-08, plan.md:1848) older `serial`, past `ttl`
// beyond the declared bound, missing `ttl`, signature invalid and unreachable each deny with a
// distinct reason code; a replayed older list is refused even when its signature verifies.
// Contracts: docs/contracts.md row `KeyLifecycle` (INV-23) and §5; docs/decisions.md D-T014-1.
// Runner: node --test tests/unit/revocation-list.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { canonicalize } from "../../core/receipts/index.js";
import {
  REVOCATION_LIST_FIELDS,
  WELL_KNOWN_REVOCATION_LIST_PATH,
} from "../../core/crypto/trust-model.js";
import {
  LIST_REASON_CODES as L,
  MAX_STALENESS_SECONDS,
  REVOCATION_REASON_CODES,
  fetchRevocationList,
  revocationEntryDigest,
  signRevocationList,
  verifyRevocationList,
} from "../../core/revocation/index.js";

const ISSUER = "https://issuer.example";
const EVIL = "https://evil.example";
const NOW_MS = Date.parse("2026-12-16T12:00:00.000Z");
const NOW = new Date(NOW_MS).toISOString();
const KID_A = "agent-sovereignty-2026-12-0123abcd";
const KID_B = "agent-sovereignty-2026-12-89abcdef";
const enc = new TextEncoder();
const iso = (ms) => new Date(ms).toISOString();

let keysPromise;
function keys() {
  keysPromise ??= (async () => {
    const a = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const b = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
    const jwk = await crypto.subtle.exportKey("jwk", a.publicKey);
    return { a, b, jwk };
  })();
  return keysPromise;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

/** Signs an arbitrary payload without `signature`, to build hostile (e.g. ttl-less) documents. */
async function signRaw(document, privateKey) {
  const payload = { ...document };
  delete payload.signature;
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" },
    privateKey,
    enc.encode(canonicalize(payload)),
  );
  return { ...payload, signature: bytesToBase64Url(new Uint8Array(signature)) };
}

async function signList(overrides = {}) {
  const { a } = await keys();
  return signRevocationList({
    issuer: ISSUER,
    kid: KID_A,
    serial: 2,
    issuedAt: iso(NOW_MS - 60_000),
    nextUpdate: iso(NOW_MS + 3_600_000),
    ttl: "PT1H",
    entries: [],
    issuerKey: a.privateKey,
    ...overrides,
  });
}

function jsonResponse(body, status = 200, options = {}) {
  const headers = new Headers();
  if (status >= 200 && status < 300) headers.set("Content-Type", "application/json");
  if (options.etag) headers.set("ETag", options.etag);
  const text = JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    url: options.url ?? ISSUER + WELL_KNOWN_REVOCATION_LIST_PATH,
    headers,
    async json() {
      return JSON.parse(text);
    },
    async text() {
      return text;
    },
  };
}

test("UT-REV-07 a list verifies only under the pinned issuer key resolved by kid; entries are digests of random capability identifiers", async () => {
  const k = await keys();

  // Frozen, all-distinct reason-code map with the required revocation-list codes.
  assert.equal(Object.isFrozen(L), true);
  const codes = Object.values(L);
  assert.equal(new Set(codes).size, codes.length);
  for (const required of [
    "list-rollback",
    "list-stale",
    "list-ttl-missing",
    "list-signature-invalid",
    "list-malformed",
    "list-issuer-mismatch",
    "list-unreachable",
    "unknown-kid",
  ]) {
    assert.ok(codes.includes(required), "missing list reason code: " + required);
  }
  // The `list-*` names shared with the T-014 predicate are the same frozen strings.
  for (const shared of ["LIST_STALE", "LIST_TTL_MISSING", "LIST_MALFORMED", "LIST_ISSUER_MISMATCH", "LIST_UNREACHABLE"]) {
    assert.equal(L[shared], REVOCATION_REASON_CODES[shared]);
  }

  // Entries are SHA-256 digests of random capability identifiers.
  const randomIds = [];
  for (let i = 0; i < 4; i++) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    randomIds.push("cap-" + bytesToBase64Url(bytes));
  }
  const entries = await Promise.all(randomIds.map((id) => revocationEntryDigest(id)));
  const doc = await signList({ entries });

  // Exact frozen field set: no plaintext identifier, subject or postcode field.
  assert.deepEqual(Object.keys(doc).sort(), [...REVOCATION_LIST_FIELDS].sort());
  for (const forbidden of ["identifier", "capabilityId", "subject", "subjectId", "postcode"]) {
    assert.equal(Object.hasOwn(doc, forbidden), false);
  }
  const text = JSON.stringify(doc);
  for (const id of randomIds) assert.equal(text.includes(id), false);

  // Signature is base64url-unpadded 64 bytes over the RFC 8785 canonical form without `signature`.
  assert.match(doc.signature, /^[A-Za-z0-9_-]+$/);
  assert.equal(doc.signature.includes("="), false);
  const signatureBytes = fromBase64Url(doc.signature);
  assert.equal(signatureBytes.length, 64);
  const { signature, ...unsigned } = doc;
  assert.equal(
    await crypto.subtle.verify(
      { name: "Ed25519" },
      k.a.publicKey,
      signatureBytes,
      enc.encode(canonicalize(unsigned)),
    ),
    true,
  );

  // Enumeration probe over a small subject/postcode space recovers no entry.
  const probes = [];
  for (const letter of ["A", "B", "C"]) for (let n = 1; n <= 20; n++) probes.push("subject-" + letter + n);
  for (const area of ["SW", "EC", "N1"]) for (let n = 1; n <= 20; n++) probes.push(area + " " + n + "AA");
  for (const probe of probes) {
    assert.equal(doc.entries.includes(await revocationEntryDigest(probe)), false);
    assert.equal(text.includes(probe), false);
  }

  // Verifies under the pinned issuer key, resolved by kid (map, array and JWK forms).
  const verdict = await verifyRevocationList(doc, new Map([[KID_A, k.a.publicKey]]), 0, NOW, {
    expectedIssuer: ISSUER,
  });
  assert.deepEqual(verdict, {
    ok: true,
    serial: 2,
    kid: KID_A,
    expiresAt: iso(NOW_MS - 60_000 + 3_600_000),
  });
  assert.equal(Object.isFrozen(verdict), true);
  assert.equal(
    (await verifyRevocationList(doc, [{ kid: KID_A, publicKey: k.a.publicKey }], 0, NOW)).ok,
    true,
  );
  assert.equal((await verifyRevocationList(doc, new Map([[KID_A, k.jwk]]), 0, NOW)).ok, true);

  // A kid that is not pinned is refused `unknown-kid`.
  assert.deepEqual(
    await verifyRevocationList(doc, new Map([[KID_B, k.b.publicKey]]), 0, NOW, { expectedIssuer: ISSUER }),
    { ok: false, reasonCode: "unknown-kid" },
  );

  // A list signed by another key (claiming the pinned kid) is refused.
  const forged = await signList({ kid: KID_A, issuerKey: k.b.privateKey, entries });
  assert.deepEqual(
    await verifyRevocationList(forged, new Map([[KID_A, k.a.publicKey]]), 0, NOW, { expectedIssuer: ISSUER }),
    { ok: false, reasonCode: "list-signature-invalid" },
  );

  // Issuer must equal the expected issuing origin when one is supplied.
  const thirdPartyDoc = await signList({ issuer: EVIL, entries });
  assert.deepEqual(
    await verifyRevocationList(thirdPartyDoc, new Map([[KID_A, k.a.publicKey]]), 0, NOW, {
      expectedIssuer: ISSUER,
    }),
    { ok: false, reasonCode: "list-issuer-mismatch" },
  );

  // A valid list whose response came from a third-party origin is refused.
  const pinned = new Map([[KID_A, k.a.publicKey]]);
  assert.deepEqual(
    await fetchRevocationList({
      origin: ISSUER,
      pinnedKeys: pinned,
      lastSerial: 0,
      now: NOW,
      fetchImpl: async () =>
        jsonResponse(await signList({ entries }), 200, {
          url: EVIL + WELL_KNOWN_REVOCATION_LIST_PATH,
        }),
    }),
    { ok: false, reasonCode: "list-issuer-mismatch" },
  );

  // A third-party origin's own list (issuer !== origin) is refused.
  assert.deepEqual(
    await fetchRevocationList({
      origin: ISSUER,
      pinnedKeys: pinned,
      lastSerial: 0,
      now: NOW,
      fetchImpl: async () => jsonResponse(thirdPartyDoc, 200, {}),
    }),
    { ok: false, reasonCode: "list-issuer-mismatch" },
  );

  // An error body carrying a valid list is never accepted.
  const okDoc = await signList({ entries });
  for (const status of [404, 500, 503]) {
    assert.deepEqual(
      await fetchRevocationList({
        origin: ISSUER,
        pinnedKeys: pinned,
        lastSerial: 0,
        now: NOW,
        fetchImpl: async () => jsonResponse(okDoc, status, {}),
      }),
      { ok: false, reasonCode: "list-unreachable" },
    );
  }

  // A non-JSON body and a JSON body missing the list fields are refused.
  const htmlResponse = {
    status: 200,
    ok: true,
    url: ISSUER + WELL_KNOWN_REVOCATION_LIST_PATH,
    headers: new Headers({ "content-type": "text/html" }),
    async json() {
      throw new SyntaxError("Unexpected token <");
    },
  };
  assert.deepEqual(
    await fetchRevocationList({
      origin: ISSUER,
      pinnedKeys: pinned,
      lastSerial: 0,
      now: NOW,
      fetchImpl: async () => htmlResponse,
    }),
    { ok: false, reasonCode: "list-malformed" },
  );
  assert.deepEqual(
    await fetchRevocationList({
      origin: ISSUER,
      pinnedKeys: pinned,
      lastSerial: 0,
      now: NOW,
      fetchImpl: async () => jsonResponse({ issuer: ISSUER, serial: 3 }, 200, {}),
    }),
    { ok: false, reasonCode: "list-malformed" },
  );
});

test("UT-REV-08 rollback, staleness, missing ttl, invalid signature and unreachable each deny with a distinct reason code", async () => {
  const k = await keys();
  const pinned = new Map([[KID_A, k.a.publicKey]]);
  const fresh = await signList();
  assert.equal((await verifyRevocationList(fresh, pinned, fresh.serial, NOW, { expectedIssuer: ISSUER })).ok, true);

  // Older serial (rollback): refused even when its signature verifies and it is fresh.
  const older = await signList({ serial: 2 });
  assert.equal((await verifyRevocationList(older, pinned, 2, NOW)).ok, true);
  const rollback = await verifyRevocationList(older, pinned, 3, NOW, { expectedIssuer: ISSUER });
  assert.deepEqual(rollback, { ok: false, reasonCode: "list-rollback" });

  // Past ttl beyond the declared bound; inside the 120 s skew is accepted.
  const pastTtl = await signList({
    issuedAt: iso(NOW_MS - 3_600_000 - 121_000),
    nextUpdate: iso(NOW_MS + 3_600_000),
    ttl: "PT1H",
  });
  const stale = await verifyRevocationList(pastTtl, pinned, 0, NOW, { expectedIssuer: ISSUER });
  assert.deepEqual(stale, { ok: false, reasonCode: "list-stale" });
  const insideSkew = await signList({
    issuedAt: iso(NOW_MS - 3_600_000 - 120_000),
    nextUpdate: iso(NOW_MS + 3_600_000),
    ttl: "PT1H",
  });
  assert.equal((await verifyRevocationList(insideSkew, pinned, 0, NOW, { expectedIssuer: ISSUER })).ok, true);

  // The declared max-staleness cap refuses a longer publisher ttl past MAX_STALENESS_SECONDS.
  const capped = await signList({
    issuedAt: iso(NOW_MS - MAX_STALENESS_SECONDS * 1000 - 121_000),
    nextUpdate: iso(NOW_MS + 86_400_000),
    ttl: "P2D",
  });
  assert.deepEqual(await verifyRevocationList(capped, pinned, 0, NOW, { expectedIssuer: ISSUER }), {
    ok: false,
    reasonCode: "list-stale",
  });

  // Past next_update beyond the skew.
  const nextPast = await signList({
    issuedAt: iso(NOW_MS - 60_000),
    nextUpdate: iso(NOW_MS - 121_000),
    ttl: "PT1H",
  });
  assert.deepEqual(await verifyRevocationList(nextPast, pinned, 0, NOW, { expectedIssuer: ISSUER }), {
    ok: false,
    reasonCode: "list-stale",
  });

  // Missing ttl on a validly signed document is refused as `list-ttl-missing`.
  const withoutTtl = await signRaw(
    {
      issuer: ISSUER,
      kid: KID_A,
      serial: 2,
      issued_at: iso(NOW_MS - 60_000),
      next_update: iso(NOW_MS + 3_600_000),
      entries: [],
    },
    k.a.privateKey,
  );
  const ttlMissing = await verifyRevocationList(withoutTtl, pinned, 0, NOW, { expectedIssuer: ISSUER });
  assert.deepEqual(ttlMissing, { ok: false, reasonCode: "list-ttl-missing" });

  // Invalid signature: tampered field and a list signed by another key.
  const tampered = { ...fresh, entries: ["tampered"] };
  const signatureInvalid = await verifyRevocationList(tampered, pinned, 0, NOW, { expectedIssuer: ISSUER });
  assert.deepEqual(signatureInvalid, { ok: false, reasonCode: "list-signature-invalid" });
  const otherKey = await signList({ issuerKey: k.b.privateKey });
  assert.deepEqual(await verifyRevocationList(otherKey, pinned, 0, NOW, { expectedIssuer: ISSUER }), {
    ok: false,
    reasonCode: "list-signature-invalid",
  });

  // Unreachable list: network failure and an aborted (timed-out) request.
  const unreachable = await fetchRevocationList({
    origin: ISSUER,
    pinnedKeys: pinned,
    lastSerial: 0,
    now: NOW,
    fetchImpl: async () => {
      throw new TypeError("network down");
    },
  });
  assert.deepEqual(unreachable, { ok: false, reasonCode: "list-unreachable" });
  const aborted = await fetchRevocationList({
    origin: ISSUER,
    pinnedKeys: pinned,
    lastSerial: 0,
    now: NOW,
    fetchImpl: async () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    },
  });
  assert.deepEqual(aborted, { ok: false, reasonCode: "list-unreachable" });

  // The five failure kinds are distinct refusal reason codes.
  const five = [
    rollback.reasonCode,
    stale.reasonCode,
    ttlMissing.reasonCode,
    signatureInvalid.reasonCode,
    unreachable.reasonCode,
  ];
  assert.deepEqual(five, [
    "list-rollback",
    "list-stale",
    "list-ttl-missing",
    "list-signature-invalid",
    "list-unreachable",
  ]);
  assert.equal(new Set(five).size, 5);

  // Total: never throws on garbage, and no failure is an implicit allow.
  for (const garbage of [undefined, null, "list", 42, [], { issuer: ISSUER }]) {
    const verdict = await verifyRevocationList(garbage, pinned, 0, NOW, { expectedIssuer: ISSUER });
    assert.equal(verdict.ok, false);
    assert.equal(typeof verdict.reasonCode, "string");
  }
  assert.deepEqual(await verifyRevocationList(fresh, pinned, 0, "nope"), {
    ok: false,
    reasonCode: "list-malformed",
  });
  assert.deepEqual(await verifyRevocationList(fresh, null, 0, NOW), {
    ok: false,
    reasonCode: "unknown-kid",
  });
  assert.equal((await verifyRevocationList(fresh, { get: "x" }, 0, NOW)).ok, false);
  for (const params of [
    undefined,
    null,
    "x",
    { origin: "not a url" },
    { origin: ISSUER, pinnedKeys: pinned, lastSerial: 0, now: NOW, fetchImpl: "nope" },
  ]) {
    const outcome = await fetchRevocationList(params);
    assert.equal(outcome.ok, false);
    assert.equal(typeof outcome.reasonCode, "string");
  }
});

test("signRevocationList requires every field and throws a clear error on incomplete input", async () => {
  const k = await keys();
  const complete = {
    issuer: ISSUER,
    kid: KID_A,
    serial: 1,
    issuedAt: NOW,
    nextUpdate: iso(NOW_MS + 3_600_000),
    ttl: "PT1H",
    entries: [],
    issuerKey: k.a.privateKey,
  };
  for (const field of ["issuer", "kid", "serial", "issuedAt", "nextUpdate", "ttl", "entries", "issuerKey"]) {
    const partial = { ...complete };
    delete partial[field];
    await assert.rejects(
      () => signRevocationList(partial),
      (error) => error instanceof TypeError && error.message.length > 0,
      "missing " + field + " must throw TypeError",
    );
  }
  await assert.rejects(() => signRevocationList({ ...complete, kid: "not-a-kid" }), TypeError);
  await assert.rejects(() => signRevocationList({ ...complete, entries: [42] }), TypeError);
  await assert.rejects(() => signRevocationList({ ...complete, ttl: "nonsense" }), TypeError);
  await assert.rejects(() => signRevocationList(null), TypeError);
  await assert.rejects(() => signRevocationList(undefined), TypeError);
  const signed = await signRevocationList(complete);
  assert.equal(signed.issued_at, NOW);
  assert.equal(Object.isFrozen(signed), true);
  assert.equal(Object.isFrozen(signed.entries), true);
});
