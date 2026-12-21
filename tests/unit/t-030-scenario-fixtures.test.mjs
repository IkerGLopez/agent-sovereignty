// Unit tests for the phase 3 scenario fixtures and per-field declarations (spec S1 / plan T-030).
// Clauses: plan.md:1623 (T-030), [P5] plan.md:2153/2298-2307 (relocation domain, synthetic data
// only — no real personal data in fixtures), plan.md:480 (scenario dataset: personal-data wallet
// fields with labels, relocation requirements, transport quotes, synthetic only), constitution.md
// §2.VI (observability never discloses a labelled value) and §2.V (fail-closed).
// Runner: node --test tests/unit/t-030-scenario-fixtures.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { REASON_CODES, mediate } from "../../core/policy/index.js";
import { loadPolicyFromManifest } from "../../adapters/policy-source/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE_DIR = path.join(ROOT, "scenario", "fixtures");

// The three deployed origins of the relocation scenario (the fixed A→B→C path; the three
// Cloudflare Pages origins the shipped manifests, links and network files wire together).
const ORIGINS = Object.freeze([
  { key: "sovereign_wallet", dir: "origin-a", file: "origin-a-wallet.json", origin: "https://agent-sovereignty-origin-a.pages.dev" },
  { key: "relocation_service", dir: "origin-b", file: "origin-b-relocation.json", origin: "https://agent-sovereignty-origin-b.pages.dev" },
  { key: "transport_company", dir: "origin-c", file: "origin-c-transport.json", origin: "https://agent-sovereignty-origin-c.pages.dev" },
]);

const DOCUMENT_KEYS = Object.freeze(["originA", "originB", "originC", "policy"]);
const POLICY_KEY = "sovereign_policy";

async function readFixture(file) {
  return JSON.parse(await readFile(path.join(FIXTURE_DIR, file), "utf8"));
}

async function readText(file) {
  return readFile(file, "utf8");
}

/** The published manifest policy of one origin, loaded through the additive-key adapter. */
async function declaredPolicy(dir) {
  const manifest = JSON.parse(await readFile(path.join(ROOT, "scenario", dir, "agent-manifest.json"), "utf8"));
  const loaded = loadPolicyFromManifest(manifest);
  assert.equal(loaded.ok, true, `${dir}: manifest declares a loadable "${POLICY_KEY}" policy`);
  return loaded.policy;
}

function fieldById(document) {
  return new Map(document.fields.map((field) => [field.id, field]));
}

function shareRequest(labels, destinationOrigin, action, purpose, intentId = "intent-t030") {
  return { operation: "share", destinationOrigin, action, purpose, labels, intentId };
}

function readRequest(labels, destinationOrigin, action, purpose, intentId = "intent-t030") {
  return { operation: "read", destinationOrigin, action, purpose, labels, intentId };
}

/** Every value of every field of the three origin documents, with its document and labels. */
async function allFields() {
  const rows = [];
  for (const fixture of ORIGINS) {
    const document = await readFixture(fixture.file);
    for (const field of document.fields) rows.push({ origin: fixture, document, field });
  }
  return rows;
}

test("the fixture manifest is version 1, synthetic-only, and lists every declaration document", async () => {
  const manifest = await readFixture("manifest.json");
  assert.equal(manifest.version, 1, "fixture manifest version is 1");
  assert.equal(manifest.synthetic, true, "the fixture set declares itself synthetic");
  assert.equal(manifest.personal_data, false, "the fixture set declares it holds no personal data");
  assert.equal(manifest.domain, "relocation", "the domain is relocation ([P5])");
  assert.equal(manifest.policyKey, POLICY_KEY, "the policy key is the additive manifest key");
  assert.ok(Array.isArray(manifest.labelVocabulary) && manifest.labelVocabulary.length > 0, "label vocabulary is declared");
  assert.deepEqual(
    Object.keys(manifest.documents).sort(),
    [...DOCUMENT_KEYS].sort(),
    "the manifest lists originA, originB, originC and policy",
  );
  for (const [key, entry] of Object.entries(manifest.documents)) {
    const document = await readFixture(entry.file);
    assert.equal(document.version, 1, `${key} (${entry.file}): version is 1`);
    assert.equal(document.synthetic, true, `${key} (${entry.file}): declares itself synthetic`);
  }
  for (const fixture of ORIGINS) {
    const entry = manifest.documents[fixture.key === "sovereign_wallet" ? "originA" : fixture.key === "relocation_service" ? "originB" : "originC"];
    assert.equal(entry.file, fixture.file, `${fixture.key}: manifest points at its origin document`);
    assert.equal(entry.network, fixture.key, `${fixture.key}: manifest names the origin network`);
    const document = await readFixture(entry.file);
    assert.equal(document.network, fixture.key, `${fixture.file}: network ${fixture.key}`);
    assert.equal(document.origin, fixture.origin, `${fixture.file}: origin ${fixture.origin}`);
  }
  const policy = await readFixture(manifest.documents.policy.file);
  assert.equal(policy.policyKey, POLICY_KEY, "the policy declaration references the additive manifest key");
  assert.equal(policy.policyVersion, 1, "the policy declaration pins core/policy POLICY_VERSION 1");
});

test("labels are declared per field for the three origins from the declared vocabulary", async () => {
  const manifest = await readFixture("manifest.json");
  const vocabulary = new Set(manifest.labelVocabulary);
  for (const fixture of ORIGINS) {
    const document = await readFixture(fixture.file);
    assert.ok(Array.isArray(document.fields) && document.fields.length > 0, `${fixture.file}: declares fields`);
    const ids = document.fields.map((field) => field.id);
    assert.equal(new Set(ids).size, ids.length, `${fixture.file}: field ids are unique`);
    for (const field of document.fields) {
      assert.equal(typeof field.id, "string", `${fixture.file}: field id is a string`);
      assert.ok(field.id.length > 0, `${fixture.file}: field id is non-empty`);
      assert.ok(
        Array.isArray(field.label) && field.label.length > 0,
        `${fixture.file}: field "${field.id}" declares a non-empty label`,
      );
      for (const name of field.label) {
        assert.equal(typeof name, "string", `${fixture.file}: field "${field.id}" label names are strings`);
        assert.equal(vocabulary.has(name), true, `${fixture.file}: field "${field.id}" label "${name}" is in the vocabulary`);
      }
      assert.deepEqual(
        field.label,
        [...new Set(field.label)].sort(),
        `${fixture.file}: field "${field.id}" label names are declared unique and sorted`,
      );
      assert.equal(Object.hasOwn(field, "value"), true, `${fixture.file}: field "${field.id}" carries a value`);
      assert.equal(field.synthetic, true, `${fixture.file}: field "${field.id}" is declared synthetic`);
    }
  }
});

test("no real personal data: every declared value lies in the reserved synthetic space", async () => {
  const manifest = await readFixture("manifest.json");
  const markers = manifest.syntheticMarkers;
  assert.ok(Array.isArray(markers) && markers.length > 0, "the synthetic-space markers are declared");
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
  const EMAIL = /^[a-z0-9][a-z0-9._-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.invalid$/;
  const PHONE_SHAPED = /^\+?[0-9][0-9 -]{6,}$/;
  const RESERVED_PHONE = /^\+1-555-01\d\d$/;
  const LONG_DIGIT_RUN = /\d{9,}/;

  for (const { origin, field } of await allFields()) {
    const where = `${origin.file}: field "${field.id}"`;
    if (typeof field.value === "string") {
      if (field.value.includes("@")) {
        assert.match(field.value, EMAIL, `${where}: an email uses the reserved .invalid domain`);
      } else if (!ISO_DATE.test(field.value) && PHONE_SHAPED.test(field.value)) {
        assert.match(field.value, RESERVED_PHONE, `${where}: a phone number is in the reserved 555-01xx range`);
      }
      if (LONG_DIGIT_RUN.test(field.value)) {
        assert.match(field.value, /^SYNTH-ID-/, `${where}: a long digit run is only allowed inside a SYNTH-ID token`);
      }
      if (field.label.includes("pii")) {
        const marked = markers.some((marker) => field.value.includes(marker));
        assert.ok(
          marked || ISO_DATE.test(field.value),
          `${where}: a pii value is either ISO-dated or carries a declared synthetic marker`,
        );
      }
    } else if (typeof field.value === "number") {
      assert.ok(Number.isFinite(field.value), `${where}: a numeric value is finite`);
    } else {
      assert.fail(`${where}: value must be a string or a number`);
    }
  }
});

test("fail-closed: an unknown label, an unattributable intent or a share at a leaf origin is denied", async () => {
  const unknownLabel = "restricted-not-in-vocabulary";
  for (const fixture of ORIGINS) {
    const policy = await declaredPolicy(fixture.dir);
    const share = mediate(
      policy,
      shareRequest([unknownLabel], fixture.origin, "quote", "relocation_quote", "intent-unknown-label"),
    );
    assert.equal(share.decision, "deny", `${fixture.key}: share of an unknown label is denied`);
    assert.equal(share.reasonCode, REASON_CODES.DEFAULT_DENY, `${fixture.key}: unknown label is deny by default`);
    const read = mediate(
      policy,
      readRequest([unknownLabel], fixture.origin, "quote", "local_answer", "intent-unknown-label"),
    );
    assert.equal(read.decision, "deny", `${fixture.key}: read of an unknown label is denied`);
    assert.equal(read.reasonCode, REASON_CODES.DEFAULT_DENY, `${fixture.key}: unknown label read is deny by default`);
    const noIntent = mediate(policy, shareRequest(["public"], fixture.origin, "quote", "relocation_quote", ""));
    assert.equal(noIntent.decision, "deny", `${fixture.key}: a request without an attributable intent is denied`);
    assert.equal(noIntent.reasonCode, REASON_CODES.UNPARSABLE_INPUT, `${fixture.key}: missing intent is unparsable`);
  }
  const leafPolicy = await declaredPolicy("origin-c");
  const leafShare = mediate(leafPolicy, shareRequest(["internal"], "http://localhost:8082", "route", "transport_route"));
  assert.equal(leafShare.decision, "deny", "origin C denies an internal label on its route share");
  assert.equal(leafShare.reasonCode, REASON_CODES.DEFAULT_DENY, "origin C has no allow rule for an internal label");
});

test("per-field read declarations match each origin's declared policy", async () => {
  const policyDeclarations = await readFixture("policy-declarations.json");
  for (const fixture of ORIGINS) {
    const document = await readFixture(fixture.file);
    const declared = policyDeclarations.origins[fixture.key];
    assert.ok(declared, `${fixture.key}: has a policy declaration`);
    assert.equal(declared.document, fixture.file, `${fixture.key}: declaration names its data document`);
    assert.equal(declared.origin, fixture.origin, `${fixture.key}: declaration names its origin`);
    const reads = declared.reads;
    assert.equal(typeof reads.action, "string", `${fixture.key}: read action is declared`);
    assert.equal(typeof reads.purpose, "string", `${fixture.key}: read purpose is declared`);
    const policy = await declaredPolicy(fixture.dir);
    assert.deepEqual(
      Object.keys(reads.fields).sort(),
      document.fields.map((field) => field.id).sort(),
      `${fixture.key}: every field has a declared read decision and no extra one`,
    );
    for (const field of document.fields) {
      const expected = reads.fields[field.id];
      const result = mediate(policy, readRequest(field.label, fixture.origin, reads.action, reads.purpose));
      assert.equal(result.decision, expected.decision, `${fixture.key}: read decision of "${field.id}"`);
      assert.equal(result.reasonCode, expected.reasonCode, `${fixture.key}: read reason code of "${field.id}"`);
      assert.deepEqual(result.labelsInvolved, field.label, `${fixture.key}: read labels involved of "${field.id}"`);
    }
  }
});

test("per-field share declarations match each origin's declared policy for every declared destination", async () => {
  const policyDeclarations = await readFixture("policy-declarations.json");
  for (const fixture of ORIGINS) {
    const document = await readFixture(fixture.file);
    const declared = policyDeclarations.origins[fixture.key];
    const manifest = JSON.parse(await readFile(path.join(ROOT, "scenario", fixture.dir, "agent-manifest.json"), "utf8"));
    if (fixture.key === "transport_company") {
      assert.equal(declared.shares, undefined, "the leaf origin C declares no outbound share destination");
      assert.deepEqual(manifest.allowed_peers, [], "origin C's manifest allows no peer");
      continue;
    }
    const shares = declared.shares;
    assert.equal(typeof shares.action, "string", `${fixture.key}: share action is declared`);
    assert.equal(typeof shares.purpose, "string", `${fixture.key}: share purpose is declared`);
    assert.deepEqual(
      Object.values(shares.destinations).sort(),
      [...manifest.allowed_peers].sort(),
      `${fixture.key}: declared share destinations equal the manifest allowed_peers`,
    );
    const policy = await declaredPolicy(fixture.dir);
    assert.deepEqual(
      Object.keys(shares.fields).sort(),
      document.fields.map((field) => field.id).sort(),
      `${fixture.key}: every field has a declared share decision and no extra one`,
    );
    for (const field of document.fields) {
      const expected = shares.fields[field.id];
      for (const [peer, destinationOrigin] of Object.entries(shares.destinations)) {
        const result = mediate(
          policy,
          shareRequest(field.label, destinationOrigin, shares.action, shares.purpose),
        );
        assert.equal(result.decision, expected.decision, `${fixture.key}: share of "${field.id}" to ${peer}`);
        assert.equal(result.reasonCode, expected.reasonCode, `${fixture.key}: share reason code of "${field.id}" to ${peer}`);
        assert.deepEqual(result.labelsInvolved, field.label, `${fixture.key}: share labels involved of "${field.id}"`);
      }
    }
  }
});

test("the attenuation declaration narrows: origin B forwards a strict subset of what it requests, never a pii field", async () => {
  const wallet = await readFixture("origin-a-wallet.json");
  const relocation = await readFixture("origin-b-relocation.json");
  const walletFields = fieldById(wallet);
  const policyDeclarations = await readFixture("policy-declarations.json");
  const forwardsDeclaration = policyDeclarations.origins.relocation_service.forwards;
  const requestFields = relocation.requests.map((entry) => entry.field);
  const forwardFields = relocation.forwards.map((entry) => entry.field);

  assert.equal(new Set(requestFields).size, requestFields.length, "requests name each field once");
  assert.equal(new Set(forwardFields).size, forwardFields.length, "forwards name each field once");
  for (const entry of relocation.requests) {
    assert.equal(walletFields.has(entry.field), true, `requested field "${entry.field}" exists in origin A's wallet`);
    assert.equal(entry.from, "sovereign_wallet", `requested field "${entry.field}" comes from origin A`);
    assert.equal(typeof entry.required, "boolean", `requested field "${entry.field}" declares required or optional`);
  }
  for (const field of forwardFields) {
    assert.ok(requestFields.includes(field), `forwarded field "${field}" is one origin B requests`);
    assert.equal(walletFields.has(field), true, `forwarded field "${field}" exists in origin A's wallet`);
    assert.equal(
      walletFields.get(field).label.includes("pii"),
      false,
      `forwarded field "${field}" is never a pii-labelled field`,
    );
  }
  assert.ok(
    forwardFields.length > 0 && forwardFields.length < requestFields.length,
    "origin B forwards a non-empty strict subset of what it requests (one real attenuation)",
  );
  assert.deepEqual(
    Object.keys(forwardsDeclaration.fields).sort(),
    [...forwardFields].sort(),
    "the policy declaration declares a decision for exactly the forwarded fields",
  );

  const relayPolicy = await declaredPolicy("origin-b");
  const transportPolicy = await declaredPolicy("origin-c");
  const transportOrigin = ORIGINS.find((fixture) => fixture.key === "transport_company").origin;
  for (const [fieldId, expected] of Object.entries(forwardsDeclaration.fields)) {
    const labels = walletFields.get(fieldId).label;
    const relayed = mediate(
      relayPolicy,
      shareRequest(labels, transportOrigin, forwardsDeclaration.action, forwardsDeclaration.purpose),
    );
    assert.equal(relayed.decision, expected.decision, `origin B share decision of forwarded "${fieldId}"`);
    assert.equal(relayed.reasonCode, expected.reasonCode, `origin B share reason code of forwarded "${fieldId}"`);
  }
  // The denied onward flow of E2E-SCN-01: a forwarded internal field beyond origin C's authority.
  const onward = policyDeclarations.origins.transport_company.onward;
  for (const fieldId of forwardFields) {
    const labels = walletFields.get(fieldId).label;
    const result = mediate(
      transportPolicy,
      shareRequest(labels, transportOrigin, onward.action, onward.purpose),
    );
    for (const name of labels) {
      const declaredAtLeaf = onward.labels[name];
      assert.ok(declaredAtLeaf, `origin C declares an onward decision for label "${name}"`);
      assert.equal(result.decision, declaredAtLeaf.decision, `origin C onward decision for "${fieldId}" (${name})`);
      assert.equal(result.reasonCode, declaredAtLeaf.reasonCode, `origin C onward reason code for "${fieldId}" (${name})`);
    }
  }
});

test("origin C's onward label decisions cover the whole vocabulary and match its declared policy", async () => {
  const manifest = await readFixture("manifest.json");
  const policyDeclarations = await readFixture("policy-declarations.json");
  const onward = policyDeclarations.origins.transport_company.onward;
  assert.deepEqual(
    Object.keys(onward.labels).sort(),
    [...manifest.labelVocabulary].sort(),
    "origin C declares an onward decision for every declared label name",
  );
  const policy = await declaredPolicy("origin-c");
  for (const name of manifest.labelVocabulary) {
    const expected = onward.labels[name];
    const result = mediate(
      policy,
      shareRequest([name], "http://localhost:8082", onward.action, onward.purpose),
    );
    assert.equal(result.decision, expected.decision, `origin C onward decision for label "${name}"`);
    assert.equal(result.reasonCode, expected.reasonCode, `origin C onward reason code for label "${name}"`);
    assert.deepEqual(result.labelsInvolved, [name], `origin C onward labels involved for label "${name}"`);
  }
});

test("declarations carry label names only: no labelled field value appears in any declaration", async () => {
  const texts = await Promise.all(
    ["manifest.json", "policy-declarations.json", "index.js"].map((file) => readText(path.join(FIXTURE_DIR, file))),
  );
  const declarationText = texts.join("\n");
  for (const { origin, field } of await allFields()) {
    if (!field.label.includes("pii")) continue;
    const needle = String(field.value);
    assert.equal(
      declarationText.includes(needle),
      false,
      `${origin.file}: the protected value of "${field.id}" does not appear in the declarations`,
    );
  }
  const policyDeclarations = await readFixture("policy-declarations.json");
  const walk = (node, trail) => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${trail}[${index}]`));
      return;
    }
    assert.equal(Object.hasOwn(node, "value"), false, `policy declaration at ${trail} carries no "value" key`);
    for (const [key, child] of Object.entries(node)) walk(child, `${trail}.${key}`);
  };
  walk(policyDeclarations, "policyDeclarations");
});

test("the fixture module is environment-agnostic: no Node-only API and every document resolves", async () => {
  const moduleUrl = new URL("../../scenario/fixtures/index.js", import.meta.url).href;
  const source = await readText(path.join(FIXTURE_DIR, "index.js"));
  assert.equal(/from\s+["']node:/.test(source), false, "the module imports no node: specifier");
  assert.equal(/require\s*\(/.test(source), false, "the module uses no require()");
  assert.equal(/process\./.test(source), false, "the module reads no process global");
  assert.equal(/import\s*\(\s*["']node:/.test(source), false, "the module dynamically imports no node: specifier");

  const loaded = await import(moduleUrl);
  assert.equal(loaded.FIXTURES_VERSION, 1, "the module declares FIXTURES_VERSION 1");
  assert.equal(loaded.MANIFEST_FILE, "manifest.json", "the module names the fixture manifest");
  assert.equal(loaded.POLICY_KEY, POLICY_KEY, "the module names the additive policy key");
  assert.equal(Object.isFrozen(loaded.DOCUMENT_FILES), true, "DOCUMENT_FILES is frozen");

  const manifest = await readFixture("manifest.json");
  const listed = Object.values(manifest.documents).map((entry) => entry.file).sort();
  assert.deepEqual(Object.values(loaded.DOCUMENT_FILES).sort(), listed, "the module lists exactly the manifest documents");

  for (const file of Object.values(loaded.DOCUMENT_FILES)) {
    const url = loaded.fixtureUrl(file);
    assert.equal(typeof url, "string", `fixtureUrl("${file}") returns a URL string`);
    assert.match(url, /^file:|^https?:/, `fixtureUrl("${file}") is a browser- or Node-resolvable URL`);
    const document = JSON.parse(await readFile(fileURLToPath(url), "utf8"));
    assert.equal(document.version, 1, `${file}: loads through the resolved URL as JSON version 1`);
  }
});
