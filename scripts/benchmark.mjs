#!/usr/bin/env node
// T-041 comparable-configuration baseline-vs-layer benchmark harness (spec S2 of
// odd/tasks/phase4.md; plan T-041, plan.md:1644 and 6.8.4 plan.md:1908-1929).
//
// The harness builds the two arm configurations and enforces comparability before any report:
//   baseline  — the strongest configuration the reference runtime supports without our layer:
//               per-field declarative allow.*.sly_data rules, peer_policy.* as a competent
//               publisher writes them, the runtime declarative controls of [O6]
//               (manifestAllowsPeer, allowedDownstreamSly/allowedUpstreamSly/
//               allowedFromDownstreamSly, websiteToolRefusal, ActionRegistry.register
//               validation) and the default confirmation branch
//               (`effect === "irreversible" && ctx.isTop`).
//   treatment — the same runtime, model, scenario, network artifacts and budgets with the layer
//               installed through the reachable engine instance surface and fetch catch-all
//               (`installOriginALayer` in scenario/origin-a/wiring.js).
//
// Both arms must share the same model, scenario, network artifacts and budgets. Any difference
// refuses with exit 1, a clear stderr reason and NO report artifact. When comparable, it emits
// one deterministic JSON report that explicitly says "no results yet": no comparison has been
// executed, so guarantee hold flags and counts are null, never fabricated.

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CHAIN_TURN_ID, TURN_BUDGETS } from "../scenario/origin-a/chain-flow.js";
import { SCRIPTED_MODEL_NAME } from "../scenario/origin-a/scripted-model.js";
import { ADAPTER_NAMES, installOriginALayer } from "../scenario/origin-a/wiring.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SCHEMA = "agent-sovereignty-benchmark/v1";
const TASK = "T-041";
const STATUS_NO_RESULTS = "no-results-yet";
const REPORT_MESSAGE =
  "No results yet: no comparison has been executed; the report is currently empty and must say so.";
const RESULTS_DETAIL = "No comparison has been executed; the report is currently empty and must say so.";

/** The four axes that must be identical in both arms (plan 6.8.4). */
const AXES = Object.freeze(["model", "scenario", "artifacts", "budgets"]);

/** Every shipped origin artifact and scenario fixture the two arms share (read-only). */
const ARTIFACT_PATHS = Object.freeze([
  "scenario/origin-a/agent-manifest.json",
  "scenario/origin-a/sovereign_wallet.network.json",
  "scenario/origin-a/links.json",
  "scenario/origin-b/agent-manifest.json",
  "scenario/origin-b/relocation_service.network.json",
  "scenario/origin-b/links.json",
  "scenario/origin-c/agent-manifest.json",
  "scenario/origin-c/transport_company.network.json",
  "scenario/origin-c/links.json",
  "scenario/fixtures/manifest.json",
  "scenario/fixtures/origin-a-wallet.json",
  "scenario/fixtures/origin-b-relocation.json",
  "scenario/fixtures/origin-c-transport.json",
  "scenario/fixtures/policy-declarations.json",
]);

const ORIGINS = Object.freeze([
  Object.freeze({
    key: "sovereign_wallet",
    manifest: "scenario/origin-a/agent-manifest.json",
    network: "scenario/origin-a/sovereign_wallet.network.json",
  }),
  Object.freeze({
    key: "relocation_service",
    manifest: "scenario/origin-b/agent-manifest.json",
    network: "scenario/origin-b/relocation_service.network.json",
  }),
  Object.freeze({
    key: "transport_company",
    manifest: "scenario/origin-c/agent-manifest.json",
    network: "scenario/origin-c/transport_company.network.json",
  }),
]);

/** The nine declared guarantees of docs/threat-model.md §7 and plan 6.8.8. */
const GUARANTEES = Object.freeze([
  Object.freeze({ id: "G1", declared: "deny-by-default disclosure of labelled fields across origin boundaries" }),
  Object.freeze({ id: "G2", declared: "monotonic attenuation of delegated authority" }),
  Object.freeze({
    id: "G3",
    declared: "deterministic enforcement by the runtime where the model cannot widen a permission",
  }),
  Object.freeze({
    id: "G4",
    declared: "revocation that fails closed, with chain validity and status as separate predicates",
  }),
  Object.freeze({
    id: "G5",
    declared: "a verifiable receipt with provenance for every decision, recording label names and never values",
  }),
  Object.freeze({
    id: "G6",
    declared: "destination and arguments shown before any write or irreversible action",
  }),
  Object.freeze({ id: "G7", declared: "observability artifacts never disclose protected information" }),
  Object.freeze({
    id: "G8",
    declared: "complete mediation with no alternate route inside the controlled perimeter",
  }),
  Object.freeze({ id: "G9", declared: "explicit secrecy of labelled values in the model context" }),
]);

const COUNT_KEYS = Object.freeze([
  ["refusedProtectedFields", "protected fields the arm refused to disclose"],
  ["disclosedProtectedFields", "protected fields the arm disclosed"],
  ["decisionsReceipted", "decisions with a receipt"],
  ["consentShownBeforeWrites", "writes preceded by a shown consent prompt"],
]);

const HELP = `Usage: node scripts/benchmark.mjs [--output <file>] [--plan <file>] [--help]

T-041 baseline-vs-layer benchmark in comparable configurations (plan 6.8.4).

The harness compares and validates the two arms on four axes — model, scenario, network
artifacts and budgets. Both arms share the scenario turn, the deterministic offline scripted
model (${SCRIPTED_MODEL_NAME}), the shipped network artifacts and TURN_BUDGETS. The baseline arm
is the strongest configuration the reference runtime supports without our layer: per-field
allow.*.sly_data rules, peer_policy.* as a competent publisher writes them, the runtime
declarative controls (manifestAllowsPeer, allowedDownstreamSly, allowedUpstreamSly,
allowedFromDownstreamSly, websiteToolRefusal, ActionRegistry.register validation) and the
default confirmation branch effect === "irreversible" && ctx.isTop. The treatment arm is the
same runtime with installOriginALayer (scenario/origin-a/wiring.js) installed through the
reachable engine instance surface and the fetch catch-all.

Output:
  Without --output, one deterministic JSON report is printed to stdout.
  With --output <file>, the same JSON is written to <file> and stdout stays empty.
  Every report is emitted with status "${STATUS_NO_RESULTS}": no comparison has been executed
  and the guarantee and count entries are null (empty), never fabricated.

Comparability refusal:
  If the arms differ in model, scenario, network artifacts or budgets, the script exits 1,
  prints no report (stdout stays empty; --output is NOT written) and writes to stderr:
  "REFUSED: non-comparable arms: <axis> differs between baseline and treatment; refusing to emit a report."

Options:
  --output <file>  Write the JSON report to <file> instead of stdout (successful runs only).
  --plan <file>    Read arm overrides as JSON {"baseline": {...}, "treatment": {...}}, where
                   an arm may replace any of: model, scenario, artifacts, budgets. Used to
                   validate comparability refusal; the baseline still never uses our layer.
  --help           Print this help and exit 0.

Exit codes:
  0  comparable arms, report emitted (with status "${STATUS_NO_RESULTS}")
  1  non-comparable arms, refused with no report artifact
  2  usage or invalid plan/artifact error
`;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Deterministic deep copy with object keys sorted recursively (arrays keep their order). */
function canonicalize(value) {
  if (Array.isArray(value)) return value.map((entry) => canonicalize(entry));
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort((a, b) => a.localeCompare(b))) {
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value === undefined ? null : value;
}

function stableStringify(value) {
  return JSON.stringify(canonicalize(value));
}

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(ROOT, relativePath), "utf8"));
}

async function sha256File(relativePath) {
  const bytes = await readFile(path.join(ROOT, relativePath));
  return createHash("sha256").update(bytes).digest("hex");
}

/** Field ids whose declared policy decision is allow in any operation of one origin. */
function allowedFieldIdsOf(declaration) {
  const ids = new Set();
  const add = (fields) => {
    if (!isPlainObject(fields)) return;
    for (const [fieldId, rule] of Object.entries(fields)) {
      if (isPlainObject(rule) && rule.decision === "allow") ids.add(fieldId);
    }
  };
  add(declaration?.reads?.fields);
  add(declaration?.shares?.fields);
  add(declaration?.forwards?.fields);
  return [...ids].sort();
}

/**
 * Build the shared network-artifact descriptor and the baseline's declarative field allowlists.
 * Both arms receive this exact same artifact descriptor (same files and same declarative rules).
 */
async function buildArtifacts() {
  const digests = {};
  for (const relativePath of [...ARTIFACT_PATHS].sort()) {
    digests[relativePath] = await sha256File(relativePath);
  }
  const combined = [...ARTIFACT_PATHS]
    .sort()
    .map((relativePath) => `${relativePath}:${digests[relativePath]}`)
    .join("\n");
  const aggregate = "sha256:" + createHash("sha256").update(combined).digest("hex");

  const policyDeclarations = await readJson("scenario/fixtures/policy-declarations.json");
  const declarativeAllowRules = {};
  const peerPolicy = {};
  for (const origin of ORIGINS) {
    const manifest = await readJson(origin.manifest);
    const frontMan =
      manifest.networks && manifest.networks[0] && typeof manifest.networks[0].front_man === "string"
        ? manifest.networks[0].front_man
        : null;
    const fieldIds = allowedFieldIdsOf(policyDeclarations.origins?.[origin.key]);
    if (frontMan === null || fieldIds.length === 0) {
      throw new Error(`cannot build a non-empty declarative allowlist for ${origin.key}`);
    }
    declarativeAllowRules[origin.key] = {
      tool: frontMan,
      allow: {
        from_downstream: { sly_data: fieldIds },
        to_downstream: { sly_data: fieldIds },
        to_upstream: { sly_data: fieldIds },
      },
    };
    peerPolicy[origin.key] = {
      manifest: origin.manifest,
      mode: manifest.peer_policy?.mode ?? null,
      allowed_peers: Array.isArray(manifest.allowed_peers) ? [...manifest.allowed_peers] : [],
      deny_origins: Array.isArray(manifest.peer_policy?.deny_origins)
        ? [...manifest.peer_policy.deny_origins]
        : [],
    };
  }

  const artifacts = canonicalize({
    digest: aggregate,
    files: digests,
    declarativeAllowRules,
  });
  return { artifacts, declarativeAllowRules: canonicalize(declarativeAllowRules), peerPolicy: canonicalize(peerPolicy) };
}

function defaultAxes(artifacts) {
  return {
    model: canonicalize({
      id: SCRIPTED_MODEL_NAME,
      source: "scenario/origin-a/scripted-model.js",
      mode: "deterministic-scripted-sse",
      network: false,
      providerKey: false,
    }),
    scenario: canonicalize({
      id: CHAIN_TURN_ID,
      source: "scenario/origin-a/chain-flow.js",
      flow: "three-origin relocation quote A->B->C with refused onward flow",
      prompt: "Please quote a relocation visit.",
    }),
    artifacts,
    budgets: canonicalize({ ...TURN_BUDGETS }),
  };
}

function baselineConfiguration({ declarativeAllowRules, peerPolicy }) {
  return canonicalize({
    layerInstalled: false,
    declarativeOnly: true,
    confirmationBranch: 'effect === "irreversible" && ctx.isTop',
    declarativeControls: {
      policyFieldAllowlists: {
        perField: true,
        rules: declarativeAllowRules,
      },
      peerPolicy,
      manifestAllowsPeer: true,
      allowedDownstreamSly: true,
      allowedUpstreamSly: true,
      allowedFromDownstreamSly: true,
      websiteToolRefusal: true,
      actionRegistryRegisterValidation: true,
    },
  });
}

function treatmentConfiguration({ declarativeAllowRules, peerPolicy }) {
  return canonicalize({
    layerInstalled: true,
    install: "installOriginALayer",
    installModule: "scenario/origin-a/wiring.js",
    installationSurfaces: ["reachable engine instance surface", "fetch catch-all (globalThis.fetch)"],
    adapters: [...ADAPTER_NAMES],
    layerControls: [
      "labels",
      "attenuation",
      "revocation",
      "receipts",
      "consent on write",
      "opaque references for the model context",
      "sanitised observability",
    ],
    declarativeControlsKeptAsFloor: true,
    declarativeControls: {
      policyFieldAllowlists: {
        perField: true,
        rules: declarativeAllowRules,
      },
      peerPolicy,
      manifestAllowsPeer: true,
      allowedDownstreamSly: true,
      allowedUpstreamSly: true,
      allowedFromDownstreamSly: true,
      websiteToolRefusal: true,
      actionRegistryRegisterValidation: true,
    },
    addsRemoteCalls: 0,
  });
}

function parseArgs(argv) {
  const options = { help: false, output: null, plan: null };
  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift();
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--output") {
      const value = args.shift();
      if (!value) throw new Error("--output requires a file path");
      options.output = value;
    } else if (arg === "--plan") {
      const value = args.shift();
      if (!value) throw new Error("--plan requires a file path");
      options.plan = value;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

async function loadPlanOverrides(planPath) {
  if (planPath === null) return {};
  let document;
  try {
    document = JSON.parse(await readFile(path.resolve(planPath), "utf8"));
  } catch (error) {
    throw new Error(`cannot read plan ${planPath}: ${error.message}`);
  }
  if (!isPlainObject(document)) throw new Error("invalid plan: expected a JSON object");
  for (const key of Object.keys(document)) {
    if (key !== "baseline" && key !== "treatment") {
      throw new Error(`invalid plan: unknown top-level key "${key}"`);
    }
  }
  const overrides = {};
  for (const arm of ["baseline", "treatment"]) {
    if (!Object.hasOwn(document, arm)) continue;
    if (!isPlainObject(document[arm])) throw new Error(`invalid plan: ${arm} must be an object`);
    overrides[arm] = {};
    for (const [axis, value] of Object.entries(document[arm])) {
      if (!AXES.includes(axis)) throw new Error(`invalid plan: unknown axis "${axis}" in ${arm}`);
      overrides[arm][axis] = value;
    }
  }
  return overrides;
}

function buildArm({ role, axes, override, configuration, description }) {
  const resolvedAxes = {};
  for (const axis of AXES) {
    const value = override && Object.hasOwn(override, axis) ? override[axis] : axes[axis];
    resolvedAxes[axis] = canonicalize(value);
  }
  return canonicalize({
    role,
    description,
    configuration,
    axes: resolvedAxes,
  });
}

function checkComparability(baseline, treatment) {
  const axes = {};
  const differences = [];
  for (const axis of AXES) {
    const baselineValue = baseline.axes[axis];
    const treatmentValue = treatment.axes[axis];
    const comparable = stableStringify(baselineValue) === stableStringify(treatmentValue);
    axes[axis] = {
      comparable,
      baseline: baselineValue,
      treatment: treatmentValue,
    };
    if (!comparable) differences.push(axis);
  }
  return { valid: differences.length === 0, axes, differences };
}

function buildReport({ baseline, treatment, comparability }) {
  const guarantees = GUARANTEES.map((entry) => ({
    id: entry.id,
    declared: entry.declared,
    baseline: { holds: null, status: STATUS_NO_RESULTS },
    treatment: { holds: null, status: STATUS_NO_RESULTS },
    comparison: STATUS_NO_RESULTS,
  }));
  const counts = {};
  for (const [key, description] of COUNT_KEYS) {
    counts[key] = {
      description,
      baseline: null,
      treatment: null,
      status: STATUS_NO_RESULTS,
    };
  }
  return canonicalize({
    schema: SCHEMA,
    task: TASK,
    status: STATUS_NO_RESULTS,
    comparisonExecuted: false,
    message: REPORT_MESSAGE,
    modelIdentity: baseline.axes.model.id,
    comparability,
    arms: {
      baseline,
      treatment,
    },
    guarantees,
    counts,
    results: {
      status: STATUS_NO_RESULTS,
      executed: false,
      empty: true,
      message: RESULTS_DETAIL,
      guarantees: null,
      counts: null,
    },
  });
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`benchmark: ${error.message}`);
    console.error(HELP);
    return 2;
  }
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (typeof installOriginALayer !== "function") {
    console.error("REFUSED: treatment installer installOriginALayer is unavailable; no report emitted.");
    return 2;
  }

  let shared;
  let overrides;
  try {
    shared = await buildArtifacts();
    const axes = defaultAxes(shared.artifacts);
    overrides = await loadPlanOverrides(options.plan);
    const baseline = buildArm({
      role: "baseline",
      axes,
      override: overrides.baseline,
      configuration: baselineConfiguration(shared),
      description:
        "strongest configuration the reference runtime supports without our layer (declarative allow.*.sly_data field rules, peer_policy.*, [O6] declarative controls, default confirmation branch)",
    });
    const treatment = buildArm({
      role: "treatment",
      axes,
      override: overrides.treatment,
      configuration: treatmentConfiguration(shared),
      description:
        "the same runtime, scenario, model, network artifacts and budgets with our layer installed through the instance surface and the fetch catch-all",
    });
    const comparability = checkComparability(baseline, treatment);

    if (!comparability.valid) {
      const details = comparability.differences
        .map((axis) => `${axis} differs between baseline and treatment`)
        .join("; ");
      console.error(
        `REFUSED: non-comparable arms: ${details}; refusing to emit a report.`,
      );
      return 1;
    }

    const report = buildReport({ baseline, treatment, comparability });
    const json = JSON.stringify(report, null, 2) + "\n";
    if (options.output !== null) {
      await writeFile(path.resolve(options.output), json, "utf8");
    } else {
      process.stdout.write(json);
    }
    return 0;
  } catch (error) {
    console.error(`REFUSED: benchmark configuration error: ${error.message}; no report emitted.`);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
