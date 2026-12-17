// IT-CRY-10 — a freshly certified session holds no grant: it is denied on every protected
// operation (spec S9 / T-028, CRY-10, INV-26).
// Clauses: CRY-10 (plan.md:417), catalogue IT-CRY-10 (plan.md:1865), `[P8]` condition
// (plan.md:476, 2157), CRY-08's honest limit `[L20]`; contracts: docs/contracts.md INV-26 and
// §4 `[L20]`, INV-4 (deny by default), INV-3 (exactly one of the five decisions).
//
// What is proven: a session that holds a valid, verified session certificate and NO grant is
// denied on every protected operation — `engine.resolveRemote`, `engine.resolveMcp`, the
// `window.fetch` catch-all, the returned `sly_data` re-filter, the persistence guard, all five
// policy decisions under an empty policy, and the MCP write gate. Only an explicit grant (a
// policy rule or a capability) permits an operation, never the certificate; the certificate path
// never reads a certificate as permission (`adapters/key-lifecycle` imports no policy module).
//
// Offline in Node against the vendored, unmodified runtime; no network, no dependency.
// Runner: node --test tests/integration/cry-10.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { DECISIONS } from "../../core/contracts.js";
import { admitWrite, mediate } from "../../core/policy/index.js";
import {
  CALLER_SLY_DATA,
  FIELD_LABELS,
  LABELLED_FIELD,
  LLM_ORIGIN,
  MCP_ORIGIN,
  MCP_URL,
  PEER_FOLDER,
  PEER_ORIGIN,
  PUBLIC_FIELD,
  PUBLIC_VALUE,
  ROOT,
  SITE,
  createFixture,
  rejectionOf,
} from "./helpers/mediation-harness.mjs";
import {
  CERTIFICATE_ACTION,
  CERTIFICATE_ORIGIN,
  NOW,
  createKeyFixture,
} from "./helpers/key-lifecycle-harness.mjs";
import {
  MediationRefusal,
  installEnforcement,
  installStorageGuard,
} from "../../adapters/enforcement/index.js";
import { installKeyLifecycle } from "../../adapters/key-lifecycle/index.js";

/** A declaration with no rule: every protected operation denies by default (INV-4). */
const EMPTY_POLICY = Object.freeze({ version: 1, rules: Object.freeze([]) });

const SITE_DESTINATIONS = Object.freeze([
  Object.freeze({ destinationOrigin: SITE, action: "resolve-top", purpose: "compose" }),
  Object.freeze({ destinationOrigin: LLM_ORIGIN, action: "infer", purpose: "compose" }),
]);

/** One protected request per decision of `DECISIONS`: each is reachable only with a grant. */
const GRANTING_RULES = Object.freeze({
  allow: Object.freeze([{ match: { operation: "read", destinationOrigin: PEER_ORIGIN }, decision: "allow" }]),
  deny: Object.freeze([{ match: { operation: "read", destinationOrigin: PEER_ORIGIN }, decision: "deny" }]),
  redact: Object.freeze([
    { match: { operation: "read", destinationOrigin: PEER_ORIGIN }, decision: "redact", redactFields: ["secret_score"] },
  ]),
  require_consent: Object.freeze([
    { match: { operation: "read", destinationOrigin: PEER_ORIGIN }, decision: "require_consent" },
  ]),
  require_proof: Object.freeze([
    { match: { operation: "read", destinationOrigin: PEER_ORIGIN }, decision: "require_proof" },
  ]),
});

function protectedRequest(intentId) {
  return Object.freeze({
    operation: "read",
    destinationOrigin: PEER_ORIGIN,
    labels: Object.freeze([]),
    action: "quote",
    purpose: "booking",
    intentId,
    payloadRef: "ref:cry-10-read",
  });
}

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

/** One fixture: the certified session (key lifecycle installed on the engine) plus enforcement. */
async function setupEmptyPolicy() {
  const fixture = createFixture({ policy: EMPTY_POLICY });
  const keyFixture = await createKeyFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  const engine = fixture.createEngine();
  // The page loads before the layer is installed (its own manifest and network artifact).
  await engine.loadTop();
  const loadedFetches = fixture.networkLog.length;
  const keyLifecycle = await installKeyLifecycle(engine, {
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
    endpoint: keyFixture.endpoint,
    fetchImpl: keyFixture.loader,
    registry: keyFixture.registry,
    intentId: "intent-cry-10",
    storage: { localStorage: createStorage() },
  });
  const certified = await keyLifecycle.certify({ now: NOW });
  assert.equal(certified.ok, true, "the fixture session must be certified: " + JSON.stringify(certified));
  const enforcement = installEnforcement(engine, {
    manifest: fixture.manifest,
    intentId: "intent-cry-10",
    fieldLabels: FIELD_LABELS,
    destinations: SITE_DESTINATIONS,
    // A caller may hand the certificate to the mediation install; it is never consulted as permission.
    certificate: certified.certificate,
    sessionKey: keyLifecycle.session.publicKeyJwk,
  });
  return {
    fixture,
    keyFixture,
    engine,
    keyLifecycle,
    certified,
    enforcement,
    loadedFetches,
    cleanup() {
      enforcement.uninstall();
      keyLifecycle.uninstall();
      globalThis.fetch = realFetch;
    },
  };
}

// --- every protected operation denies a certified session with no grant -------------------------

test("IT-CRY-10 a freshly certified session with no grant is denied on every protected operation", async () => {
  const context = await setupEmptyPolicy();
  const { fixture, engine, keyLifecycle, certified, enforcement, loadedFetches } = context;
  try {
    // The session really is certified: the verified binding names its key, one origin, one action.
    assert.equal(certified.authenticates, "session-key-only");
    assert.equal(certified.permission, null);
    assert.equal(certified.confersPermission, false);
    assert.equal(certified.keyBinding.sessionKeyThumbprint, keyLifecycle.session.thumbprint);
    assert.equal(certified.keyBinding.origin, CERTIFICATE_ORIGIN);
    assert.equal(certified.keyBinding.action, CERTIFICATE_ACTION);

    // 1. engine.resolveRemote: pre-denied before any fetch leaves, zero peer fetches.
    const remoteError = await rejectionOf(engine.resolveRemote(PEER_FOLDER, [], undefined));
    assert.ok(remoteError instanceof MediationRefusal, "resolveRemote must refuse");
    assert.equal(remoteError.reasonCode, "default-deny");
    assert.equal(remoteError.message, "mediation refused: default-deny (resolve-remote to " + PEER_ORIGIN + ")");
    assert.deepEqual(fixture.urlsFor(PEER_ORIGIN), []);

    // 2. engine.resolveMcp: pre-denied, zero MCP fetches (no MCP write or read reaches the peer).
    const mcpError = await rejectionOf(engine.resolveMcp(MCP_URL));
    assert.ok(mcpError instanceof MediationRefusal, "resolveMcp must refuse");
    assert.equal(mcpError.reasonCode, "default-deny");
    assert.deepEqual(fixture.urlsFor(MCP_ORIGIN), []);
    assert.equal(engine._mcpClients, undefined);

    // 3. the window.fetch catch-all: a request with no mediated intent is refused, zero fetches.
    const fetchError = await rejectionOf(globalThis.fetch(SITE + "/agent-manifest.json"));
    assert.ok(fetchError instanceof MediationRefusal, "window.fetch must refuse");
    assert.equal(fetchError.reasonCode, "mediation-unattributed-request");
    // No destination can be opened at all under an empty policy (deny by default, INV-4).
    const opened = enforcement.open(protectedRequest("intent-cry-10-open"));
    assert.equal(opened.ok, false);
    assert.equal(opened.receipt.decision, "deny");
    assert.equal(opened.receipt.reasonCode, "default-deny");
    assert.equal(fixture.networkLog.length, loadedFetches, "a protected operation produced zero fetches");

    // 4. the returned sly_data re-filter: every field is dropped, nothing reaches the caller.
    const filtered = enforcement.filterSlyData(PEER_ORIGIN, CALLER_SLY_DATA);
    assert.deepEqual(filtered.slyData, {});
    assert.deepEqual(filtered.dropped, [PUBLIC_FIELD, LABELLED_FIELD]);
    for (const receipt of enforcement.receipts.filter((entry) => entry.kind === "field-refused")) {
      assert.equal(receipt.decision, "deny");
      assert.equal(receipt.reasonCode, "default-deny");
    }
    assert.equal(JSON.stringify(filtered).includes("public-1"), false);
    assert.equal(JSON.stringify(filtered).includes("secret-42"), false);

    // 5. the persistence guard: a write is refused before anything is stored.
    const localStorage = createStorage();
    const guard = installStorageGuard({
      policy: EMPTY_POLICY,
      intentId: "intent-cry-10-storage",
      origin: SITE,
      fieldLabels: FIELD_LABELS,
      localStorage,
    });
    try {
      assert.throws(
        () => localStorage.setItem(PUBLIC_FIELD, PUBLIC_VALUE),
        (error) => error instanceof MediationRefusal && error.reasonCode === "default-deny",
      );
      assert.equal(localStorage.data.size, 0);
      assert.equal(JSON.stringify(guard.records).includes(PUBLIC_VALUE), false);
    } finally {
      guard.uninstall();
    }

    // 6. each of the five decisions with an empty policy: the certificate grants none of them.
    const observed = [];
    for (const decision of DECISIONS) {
      const request = protectedRequest("intent-cry-10:" + decision);
      const granted = mediate({ version: 1, rules: GRANTING_RULES[decision] }, request);
      assert.equal(granted.decision, decision, "the " + decision + " decision is reachable with a grant");
      const withCertificate = mediate(EMPTY_POLICY, request, {
        certificate: certified.certificate,
        session: keyLifecycle.session,
      });
      assert.equal(withCertificate.decision, "deny", decision + " must be denied with an empty policy");
      assert.equal(withCertificate.reasonCode, "default-deny");
      assert.equal(withCertificate.intentId, "intent-cry-10:" + decision);
      assert.deepEqual(withCertificate.labelsInvolved, []);
      assert.deepEqual(withCertificate, mediate(EMPTY_POLICY, request), "the certificate never alters a decision");
      observed.push(withCertificate.decision);
    }
    assert.deepEqual([...new Set(observed)], ["deny"], "only deny is observable without a grant");
    assert.equal(DECISIONS.length, 5);

    // Nothing in the observability records echoes the certificate or a key byte (INV-13).
    const records = JSON.stringify([enforcement.receipts, enforcement.attributions, keyLifecycle.records]);
    assert.equal(records.includes(certified.certificate), false);
    assert.equal(records.includes(keyLifecycle.session.publicKeyJwk.x), false);
    assert.equal(fixture.networkLog.length, loadedFetches, "no protected operation reached the network");
  } finally {
    context.cleanup();
  }
});

// --- only an explicit grant, never the certificate, permits an operation ------------------------

test("IT-CRY-10 an explicit grant, never the certificate, permits an operation", async () => {
  const context = await setupEmptyPolicy();
  const { fixture, engine, keyLifecycle, certified, enforcement } = context;
  try {
    // The certificate alone permits nothing: the peer destination produces zero fetches.
    const before = await rejectionOf(engine.resolveRemote(PEER_FOLDER, [], undefined));
    assert.equal(before.reasonCode, "default-deny");
    assert.equal(fixture.urlsFor(PEER_ORIGIN).length, 0);

    // An explicit grant (one allow rule for this destination) admits the same certified session.
    enforcement.setPolicy({
      version: 1,
      rules: [{ match: { operation: "read", destinationOrigin: PEER_ORIGIN, action: "resolve-remote" }, decision: "allow" }],
    });
    const resolved = await engine.resolveRemote(PEER_FOLDER, [], undefined);
    assert.equal(typeof resolved, "object");
    assert.equal(fixture.urlsFor(PEER_ORIGIN).length > 0, true, "the granted destination is fetched");
    const fetchesWithGrant = fixture.urlsFor(PEER_ORIGIN).length;

    // Removing the grant denies the next request again: the certificate did not become a grant.
    enforcement.setPolicy(EMPTY_POLICY);
    const afterWithdrawal = await rejectionOf(engine.resolveRemote(PEER_FOLDER, [], undefined));
    assert.ok(afterWithdrawal instanceof MediationRefusal);
    assert.equal(afterWithdrawal.reasonCode, "default-deny");
    assert.equal(fixture.urlsFor(PEER_ORIGIN).length, fetchesWithGrant, "no fetch after the grant was withdrawn");

    // A session with a grant and NO certificate is still permitted: the grant, not the key, permits.
    assert.equal(keyLifecycle.session.thumbprint, certified.keyBinding.sessionKeyThumbprint);
    const request = protectedRequest("intent-cry-10-grant");
    const granting = { version: 1, rules: GRANTING_RULES.allow };
    assert.equal(mediate(granting, request).decision, "allow");
    assert.deepEqual(
      mediate(granting, request, { certificate: certified.certificate }),
      mediate(granting, request),
      "the certificate neither widens nor narrows an explicit grant",
    );
    const withoutCertificate = mediate(granting, request, { session: null, certificate: null });
    assert.equal(withoutCertificate.decision, "allow");
  } finally {
    context.cleanup();
  }
});

// --- the MCP write gate -------------------------------------------------------------------------

test("IT-CRY-10 the MCP write denies a certified session that holds no grant and the certificate never substitutes for a capability", async () => {
  const fixture = await createFixture({ policy: EMPTY_POLICY });
  const keyFixture = await createKeyFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  const engine = fixture.createEngine();
  const keyLifecycle = await installKeyLifecycle(engine, {
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
    endpoint: keyFixture.endpoint,
    fetchImpl: keyFixture.loader,
    registry: keyFixture.registry,
  });
  const granted = await keyLifecycle.certify({ now: NOW });
  assert.equal(granted.ok, true);
  const enforcement = installEnforcement(engine, {
    manifest: fixture.manifest,
    intentId: "intent-cry-10-write",
    fieldLabels: FIELD_LABELS,
    destinations: SITE_DESTINATIONS,
  });
  try {
    const store = new Map();
    const digest = "digest-it-cry-10-write";
    const writeOp = { effect: "write", idempotentByConstruction: true, key: "cap-it-cry-10-write" };

    // The certified session's certificate, presented as the write credential: refused, nothing stored.
    const asToken = admitWrite(granted.certificate, digest, store, writeOp);
    assert.equal(asToken.ok, false);
    assert.equal(asToken.reasonCode, "malformed-input");
    const asRecord = admitWrite(
      {
        certificate: granted.certificate,
        kid: granted.keyBinding.kid,
        origin: CERTIFICATE_ORIGIN,
        action: CERTIFICATE_ACTION,
        exp: granted.keyBinding.exp,
        authenticated: false,
      },
      digest,
      store,
      writeOp,
    );
    assert.equal(asRecord.ok, false);
    assert.equal(asRecord.reasonCode, "unknown-capability");
    const asProof = admitWrite(keyLifecycle.proof(), digest, store, writeOp);
    assert.equal(asProof.ok, false);
    assert.equal(asProof.reasonCode, "unknown-capability");
    assert.equal(store.size, 0, "a refused write records nothing");
    assert.equal(granted.certificate, keyLifecycle.certificate, "the certificate is not mutated by a refusal");

    // The runtime MCP write path is pre-denied under the empty policy: zero MCP fetches.
    const mcpError = await rejectionOf(engine.resolveMcp(MCP_URL));
    assert.ok(mcpError instanceof MediationRefusal);
    assert.equal(mcpError.reasonCode, "default-deny");
    assert.deepEqual(fixture.urlsFor(MCP_ORIGIN), []);
    assert.equal(engine._mcpClients, undefined);

    // An explicit capability (a grant with its own identifier and nonce) admits exactly one write.
    const capability = { capabilityId: "cap-it-cry-10-write", nonce: "nonce-it-cry-10-1", requestDigest: digest };
    const admitted = admitWrite(capability, digest, store, writeOp);
    assert.deepEqual(admitted, { ok: true, key: "cap-it-cry-10-write\u0000nonce-it-cry-10-1" });
    assert.equal(store.size, 1);
    const replayed = admitWrite(capability, digest, store, writeOp);
    assert.equal(replayed.ok, false);
    assert.equal(replayed.reasonCode, "nonce-replayed");
  } finally {
    enforcement.uninstall();
    keyLifecycle.uninstall();
    globalThis.fetch = realFetch;
  }
});

// --- structural: the certificate path is never consulted as permission ---------------------------

test("IT-CRY-10 the certificate path carries no policy decision: the adapter reads and exposes no permission", async () => {
  const dir = path.join(ROOT, "adapters", "key-lifecycle");
  const files = (await readdir(dir)).filter((name) => name.endsWith(".js")).sort();
  assert.ok(files.length >= 2, "the key-lifecycle adapter has implementation files");
  for (const file of files) {
    const raw = await readFile(path.join(dir, file), "utf8");
    // Comments are documentation, not code paths: strip them before the structural check.
    const source = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.equal(
      /from\s+["'][^"']*core\/policy/.test(source) || /\bmediate\s*\(/.test(source),
      false,
      file + " must not import or call the policy decision (the certificate is never a permission)",
    );
    assert.equal(
      /from\s+["'][^"']*adapters\/enforcement/.test(source),
      false,
      file + " must not depend on the mediation adapter",
    );
  }

  const fixture = await createFixture({ policy: EMPTY_POLICY });
  const keyFixture = await createKeyFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  const engine = fixture.createEngine();
  await engine.loadTop();
  const keyLifecycle = await installKeyLifecycle(engine, {
    origin: CERTIFICATE_ORIGIN,
    action: CERTIFICATE_ACTION,
    endpoint: keyFixture.endpoint,
    fetchImpl: keyFixture.loader,
    registry: keyFixture.registry,
  });
  try {
    // Before certification there is no proof (and no permission either): the key exists, the
    // binding does not.
    const uncertified = keyLifecycle.proof();
    assert.equal(uncertified.ok, false);
    assert.equal(uncertified.reasonCode, "certificate-missing");

    const certified = await keyLifecycle.certify({ now: NOW });
    assert.equal(certified.ok, true);

    // The controller exposes no permission API at all: only key-binding surfaces.
    for (const forbidden of ["permit", "permits", "mediate", "decide", "authorize", "grant", "policy", "isAllowed"]) {
      assert.equal(keyLifecycle[forbidden], undefined, "key lifecycle must expose no " + forbidden + " surface");
    }
    const proof = keyLifecycle.proof();
    assert.equal(proof.ok, true);
    assert.equal(proof.kind, "session-binding");
    assert.equal(proof.authenticates, "session-key-only");
    assert.equal(proof.permission, null);
    assert.equal(proof.confersPermission, false);
    for (const field of ["decision", "permits", "grant", "allowed"]) {
      assert.equal(Object.hasOwn(proof, field), false, "the session proof carries no " + field + " field");
    }
    assert.equal(proof.binding.sessionKeyThumbprint, keyLifecycle.session.thumbprint);
  } finally {
    keyLifecycle.uninstall();
    globalThis.fetch = realFetch;
  }
});
