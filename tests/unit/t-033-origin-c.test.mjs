// Unit tests for the T-033 Origin C transport peer page, its hosted layer/fixture copies and
// the `links.json` wiring of the fixed A→B→C path (spec S4 / T-033; CON-03, CON-11; S-b).
// Runner: node --test tests/unit/t-033-origin-c.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { transportRows } from "../../scenario/origin-c/transport-model.js";
import { resolveFixedPath } from "../../scenario/origin-c/fixed-path.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE_DIR = path.join(ROOT, "scenario", "fixtures");
const ORIGIN_C = path.join(ROOT, "scenario", "origin-c");
const ORIGIN_C_FIXTURES = path.join(ORIGIN_C, "fixtures");
const ORIGIN_C_LAYER = path.join(ORIGIN_C, "layer");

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

const PAGE_SOURCES = Object.freeze([
  "index.html",
  "site.js",
  "app.js",
  "wiring.js",
  "transport-model.js",
  "transport.js",
  "peer.js",
  "fixed-path.js",
]);

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

test("the origin-c layer and fixture copies are byte-identical to core/, adapters/ and scenario/fixtures", async () => {
  for (const rel of LAYER_FILES) {
    const [source, copy] = await Promise.all([
      readFile(path.join(ROOT, rel)),
      readFile(path.join(ORIGIN_C_LAYER, rel)),
    ]);
    assert.equal(copy.equals(source), true, `scenario/origin-c/layer/${rel} is byte-identical to ${rel}`);
  }
  for (const rel of LAYER_FILES) {
    const text = await readFile(path.join(ORIGIN_C_LAYER, rel), "utf8");
    const specified = [...text.matchAll(/(?:from|import)\s+["'](\.[^"']+)["']/g)].map((match) => match[1]);
    for (const spec of specified) {
      if (!/\.(?:js|mjs)$/.test(spec)) continue;
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      const [source, copy] = await Promise.all([
        readFile(path.join(ROOT, resolved)),
        readFile(path.join(ORIGIN_C_LAYER, resolved)),
      ]);
      assert.equal(copy.equals(source), true, `${rel}: relative import ${spec} resolves to a byte-identical layer module`);
    }
  }
  for (const file of FIXTURE_FILES) {
    const [source, copy] = await Promise.all([
      readFile(path.join(FIXTURE_DIR, file)),
      readFile(path.join(ORIGIN_C_FIXTURES, file)),
    ]);
    assert.equal(copy.equals(source), true, `scenario/origin-c/fixtures/${file} is byte-identical to scenario/fixtures/${file}`);
  }
});

test("the transport view renders public values and masks the internal field without carrying its value", async () => {
  const transport = await readJson(path.join(FIXTURE_DIR, "origin-c-transport.json"));
  const rows = transportRows(transport);
  assert.equal(rows.length, transport.fields.length, "every transport field has one row");
  for (const field of transport.fields) {
    const row = rows.find((entry) => entry.id === field.id);
    assert.deepEqual([...row.labels], field.label, `${field.id}: declared label names`);
    if (field.label.length === 1 && field.label[0] === "public") {
      assert.equal(row.masked, false, `${field.id}: public field is visible`);
      assert.equal(row.value, field.value, `${field.id}: public value kept`);
    } else {
      assert.equal(row.masked, true, `${field.id}: protected field masked`);
      assert.equal(row.value, null, `${field.id}: protected value not carried`);
    }
  }
  assert.equal(JSON.stringify(rows).includes("two crews available in Testville"), false);
});

test("links.json wiring resolves the fixed A→B→C path to two distinct peer origins", async () => {
  const [linksA, linksB] = await Promise.all([
    readJson(path.join(ROOT, "scenario", "origin-a", "links.json")),
    readJson(path.join(ROOT, "scenario", "origin-b", "links.json")),
  ]);
  const pathResult = resolveFixedPath({
    linksA,
    linksB,
    originA: "https://agent-sovereignty-origin-a.pages.dev",
    originB: "https://agent-sovereignty-origin-b.pages.dev",
    networkA: "sovereign_wallet",
    networkB: "relocation_service",
  });
  assert.equal(pathResult.ok, true);
  assert.equal(pathResult.peerB.identity, "https://agent-sovereignty-origin-b.pages.dev/relocation_service");
  assert.equal(pathResult.peerC.identity, "https://agent-sovereignty-origin-c.pages.dev/transport_company");
  assert.notEqual(pathResult.peerB.origin, pathResult.peerC.origin);
  assert.notEqual(pathResult.peerB.origin, "https://agent-sovereignty-origin-a.pages.dev");
});

test("the Origin C page keeps the assistant mount and wires its hosted layer without escaping the origin", async () => {
  const html = await readFile(path.join(ORIGIN_C, "index.html"), "utf8");
  assert.ok(html.includes('id="assistant-status"'), "index.html keeps the assistant mount (CON-11)");
  assert.ok(html.includes('id="agent-app"'), "index.html keeps the agent mount (CON-11)");
  assert.ok(html.includes('src="site.js"'), "index.html still loads site.js (CON-11)");
  assert.match(html, /<section id="transport"/, "the transport peer panel is rendered");
  assert.match(html, /<section id="transport-peer"/, "the cross-origin peer participant panel is rendered");
  const site = await readFile(path.join(ORIGIN_C, "site.js"), "utf8");
  assert.match(site, /class AssistantMount/, "site.js keeps the AssistantMount entry point");
  assert.ok(site.includes("./runtime/index.js"), "site.js still boots the reference runtime");
  assert.ok(site.includes("./app.js"), "site.js mounts the Origin C transport peer app");
  const wiring = await readFile(path.join(ORIGIN_C, "wiring.js"), "utf8");
  for (const adapter of ["policy-source", "enforcement", "consent", "delegation", "fail-closed", "llm-guard", "key-lifecycle"]) {
    assert.ok(
      wiring.includes(`./layer/adapters/${adapter}/index.js`),
      `wiring.js imports the hosted adapters/${adapter} through the byte-identical layer`,
    );
  }
  for (const file of PAGE_SOURCES) {
    const text = await readFile(path.join(ORIGIN_C, file), "utf8");
    assert.equal(/["']\.\.\/\.\.\/(?:core|adapters)\//.test(text), false, `${file}: no import escapes the origin root`);
    assert.equal(/<canvas\b/i.test(text), false, `${file}: no canvas graph renderer`);
    assert.equal(/<svg\b/i.test(text), false, `${file}: no svg graph renderer`);
  }
  const transport = await readJson(path.join(FIXTURE_DIR, "origin-c-transport.json"));
  for (const field of transport.fields) {
    if (field.label.includes("public") && field.label.length === 1) continue;
    for (const file of PAGE_SOURCES) {
      const text = await readFile(path.join(ORIGIN_C, file), "utf8");
      assert.equal(text.includes(String(field.value)), false, `${file} embeds no protected fixture value`);
    }
  }
});
