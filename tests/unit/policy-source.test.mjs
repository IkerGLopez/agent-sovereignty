// Unit tests for adapters/policy-source — the declarative policy source (spec S1 / T-020).
// Catalogue: CT-TOL-01 and CT-TOL-02 with our keys present (plan.md:187, trace plan.md:319).
// Contracts: CON-10 (unknown manifest and network fields must not be rejected by any consumer);
// core/policy policy shape and INV-3..INV-7 (the loaded policy is evaluated by `mediate()`).
// Runner: node --test tests/unit/policy-source.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { REASON_CODES, mediate } from "../../core/policy/index.js";
import {
  POLICY_KEY,
  POLICY_SOURCE_REASON_CODES,
  loadPolicy,
  loadPolicyFromManifest,
  loadPolicyFromNetwork,
} from "../../adapters/policy-source/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function manifestPath(dir) {
  return path.join(ROOT, "scenario", dir, "agent-manifest.json");
}

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

function snapshot(value) {
  return JSON.stringify(value);
}

function req(overrides = {}) {
  return {
    operation: "read",
    destinationOrigin: "http://localhost:8082",
    labels: [],
    action: "quote",
    purpose: "compare",
    intentId: "intent-1",
    payloadRef: "ref:payload",
    ...overrides,
  };
}

const VALID_POLICY = Object.freeze({
  version: 1,
  rules: [
    { match: { operation: "read", labels: [] }, decision: "allow" },
    { match: { operation: "share", labels: ["pii"] }, decision: "deny" },
  ],
});

// Per origin: a request and the exact MediationResult the declared policy must produce.
const DECLARED_DECISIONS = {
  "origin-a": [
    [req(), { decision: "allow", reasonCode: REASON_CODES.POLICY_ALLOW, labelsInvolved: [], intentId: "intent-1" }],
    [
      req({ operation: "read", labels: ["internal"] }),
      { decision: "require_consent", reasonCode: REASON_CODES.POLICY_REQUIRE_CONSENT, labelsInvolved: ["internal"], intentId: "intent-1" },
    ],
    [
      req({ operation: "share", labels: ["public"] }),
      { decision: "allow", reasonCode: REASON_CODES.POLICY_ALLOW, labelsInvolved: ["public"], intentId: "intent-1" },
    ],
    [
      req({ operation: "share", labels: ["pii"] }),
      { decision: "deny", reasonCode: REASON_CODES.POLICY_DENY, labelsInvolved: ["pii"], intentId: "intent-1" },
    ],
    [
      req({ operation: "read", labels: ["pii"] }),
      { decision: "deny", reasonCode: REASON_CODES.DEFAULT_DENY, labelsInvolved: ["pii"], intentId: "intent-1" },
    ],
    [
      req({ operation: "write" }),
      { decision: "require_consent", reasonCode: REASON_CODES.POLICY_REQUIRE_CONSENT, labelsInvolved: [], intentId: "intent-1" },
    ],
  ],
  "origin-b": [
    [req(), { decision: "allow", reasonCode: REASON_CODES.POLICY_ALLOW, labelsInvolved: [], intentId: "intent-1" }],
    [
      req({ operation: "share", action: "quote", labels: ["internal"] }),
      { decision: "require_consent", reasonCode: REASON_CODES.POLICY_REQUIRE_CONSENT, labelsInvolved: ["internal"], intentId: "intent-1" },
    ],
    [
      req({ operation: "share", action: "book", labels: ["public"] }),
      { decision: "deny", reasonCode: REASON_CODES.DEFAULT_DENY, labelsInvolved: ["public"], intentId: "intent-1" },
    ],
    [
      req({ operation: "book" }),
      { decision: "require_consent", reasonCode: REASON_CODES.POLICY_REQUIRE_CONSENT, labelsInvolved: [], intentId: "intent-1" },
    ],
  ],
  "origin-c": [
    [req(), { decision: "allow", reasonCode: REASON_CODES.POLICY_ALLOW, labelsInvolved: [], intentId: "intent-1" }],
    [
      req({ operation: "share", action: "route", labels: ["public"] }),
      { decision: "allow", reasonCode: REASON_CODES.POLICY_ALLOW, labelsInvolved: ["public"], intentId: "intent-1" },
    ],
    [
      req({ operation: "share", labels: ["pii"] }),
      { decision: "deny", reasonCode: REASON_CODES.POLICY_DENY, labelsInvolved: ["pii"], intentId: "intent-1" },
    ],
    [
      req({ operation: "write" }),
      { decision: "deny", reasonCode: REASON_CODES.DEFAULT_DENY, labelsInvolved: [], intentId: "intent-1" },
    ],
  ],
};

test("the additive policy key and the reason codes are the frozen, documented values", () => {
  assert.equal(POLICY_KEY, "sovereign_policy");
  assert.equal(
    JSON.stringify(POLICY_SOURCE_REASON_CODES),
    JSON.stringify({
      POLICY_LOADED: "policy-loaded",
      POLICY_MISSING: "policy-missing",
      POLICY_UNPARSABLE: "policy-unparsable",
      POLICY_CONFLICT: "policy-conflict",
    }),
  );
  assert.equal(Object.isFrozen(POLICY_SOURCE_REASON_CODES), true);
});

test("each published manifest loads its whole declared policy and stays unmutated", async () => {
  for (const dir of Object.keys(DECLARED_DECISIONS)) {
    const manifest = await readJson(manifestPath(dir));
    const before = snapshot(manifest);
    const loaded = loadPolicyFromManifest(manifest);
    assert.equal(loaded.ok, true, `${dir}: the manifest declares a loadable policy`);
    assert.equal(loaded.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_LOADED);
    assert.deepEqual(loaded.policy, manifest[POLICY_KEY], `${dir}: the whole block is returned`);
    assert.equal(snapshot(manifest), before, `${dir}: loading never mutates the manifest`);
    assert.equal(Object.isFrozen(loaded), true, `${dir}: the result record is frozen`);
  }
});

test("core/policy evaluates the loaded policy to the declared decisions", async () => {
  for (const [dir, rows] of Object.entries(DECLARED_DECISIONS)) {
    const manifest = await readJson(manifestPath(dir));
    const loaded = loadPolicyFromManifest(manifest);
    for (const [request, expected] of rows) {
      assert.equal(
        snapshot(mediate(loaded.policy, request)),
        snapshot(expected),
        `${dir}: ${request.operation} with labels ${JSON.stringify(request.labels)}`,
      );
    }
  }
});

test("unknown keys outside our key are ignored: the loaded policy is unaffected", async () => {
  for (const dir of Object.keys(DECLARED_DECISIONS)) {
    const manifest = await readJson(manifestPath(dir));
    const probe = {
      ...manifest,
      x_tol_probe: { note: "unknown top-level key" },
      networks: manifest.networks.map((entry) => ({ ...entry, x_probe: 1 })),
      peer_policy: { ...manifest.peer_policy, x_probe: "ignored" },
      llm_router: { ...manifest.llm_router, x_router_note: "ignored" },
      another_additive_key: { version: 9, rules: "not ours" },
    };
    const before = snapshot(probe);
    const loaded = loadPolicyFromManifest(probe);
    assert.equal(loaded.ok, true, `${dir}: unknown keys never make the policy fatal`);
    assert.deepEqual(loaded.policy, manifest[POLICY_KEY], `${dir}: unknown keys leave the policy unchanged`);
    assert.equal(snapshot(probe), before, `${dir}: the probed artifact is never mutated`);
  }
});

test("a network artifact declares the policy under the same key and unknown network keys are ignored", async () => {
  const network = { tools: [], x_tol_probe: { note: "unknown network key" }, [POLICY_KEY]: VALID_POLICY };
  const before = snapshot(network);
  const loaded = loadPolicyFromNetwork(network);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_LOADED);
  assert.deepEqual(loaded.policy, VALID_POLICY);
  assert.equal(snapshot(network), before, "loading never mutates the network definition");
  assert.equal(
    JSON.stringify(mediate(loaded.policy, req())),
    JSON.stringify({ decision: "allow", reasonCode: REASON_CODES.POLICY_ALLOW, labelsInvolved: [], intentId: "intent-1" }),
  );
});

test("a missing declaration is refused, never accepted as an empty policy", async () => {
  const manifest = await readJson(manifestPath("origin-a"));
  const withoutKey = { ...manifest };
  delete withoutKey[POLICY_KEY];
  const before = snapshot(withoutKey);
  for (const artifact of [withoutKey, { ...manifest, [POLICY_KEY]: undefined }, null, "manifest", []]) {
    const loaded = loadPolicyFromManifest(artifact);
    assert.equal(loaded.ok, false, "a manifest without our key is refused");
    assert.equal(loaded.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_MISSING);
    assert.equal(loaded.policy, null);
  }
  assert.equal(snapshot(withoutKey), before, "the rejected manifest is left unchanged");
  const fromNetwork = loadPolicyFromNetwork({ tools: [] });
  assert.equal(fromNetwork.ok, false);
  assert.equal(fromNetwork.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_MISSING);
});

test("a declaration that is not a policy block is refused as unparsable", async () => {
  for (const value of ["version 1", 1, true, [], null]) {
    const manifest = { ...(await readJson(manifestPath("origin-a"))), [POLICY_KEY]: value };
    const before = snapshot(manifest);
    const loaded = loadPolicyFromManifest(manifest);
    assert.equal(loaded.ok, false);
    assert.equal(loaded.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_UNPARSABLE);
    assert.equal(loaded.policy, null);
    assert.equal(snapshot(manifest), before, "the rejected manifest is left unchanged");
  }
  const hostile = {};
  Object.defineProperty(hostile, POLICY_KEY, {
    enumerable: true,
    get() {
      throw new Error("policy getter exploded");
    },
  });
  const loaded = loadPolicyFromManifest(hostile);
  assert.equal(loaded.ok, false);
  assert.equal(loaded.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_UNPARSABLE);
  assert.equal(loaded.policy, null);
});

test("never a partial-policy acceptance: one bad key or rule denies every request", async () => {
  const manifest = await readJson(manifestPath("origin-a"));
  const allowAll = { match: { operation: "read", labels: [] }, decision: "allow" };
  const cases = {
    "unknown key in the policy block": {
      version: 1,
      x_policy_probe: true,
      rules: [allowAll],
    },
    "unknown key in a rule": {
      version: 1,
      rules: [{ ...allowAll, x_rule_probe: true }],
    },
    "one unparsable rule next to a valid one": {
      version: 1,
      rules: [allowAll, { match: { operation: "read" }, decision: "allow-everything" }],
    },
    "wrong policy version": { version: 2, rules: [allowAll] },
  };
  for (const [label, declared] of Object.entries(cases)) {
    const probeManifest = { ...manifest, [POLICY_KEY]: declared };
    const before = snapshot(probeManifest);
    const loaded = loadPolicyFromManifest(probeManifest);
    assert.equal(loaded.ok, true, `${label}: the declared block is returned unmodified`);
    assert.deepEqual(loaded.policy, declared, `${label}: no rule is dropped and no key is stripped`);
    assert.equal(snapshot(probeManifest), before, `${label}: the artifact is left unchanged`);
    assert.equal(
      JSON.stringify(mediate(loaded.policy, req())),
      JSON.stringify({
        decision: "deny",
        reasonCode: REASON_CODES.UNPARSABLE_INPUT,
        labelsInvolved: [],
        intentId: "intent-1",
      }),
      `${label}: core denies every request instead of accepting the valid part`,
    );
  }
});

test("loadPolicy resolves one declaration across the manifest and the network and refuses a conflict", async () => {
  const manifest = await readJson(manifestPath("origin-a"));
  const network = await readJson(path.join(ROOT, "scenario/origin-a/sovereign_wallet.network.json"));

  const fromManifest = loadPolicy({ manifest });
  assert.equal(fromManifest.ok, true);
  assert.deepEqual(fromManifest.policy, manifest[POLICY_KEY]);

  const fromNetwork = loadPolicy({ network: { ...network, [POLICY_KEY]: VALID_POLICY } });
  assert.equal(fromNetwork.ok, true);
  assert.deepEqual(fromNetwork.policy, VALID_POLICY);

  const conflict = loadPolicy({
    manifest,
    network: { ...network, [POLICY_KEY]: VALID_POLICY },
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_CONFLICT);
  assert.equal(conflict.policy, null);

  const neither = loadPolicy({ manifest: { networks: [] }, network });
  assert.equal(neither.ok, false);
  assert.equal(neither.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_MISSING);
  assert.equal(neither.policy, null);

  const unparsable = loadPolicy({ manifest, network: { ...network, [POLICY_KEY]: "nope" } });
  assert.equal(unparsable.ok, false);
  assert.equal(unparsable.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_UNPARSABLE);
  assert.equal(unparsable.policy, null);

  const garbage = loadPolicy(null);
  assert.equal(garbage.ok, false);
  assert.equal(garbage.reasonCode, POLICY_SOURCE_REASON_CODES.POLICY_MISSING);
});
