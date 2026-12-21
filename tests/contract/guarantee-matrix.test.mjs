// Contract tests for T-042 (spec S3 / plan T-042): the guarantee → requirement → task → test
// traceability matrix of plan.md:1961-2007 (§6.8.8) as an offline gate (`GUARANTEE-MATRIX-01`),
// the positive/negative test mapping of §6.6.4 (SEC-11), and the offline regression entrypoint
// and CI workflow definitions (NFR-08, D-T042-CI).
//
// Runner: node --test tests/contract/guarantee-matrix.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GUARANTEE_IDS,
  MANDATORY_BLOCK_IDS,
  buildTestIndex,
  checkMatrix,
  formatReport,
  loadMatrix,
} from "../../scripts/guarantee-matrix.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MATRIX = path.join(ROOT, "scripts", "guarantee-matrix.json");
const FIXTURES = path.join(ROOT, "tests", "contract", "guarantee-matrix-fixtures");
const CLI = path.join(ROOT, "scripts", "guarantee-matrix.mjs");

async function readFixture(name) {
  return JSON.parse(await readFile(path.join(FIXTURES, name), "utf8"));
}

function runCli(args = []) {
  const run = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

function failureCodes(result) {
  return result.failures.map((item) => item.code);
}

test("GUARANTEE-MATRIX-01: the committed matrix populates every [G1]-[G9] row and every mandatory block", async () => {
  const matrix = await loadMatrix(MATRIX);
  const result = checkMatrix(matrix, { index: await buildTestIndex(ROOT) });

  assert.equal(result.ok, true, `the committed matrix passes its own gate: ${JSON.stringify(result.failures)}`);
  assert.deepEqual(
    result.guarantees.map((row) => row.id),
    [...GUARANTEE_IDS],
    "the matrix carries exactly the nine declared guarantees [G1]-[G9] in order",
  );
  assert.deepEqual(
    result.mandatoryBlocks.map((row) => row.id),
    [...MANDATORY_BLOCK_IDS],
    "the matrix carries the five mandatory test blocks of [CONST §4]",
  );

  for (const row of result.guarantees) {
    assert.ok(row.requirements.length > 0, `${row.id} names at least one requirement`);
    assert.ok(row.tasks.length > 0, `${row.id} names at least one task`);
    assert.ok(row.tests.length > 0, `${row.id} names at least one test`);
    assert.ok(row.acceptance.trim().length > 0, `${row.id} carries an acceptance criterion`);
  }
  for (const row of result.mandatoryBlocks) {
    assert.ok(row.block.trim().length > 0, `${row.id} names the mandatory block`);
    assert.ok(row.tasks.length > 0, `${row.id} names at least one task`);
    assert.ok(row.tests.length > 0, `${row.id} names at least one test`);
  }
});

test("GUARANTEE-MATRIX-01: fails when a [G#] row lacks a task (sabotaged fixture)", async () => {
  const matrix = await readFixture("sabotage-missing-task.json");
  const result = checkMatrix(matrix, { index: { ids: new Map(), files: [] } });

  assert.equal(result.ok, false, "a guarantee row with no task fails the gate");
  const hit = result.failures.find((item) => item.rowId === "[G1]" && item.code === "ROW_TASKS_MISSING");
  assert.ok(hit, `expected ROW_TASKS_MISSING for [G1], got ${JSON.stringify(result.failures)}`);
  assert.match(hit.message, /task/i);
  assert.match(formatReport(result), /FAIL \[G1\] ROW_TASKS_MISSING/);
  assert.match(formatReport(result), /^FAILED:/m);
});

test("GUARANTEE-MATRIX-01: fails when a [G#] row or a mandatory test block lacks a test (sabotaged fixture)", async () => {
  const matrix = await readFixture("sabotage-missing-test.json");
  const result = checkMatrix(matrix, { index: { ids: new Map(), files: [] } });

  assert.equal(result.ok, false, "a row with no test fails the gate");
  const guaranteeHit = result.failures.find((item) => item.rowId === "[G2]" && item.code === "ROW_TESTS_MISSING");
  assert.ok(guaranteeHit, `expected ROW_TESTS_MISSING for [G2], got ${JSON.stringify(result.failures)}`);
  const blockHit = result.failures.find(
    (item) => item.rowId === "CONST4-ADAPTERS" && item.code === "ROW_TESTS_MISSING",
  );
  assert.ok(blockHit, `expected ROW_TESTS_MISSING for a mandatory block, got ${JSON.stringify(result.failures)}`);
  assert.match(formatReport(result), /FAIL CONST4-ADAPTERS ROW_TESTS_MISSING/);
  assert.match(formatReport(result), /^FAILED:/m);
});

test("SEC-11: every [G#] maps to at least one positive and at least one negative test id", async () => {
  const matrix = await loadMatrix(MATRIX);
  const result = checkMatrix(matrix, { index: await buildTestIndex(ROOT) });

  for (const row of result.guarantees) {
    assert.ok(row.positive.length > 0, `${row.id} maps to at least one positive test id`);
    assert.ok(row.negative.length > 0, `${row.id} maps to at least one negative test id`);
    for (const id of [...row.positive, ...row.negative]) {
      assert.match(id, /^[A-Z][A-Z0-9-]+$/, `${row.id} polarity entry ${id} is a test id`);
    }
  }

  const sabotaged = await readFixture("sabotage-no-negative.json");
  const failed = checkMatrix(sabotaged, { index: { ids: new Map(), files: [] } });
  assert.equal(failed.ok, false, "a guarantee with no negative test fails the SEC-11 gate");
  assert.ok(
    failed.failures.some((item) => item.code === "POLARITY_NEGATIVE_MISSING" && item.rowId === "[G3]"),
    `expected POLARITY_NEGATIVE_MISSING for [G3], got ${JSON.stringify(failed.failures)}`,
  );
});

test("every test id named in the matrix resolves to a test file where one exists and unresolved ids are reported as gaps", async () => {
  const matrix = await loadMatrix(MATRIX);
  const result = checkMatrix(matrix, { index: await buildTestIndex(ROOT) });

  assert.ok(
    result.resolved.get("ADV-PEER-01").includes("tests/adversarial/adv-peer-01.test.mjs"),
    "ADV-PEER-01 resolves to its adversarial test file",
  );
  assert.ok(
    result.resolved.get("UT-DEC-01").includes("tests/unit/policy.test.mjs"),
    "UT-DEC-01 resolves to tests/unit/policy.test.mjs",
  );
  assert.ok(
    result.resolved.get("IT-MED-09").includes("tests/integration/med-09.test.mjs"),
    "IT-MED-09 resolves to tests/integration/med-09.test.mjs",
  );
  assert.ok(
    result.resolved.get("E2E-SCN-01").includes("tests/e2e/t-034-end-to-end.test.mjs"),
    "E2E-SCN-01 resolves to the browser e2e file",
  );
  assert.ok(
    result.resolved.get("ADV-MODEL-01").includes("tests/adversarial/adv-model-01.test.mjs"),
    "ADV-MODEL-01 resolves to its adversarial test file",
  );

  // No test id may be silently dropped: every concrete id is either resolved or reported.
  const concreteIds = new Set();
  for (const row of [...result.guarantees, ...result.mandatoryBlocks]) {
    for (const id of row.tests) {
      if (!id.includes("*")) concreteIds.add(id);
    }
  }
  const reported = new Set(result.gaps.unresolvedTests.map((item) => item.id));
  for (const id of concreteIds) {
    assert.ok(
      result.resolved.has(id) || reported.has(id),
      `${id} is either resolved to a file or reported as an unresolved gap`,
    );
  }

  // Observed T-042 traceability gaps: ids the plan addresses that still have no test file.
  const observedGaps = ["E2E-SCN-05", "IT-FLOW-01", "IT-RCP-04", "IT-RCP-07", "IT-REV-03", "IT-REV-05", "SEC-OBS-03", "SEC-LLM-06"];
  for (const id of observedGaps) {
    assert.ok(
      reported.has(id),
      `${id} is reported as an unresolved test id (gap), not hidden`,
    );
  }
  for (const pattern of result.gaps.wildcardPatterns) {
    assert.ok(pattern.resolved.length > 0, `wildcard pattern ${pattern.pattern} resolves to repo test ids`);
  }
});

test("documented traceability gaps of plan 6.8.8 are reported as gaps, not silent passes", async () => {
  const matrix = await loadMatrix(MATRIX);
  const result = checkMatrix(matrix, { index: await buildTestIndex(ROOT) });
  const text = formatReport(result);

  const byKind = (kind) => result.gaps.documented.filter((item) => item.kind === kind);
  const manual = byKind("manual");
  assert.ok(
    manual.some((item) => item.ids.includes("SEC-13")),
    "SEC-13 (one branch per change, owner approval) is reported as a manual gap",
  );

  const limits = byKind("limit-not-guarantee");
  assert.ok(limits.length > 0, "the limits-not-guarantees gap is reported");
  const limitIds = limits.flatMap((item) => item.limits);
  for (const limit of ["[L14]", "[L16]", "[L18]", "[L19]", "[L20]", "[L21]", "[L22]", "[L23]"]) {
    assert.ok(limitIds.includes(limit), `${limit} is reported as a limit, not a guarantee`);
  }
  const limitTests = limits.flatMap((item) => item.ids);
  for (const id of ["UT-CRY-01", "IT-CRY-06", "IT-MED-08", "IT-MED-09", "IT-CRY-08", "IT-REV-09", "UT-PROXY-01", "SUB-QUOTA-01"]) {
    assert.ok(limitTests.includes(id), `${id} is named as asserting documented behaviour, not closing the limit`);
  }

  const scope = byKind("scope-limit");
  assert.ok(
    scope.some((item) => item.guarantees.includes("[G9]") && item.limits.includes("[L7]") && item.limits.includes("[L13]")),
    "[G9] is reported as evidenced only at declared sinks ([L7], [L13])",
  );

  assert.match(text, /SEC-13/);
  assert.match(text, /limits, not guarantees/);
  assert.match(text, /declared sinks/);
  assert.match(text, /Traceability gaps reported, not closed/);
});

test("the matrix CLI reports rows and gaps and exits 0 on the committed matrix, 1 on a sabotaged one", () => {
  const ok = runCli();
  assert.equal(ok.status, 0, `matrix CLI exits 0: ${ok.stdout}${ok.stderr}`);
  assert.match(ok.stdout, /GUARANTEE-MATRIX-01/);
  assert.match(ok.stdout, /^OK: 9 guarantee rows, 5 mandatory blocks/m);
  assert.match(ok.stdout, /Traceability gaps reported, not closed/);
  for (const id of GUARANTEE_IDS) {
    assert.ok(ok.stdout.includes(id), `report lists row ${id}`);
  }

  const bad = runCli(["--matrix", path.join(FIXTURES, "sabotage-missing-test.json")]);
  assert.equal(bad.status, 1, "the CLI exits 1 when a row lacks a task or a test");
  assert.match(bad.stdout, /FAIL \[G2\] ROW_TESTS_MISSING/);
  assert.match(bad.stdout, /FAIL CONST4-ADAPTERS ROW_TESTS_MISSING/);
  assert.match(bad.stdout, /^FAILED:/m);
});

test("CT-SUITE-01 (offline entrypoint) and D-T042-CI: package scripts and CI keep E2E and deploys out", async () => {
  const pkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));
  const offline = pkg.scripts?.test ?? "";
  assert.match(offline, /--test/, "the offline entrypoint runs node --test");
  for (const dir of ["tests/unit", "tests/integration", "tests/property", "tests/contract", "tests/adversarial"]) {
    assert.ok(offline.includes(dir), `pnpm test covers ${dir}`);
  }
  assert.ok(!offline.includes("tests/e2e"), "pnpm test never runs the browser/model-dependent E2E suite");
  const e2e = pkg.scripts?.["test:e2e"] ?? "";
  assert.match(e2e, /tests\/e2e/, "the E2E suite has its own clearly named script");
  assert.match(pkg.scripts?.["test:guarantee-matrix"] ?? "", /guarantee-matrix\.test\.mjs/, "the matrix gate is reachable on its own");

  const workflowSource = await readFile(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
  // Negative checks look at executable YAML lines, not at comments that document the limit.
  const workflow = workflowSource
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
  assert.match(workflow, /^on:/m);
  assert.match(workflow, /^\s+push:/m, "CI triggers on push");
  assert.match(workflow, /^\s+pull_request:/m, "CI triggers on pull_request");
  assert.match(workflow, /node-version:\s*['"]?22/, "CI runs on Node 22");
  assert.match(workflow, /corepack enable/, "pnpm comes from corepack");
  assert.match(workflow, /pnpm install --frozen-lockfile/, "CI installs from the committed lockfile");
  assert.match(workflow, /run:\s*pnpm test/, "CI runs the offline suite");
  assert.match(workflow, /node scripts\/conformance\.mjs/, "CI runs the conformance harness");
  assert.match(workflow, /node scripts\/live-probes\.mjs --self-test/, "CI runs the live-probes self-test");
  assert.ok(!/wrangler/i.test(workflow), "no wrangler deploy in CI");
  assert.ok(!/secrets\./i.test(workflow), "no secrets in CI");
  assert.ok(!/receipts-probe/i.test(workflow), "browser probes stay out of CI (recorded limit)");
});
