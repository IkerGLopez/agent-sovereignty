// Unit tests for core/receipts — RFC 8785 canonical JSON, asynchronous Ed25519 sign/verify,
// provenance chain, random per-request nonce commitments, no low-entropy digests (spec S6 /
// T-015, plan.md T-015).
// Catalogue: UT-RCP-01, UT-RCP-02, UT-RCP-03, UT-RCP-05, UT-RCP-06 (plan.md:442, 444, 446,
// 1895, 1896) plus UT-RCP-01's RCP-05 format case.
// Contracts: docs/contracts.md row Receipt; INV-11 (canonical bytes, independent of the
// evaluator, never a protected value, free text or low-entropy digest), INV-12 (a failed
// signature marks the record unsigned and leaves the decision enforced); core/contracts.js
// typedefs AuditRecord, SignedReceipt.
// Runner: node --test tests/unit/receipts.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { DECISIONS } from "../../core/contracts.js";
import {
  NONCE_BYTES,
  RECEIPT_REASON_CODES,
  RECORD_FIELDS,
  canonicalize,
  issue,
  link,
  record,
  sign,
  validateChain,
  verify,
} from "../../core/receipts/index.js";

const ED25519 = { name: "Ed25519" };
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const NONCE_A = "A".repeat(22); // base64url-unpadded of 16 zero bytes (128 bits)
const NONCE_B = "Q".repeat(22); // 16 bytes 0x40...0x00: canonical base64url-unpadded
const NONCE_C = "g".repeat(22); // 16 bytes 0x80...0x00: canonical base64url-unpadded
const NOT_A_NONCE = "short";
const OTHER_DIGEST = "A".repeat(43); // base64url-unpadded of 32 zero bytes; a syntactically valid digest
const BASE64URL_UNPADDED = /^[A-Za-z0-9_-]+$/;

async function generateKeyPair() {
  return crypto.subtle.generateKey(ED25519, true, ["sign", "verify"]);
}

/** The second verifier path: only the 32 raw public key bytes leave the first verifier. */
async function independentPublicKey(publicKey) {
  const raw = await crypto.subtle.exportKey("raw", publicKey);
  assert.equal(raw.byteLength, 32);
  return crypto.subtle.importKey("raw", raw, ED25519, true, ["verify"]);
}

function resultOf(overrides = {}) {
  return {
    decision: "deny",
    reasonCode: "default-deny",
    labelsInvolved: ["postcode"],
    intentId: "intent-1",
    ...overrides,
  };
}

function utf8(text) {
  return new TextEncoder().encode(text);
}

function b64url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(text)));
}

async function sha256Encodings(text) {
  const bytes = await sha256Bytes(text);
  return [
    b64url(bytes),
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""),
  ];
}

test("UT-RCP-01 / IT-RCP-04: a receipt verifies independently and the format separates decision and provenance from the signature", async () => {
  const { privateKey, publicKey } = await generateKeyPair();
  const result = resultOf();

  const rec = record(result, { now: NOW, nonce: NONCE_A });
  assert.equal(Object.isFrozen(rec), true);
  assert.deepEqual([...RECORD_FIELDS], [
    "intentId",
    "decision",
    "reasonCode",
    "labelsInvolved",
    "recordedAt",
    "nonce",
    "sequence",
    "previousDigest",
  ]);
  assert.deepEqual(Object.keys(rec).sort(), [...RECORD_FIELDS].sort());
  assert.equal(rec.intentId, "intent-1");
  assert.equal(rec.decision, "deny");
  assert.equal(rec.reasonCode, "default-deny");
  assert.deepEqual([...rec.labelsInvolved], ["postcode"]);
  assert.equal(Object.isFrozen(rec.labelsInvolved), true);
  assert.equal(rec.recordedAt, new Date(NOW).toISOString());
  assert.equal(rec.nonce, NONCE_A);
  assert.equal(rec.sequence, 0);
  assert.equal(rec.previousDigest, null);
  assert.ok(DECISIONS.includes(rec.decision));

  const signing = sign(rec, privateKey);
  assert.equal(typeof signing.then, "function", "sign must be asynchronous");
  const signed = await signing;
  assert.equal(Object.isFrozen(signed), true);
  assert.deepEqual(Object.keys(signed).sort(), ["canonical", "signature"]);
  assert.equal(signed.canonical, canonicalize(rec));
  assert.match(signed.signature, BASE64URL_UNPADDED);
  assert.equal(signed.signature.includes("="), false, "signature is base64url-unpadded");
  assert.equal(Buffer.from(signed.signature, "base64url").byteLength, 64);
  assert.equal(signed.canonical.includes(signed.signature), false);

  // Decision and provenance live in the canonical bytes, separately from the signature.
  const parsed = JSON.parse(signed.canonical);
  assert.deepEqual(Object.keys(parsed).sort(), [...RECORD_FIELDS].sort());
  assert.equal(parsed.decision, "deny");
  assert.equal(parsed.intentId, "intent-1");
  assert.equal(parsed.reasonCode, "default-deny");
  assert.equal(parsed.sequence, 0);
  assert.equal(parsed.previousDigest, null);
  assert.equal("signature" in parsed, false);

  // Independent verifier: a second path that holds only the public key.
  const independent = await independentPublicKey(publicKey);
  const verifying = verify(signed, independent);
  assert.equal(typeof verifying.then, "function", "verify must be asynchronous");
  assert.equal(await verifying, true);
  assert.equal(await verify(signed, publicKey), true);

  const other = await generateKeyPair();
  assert.equal(await verify(signed, other.publicKey), false, "another public key must reject the receipt");
});

test("canonicalize: RFC 8785 JCS key order, no whitespace, JCS number handling and strict rejection", () => {
  assert.equal(canonicalize({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(
    canonicalize({ b: [1, { d: 2, c: 3 }], a: "é" }),
    '{"a":"é","b":[1,{"c":3,"d":2}]}',
  );
  assert.equal(canonicalize({ "€": 1, a: 2 }), '{"a":2,"€":1}', "keys sort by UTF-16 code units");
  assert.equal(canonicalize(null), "null");
  assert.equal(canonicalize(true), "true");
  assert.equal(canonicalize([]), "[]");

  // RFC 8785 §3.2.3 sample values (ECMAScript number serialisation).
  const sample = {
    numbers: [333333333.33333329, 1e30, -0, 0.000000000000000000000000001, 1e21],
    string: "\u20ac$\u000f\u000aA'\"\\",
    literals: [null, true, false],
  };
  assert.equal(
    canonicalize(sample),
    '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,0,1e-27,1e+21],"string":"€$\\u000f\\nA\'\\"\\\\"}',
  );
  assert.equal(canonicalize(1.0), "1");
  assert.equal(canonicalize(0.1), "0.1");
  assert.equal(canonicalize(-0), "0");

  // Values JCS cannot represent must throw instead of emitting something.
  const circular = {};
  circular.self = circular;
  class Custom {
    constructor() {
      this.x = 1;
    }
  }
  const sparse = [1, , 3];
  const withGetter = {};
  Object.defineProperty(withGetter, "x", { enumerable: true, get: () => 1 });
  const withSymbolKey = { a: 1, [Symbol("s")]: 2 };
  const invalid = [
    undefined,
    () => 1,
    Symbol("s"),
    10n,
    NaN,
    Infinity,
    -Infinity,
    new Date(NOW),
    /re/,
    new Map(),
    new Set(),
    new Custom(),
    new Number(1),
    new String("s"),
    circular,
    sparse,
    [undefined],
    [() => 1],
    { a: undefined },
    { a: NaN },
    withGetter,
    withSymbolKey,
  ];
  for (const value of invalid) {
    assert.throws(() => canonicalize(value), TypeError, "canonicalize must throw for " + String(value));
  }
});

test("UT-RCP-02: tampering any receipt field breaks verification; the provenance chain detects reordering", async () => {
  const { privateKey, publicKey } = await generateKeyPair();
  const other = await generateKeyPair();

  // Build a two-step chain so a record with sequence 1 (non-null previousDigest) exists.
  const firstRecord = record(resultOf(), { now: NOW, nonce: NONCE_A });
  const firstSigned = await sign(firstRecord, privateKey);
  const secondRecord = await link(
    record(resultOf({ intentId: "intent-2", labelsInvolved: ["public", "pii"] }), {
      now: NOW + 1000,
      nonce: NONCE_B,
    }),
    firstSigned,
  );
  assert.equal(secondRecord.sequence, 1);
  assert.match(secondRecord.previousDigest, BASE64URL_UNPADDED);
  const secondSigned = await sign(secondRecord, privateKey);
  assert.equal(await verify(secondSigned, publicKey), true);

  // Tamper each record field in turn: re-canonicalise the mutated record under the original signature.
  const mutations = {
    intentId: "intent-evil",
    decision: "allow",
    reasonCode: "policy-allow",
    labelsInvolved: ["public"],
    recordedAt: new Date(NOW + 2000).toISOString(),
    nonce: NONCE_C,
    sequence: 2,
    previousDigest: OTHER_DIGEST,
  };
  assert.deepEqual(Object.keys(mutations).sort(), [...RECORD_FIELDS].sort());
  for (const [field, value] of Object.entries(mutations)) {
    const mutated = { ...secondRecord, [field]: value };
    const tampered = { canonical: canonicalize(mutated), signature: secondSigned.signature };
    assert.equal(await verify(tampered, publicKey), false, "tampering " + field + " must break verification");
  }
  // Tampering the canonical bytes directly (keep the original signature).
  const replaced = secondSigned.canonical.replace('"deny"', '"allow"');
  assert.notEqual(replaced, secondSigned.canonical);
  assert.equal(await verify({ canonical: replaced, signature: secondSigned.signature }, publicKey), false);

  // Tampering the signature.
  const flipped = secondSigned.signature.slice(0, -1) + (secondSigned.signature.endsWith("A") ? "B" : "A");
  assert.equal(await verify({ canonical: secondSigned.canonical, signature: flipped }, publicKey), false);
  assert.equal(await verify({ canonical: secondSigned.canonical, signature: secondSigned.signature + "=" }, publicKey), false);
  assert.equal(await verify({ canonical: secondSigned.canonical, signature: "" }, publicKey), false);
  assert.equal(await verify(null, publicKey), false);
  assert.equal(await verify({ canonical: secondSigned.canonical }, publicKey), false);
  assert.equal(
    await verify({ canonical: secondSigned.canonical, signature: secondSigned.signature, decision: "allow" }, publicKey),
    false,
    "an extra field on the signed receipt must be refused",
  );

  // Correctly signed bytes that are not a well-formed receipt record, or not JCS canonical form.
  const rawSignature = await crypto.subtle.sign(ED25519, privateKey, utf8('{"a":1}'));
  assert.equal(await verify({ canonical: '{"a":1}', signature: b64url(new Uint8Array(rawSignature)) }, publicKey), false);
  const pretty = JSON.stringify(secondRecord, null, 2);
  const prettySignature = await crypto.subtle.sign(ED25519, privateKey, utf8(pretty));
  assert.equal(
    await verify({ canonical: pretty, signature: b64url(new Uint8Array(prettySignature)) }, publicKey),
    false,
    "non-canonical bytes must not verify",
  );

  // Provenance chain of three records.
  const thirdRecord = await link(
    record(resultOf({ intentId: "intent-3", decision: "allow", reasonCode: "policy-allow" }), {
      now: NOW + 2000,
      nonce: NONCE_C,
    }),
    secondSigned,
  );
  const thirdSigned = await sign(thirdRecord, privateKey);
  const chain = [firstSigned, secondSigned, thirdSigned];

  assert.deepEqual({ ...(await validateChain(chain, publicKey)) }, { ok: true });
  assert.deepEqual({ ...(await validateChain(chain.map((s) => ({ signedReceipt: s })), publicKey)) }, { ok: true });

  // Reordering is detected with its own reason code.
  const reordered = await validateChain([firstSigned, thirdSigned, secondSigned], publicKey);
  assert.equal(reordered.ok, false);
  assert.equal(reordered.reasonCode, RECEIPT_REASON_CODES.CHAIN_REORDERED);
  assert.equal(reordered.reasonCode, "chain-reordered");
  const reversed = await validateChain([thirdSigned, secondSigned, firstSigned], publicKey);
  assert.equal(reversed.ok, false);
  assert.equal(reversed.reasonCode, "chain-reordered");

  // A dropped link is detected with a distinct reason code.
  const dropped = await validateChain([firstSigned, thirdSigned], publicKey);
  assert.equal(dropped.ok, false);
  assert.equal(dropped.reasonCode, RECEIPT_REASON_CODES.CHAIN_LINK_DROPPED);
  assert.notEqual(dropped.reasonCode, reordered.reasonCode);
  const droppedGenesis = await validateChain([secondSigned, thirdSigned], publicKey);
  assert.equal(droppedGenesis.ok, false);
  assert.equal(droppedGenesis.reasonCode, "chain-link-dropped");

  // A forged link: a validly signed record whose previousDigest points elsewhere.
  const forgedRecord = record(
    resultOf({ intentId: "intent-2", labelsInvolved: ["public", "pii"] }),
    { now: NOW + 1000, nonce: NONCE_B, sequence: 1, previousDigest: OTHER_DIGEST },
  );
  const forgedSigned = await sign(forgedRecord, privateKey);
  assert.equal(await verify(forgedSigned, publicKey), true, "the forged link is individually well signed");
  const forged = await validateChain([firstSigned, forgedSigned], publicKey);
  assert.equal(forged.ok, false);
  assert.equal(forged.reasonCode, RECEIPT_REASON_CODES.CHAIN_LINK_BROKEN);
  assert.notEqual(forged.reasonCode, dropped.reasonCode);
  assert.notEqual(forged.reasonCode, reordered.reasonCode);

  // Every reason code is distinct from the others.
  const reasonValues = Object.values(RECEIPT_REASON_CODES);
  assert.equal(new Set(reasonValues).size, reasonValues.length);
  assert.equal(Object.isFrozen(RECEIPT_REASON_CODES), true);

  // A tampered entry inside the chain fails signature verification.
  const tamperedChain = [firstSigned, { canonical: secondSigned.canonical.replace('"deny"', '"allow"'), signature: secondSigned.signature }, thirdSigned];
  const tampered = await validateChain(tamperedChain, publicKey);
  assert.equal(tampered.ok, false);
  assert.equal(tampered.reasonCode, RECEIPT_REASON_CODES.SIGNATURE_INVALID);
  assert.equal(tampered.reasonCode, "signature-invalid");

  // A validly signed entry whose canonical bytes are not a receipt record.
  const notARecord = await crypto.subtle.sign(ED25519, privateKey, utf8('{"a":1}'));
  const malformed = await validateChain(
    [{ canonical: '{"a":1}', signature: b64url(new Uint8Array(notARecord)) }],
    publicKey,
  );
  assert.equal(malformed.ok, false);
  assert.equal(malformed.reasonCode, RECEIPT_REASON_CODES.MALFORMED_RECORD);
  assert.equal(malformed.reasonCode, "malformed-record");

  // A chain signed by another key fails.
  const wrongKey = await validateChain(chain, other.publicKey);
  assert.equal(wrongKey.ok, false);
  assert.equal(wrongKey.reasonCode, "signature-invalid");

  // A genesis record must not claim a predecessor, and a chained record needs a valid link digest.
  assert.throws(
    () => record(resultOf(), { now: NOW, nonce: NONCE_A, sequence: 0, previousDigest: OTHER_DIGEST }),
    TypeError,
  );
  assert.throws(() => record(resultOf(), { now: NOW, nonce: NONCE_A, sequence: 1 }), TypeError);
  assert.throws(() => record(resultOf(), { now: NOW, nonce: NONCE_A, sequence: 1, previousDigest: "short" }), TypeError);
  assert.throws(() => record(resultOf(), { now: NOW, nonce: NOT_A_NONCE }), TypeError);
});

test("UT-RCP-03: no receipt, log or trace field is a digest of a low-entropy value", async () => {
  const { privateKey, publicKey } = await generateKeyPair();
  const PROTECTED = ["SW1A 1AA", "1984-07-14", "Ada Lovelace", "ada@example.org"];

  // The evaluator result carries protected values in fields no receipt may copy.
  const result = {
    ...resultOf({ decision: "redact", reasonCode: "policy-redact", labelsInvolved: ["postcode", "dob"] }),
    payload: { postcode: PROTECTED[0], dob: PROTECTED[1], name: PROTECTED[2], email: PROTECTED[3] },
    freeText: "subject lives at SW1A 1AA, born 1984-07-14",
    protectedValues: PROTECTED,
  };
  const rec = record(result, { now: NOW, nonce: NONCE_A });
  assert.deepEqual(Object.keys(rec).sort(), [...RECORD_FIELDS].sort(), "record carries only the allowed fields");
  const signed = await sign(rec, privateKey);
  assert.equal(await verify(signed, publicKey), true);

  const haystacks = [
    JSON.stringify(rec),
    signed.canonical,
    signed.signature,
    ...Object.values(rec).map((value) => (typeof value === "string" ? value : JSON.stringify(value))),
  ];
  for (const protectedValue of PROTECTED) {
    for (const haystack of haystacks) {
      assert.equal(haystack.includes(protectedValue), false, protectedValue + " leaked into a receipt field");
    }
    const encodings = await sha256Encodings(protectedValue);
    for (const encoding of encodings) {
      for (const haystack of haystacks) {
        assert.equal(haystack.includes(encoding), false, "a digest of " + protectedValue + " leaked into a receipt field");
      }
    }
  }
  // Label names are present (RCP-05 records names), label values are not.
  assert.deepEqual([...rec.labelsInvolved], ["postcode", "dob"]);

  // A result with no payload at all produces the same record: nothing depends on the payload.
  const bare = record(resultOf({ decision: "redact", reasonCode: "policy-redact", labelsInvolved: ["postcode", "dob"] }), {
    now: NOW,
    nonce: NONCE_A,
  });
  assert.equal(canonicalize(bare), canonicalize(rec));

  // Enumerating a small postcode / date-of-birth space recovers nothing from the receipt.
  const postcodes = [];
  for (const letter of ["A", "B", "C", "D"]) {
    for (const digit of [1, 2, 3, 4, 5, 6]) {
      postcodes.push(letter + digit + " 1AA");
    }
  }
  const dobs = [];
  for (let month = 1; month <= 12; month++) {
    dobs.push("1984-" + String(month).padStart(2, "0") + "-14");
  }
  assert.ok(postcodes.length * dobs.length > 200);
  const candidateDigests = new Set();
  for (const postcode of postcodes) {
    for (const encoding of await sha256Encodings(postcode)) candidateDigests.add(encoding);
    for (const encoding of await sha256Encodings(postcode.toLowerCase().replace(/\s+/g, ""))) candidateDigests.add(encoding);
  }
  for (const dob of dobs) {
    for (const encoding of await sha256Encodings(dob)) candidateDigests.add(encoding);
  }
  const receiptHaystack = JSON.stringify(signed) + signed.canonical + JSON.stringify(rec);
  for (const digest of candidateDigests) {
    assert.equal(receiptHaystack.includes(digest), false, "enumeration matched " + digest);
  }

  // The commitment is a random 128-bit per-request nonce, distinct per request.
  const a = record(result, { now: NOW });
  const b = record(result, { now: NOW });
  assert.equal(NONCE_BYTES, 16);
  assert.match(a.nonce, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(Buffer.from(a.nonce, "base64url").byteLength, 16);
  assert.notEqual(a.nonce, b.nonce, "the nonce must be random per request");
  const canonicalA = canonicalize(record(result, { now: NOW, nonce: a.nonce }));
  const canonicalB = canonicalize(record(result, { now: NOW, nonce: b.nonce }));
  assert.equal(canonicalA.includes(a.nonce), true);
  assert.equal(canonicalB.includes(b.nonce), true);
});

test("UT-RCP-05: no receipt field commits to a low-entropy value; enumeration over a postcode/date-of-birth space recovers nothing", async () => {
  const { privateKey, publicKey } = await generateKeyPair();
  const postcode = "SW1A 1AA";
  const dob = "1984-07-14";

  // Two requests whose records differ only in the injected random nonce, never in the protected
  // values: the receipt is a commitment to the nonce and the decision, not to the subject.
  const resultA = resultOf({ decision: "deny", reasonCode: "default-deny", labelsInvolved: ["postcode", "dob"] });
  const recA = record({ ...resultA, payload: { postcode, dob } }, { now: NOW, nonce: NONCE_A });
  const recB = record({ ...resultA, payload: { postcode: "EC1A 1BB", dob: "1970-01-01" } }, { now: NOW, nonce: NONCE_A });
  assert.equal(canonicalize(recA), canonicalize(recB), "the record must not depend on protected values");

  const signedA = await sign(recA, privateKey);
  assert.equal(await verify(signedA, publicKey), true);
  const fields = [recA.intentId, recA.decision, recA.reasonCode, JSON.stringify(recA.labelsInvolved), recA.recordedAt, recA.nonce, String(recA.sequence), String(recA.previousDigest), signedA.canonical, signedA.signature];
  const haystack = fields.join("\n");

  // An enumeration attack over the space: every candidate postcode x date of birth, in the
  // plain forms and the saltless digest forms, must recover nothing from any receipt field.
  const postcodes = ["SW1A 1AA", "SW1A 1AB", "SW1A 2AA", "EC1A 1BB", "M1 1AE", "B33 8TH"];
  const dobs = ["1984-07-14", "1984-07-15", "1984-08-14", "1983-07-14"];
  const candidates = [];
  for (const p of postcodes) {
    for (const d of dobs) {
      candidates.push(p, d, p + "|" + d, p + d, p.toLowerCase(), p.replace(/\s+/g, ""));
    }
  }
  for (const candidate of candidates) {
    assert.equal(haystack.includes(candidate), false, "candidate " + candidate + " appears in a receipt field");
    for (const encoding of await sha256Encodings(candidate)) {
      assert.equal(haystack.includes(encoding), false, "digest of candidate " + candidate + " appears in a receipt field");
    }
  }
  assert.equal(recA.nonce, NONCE_A);
  assert.equal(haystack.includes(postcode), false);
  assert.equal(haystack.includes(dob), false);
});

test("UT-RCP-06: an injected signer failure yields the same enforced decision plus an unsigned record with a reason; a slow signer changes nothing", async () => {
  const { privateKey, publicKey } = await generateKeyPair();
  const result = resultOf({ decision: "deny", reasonCode: "default-deny", labelsInvolved: ["pii"], intentId: "intent-7" });

  // Injected signer that throws.
  const failed = await issue(result, privateKey, {
    now: NOW,
    nonce: NONCE_A,
    signer: async () => {
      throw new Error("injected signer failure");
    },
  });
  assert.equal(failed.signedReceipt, null);
  assert.equal(typeof failed.unsignedReason, "string");
  assert.equal(failed.unsignedReason, RECEIPT_REASON_CODES.SIGNER_FAILED);
  assert.equal(failed.unsignedReason, "signer-failed");
  assert.equal(failed.record.decision, result.decision, "the decision is unchanged");
  assert.equal(failed.record.reasonCode, result.reasonCode);
  assert.deepEqual([...failed.record.labelsInvolved], [...result.labelsInvolved]);
  assert.equal(failed.record.intentId, result.intentId);
  assert.equal(Object.isFrozen(failed.record), true);
  assert.equal(failed.record.sequence, 0);
  assert.equal(failed.record.previousDigest, null);

  // An unusable private key resolves the same way and never throws.
  const badKey = await issue(result, "not-a-key", { now: NOW, nonce: NONCE_A });
  assert.equal(badKey.signedReceipt, null);
  assert.equal(badKey.unsignedReason, "signer-failed");
  assert.equal(badKey.record.decision, result.decision);

  const publicAsPrivate = await issue(result, publicKey, { now: NOW, nonce: NONCE_A });
  assert.equal(publicAsPrivate.signedReceipt, null);
  assert.equal(publicAsPrivate.unsignedReason, "signer-failed");
  assert.equal(publicAsPrivate.record.decision, result.decision);

  // A malformed result still never throws: no record, unsigned, with a reason.
  const malformed = await issue({ decision: "sixth-decision" }, privateKey, { now: NOW, nonce: NONCE_A });
  assert.equal(malformed.record, null);
  assert.equal(malformed.signedReceipt, null);
  assert.equal(malformed.unsignedReason, "malformed-record");

  // An injected slow signer never changes the decision.
  const started = Date.now();
  const slow = await issue(result, privateKey, {
    now: NOW,
    nonce: NONCE_A,
    signer: async (rec, key) => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return sign(rec, key);
    },
  });
  assert.ok(Date.now() - started >= 50, "the slow signer was awaited off the decision path");
  assert.equal(slow.unsignedReason, null);
  assert.equal(slow.record.decision, result.decision);
  assert.equal(slow.record.reasonCode, result.reasonCode);
  assert.equal(Object.isFrozen(slow.signedReceipt), true);
  assert.equal(await verify(slow.signedReceipt, publicKey), true);

  // A normal issue is signed and verifies; its record matches a separately built record.
  const issued = await issue(result, privateKey, { now: NOW, nonce: NONCE_A });
  assert.equal(issued.unsignedReason, null);
  assert.equal(await verify(issued.signedReceipt, publicKey), true);
  assert.equal(issued.signedReceipt.canonical, canonicalize(record(result, { now: NOW, nonce: NONCE_A })));

  // issue() chains off a previous signed receipt.
  const second = await issue(resultOf({ intentId: "intent-8" }), privateKey, {
    now: NOW + 1000,
    nonce: NONCE_B,
    previous: issued.signedReceipt,
  });
  assert.equal(second.unsignedReason, null);
  assert.equal(second.record.sequence, 1);
  assert.match(second.record.previousDigest, BASE64URL_UNPADDED);
  assert.deepEqual({ ...(await validateChain([issued.signedReceipt, second.signedReceipt], publicKey)) }, { ok: true });
});
