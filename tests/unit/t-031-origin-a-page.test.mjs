// Unit tests for the T-031 Origin A wallet UI and single-turn timeline inspector (spec S2).
// Clauses: plan.md:1624 (T-031), S-c plan.md:1743 and S-q plan.md:1757 (single-turn timeline plus
// a decision list; no multi-hop graph view, no animation, no general graph renderer), E2E-SCN-01
// plan.md:1832 (visible single-turn flow), SEC-OBS-02 plan.md:221 (DOM snapshot contains no
// protected value), constitution.md §2.VI (observability never discloses a labelled value).
// Runner: node --test tests/unit/t-031-origin-a-page.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { walletRows } from "../../scenario/origin-a/wallet-model.js";
import { buildTurnPlan, turnView, TURN_ID } from "../../scenario/origin-a/turn-model.js";
import { loadPolicyFromManifest } from "../../adapters/policy-source/index.js";
import { mediate } from "../../core/policy/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE_DIR = path.join(ROOT, "scenario", "fixtures");
const ORIGIN_A = path.join(ROOT, "scenario", "origin-a");
const ORIGIN_A_FIXTURES = path.join(ORIGIN_A, "fixtures");
const ORIGIN_A_LAYER = path.join(ORIGIN_A, "layer");

// The page sources of origin A (never the byte-identical fixtures or layer copies).
const PAGE_SOURCES = Object.freeze([
  "index.html",
  "site.js",
  "app.js",
  "wallet.js",
  "wallet-model.js",
  "inspector.js",
  "turn-model.js",
  "wiring.js",
]);

// The exact layer closure the Origin A browser path imports (core/ and adapters/ modules).
const LAYER_FILES = Object.freeze([
  "adapters/consent/index.js",
  "adapters/delegation/index.js",
  "adapters/enforcement/channels.js",
  "adapters/enforcement/index.js",
  "adapters/enforcement/refusal.js",
  "adapters/enforcement/state.js",
  "adapters/fail-closed/index.js",
  "adapters/key-lifecycle/certificate.js",
  "adapters/key-lifecycle/index.js",
  "adapters/key-lifecycle/reasons.js",
  "adapters/key-lifecycle/registry.js",
  "adapters/key-lifecycle/session.js",
  "adapters/llm-guard/index.js",
  "adapters/policy-source/index.js",
  "core/attenuation/biscuit-core.js",
  "core/attenuation/digest.js",
  "core/attenuation/index.js",
  "core/contracts.js",
  "core/crypto/trust-model.js",
  "core/labels/index.js",
  "core/observability/index.js",
  "core/policy/index.js",
  "core/policy/write-gate.js",
  "core/receipts/index.js",
  "core/revocation/index.js",
  "core/revocation/list.js",
  "core/vault/index.js",
]);

const FIXTURE_FILES = Object.freeze([
  "index.js",
  "manifest.json",
  "origin-a-wallet.json",
  "origin-b-relocation.json",
  "origin-c-transport.json",
  "policy-declarations.json",
]);

const PUBLIC_LABEL = Object.freeze(["public"]);

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function readBytes(file) {
  return readFile(file);
}

/** The protected (non-public) values of one fixture document, as strings. */
function protectedValuesOf(document) {
  return document.fields
    .filter((field) => !(field.label.length === 1 && field.label[0] === PUBLIC_LABEL[0]))
    .map((field) => String(field.value));
}

/**
 * The protected values distinctive enough for a substring scan of a serialised view: a short
 * numeric value such as "2" (household_size) collides with unrelated text (a port, a CSS length),
 * so the masking of those fields is asserted structurally instead (test 3 and the browser test).
 */
function distinctiveProtectedValues() {
  return protectedValuesOf(...arguments).filter((value) => value.length >= 4);
}

function isMaskedField(field) {
  return !(field.label.length === 1 && field.label[0] === PUBLIC_LABEL[0]);
}

async function turnInputs() {
  const [wallet, relocation, policyDeclarations, fixtureManifest, siteManifest] = await Promise.all([
    readJson(path.join(FIXTURE_DIR, "origin-a-wallet.json")),
    readJson(path.join(FIXTURE_DIR, "origin-b-relocation.json")),
    readJson(path.join(FIXTURE_DIR, "policy-declarations.json")),
    readJson(path.join(FIXTURE_DIR, "manifest.json")),
    readJson(path.join(ORIGIN_A, "agent-manifest.json")),
  ]);
  return { wallet, relocation, policyDeclarations, fixtureManifest, siteManifest };
}

test("the origin-a fixture copies are byte-identical to scenario/fixtures and loadable from the origin", async () => {
  const listed = await readJson(path.join(ORIGIN_A_FIXTURES, "manifest.json"));
  assert.equal(listed.domain, "relocation", "the hosted fixture manifest is the synthetic relocation manifest");
  assert.equal(listed.personal_data, false, "the hosted fixtures declare no personal data");
  for (const file of FIXTURE_FILES) {
    const [source, copy] = await Promise.all([
      readBytes(path.join(FIXTURE_DIR, file)),
      readBytes(path.join(ORIGIN_A_FIXTURES, file)),
    ]);
    assert.equal(copy.equals(source), true, `scenario/origin-a/fixtures/${file} is byte-identical to scenario/fixtures/${file}`);
  }
  // The hosted fixture index resolves every document relative to itself (the origin's own copy).
  const hosted = await import(pathToFileURL(path.join(ORIGIN_A_FIXTURES, "index.js")).href);
  for (const file of [hosted.MANIFEST_FILE, ...Object.values(hosted.DOCUMENT_FILES)]) {
    const url = hosted.fixtureUrl(file);
    assert.equal(url.startsWith(pathToFileURL(ORIGIN_A_FIXTURES).href), true, `${file} resolves inside scenario/origin-a/fixtures`);
    const document = await readJson(fileURLToPath(url));
    assert.equal(document.version, 1, `${file} loads as version 1 from the origin copy`);
  }
});

test("the origin-a layer copies are byte-identical to core/ and adapters/ and cover every relative import", async () => {
  for (const rel of LAYER_FILES) {
    const [source, copy] = await Promise.all([
      readBytes(path.join(ROOT, rel)),
      readBytes(path.join(ORIGIN_A_LAYER, rel)),
    ]);
    assert.equal(copy.equals(source), true, `scenario/origin-a/layer/${rel} is byte-identical to ${rel}`);
  }
  // Every relative import of a copied module resolves inside the layer (the closure is complete).
  for (const rel of LAYER_FILES) {
    const text = await readFile(path.join(ORIGIN_A_LAYER, rel), "utf8");
    const specified = [...text.matchAll(/(?:from|import)\s+["'](\.[^"']+)["']/g)].map((match) => match[1]);
    for (const spec of specified) {
      if (!/\.(?:js|mjs)$/.test(spec)) continue; // comments name the wasm and non-module tokens
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      const copy = await readBytes(path.join(ORIGIN_A_LAYER, resolved));
      const source = await readBytes(path.join(ROOT, resolved));
      assert.equal(copy.equals(source), true, `${rel}: relative import ${spec} resolves to a byte-identical layer module`);
    }
  }
});

test("the wallet view lists every field with its labels and renders no protected value", async () => {
  const wallet = await readJson(path.join(FIXTURE_DIR, "origin-a-wallet.json"));
  const rows = walletRows(wallet);
  assert.equal(rows.length, wallet.fields.length, "every wallet field has one row");
  assert.deepEqual(
    rows.map((row) => row.id),
    wallet.fields.map((field) => field.id),
    "rows keep the declared field order",
  );
  for (const field of wallet.fields) {
    const row = rows.find((entry) => entry.id === field.id);
    assert.deepEqual([...row.labels], field.label, `${field.id}: the declared label names are shown`);
    if (isMaskedField(field)) {
      assert.equal(row.masked, true, `${field.id}: a non-public field is masked`);
      assert.equal(row.value, null, `${field.id}: a masked field carries no value`);
    } else {
      assert.equal(row.masked, false, `${field.id}: a public field is not masked`);
      assert.equal(row.value, field.value, `${field.id}: a public field keeps its value`);
    }
  }
  const serialised = JSON.stringify(rows);
  for (const value of distinctiveProtectedValues(wallet)) {
    assert.equal(serialised.includes(value), false, `the wallet view never carries the protected value ${JSON.stringify(value)}`);
  }
});

test("the single-turn plan covers every hop of the one turn with labels and the declared request shape", async () => {
  const { wallet, relocation, policyDeclarations, fixtureManifest } = await turnInputs();
  const origin = "https://agent-sovereignty-origin-a.pages.dev";
  const peerOrigin = "https://agent-sovereignty-origin-b.pages.dev";
  const plan = buildTurnPlan({
    wallet,
    relocation,
    policyDeclarations,
    origin,
    peerOrigin,
    labelOrder: fixtureManifest.labelVocabulary,
  });
  assert.deepEqual(
    plan.map((hop) => hop.id),
    ["read:public", "read:internal", "read:pii", "share:public", "share:internal", "share:pii"],
    "the one turn is the wallet read then the share hop, grouped by declared label in vocabulary order",
  );
  const byId = new Map(plan.map((hop) => [hop.id, hop]));
  assert.deepEqual([...byId.get("read:public").fields], ["service_tier", "destination_city"]);
  assert.deepEqual([...byId.get("read:internal").fields], ["move_date", "household_size"]);
  assert.deepEqual(
    [...byId.get("read:pii").fields],
    [
      "full_name",
      "date_of_birth",
      "email",
      "phone",
      "current_address",
      "destination_address",
      "identity_document_id",
      "household_income",
    ],
  );
  assert.deepEqual([...byId.get("share:public").fields], ["destination_city"]);
  assert.deepEqual([...byId.get("share:internal").fields], ["move_date", "household_size"]);
  assert.deepEqual([...byId.get("share:pii").fields], ["full_name"]);
  for (const hop of plan) {
    assert.equal(hop.from, "sovereign_wallet", `${hop.id}: the hop starts at origin A`);
    assert.equal(hop.operation, hop.kind, `${hop.id}: the mediation operation names the hop kind`);
    assert.equal(hop.action, "quote", `${hop.id}: the declared action shapes the request`);
    assert.equal(hop.intentId, `${TURN_ID}:${hop.id}`, `${hop.id}: the mediable intent id is attributable and unique`);
    assert.ok(hop.payloadRef.startsWith("ref:"), `${hop.id}: the payload is a reference, never a value`);
    if (hop.kind === "read") {
      assert.equal(hop.to, "sovereign_wallet", `${hop.id}: a read stays on origin A`);
      assert.equal(hop.destinationOrigin, origin, `${hop.id}: a read is destined to origin A`);
      assert.equal(hop.purpose, "local_answer", `${hop.id}: the read purpose is the declared one`);
    } else {
      assert.equal(hop.to, "relocation_service", `${hop.id}: the share hop targets origin B`);
      assert.equal(hop.destinationOrigin, peerOrigin, `${hop.id}: the share destination is the resolved peer origin`);
      assert.equal(hop.purpose, "relocation_quote", `${hop.id}: the share purpose is the declared one`);
    }
  }
  const planText = JSON.stringify(plan);
  for (const value of distinctiveProtectedValues(wallet)) {
    assert.equal(planText.includes(value), false, "the turn plan names labels and fields only, never a value");
  }
});

test("the inspector lists each hop of the one turn with its labels, decision and receipt", async () => {
  const { wallet, relocation, policyDeclarations, fixtureManifest, siteManifest } = await turnInputs();
  const plan = buildTurnPlan({
    wallet,
    relocation,
    policyDeclarations,
    origin: "https://agent-sovereignty-origin-a.pages.dev",
    peerOrigin: "https://agent-sovereignty-origin-b.pages.dev",
    labelOrder: fixtureManifest.labelVocabulary,
  });
  const policy = loadPolicyFromManifest(siteManifest);
  assert.equal(policy.ok, true, "origin A's published manifest declares the policy through the additive key");
  const decisions = plan.map((hop, index) => {
    const result = mediate(policy.policy, {
      operation: hop.operation,
      destinationOrigin: hop.destinationOrigin,
      action: hop.action,
      purpose: hop.purpose,
      labels: hop.labels,
      intentId: hop.intentId,
      payloadRef: hop.payloadRef,
    });
    const receipt =
      result.decision === "require_consent"
        ? {
            record: { sequence: index },
            signedReceipt: { canonical: "{}", signature: "sig-" + index },
            unsignedReason: null,
          }
        : { record: { sequence: index }, signedReceipt: { canonical: "{}", signature: "sig-" + index }, unsignedReason: null };
    return { hop, result, consent: result.decision === "require_consent" ? "allow" : null, receipt };
  });
  const view = turnView({ turnId: TURN_ID, decisions });
  assert.equal(view.complete, true, "the view is complete once every hop was decided");
  assert.deepEqual(
    view.hops.map((hop) => hop.decision),
    ["allow", "require_consent", "deny", "allow", "require_consent", "deny"],
    "each hop carries the decision core/policy returned",
  );
  assert.deepEqual(
    view.hops.map((hop) => hop.reasonCode),
    ["policy-allow", "policy-require-consent", "default-deny", "policy-allow", "policy-require-consent", "policy-deny"],
    "each hop carries the policy reason code",
  );
  assert.equal(view.decisions.length, view.hops.length, "the decision list has one row per decision of the turn");
  for (const [index, hop] of view.hops.entries()) {
    const row = view.decisions[index];
    assert.equal(hop.id, plan[index].id, "the timeline keeps the hop order of the turn");
    assert.deepEqual([...hop.labels], plan[index].labels, `${hop.id}: the hop shows its label names`);
    assert.deepEqual([...hop.fields], plan[index].fields, `${hop.id}: the hop shows its field names`);
    assert.deepEqual([...hop.labelsInvolved], plan[index].labels, `${hop.id}: the hop shows the labels involved`);
    assert.ok(hop.receipt && hop.receipt.signature === "sig-" + index, `${hop.id}: the hop carries its receipt`);
    assert.equal(row.hopId, hop.id, "the decision list row names its hop");
    assert.equal(row.decision, hop.decision, "the decision list row repeats the hop decision");
    assert.equal(row.receipt.sequence, index, "the decision list row carries the receipt sequence");
    assert.equal(row.consent, hop.consent, "the decision list row carries the consent answer when one was asked");
  }
  const serialised = JSON.stringify(view);
  for (const value of distinctiveProtectedValues(wallet)) {
    assert.equal(serialised.includes(value), false, "the inspector view never carries a protected value");
  }
});

test("the inspector is a single-turn timeline plus a decision list: no graph renderer and no animation", async () => {
  const html = await readFile(path.join(ORIGIN_A, "index.html"), "utf8");
  assert.match(html, /<ol id="turn-timeline"/, "the timeline is an ordered list");
  assert.match(html, /<ul id="decision-list"/, "the decision list is an unordered list");
  assert.match(html, /<section id="wallet"/, "the page has a wallet panel");
  assert.match(html, /<section id="inspector"/, "the page has one inspector panel");
  const forbidden = [
    { pattern: /<canvas\b/i, reason: "no canvas graph renderer" },
    { pattern: /<svg\b/i, reason: "no svg graph renderer" },
    { pattern: /<animate\b/i, reason: "no animation element" },
    { pattern: /requestAnimationFrame/, reason: "no animation frame loop" },
    { pattern: /setInterval\s*\(/, reason: "no polling loop" },
    { pattern: /@keyframes/, reason: "no keyframe animation" },
    { pattern: /\banimation\s*:/, reason: "no animation property" },
    { pattern: /\btransition\s*:/, reason: "no transition property" },
    { pattern: /graph\.gen/, reason: "no general graph renderer module" },
  ];
  for (const file of PAGE_SOURCES) {
    const text = await readFile(path.join(ORIGIN_A, file), "utf8");
    for (const { pattern, reason } of forbidden) {
      assert.equal(pattern.test(text), false, `${file}: ${reason}`);
    }
  }
});

test("the page keeps the assistant mount and wires every adapter through the hosted layer", async () => {
  const html = await readFile(path.join(ORIGIN_A, "index.html"), "utf8");
  assert.ok(html.includes('id="assistant-status"'), "index.html keeps the assistant status mount (CON-11)");
  assert.ok(html.includes('id="agent-app"'), "index.html keeps the agent mount (CON-11)");
  assert.ok(html.includes('src="site.js"'), "index.html still loads site.js (CON-11)");
  const site = await readFile(path.join(ORIGIN_A, "site.js"), "utf8");
  assert.match(site, /class AssistantMount/, "site.js keeps the AssistantMount entry point");
  assert.ok(site.includes('./runtime/index.js'), "site.js still boots the reference runtime");
  assert.ok(site.includes("./app.js"), "site.js mounts the origin-A wallet and inspector");
  const wiring = await readFile(path.join(ORIGIN_A, "wiring.js"), "utf8");
  for (const adapter of [
    "policy-source",
    "enforcement",
    "consent",
    "delegation",
    "fail-closed",
    "llm-guard",
    "key-lifecycle",
  ]) {
    assert.ok(
      wiring.includes(`./layer/adapters/${adapter}/index.js`),
      `wiring.js imports the hosted adapters/${adapter} through the byte-identical layer`,
    );
  }
  // The page never imports core/ or adapters/ from outside the origin: the origin is self-contained.
  for (const file of PAGE_SOURCES) {
    const text = await readFile(path.join(ORIGIN_A, file), "utf8");
    assert.equal(/["']\.\.\/\.\.\/(?:core|adapters)\//.test(text), false, `${file}: no import escapes the origin root`);
  }
});

test("no page source embeds a protected fixture value", async () => {
  const wallet = await readJson(path.join(FIXTURE_DIR, "origin-a-wallet.json"));
  const protectedValues = distinctiveProtectedValues(wallet);
  assert.ok(protectedValues.length >= 9, "the wallet fixture declares distinctive protected values to check against");
  for (const file of PAGE_SOURCES) {
    const text = await readFile(path.join(ORIGIN_A, file), "utf8");
    for (const value of protectedValues) {
      assert.equal(text.includes(value), false, `${file} embeds no protected fixture value`);
    }
  }
});
