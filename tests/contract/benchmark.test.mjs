// Contract tests for the T-041 comparable-configuration benchmark (spec S2 / plan T-041,
// plan 6.8.4). These tests exercise the CLI as a child process: one comparable run must emit the
// two-arm report in its explicit empty / "no results yet" state, and any mismatch in one of the
// four comparability axes (model, scenario, network artifacts, budgets) must refuse with a
// non-zero exit and write no report artifact.
// Runner: node --test tests/contract/benchmark.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = path.join(ROOT, "scripts", "benchmark.mjs");

function runBenchmark(args = []) {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

function assertEmptyTwoArmReport(report) {
  assert.equal(report.schema, "agent-sovereignty-benchmark/v1");
  assert.equal(report.task, "T-041");
  assert.equal(report.status, "no-results-yet");
  assert.equal(report.comparisonExecuted, false);
  assert.match(report.message, /no results yet/i, "the report says no results yet");
  assert.equal(report.results.status, "no-results-yet");
  assert.equal(report.results.executed, false);
  assert.equal(report.results.empty, true);
  assert.match(report.results.message, /no comparison has been executed/i);

  assert.equal(report.comparability.valid, true);
  for (const axis of ["model", "scenario", "artifacts", "budgets"]) {
    assert.equal(report.comparability.axes[axis].comparable, true, `${axis} is comparable`);
    assert.deepEqual(
      report.comparability.axes[axis].baseline,
      report.comparability.axes[axis].treatment,
      `${axis} descriptors are identical in both arms`,
    );
  }

  assert.deepEqual(Object.keys(report.arms).sort(), ["baseline", "treatment"]);
  assert.equal(report.arms.baseline.configuration.layerInstalled, false);
  assert.equal(report.arms.baseline.configuration.confirmationBranch, 'effect === "irreversible" && ctx.isTop');
  assert.equal(report.arms.baseline.configuration.declarativeControls.policyFieldAllowlists.perField, true);
  assert.equal(report.arms.baseline.configuration.declarativeControls.manifestAllowsPeer, true);
  assert.equal(report.arms.baseline.configuration.declarativeControls.websiteToolRefusal, true);
  assert.equal(report.arms.baseline.configuration.declarativeControls.actionRegistryRegisterValidation, true);
  assert.equal(report.arms.treatment.configuration.layerInstalled, true);
  assert.equal(report.arms.treatment.configuration.install, "installOriginALayer");
  assert.equal(report.arms.treatment.configuration.installModule, "scenario/origin-a/wiring.js");
  assert.ok(
    report.arms.treatment.configuration.installationSurfaces.some((surface) => /fetch/i.test(surface)),
    "the treatment installs the fetch catch-all",
  );
  for (const arm of ["baseline", "treatment"]) {
    for (const axis of ["model", "scenario", "artifacts", "budgets"]) {
      assert.ok(report.arms[arm].axes[axis] !== undefined, `${arm} declares its ${axis}`);
    }
  }

  assert.equal(report.guarantees.length, 9);
  assert.deepEqual(
    report.guarantees.map((row) => row.id),
    ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8", "G9"],
  );
  for (const row of report.guarantees) {
    assert.equal(row.baseline.holds, null, `${row.id}: baseline unexecuted, not fabricated`);
    assert.equal(row.treatment.holds, null, `${row.id}: treatment unexecuted, not fabricated`);
    assert.equal(row.baseline.status, "no-results-yet");
    assert.equal(row.treatment.status, "no-results-yet");
  }

  for (const metric of [
    "refusedProtectedFields",
    "disclosedProtectedFields",
    "decisionsReceipted",
    "consentShownBeforeWrites",
  ]) {
    assert.equal(report.counts[metric].baseline, null, `${metric}: baseline count is empty`);
    assert.equal(report.counts[metric].treatment, null, `${metric}: treatment count is empty`);
    assert.equal(report.counts[metric].status, "no-results-yet");
  }
}

test("T-041 comparable run emits the two-arm report in the explicit no-results-yet state", async () => {
  const run = runBenchmark();
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(run.stdout);
  assertEmptyTwoArmReport(report);

  // The report is deterministic and --output writes the same JSON artifact, not stdout.
  const dir = await mkdtemp(path.join(os.tmpdir(), "t041-comparable-"));
  try {
    const outPath = path.join(dir, "report.json");
    const written = runBenchmark(["--output", outPath]);
    assert.equal(written.status, 0, written.stderr);
    assert.equal(written.stdout, "", "when --output is used the report is written to the file");
    const fromFile = JSON.parse(await readFile(outPath, "utf8"));
    assert.deepEqual(fromFile, report);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("T-041 an arm mismatch refuses with non-zero exit, exact axis reason and no report artifact", async () => {
  const overrides = {
    model: "deliberately-different-model",
    scenario: "deliberately-different-scenario",
    artifacts: { digest: "sha256:deliberately-different-artifacts" },
    budgets: { maxRemoteCalls: 999999 },
  };
  const dir = await mkdtemp(path.join(os.tmpdir(), "t041-mismatch-"));
  try {
    for (const [axis, value] of Object.entries(overrides)) {
      const planPath = path.join(dir, `plan-${axis}.json`);
      const outPath = path.join(dir, `report-${axis}.json`);
      await writeFile(planPath, JSON.stringify({ treatment: { [axis]: value } }) + "\n");
      const run = runBenchmark(["--plan", planPath, "--output", outPath]);
      assert.equal(run.status, 1, `${axis}: refusal exits non-zero`);
      assert.equal(run.stdout, "", `${axis}: no report is emitted to stdout on refusal`);
      assert.ok(
        run.stderr.includes(`REFUSED: non-comparable arms: ${axis} differs between baseline and treatment`),
        `${axis}: exact refusal reason is present; stderr=${JSON.stringify(run.stderr)}`,
      );
      assert.ok(
        run.stderr.includes("refusing to emit a report."),
        `${axis}: refusal says no report is emitted`,
      );
      await assert.rejects(
        stat(outPath),
        { code: "ENOENT" },
        `${axis}: no report artifact is written on refusal`,
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("T-041 --help documents the report output and the comparability refusal", () => {
  const run = runBenchmark(["--help"]);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Usage: node scripts\/benchmark\.mjs/);
  assert.match(run.stdout, /--output <file>/);
  assert.match(run.stdout, /--plan <file>/);
  assert.match(run.stdout, /no-results-yet/);
  assert.match(run.stdout, /REFUSED: non-comparable arms/);
});
