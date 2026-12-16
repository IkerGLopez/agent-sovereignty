// Unit tests for the core/policy write gate — write replay protection and the request-digest
// nonce binding (spec S10 / T-019: REV-09, RCP-08; contracts docs/contracts.md row
// `MCP validator`, INV-18, INV-19, INV-20, INV-24, INV-25; core/contracts.js `McpValidator`).
// Cases: UT-REV-09, UT-RCP-08, malformed inputs, the read expiry rule (CRY-06 / INV-20).
// Runner: node --test tests/unit/write-gate.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { WRITE_GATE_REASON_CODES, admitRead, admitWrite } from "../../core/policy/index.js";

const CODES = WRITE_GATE_REASON_CODES;
const CODE_VALUES = Object.freeze(Object.values(CODES));
const DIGEST = "digest-a";

function cap(overrides = {}) {
  return { capabilityId: "cap-1", nonce: "nonce-1", requestDigest: DIGEST, ...overrides };
}

function writeOp(overrides = {}) {
  return { effect: "write", idempotentByConstruction: true, key: "cap-1", ...overrides };
}

// Receipt shapes frozen by T-015 (docs/evidence/T-015-receipts.md): a signed receipt is exactly
// {canonical, signature}; a record carries intentId, decision, reasonCode, labelsInvolved,
// recordedAt, nonce, sequence, previousDigest.
const SIGNED_RECEIPT = Object.freeze({
  canonical:
    '{"decision":"allow","intentId":"intent-1","labelsInvolved":[],"nonce":"QqqqqqqqqqqqqqqqqqqqqQ","previousDigest":null,"reasonCode":"policy-allow","recordedAt":"2026-12-16T00:00:00.000Z","sequence":0}',
  signature: "A".repeat(86),
});
const RECORD = Object.freeze({
  intentId: "intent-1",
  decision: "allow",
  reasonCode: "policy-allow",
  labelsInvolved: [],
  recordedAt: "2026-12-16T00:00:00.000Z",
  nonce: "QqqqqqqqqqqqqqqqqqqqqQ",
  sequence: 0,
  previousDigest: null,
});

test("WRITE_GATE_REASON_CODES: frozen, all required codes present, all values distinct", () => {
  assert.ok(Object.isFrozen(CODES));
  for (const key of [
    "MALFORMED_INPUT",
    "REQUEST_DIGEST_MISMATCH",
    "NONCE_REPLAYED",
    "NON_IDEMPOTENT_WRITE",
    "WRITE_NOT_KEYED_BY_CAPABILITY",
    "RECEIPT_NOT_A_CREDENTIAL",
    "UNKNOWN_CAPABILITY",
  ]) {
    assert.equal(typeof CODES[key], "string", key);
    assert.ok(CODES[key].length > 0, key);
  }
  assert.equal(new Set(CODE_VALUES).size, CODE_VALUES.length);
});

// UT-REV-09: a replayed write has exactly one effect.
test("UT-REV-09: a replayed write has exactly one effect", () => {
  const store = new Map();
  let effects = 0;
  function submit(capability, digest, operation) {
    const admission = admitWrite(capability, digest, store, operation);
    if (admission.ok) effects += 1;
    return admission;
  }

  const first = submit(cap(), DIGEST, writeOp());
  assert.deepEqual({ ...first }, { ok: true, key: "cap-1\u0000nonce-1" });
  assert.ok(Object.isFrozen(first));
  assert.equal(effects, 1);
  assert.equal(store.size, 1);

  const second = submit(cap(), DIGEST, writeOp());
  assert.deepEqual({ ...second }, { ok: false, reasonCode: CODES.NONCE_REPLAYED });
  assert.equal(second.reasonCode, "nonce-replayed");
  assert.ok(Object.isFrozen(second));
  assert.equal(effects, 1, "the replayed write has no second effect");
  assert.equal(store.size, 1);

  // A different capability identifier with the same nonce is a different credential pair.
  const other = submit(cap({ capabilityId: "cap-2" }), DIGEST, writeOp({ key: "cap-2" }));
  assert.equal(other.ok, true);
  assert.equal(effects, 2);
  assert.equal(store.size, 2);
});

test("UT-REV-09: Set and Map-like stores are accepted (the caller owns the store)", () => {
  const setStore = new Set();
  assert.equal(admitWrite(cap(), DIGEST, setStore, writeOp()).ok, true);
  assert.deepEqual(admitWrite(cap(), DIGEST, setStore, writeOp()), {
    ok: false,
    reasonCode: CODES.NONCE_REPLAYED,
  });
  assert.ok(Object.isFrozen(admitWrite(cap(), DIGEST, setStore, writeOp())));
  assert.equal(setStore.size, 1);

  const backing = new Map();
  const mapLike = {
    has: (key) => backing.has(key),
    get: (key) => backing.get(key),
    set: (key, value) => backing.set(key, value),
  };
  assert.equal(admitWrite(cap(), DIGEST, mapLike, writeOp()).ok, true);
  assert.equal(admitWrite(cap(), DIGEST, mapLike, writeOp()).reasonCode, CODES.NONCE_REPLAYED);
  assert.equal(backing.size, 1);
});

// UT-REV-09: a nonce presented with a different request digest is refused.
test("UT-REV-09: a nonce presented with a different request digest is refused", () => {
  const store = new Map();
  store.set("cap-1\u0000nonce-1", DIGEST); // the nonce was already used for digest-a

  const mismatch = admitWrite(cap(), "digest-b", store, writeOp());
  assert.deepEqual({ ...mismatch }, { ok: false, reasonCode: CODES.REQUEST_DIGEST_MISMATCH });
  assert.equal(mismatch.reasonCode, "request-digest-mismatch");
  assert.ok(Object.isFrozen(mismatch));
  assert.equal(store.size, 1);

  // The digest binding is checked before the replay store: a fresh nonce with the wrong digest
  // leaves the store untouched (no admission, no entry).
  const freshStore = new Map();
  const fresh = admitWrite(cap({ nonce: "nonce-2" }), "digest-b", freshStore, writeOp());
  assert.equal(fresh.reasonCode, CODES.REQUEST_DIGEST_MISMATCH);
  assert.equal(freshStore.size, 0);

  // The nonce may carry its own bound digest: it must equal the request digest presented.
  const bound = cap({ nonce: { value: "nonce-3", requestDigest: DIGEST } });
  const boundStore = new Map();
  assert.equal(admitWrite(bound, DIGEST, boundStore, writeOp()).ok, true);
  const boundBad = admitWrite(
    cap({ nonce: { value: "nonce-4", requestDigest: DIGEST } }),
    "digest-b",
    boundStore,
    writeOp(),
  );
  assert.equal(boundBad.reasonCode, CODES.REQUEST_DIGEST_MISMATCH);
  assert.equal(boundStore.size, 1);
});

// UT-REV-09: a non-idempotent write is denied.
test("UT-REV-09: a non-idempotent write is denied", () => {
  for (const idempotentByConstruction of [false, undefined, null, "true", 1]) {
    const store = new Map();
    const refusal = admitWrite(
      cap(),
      DIGEST,
      store,
      writeOp({ idempotentByConstruction }),
    );
    assert.deepEqual({ ...refusal }, { ok: false, reasonCode: CODES.NON_IDEMPOTENT_WRITE });
    assert.equal(refusal.reasonCode, "non-idempotent-write");
    assert.equal(store.size, 0);
  }
});

// UT-REV-09: a write not keyed by the capability identifier is denied.
test("UT-REV-09: a write not keyed by the capability identifier is denied", () => {
  for (const key of ["cap-2", undefined, null, "", 1]) {
    const store = new Map();
    const refusal = admitWrite(cap(), DIGEST, store, writeOp({ key }));
    assert.deepEqual({ ...refusal }, { ok: false, reasonCode: CODES.WRITE_NOT_KEYED_BY_CAPABILITY });
    assert.equal(refusal.reasonCode, "write-not-keyed-by-capability");
    assert.equal(store.size, 0);
  }

  // The idempotence test comes first: both conditions failing reports the first refusal.
  const both = admitWrite(
    cap(),
    DIGEST,
    new Map(),
    writeOp({ idempotentByConstruction: false, key: "cap-2" }),
  );
  assert.equal(both.reasonCode, CODES.NON_IDEMPOTENT_WRITE);
});

// UT-RCP-08: a receipt presented as an authorization, a capability or a nonce is refused.
test("UT-RCP-08: a receipt presented as an authorization, a capability or a nonce is refused", () => {
  const cases = [
    ["signed receipt as the capability", (store) => admitWrite(SIGNED_RECEIPT, DIGEST, store, writeOp())],
    ["receipt record as the capability", (store) => admitWrite(RECORD, DIGEST, store, writeOp())],
    ["receipt canonical string as the capability", (store) => admitWrite(SIGNED_RECEIPT.canonical, DIGEST, store, writeOp())],
    ["receipt record as the nonce", (store) => admitWrite(cap({ nonce: RECORD }), DIGEST, store, writeOp())],
    ["signed receipt as the nonce", (store) => admitWrite(cap({ nonce: SIGNED_RECEIPT }), DIGEST, store, writeOp())],
    ["receipt record as the capability identifier", (store) => admitWrite(cap({ capabilityId: RECORD }), DIGEST, store, writeOp())],
    [
      "bare receipt nonce with the receipt attached as the authorization",
      (store) => admitWrite(cap({ nonce: RECORD.nonce, receipt: SIGNED_RECEIPT }), DIGEST, store, writeOp()),
    ],
    [
      "bare receipt nonce with the record attached as the authorization",
      (store) => admitWrite(cap({ nonce: RECORD.nonce, authorization: RECORD }), DIGEST, store, writeOp()),
    ],
    ["signed receipt presented as the operation", (store) => admitWrite(cap(), DIGEST, store, SIGNED_RECEIPT)],
    ["receipt record presented as the operation", (store) => admitWrite(cap(), DIGEST, store, RECORD)],
    ["receipt presented to admitRead", (store) => admitRead(SIGNED_RECEIPT, DIGEST, store, 1000, 2000)],
    ["receipt record presented to admitRead", (store) => admitRead(RECORD, DIGEST, store, 1000, 2000)],
  ];

  for (const [id, call] of cases) {
    const store = new Map();
    let refusal;
    assert.doesNotThrow(() => {
      refusal = call(store);
    }, id);
    assert.equal(refusal.ok, false, id);
    assert.deepEqual({ ...refusal }, { ok: false, reasonCode: CODES.RECEIPT_NOT_A_CREDENTIAL }, id);
    assert.equal(refusal.reasonCode, "receipt-not-a-credential", id);
    assert.ok(Object.isFrozen(refusal), id);
    assert.equal(store.size, 0, `${id}: no effect, nothing recorded`);
  }
});

test("malformed inputs refuse without throwing and never mutate the inputs", () => {
  const cases = [
    ["null capability", (store) => admitWrite(null, DIGEST, store, writeOp())],
    ["string capability", (store) => admitWrite("cap-1", DIGEST, store, writeOp())],
    ["number capability", (store) => admitWrite(42, DIGEST, store, writeOp())],
    ["array capability", (store) => admitWrite([], DIGEST, store, writeOp())],
    ["missing capabilityId", (store) => admitWrite({ nonce: "nonce-1", requestDigest: DIGEST }, DIGEST, store, writeOp())],
    ["missing nonce", (store) => admitWrite({ capabilityId: "cap-1", requestDigest: DIGEST }, DIGEST, store, writeOp())],
    ["empty nonce", (store) => admitWrite(cap({ nonce: "" }), DIGEST, store, writeOp())],
    ["empty capabilityId", (store) => admitWrite(cap({ capabilityId: "" }), DIGEST, store, writeOp())],
    ["missing credential requestDigest", (store) => admitWrite({ capabilityId: "cap-1", nonce: "nonce-1" }, DIGEST, store, writeOp())],
    ["non-string request digest argument", (store) => admitWrite(cap(), null, store, writeOp())],
    ["empty request digest argument", (store) => admitWrite(cap(), "", store, writeOp())],
    ["missing store", (store) => admitWrite(cap(), DIGEST, undefined, writeOp())],
    ["null store", (store) => admitWrite(cap(), DIGEST, null, writeOp())],
    ["plain object store", (store) => admitWrite(cap(), DIGEST, {}, writeOp())],
    ["string store", (store) => admitWrite(cap(), DIGEST, "store", writeOp())],
    ["partial Map-like store", (store) => admitWrite(cap(), DIGEST, { has: () => false }, writeOp())],
    ["array store", (store) => admitWrite(cap(), DIGEST, [], writeOp())],
    ["store whose has throws", () => admitWrite(cap(), DIGEST, { has() { throw new Error("boom"); }, get() {}, set() {} }, writeOp())],
    ["store whose set throws", () => admitWrite(cap(), DIGEST, { has: () => false, get: () => undefined, set() { throw new Error("boom"); } }, writeOp())],
    ["null operation", (store) => admitWrite(cap(), DIGEST, store, null)],
    ["string operation", (store) => admitWrite(cap(), DIGEST, store, "write")],
    ["operation without effect", (store) => admitWrite(cap(), DIGEST, store, {})],
    ["operation with an unknown effect", (store) => admitWrite(cap(), DIGEST, store, writeOp({ effect: "delete" }))],
    ["operation with a read effect", (store) => admitWrite(cap(), DIGEST, store, writeOp({ effect: "read" }))],
    ["object with no capability fields", (store) => admitWrite({ note: "not a capability" }, DIGEST, store, writeOp())],
    ["hostile getter", (store) => admitWrite({ get capabilityId() { throw new Error("boom"); }, nonce: "nonce-1", requestDigest: DIGEST }, DIGEST, store, writeOp())],
  ];

  for (const [id, call] of cases) {
    const store = new Map();
    let refusal;
    assert.doesNotThrow(() => {
      refusal = call(store);
    }, id);
    assert.equal(refusal.ok, false, id);
    assert.equal(typeof refusal.reasonCode, "string", id);
    assert.ok(CODE_VALUES.includes(refusal.reasonCode), `${id}: ${refusal.reasonCode}`);
    assert.ok(Object.isFrozen(refusal), id);
    assert.equal(store.size, 0, `${id}: nothing recorded`);
  }

  const capability = cap();
  const operation = writeOp();
  const before = JSON.stringify([capability, operation]);
  assert.equal(admitWrite(capability, DIGEST, new Map(), operation).ok, true);
  assert.equal(JSON.stringify([capability, operation]), before, "inputs are never mutated");
  assert.deepEqual(capability, { capabilityId: "cap-1", nonce: "nonce-1", requestDigest: DIGEST });
  assert.deepEqual(operation, {
    effect: "write",
    idempotentByConstruction: true,
    key: "cap-1",
  });
});

test("an object carrying no capability identity fields is refused as unknown-capability", () => {
  const store = new Map();
  for (const value of [{}, { note: "not a capability" }, { capabilityId: undefined }]) {
    const refusal = admitWrite(value, DIGEST, store, writeOp());
    assert.equal(refusal.ok, false);
    assert.equal(refusal.reasonCode, CODES.UNKNOWN_CAPABILITY);
    assert.equal(refusal.reasonCode, "unknown-capability");
  }
  assert.equal(store.size, 0);
});

// CRY-06 / INV-20: a read nonce is refused inside the validity window when the cache survived,
// and the entry is forgotten after exp.
test("admitRead keeps the expiry-bounded CRY-06 rule (INV-20)", () => {
  const store = new Map();
  const first = admitRead("read-nonce-1", DIGEST, store, 1000, 2000);
  assert.deepEqual({ ...first }, { ok: true, key: "read-nonce-1" });
  assert.ok(Object.isFrozen(first));
  assert.equal(store.size, 1);

  const insideWindow = admitRead("read-nonce-1", DIGEST, store, 1500, 2000);
  assert.deepEqual({ ...insideWindow }, { ok: false, reasonCode: CODES.NONCE_REPLAYED });
  assert.equal(insideWindow.reasonCode, "nonce-replayed");
  assert.ok(Object.isFrozen(insideWindow));

  const boundary = admitRead("read-nonce-1", DIGEST, store, 2000, 2000);
  assert.equal(boundary.reasonCode, CODES.NONCE_REPLAYED, "the window is inclusive at exp");

  const afterExp = admitRead("read-nonce-1", DIGEST, store, 2001, 2000);
  assert.equal(afterExp.ok, true, "the entry is forgotten after exp");

  // A lost cache inside the window does not refuse a read (expiry is the outer bound).
  const lostCache = admitRead("read-nonce-2", DIGEST, new Map(), 1000, 2000);
  assert.equal(lostCache.ok, true);

  // Malformed read inputs refuse without throwing.
  const malformed = [
    ["null nonce", () => admitRead(null, DIGEST, new Map(), 1000, 2000)],
    ["empty nonce", () => admitRead("", DIGEST, new Map(), 1000, 2000)],
    ["string digest", () => admitRead("n", 1, new Map(), 1000, 2000)],
    ["non-Map store", () => admitRead("n", DIGEST, {}, 1000, 2000)],
    ["non-number now", () => admitRead("n", DIGEST, new Map(), "1000", 2000)],
    ["non-number exp", () => admitRead("n", DIGEST, new Map(), 1000, null)],
  ];
  for (const [id, call] of malformed) {
    let refusal;
    assert.doesNotThrow(() => {
      refusal = call();
    }, id);
    assert.equal(refusal.ok, false, id);
    assert.equal(refusal.reasonCode, CODES.MALFORMED_INPUT, id);
    assert.ok(Object.isFrozen(refusal), id);
  }
});
