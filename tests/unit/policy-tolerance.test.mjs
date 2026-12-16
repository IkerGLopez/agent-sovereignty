// Unit tests for the additive policy keys in the published artifacts (spec S1 / T-020).
// Catalogue: CT-TOL-01 and CT-TOL-02 (plan.md:187, trace plan.md:319) — the two tolerance checks
// must pass *with our keys present* — plus the regression proving validateNetwork()'s prior
// behaviour still holds (CON-05, plan.md:182).
// Contract: docs/contracts.md row CON-10 (unknown manifest and network fields must not be
// rejected by any consumer). Clauses: plan.md:875 (policy declaration as additive keys read by
// adapters/policy-source); core/policy policy shape (POLICY_VERSION 1).
// Runner: node --test tests/unit/policy-tolerance.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BUILD_SCRIPT = path.join(ROOT, "vendor/scripts/build_network.mjs");
const VENDOR_RUNTIME = path.join(ROOT, "vendor/runtime");

// The artifact contract: our declarative policy lives under this additive top-level key.
// adapters/policy-source exports the same value (asserted in policy-source.test.mjs).
const POLICY_KEY = "sovereign_policy";

const SITES = Object.freeze([
  { dir: "origin-a", network: "sovereign_wallet" },
  { dir: "origin-b", network: "relocation_service" },
  { dir: "origin-c", network: "transport_company" },
]);

const VALID_NETWORK_RESULT = Object.freeze({
  errors: [],
  warnings: [],
  externals: [],
  mcps: [],
});

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function loadKernel() {
  return import(new URL("../../vendor/runtime/kernel.js", import.meta.url).href);
}

/**
 * Run `build_network.mjs --check` on a temporary copy of the site's small artifacts (never the
 * published ones) so an injected manifest probe cannot touch the repo. The runtime is read from
 * vendor/runtime, which the check only imports.
 */
async function runBuildCheck(site, manifestProbe) {
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "policy-tolerance-"));
  try {
    const siteDir = path.join(ROOT, "scenario", site.dir);
    const copy = path.join(tmpRoot, site.dir);
    await cp(siteDir, copy, {
      recursive: true,
      filter: (source) => path.basename(source) !== "runtime",
    });
    if (manifestProbe) {
      const manifestPath = path.join(copy, "agent-manifest.json");
      const manifest = await readJson(manifestPath);
      await writeFile(manifestPath, JSON.stringify(manifestProbe(manifest), null, 2) + "\n");
    }
    const run = spawnSync(
      process.execPath,
      [
        BUILD_SCRIPT,
        path.join(copy, `${site.network}.hocon`),
        "--manifest",
        path.join(copy, "agent-manifest.json"),
        "--runtime",
        VENDOR_RUNTIME,
        "--check",
      ],
      { encoding: "utf8" },
    );
    return { status: run.status, stdout: run.stdout || "", stderr: run.stderr || "" };
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
}

test("CT-TOL-01: the published manifest carries our policy key and build_network --check exits 0", async () => {
  for (const site of SITES) {
    const manifest = await readJson(path.join(ROOT, "scenario", site.dir, "agent-manifest.json"));
    assert.equal(
      Object.hasOwn(manifest, POLICY_KEY),
      true,
      `${site.dir}: manifest declares the additive "${POLICY_KEY}" key`,
    );
    assert.equal(
      typeof manifest[POLICY_KEY],
      "object",
      `${site.dir}: "${POLICY_KEY}" is a declared policy object`,
    );
    const run = await runBuildCheck(site, null);
    assert.equal(run.status, 0, `${site.dir}: --check exits 0 with our key present`);
    assert.match(run.stdout, /^OK: these files are up to date:/m, `${site.dir}: --check reports no drift`);
    assert.doesNotMatch(run.stdout + run.stderr, /^ERROR/m, `${site.dir}: --check reports no error`);
  }
});

test("CT-TOL-01: an unknown manifest key leaves build_network --check at exit 0 with our key present", async () => {
  for (const site of SITES) {
    const run = await runBuildCheck(site, (manifest) => ({
      ...manifest,
      x_tol_probe: { note: "CT-TOL-01 unknown-key probe" },
      peer_policy: { ...manifest.peer_policy, x_tol_note: "unknown nested key" },
    }));
    assert.equal(run.status, 0, `${site.dir}: --check exits 0 for an unknown manifest key`);
    assert.match(run.stdout, /^OK: these files are up to date:/m, `${site.dir}: --check reports no drift`);
    assert.doesNotMatch(run.stdout + run.stderr, /^ERROR/m, `${site.dir}: --check reports no error`);
  }
});

test("CT-TOL-02: unknown and policy keys on the network definition leave validateNetwork() unchanged", async () => {
  const kernel = await loadKernel();
  for (const site of SITES) {
    const manifest = await readJson(path.join(ROOT, "scenario", site.dir, "agent-manifest.json"));
    const network = await readJson(
      path.join(ROOT, "scenario", site.dir, `${site.network}.network.json`),
    );
    const baseline = kernel.validateNetwork(new kernel.AgentNetwork(network, site.network));
    assert.equal(
      JSON.stringify(baseline),
      JSON.stringify(VALID_NETWORK_RESULT),
      `${site.dir}: the delivered network validates with no error`,
    );

    const probes = {
      "unknown network key": { ...network, x_tol_probe: { note: "CT-TOL-02 unknown-key probe" } },
      "our network policy key": { ...network, [POLICY_KEY]: manifest[POLICY_KEY] },
      "both at once": {
        ...network,
        [POLICY_KEY]: manifest[POLICY_KEY],
        x_tol_probe: { note: "CT-TOL-02 unknown-key probe" },
      },
    };
    for (const [label, probe] of Object.entries(probes)) {
      const result = kernel.validateNetwork(new kernel.AgentNetwork(probe, site.network));
      assert.equal(
        JSON.stringify(result),
        JSON.stringify(baseline),
        `${site.dir}: ${label} leaves validateNetwork() unchanged`,
      );
    }
  }
});

test("regression: validateNetwork() still reports the same result for the delivered networks and still rejects an empty tools array", async () => {
  const kernel = await loadKernel();
  const site = SITES[0];
  const network = await readJson(
    path.join(ROOT, "scenario", site.dir, `${site.network}.network.json`),
  );
  // Prior behaviour preserved: the delivered network validates clean, byte for byte.
  const valid = kernel.validateNetwork(new kernel.AgentNetwork(network, site.network));
  assert.equal(JSON.stringify(valid), JSON.stringify(VALID_NETWORK_RESULT));
  // Prior behaviour preserved: a genuinely broken network is still rejected, with its exact errors.
  const broken = kernel.validateNetwork(
    new kernel.AgentNetwork({ ...network, tools: [] }, site.network),
  );
  assert.equal(
    JSON.stringify(broken),
    JSON.stringify({
      errors: ["Network 'tools' array must not be empty.", "No front-man agent found."],
      warnings: [],
      externals: [],
      mcps: [],
    }),
  );
});
