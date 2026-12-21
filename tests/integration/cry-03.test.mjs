// IT-CRY-03 — attenuation operator integration, offline in Node (spec S4 / T-013).
// Catalogue: IT-CRY-03 (plan.md:411). Contracts: docs/contracts.md row `Capability`,
// INV-8 (no widening), INV-9 (chain validity and status are separate results) and INV-10
// (unknown or stale status evaluates as refusal).
// Runner: node --test tests/integration/cry-03.test.mjs (Node 22 built-in, no dependency).
// The browser/backend split of IT-CRY-03 runs later (T-032 / T-035); this file is the offline
// Node half: no network, no clock (every instant is passed in explicitly).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { biscuit } from "../../core/attenuation/biscuit.js";
import {
  ATTENUATION_REASON_CODES,
  attenuate,
  capabilityId,
  mintAuthorization,
  permittedSet,
  revocationDigest,
  status,
  verifyChain,
} from "../../core/attenuation/index.js";

const KID = "agent-sovereignty-2026-12-12345678";
const EXP = "2027-01-01T00:00:00Z";
const NBF = "2026-12-01T00:00:00Z";

const G1 = { origin: "https://a.example", action: "read", purpose: "quote" };
const G2 = { origin: "https://a.example", action: "write", purpose: "quote" };
const G3 = { origin: "https://b.example", action: "read", purpose: "support" };

function freshKeys() {
  const pair = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
  return {
    privateKey: pair.getPrivateKey().toString(),
    publicKey: pair.getPublicKey().toString(),
  };
}

function mint(keys, grants, capabilityIdValue) {
  return mintAuthorization({
    issuerKey: keys.privateKey,
    kid: KID,
    grants,
    exp: EXP,
    nbf: NBF,
    jti: "jti-it-0001",
    requestDigest: "digest-it-0001",
    action: "quote",
    purpose: "support",
    origin: "https://a.example",
    capabilityId: capabilityIdValue,
  });
}

function publicKeyOf(keys) {
  return biscuit.PublicKey.fromString(
    keys.publicKey.slice("ed25519/".length),
    biscuit.SignatureAlgorithm.Ed25519,
  );
}

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// --- raw token envelope walk, used only to tamper with a signed chain ---

function readVarint(buffer, offset) {
  let value = 0;
  let scale = 1;
  let index = offset;
  for (let read = 0; read < 8; read += 1) {
    if (index >= buffer.length) return null;
    const byte = buffer[index];
    index += 1;
    value += (byte & 0x7f) * scale;
    if ((byte & 0x80) === 0) return { value, next: index };
    scale *= 128;
  }
  return null;
}

function encodeVarint(value) {
  const bytes = [];
  let rest = value;
  do {
    const byte = rest % 128;
    rest = Math.floor(rest / 128);
    bytes.push(rest > 0 ? byte | 0x80 : byte);
  } while (rest > 0);
  return Buffer.from(bytes);
}

/** Top-level length-delimited fields of a token, each with its exact original bytes. */
function topLevelFields(raw) {
  const fields = [];
  let offset = 0;
  while (offset < raw.length) {
    const start = offset;
    const tag = readVarint(raw, offset);
    assert.ok(tag !== null, "token field tag");
    offset = tag.next;
    const field = Math.floor(tag.value / 8);
    const wire = tag.value & 7;
    assert.equal(wire, 2, "token top-level fields are length-delimited");
    const length = readVarint(raw, offset);
    assert.ok(length !== null, "token field length");
    offset = length.next;
    const bytes = raw.subarray(offset, offset + length.value);
    offset += length.value;
    fields.push({ field, wire, bytes, raw: raw.subarray(start, offset) });
  }
  return fields;
}

// --- IT-CRY-03: a chain that verifies offline is accepted ---

test("IT-CRY-03 / IT-REV-03 a chain that verifies offline is accepted", () => {
  const keys = freshKeys();
  const authorization = mint(keys, [G1, G2, G3], "cap-it-0001");
  assert.equal(typeof authorization, "string");

  const narrowed = attenuate(authorization, { grants: [G1, G3] }, keys.publicKey);
  assert.equal(narrowed.ok, true);

  const verified = verifyChain(narrowed.authorization, keys.publicKey);
  assert.equal(verified.ok, true);
  const claims = verified.claims;
  assert.ok(Object.isFrozen(claims));
  assert.equal(claims.format, "biscuit");
  assert.equal(claims.capabilityId, "cap-it-0001");
  assert.equal(claims.capabilityDigest, revocationDigest("cap-it-0001"));
  assert.equal(claims.kid, KID);
  assert.equal(claims.origin, "https://a.example");
  assert.equal(claims.action, "quote");
  assert.equal(claims.purpose, "support");
  assert.equal(claims.exp, EXP);
  assert.equal(claims.nbf, NBF);
  assert.equal(claims.jti, "jti-it-0001");
  assert.equal(claims.requestDigest, "digest-it-0001");
  assert.equal(claims.hops, 1);
  assert.deepEqual(claims.permits, ["https://a.example|read|quote", "https://b.example|read|support"]);

  const grantor = permittedSet(authorization, keys.publicKey);
  assert.equal(grantor.ok, true);
  assert.deepEqual(grantor.permits, [
    "https://a.example|read|quote",
    "https://a.example|write|quote",
    "https://b.example|read|support",
  ]);
  const narrowedSet = permittedSet(narrowed.authorization, keys.publicKey);
  assert.equal(narrowedSet.ok, true);
  assert.deepEqual(narrowedSet.permits, claims.permits);
  for (const permit of narrowedSet.permits) assert.ok(grantor.permits.includes(permit));

  // The capability identifier is readable from the token, and revoked entries are its digest.
  assert.equal(capabilityId(authorization), "cap-it-0001");
  assert.equal(capabilityId(narrowed.authorization), "cap-it-0001");
  assert.match(revocationDigest("cap-it-0001"), /^[A-Za-z0-9_-]{43}$/);

  // A default capability identifier is 128 random bits (22 base64url-unpadded characters).
  const withRandomId = mint(keys, [G1], undefined);
  const randomId = capabilityId(withRandomId);
  assert.equal(typeof randomId, "string");
  assert.equal(randomId.length, 22);
  assert.equal(verifyChain(withRandomId, keys.publicKey).claims.capabilityId, randomId);
});

// --- IT-CRY-03: a hop that widens is refused ---

test("IT-CRY-03 a hop that widens is refused", () => {
  const keys = freshKeys();
  const authorization = mint(keys, [G1], "cap-it-0002");

  // (a) the operator refuses the widening request and hands back a recordable refusal
  const refused = attenuate(authorization, { grants: [G2] }, keys.publicKey);
  assert.equal(refused.ok, false);
  assert.equal(refused.reasonCode, ATTENUATION_REASON_CODES.WIDENING_REFUSED);
  assert.equal(refused.recordable.kind, "attenuation-refusal");
  assert.deepEqual(refused.recordable.narrowing, ["https://a.example|write|quote"]);
  assert.deepEqual(refused.recordable.permits, ["https://a.example|read|quote"]);

  // (b) a widening block appended outside the operator, with a correct hop link, is refused
  // by offline chain verification: the chain replay rejects a non-monotone hop.
  const parsed = biscuit.Biscuit.fromBase64(authorization, publicKeyOf(keys));
  const hopDigest = sha256Hex(parsed.getBlockSource(0));
  const wideningBlock = biscuit.Biscuit.block_builder();
  wideningBlock.addCode(
    'hop(1, "' + hopDigest + '");\nnarrowing("https://a.example", "write", "quote");',
  );
  const widened = parsed.appendBlock(wideningBlock).toBase64();

  const verified = verifyChain(widened, keys.publicKey);
  assert.equal(verified.ok, false);
  assert.equal(verified.reasonCode, ATTENUATION_REASON_CODES.CHAIN_INVALID);
  const widenedSet = permittedSet(widened, keys.publicKey);
  assert.equal(widenedSet.ok, false);
  assert.equal(widenedSet.reasonCode, ATTENUATION_REASON_CODES.CHAIN_INVALID);

  // A hand-built hop that does honour monotonicity is accepted (the refusal is about widening).
  const honestBlock = biscuit.Biscuit.block_builder();
  honestBlock.addCode('hop(1, "' + hopDigest + '");\nnarrowing("https://a.example", "read", "quote");');
  const honest = parsed.appendBlock(honestBlock).toBase64();
  assert.equal(verifyChain(honest, keys.publicKey).ok, true);
});

// --- IT-CRY-03: re-ordering or dropping a hop breaks verification ---

test("IT-CRY-03 re-ordering or dropping a hop breaks verification", () => {
  const keys = freshKeys();
  const authorization = mint(keys, [G1, G2, G3], "cap-it-0003");
  const first = attenuate(authorization, { grants: [G1, G2] }, keys.publicKey);
  assert.equal(first.ok, true);
  const second = attenuate(first.authorization, { grants: [G1] }, keys.publicKey);
  assert.equal(second.ok, true);
  assert.equal(verifyChain(second.authorization, keys.publicKey).ok, true);

  const raw = Buffer.from(second.authorization, "base64url");
  const fields = topLevelFields(raw);
  const hopSlots = fields.map((entry, index) => (entry.field === 3 ? index : -1)).filter((index) => index >= 0);
  assert.equal(hopSlots.length, 2, "two attenuation blocks in the serialized chain");

  // Re-order the two signed hops.
  const reorderedParts = fields.map((entry) => entry.raw);
  const held = reorderedParts[hopSlots[0]];
  reorderedParts[hopSlots[0]] = reorderedParts[hopSlots[1]];
  reorderedParts[hopSlots[1]] = held;
  const reordered = Buffer.concat(reorderedParts).toString("base64url");
  const reorderedResult = verifyChain(reordered, keys.publicKey);
  assert.equal(reorderedResult.ok, false);
  assert.equal(reorderedResult.reasonCode, ATTENUATION_REASON_CODES.CHAIN_INVALID);

  // Drop the first hop, keeping the second block in place.
  const dropped = Buffer.concat(fields.filter((_, index) => index !== hopSlots[0]).map((entry) => entry.raw));
  const droppedToken = dropped.toString("base64url");
  const droppedResult = verifyChain(droppedToken, keys.publicKey);
  assert.equal(droppedResult.ok, false);
  assert.equal(droppedResult.reasonCode, ATTENUATION_REASON_CODES.CHAIN_INVALID);

  // A token whose blocks were never touched still verifies.
  assert.equal(verifyChain(raw.toString("base64url"), keys.publicKey).ok, true);
});

// --- IT-CRY-03: a chain verified against another root key is refused ---

test("IT-CRY-03 a chain verified against another root key is refused", () => {
  const keys = freshKeys();
  const other = freshKeys();
  const authorization = mint(keys, [G1, G2], "cap-it-0004");
  const narrowed = attenuate(authorization, { grants: [G1] }, keys.publicKey);
  assert.equal(narrowed.ok, true);

  assert.equal(verifyChain(narrowed.authorization, keys.publicKey).ok, true);

  const foreign = verifyChain(narrowed.authorization, other.publicKey);
  assert.equal(foreign.ok, false);
  assert.equal(foreign.reasonCode, ATTENUATION_REASON_CODES.CHAIN_INVALID);
  const foreignSet = permittedSet(narrowed.authorization, other.publicKey);
  assert.equal(foreignSet.ok, false);
  assert.equal(foreignSet.reasonCode, ATTENUATION_REASON_CODES.CHAIN_INVALID);

  // A root key that is not a public key at all is malformed input, never a throw.
  const malformed = verifyChain(narrowed.authorization, "not-a-key");
  assert.equal(malformed.ok, false);
  assert.equal(malformed.reasonCode, ATTENUATION_REASON_CODES.MALFORMED_INPUT);

  // A string that is not a token is malformed input; a token that does not verify is a chain error.
  const notAToken = verifyChain("this is not a token", keys.publicKey);
  assert.equal(notAToken.ok, false);
  assert.equal(notAToken.reasonCode, ATTENUATION_REASON_CODES.MALFORMED_INPUT);
  const truncated = verifyChain(narrowed.authorization.slice(0, 40), keys.publicKey);
  assert.equal(truncated.ok, false);
  assert.equal(truncated.reasonCode, ATTENUATION_REASON_CODES.CHAIN_INVALID);

  // Attenuating against the wrong root key is refused as a chain error, not as a widening.
  const wrongRoot = attenuate(narrowed.authorization, { grants: [G1] }, other.publicKey);
  assert.equal(wrongRoot.ok, false);
  assert.equal(wrongRoot.reasonCode, ATTENUATION_REASON_CODES.CHAIN_INVALID);
  assert.equal(wrongRoot.recordable.kind, "attenuation-refusal");
});

// --- INV-9 / INV-10: status is separate from chain validity and fails closed ---

test("IT-CRY-03 status is a separate predicate and unknown or stale status is never active", () => {
  const keys = freshKeys();
  const other = freshKeys();
  const authorization = mint(keys, [G1], "cap-it-0005");
  const digest = revocationDigest(capabilityId(authorization));
  const now = "2026-12-16T12:00:00Z";
  const list = {
    issuer: "https://a.example",
    kid: KID,
    serial: 7,
    issued_at: "2026-12-16T11:59:00Z",
    next_update: "2026-12-16T12:30:00Z",
    ttl: "PT10M",
    entries: ["another-capability-digest"],
    signature: "list-signature-verification-is-t018",
  };

  assert.equal(status(authorization, list, now), "active");
  assert.equal(status(authorization, { ...list, entries: [digest] }, now), "revoked");
  assert.equal(status(authorization, { ...list, entries: ["x", digest, "y"] }, now), "revoked");

  // Absent, unparsable, ttl-less, stale or future list: unknown (INV-10).
  assert.equal(status(authorization, list, "not-a-time"), "unknown");
  assert.equal(status(authorization, null, now), "unknown");
  assert.equal(status(authorization, list, 12345), "unknown");
  assert.equal(status(authorization, { ...list, entries: "digest" }, now), "unknown");
  assert.equal(status(authorization, { ...list, entries: [1, 2] }, now), "unknown");
  assert.equal(status(authorization, { ...list, ttl: undefined }, now), "unknown");
  assert.equal(status(authorization, { ...list, ttl: "soon" }, now), "unknown");
  assert.equal(status(authorization, { ...list, issued_at: undefined }, now), "unknown");
  assert.equal(status(authorization, { ...list, issued_at: "2026-12-16T11:00:00Z" }, now), "unknown");
  assert.equal(status(authorization, { ...list, next_update: "2026-12-16T11:00:00Z" }, now), "unknown");
  assert.equal(status("not-a-token", list, now), "unknown");
  assert.equal(status(authorization, list, undefined), "unknown");

  // The boundary follows the frozen 120 s skew of the trust model (CRY-05).
  const inside = { ...list, issued_at: "2026-12-16T11:49:00Z", ttl: "PT10M" };
  assert.equal(status(authorization, inside, now), "active");
  const outside = { ...list, issued_at: "2026-12-16T11:47:59Z", ttl: "PT10M" };
  assert.equal(status(authorization, outside, now), "unknown");

  // Chain validity and status are separate results (INV-9): a chain that does not verify
  // against this root still reports its status, and a valid chain with a revoked digest is
  // still a valid chain.
  const foreignAuthorization = mintAuthorization({
    issuerKey: other.privateKey,
    kid: KID,
    grants: [G1],
    exp: EXP,
    jti: "jti-it-0006",
    requestDigest: "digest-it-0006",
    action: "quote",
    purpose: "support",
    origin: "https://a.example",
    capabilityId: "cap-it-foreign",
  });
  assert.equal(verifyChain(foreignAuthorization, keys.publicKey).reasonCode, ATTENUATION_REASON_CODES.CHAIN_INVALID);
  const revokedForeign = { ...list, entries: [revocationDigest("cap-it-foreign")] };
  assert.equal(status(foreignAuthorization, revokedForeign, now), "revoked");
  const verifiedRevoked = verifyChain(authorization, keys.publicKey);
  assert.equal(verifiedRevoked.ok, true);
  assert.equal(status(authorization, { ...list, entries: [digest] }, now), "revoked");
});
