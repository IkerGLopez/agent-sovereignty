// Contract tests for T-042 (spec S3 / plan T-042): the guarantee → requirement → task → test
// traceability matrix of plan.md:1961-2007 (§6.8.8) as an offline gate (`GUARANTEE-MATRIX-01`),
// the positive/negative test mapping of §6.6.4 (SEC-11), and the offline regression entrypoint
// and CI workflow definitions (NFR-08, D-T042-CI).
//
// Runner: node --test tests/contract/guarantee-matrix.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GUARANTEE_IDS,
  MANDATORY_BLOCK_IDS,
  SELF_TEST_FILE,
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

// Scratch repository content lives in a fresh system temp directory, never in the worktree.
async function withTempRoot(files, t) {
  const dir = await mkdtemp(path.join(tmpdir(), "guarantee-matrix-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [relative, content] of Object.entries(files)) {
    const full = path.join(dir, relative);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content, "utf8");
  }
  return dir;
}

function hasStackTrace(text) {
  return /^\s+at\s/m.test(text);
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

  // Remaining T-042 traceability gaps: ids with no backing test at all (odd/tasks/review-closeout.md
  // S3). The eight name-only gaps are now carried by the declaration name of the test that
  // exercises their behaviour.
  const declaredGaps = ["IT-RCP-07", "SEC-LLM-06"];
  for (const id of declaredGaps) {
    assert.ok(
      reported.has(id),
      `${id} is reported as an unresolved test id (gap), not hidden`,
    );
  }
  const closedNameOnlyGaps = [
    ["E2E-SCN-02", "tests/integration/choke-02.test.mjs"],
    ["E2E-SCN-05", "tests/integration/med-03.test.mjs"],
    ["IT-FLOW-01", "tests/integration/choke-02.test.mjs"],
    ["IT-RCP-04", "tests/unit/receipts.test.mjs"],
    ["IT-REV-03", "tests/integration/cry-03.test.mjs"],
    ["IT-REV-05", "tests/unit/revocation.test.mjs"],
    ["SEC-OBS-03", "tests/unit/observability.test.mjs"],
    ["UT-FC-01", "tests/unit/fc-01.test.mjs"],
  ];
  for (const [id, file] of closedNameOnlyGaps) {
    assert.ok(
      result.resolved.get(id)?.includes(file),
      `${id} resolves to ${file}, the declaration that exercises its behaviour`,
    );
    assert.equal(reported.has(id), false, `${id} is no longer reported as an unresolved gap`);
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

// --- Phase 4 follow-ups (odd/tasks/phase4-followups.md S1-S4) ---------------------------------

test("S1: a test id mentioned only in a comment or prose stays unresolved; a declaration name resolves it", async (t) => {
  const root = await withTempRoot(
    {
      "tests/unit/mentions.test.mjs": [
        "// UT-CMT-01 is mentioned only in this comment",
        "/* IT-CMT-02 and the suite descriptor are mentioned in this block comment only */",
        'const note = "UT-CMT-03 appears in prose data, not in a test declaration name";',
        'test("an unnamed behaviour without any matrix id", () => {',
        "  assert.equal(note.length > 0, true);",
        "});",
        "",
      ].join("\n"),
      "tests/integration/declared.test.mjs": [
        'import test from "node:test";',
        'test("UT-DECL-01 the double-quoted declaration name resolves", () => {});',
        "test(`IT-DECL-02 the template-literal declaration name resolves`, () => {});",
        'export const SUITE = [{ id: "ADV-DECL-03", file: "tests/integration/declared.test.mjs" }];',
        "",
      ].join("\n"),
    },
    t,
  );
  const index = await buildTestIndex(root);

  for (const id of ["UT-CMT-01", "IT-CMT-02", "UT-CMT-03"]) {
    assert.equal(index.ids.has(id), false, `${id} mentioned only in a comment or prose does not resolve`);
  }
  for (const id of ["UT-DECL-01", "IT-DECL-02", "ADV-DECL-03"]) {
    assert.ok(index.ids.has(id), `${id} declared in a test or exported suite declaration name resolves`);
  }

  const matrix = {
    guarantees: [
      {
        id: "[G1]",
        name: "scratch resolution",
        requirements: ["CORE-09"],
        tasks: ["T-010"],
        tests: ["UT-CMT-01", "UT-DECL-01"],
        positive: ["UT-DECL-01"],
        negative: ["UT-CMT-01"],
        acceptance: "scratch",
      },
    ],
    mandatoryBlocks: [],
    expectedUnresolvedTestIds: ["UT-CMT-01"],
  };
  const result = checkMatrix(matrix, { index });
  assert.equal(result.ok, true, `a declared comment-only gap passes: ${JSON.stringify(result.failures)}`);
  assert.ok(result.resolved.has("UT-DECL-01"), "the declared id resolves to its test file");
  assert.equal(result.resolved.has("UT-CMT-01"), false, "the comment-only id never resolves");
  assert.ok(
    result.gaps.unresolvedTests.some((item) => item.id === "UT-CMT-01"),
    "the comment-only id is reported as an unresolved gap",
  );
});

test("S2 R2-001: checkMatrix requires options.index and never returns ok: true vacuously", async () => {
  const matrix = await loadMatrix(MATRIX);

  const omitted = checkMatrix(matrix);
  assert.equal(omitted.ok, false, "omitting options.index cannot pass the gate");
  const hit = omitted.failures.find((item) => item.code === "INDEX_MISSING");
  assert.ok(hit, `expected INDEX_MISSING, got ${JSON.stringify(omitted.failures)}`);
  assert.match(hit.message, /options\.index/);
  assert.doesNotMatch(formatReport(omitted), /^OK:/m);
  assert.match(formatReport(omitted), /^FAILED:/m);

  const malformed = checkMatrix(matrix, { index: { ids: null, files: [] } });
  assert.equal(malformed.ok, false, "a malformed index cannot pass the gate");
  assert.ok(malformed.failures.some((item) => item.code === "INDEX_MISSING"));

  const source = await readFile(path.join(ROOT, "scripts", "guarantee-matrix.mjs"), "utf8");
  assert.ok(
    !/when omitted the\s+repository is scanned/i.test(source),
    "the checkMatrix JSDoc no longer promises an implicit repository scan",
  );
  assert.match(source, /options\.index/, "the checkMatrix JSDoc names the required index");
});

test("S2 R2-002: buildTestIndex carries no dead per-file level bookkeeping", async () => {
  const source = await readFile(path.join(ROOT, "scripts", "guarantee-matrix.mjs"), "utf8");
  assert.ok(!/void\s+level/.test(source), "the discarded level bookkeeping is removed");

  const index = await buildTestIndex(ROOT);
  assert.ok(index.files.length > 0, "the committed repository indexes test files");
  assert.ok(
    index.files.every((file) => typeof file === "string" && !path.isAbsolute(file) && file.endsWith(".test.mjs")),
    "index.files holds repository-relative test file paths only",
  );
  assert.ok(!index.files.includes(SELF_TEST_FILE), "the gate's own contract test stays excluded from the index");
});

test("S2 R3-cli-bad-matrix-crash: a missing or invalid --matrix is a clean diagnostic and exit 2", async (t) => {
  const missingFile = path.join(tmpdir(), "guarantee-matrix-missing-9f3c.json");
  const missing = runCli(["--matrix", missingFile]);
  assert.equal(missing.status, 2, `a missing matrix file exits 2: ${missing.stdout}${missing.stderr}`);
  assert.match(missing.stderr, /guarantee-matrix: cannot read matrix file/);
  assert.ok(!hasStackTrace(missing.stdout + missing.stderr), "no stack trace on a missing matrix file");
  assert.ok(!/UnhandledPromiseRejection|ERR_UNHANDLED/i.test(missing.stdout + missing.stderr));
  assert.doesNotMatch(missing.stdout, /^OK:/m);

  const root = await withTempRoot({ "invalid-matrix.json": '{ "guarantees": [ oops\n' }, t);
  const invalid = runCli(["--matrix", path.join(root, "invalid-matrix.json")]);
  assert.equal(invalid.status, 2, `invalid matrix JSON exits 2: ${invalid.stdout}${invalid.stderr}`);
  assert.match(invalid.stderr, /guarantee-matrix: matrix file .* is not valid JSON/);
  assert.ok(!hasStackTrace(invalid.stdout + invalid.stderr), "no stack trace on invalid matrix JSON");
  assert.doesNotMatch(invalid.stdout, /^OK:/m);

  const ok = runCli();
  assert.equal(ok.status, 0, `the committed matrix still exits 0: ${ok.stderr}`);
  assert.match(ok.stdout, /^OK: 9 guarantee rows, 5 mandatory blocks/m);
});

test("S2 R3-root-typo-green-gate: a missing root, unreadable test dir or zero test files never turns the gate green", async (t) => {
  const missingRoot = runCli(["--root", path.join(tmpdir(), "guarantee-matrix-no-such-root-7a1b")]);
  assert.notEqual(missingRoot.status, 0, "a missing root exits non-zero");
  assert.match(missingRoot.stderr, /guarantee-matrix: root directory is missing or unreadable/);
  assert.doesNotMatch(missingRoot.stdout, /^OK:/m);
  assert.ok(!hasStackTrace(missingRoot.stdout + missingRoot.stderr), "no stack trace on a missing root");

  const emptyRoot = await withTempRoot({ "tests/unit/notes.txt": "no *.test.mjs file here\n" }, t);
  const zero = runCli(["--root", emptyRoot]);
  assert.notEqual(zero.status, 0, "a root with zero test files exits non-zero");
  assert.match(zero.stderr, /guarantee-matrix: no \*\.test\.mjs files/);
  assert.doesNotMatch(zero.stdout, /^OK:/m);

  const blockedRoot = await withTempRoot({ "tests/unit": "this is a file, not a directory\n" }, t);
  const unreadable = runCli(["--root", blockedRoot]);
  assert.notEqual(unreadable.status, 0, "an unreadable test directory exits non-zero");
  assert.match(unreadable.stderr, /guarantee-matrix: cannot read test directory/);
  assert.doesNotMatch(unreadable.stdout, /^OK:/m);

  const ok = runCli();
  assert.equal(ok.status, 0, "the committed root still exits 0");
});

test("S2 R3-resolution-not-gated: unresolved ids are declared and the gate fails on new or stale gaps", async (t) => {
  const matrix = await loadMatrix(MATRIX);
  const declared = matrix.expectedUnresolvedTestIds;
  assert.ok(Array.isArray(declared), "the matrix declares its expected unresolved test ids");
  assert.deepEqual(
    [...declared].sort(),
    ["IT-RCP-07", "SEC-LLM-06"],
    "only the two gaps with no backing test stay declared (odd/tasks/review-closeout.md S3)",
  );

  const index = await buildTestIndex(ROOT);
  const committed = checkMatrix(matrix, { index });
  assert.equal(committed.ok, true, `the committed matrix passes: ${JSON.stringify(committed.failures)}`);
  assert.deepEqual(committed.gaps.expectedUnresolved, [...declared].sort());
  assert.deepEqual(
    committed.gaps.unresolvedTests.map((item) => item.id).sort(),
    [...declared].sort(),
    "declared ids stay reported as gaps, not hidden",
  );
  const text = formatReport(committed);
  assert.match(text, /Unresolved test ids \(2\)/);
  assert.match(text, /declared in expectedUnresolvedTestIds/);

  // Direction 1: a resolved id that loses its backing test declaration fails the gate.
  const sabotaged = { ids: new Map(index.ids), files: [...index.files] };
  sabotaged.ids.delete("UT-REV-06");
  const lost = checkMatrix(matrix, { index: sabotaged });
  assert.equal(lost.ok, false, "a resolved id that loses its backing test fails the gate");
  const lostHit = lost.failures.find((item) => item.code === "UNEXPECTED_UNRESOLVED_TEST_ID");
  assert.ok(lostHit, `expected UNEXPECTED_UNRESOLVED_TEST_ID, got ${JSON.stringify(lost.failures)}`);
  assert.match(lostHit.message, /UT-REV-06/);
  assert.match(formatReport(lost), /^FAILED:/m);

  // Direction 2: a declared unresolved id that now resolves is a stale declaration and fails.
  const stale = checkMatrix({ ...matrix, expectedUnresolvedTestIds: [...declared, "UT-REV-06"] }, { index });
  assert.equal(stale.ok, false, "a stale unresolved declaration fails the gate");
  const staleHit = stale.failures.find((item) => item.code === "STALE_UNRESOLVED_TEST_ID");
  assert.ok(staleHit, `expected STALE_UNRESOLVED_TEST_ID, got ${JSON.stringify(stale.failures)}`);
  assert.match(staleHit.message, /UT-REV-06/);
  assert.match(staleHit.message, /tests\/unit\/revocation\.test\.mjs/);

  // CLI level: a root whose test files no longer back the matrix fails with exit 1, never OK.
  const bareRoot = await withTempRoot(
    { "tests/unit/only.test.mjs": 'test("UT-ONLY-01 the only declared test", () => {});\n' },
    t,
  );
  const cli = runCli(["--root", bareRoot]);
  assert.equal(cli.status, 1, `an under-backed root fails the gate with exit 1: ${cli.stderr}`);
  assert.match(cli.stdout, /UNEXPECTED_UNRESOLVED_TEST_ID/);
  assert.match(cli.stdout, /^FAILED:/m);
  assert.doesNotMatch(cli.stdout, /^OK:/m);
});

test("S2 PRESERVE: an explicit --matrix and --root and the argv error path behave as before", async (t) => {
  const dir = await withTempRoot({ "copy-matrix.json": await readFile(MATRIX, "utf8") }, t);
  const explicit = runCli(["--matrix", path.join(dir, "copy-matrix.json"), "--root", ROOT]);
  assert.equal(explicit.status, 0, `explicit --matrix and --root exit 0: ${explicit.stderr}`);
  assert.match(explicit.stdout, /^OK: 9 guarantee rows, 5 mandatory blocks/m);
  assert.match(explicit.stdout, /Unresolved test ids \(2\)/);

  const usage = runCli(["--bogus"]);
  assert.equal(usage.status, 2, "an unknown option still exits 2");
  assert.match(usage.stdout, /Usage: node scripts\/guarantee-matrix\.mjs/);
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
  assert.equal(
    pkg.packageManager,
    "pnpm@12.21.0",
    "the package manager is pinned to the local pnpm that produced pnpm-lock.yaml (R1-ci-package-manager-pin)",
  );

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
  assert.match(
    workflow,
    /uses:\s*actions\/checkout@11d5960a326750d5838078e36cf38b85af677262\s+#\s*v4\.4\.0/,
    "actions/checkout is pinned to the v4.4.0 commit SHA (R1-ci-action-tag-pin)",
  );
  assert.match(
    workflow,
    /uses:\s*actions\/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020\s+#\s*v4\.4\.0/,
    "actions/setup-node is pinned to the v4.4.0 commit SHA (R1-ci-action-tag-pin)",
  );
  assert.ok(!/actions\/checkout@v\d/.test(workflow), "no mutable major-version tag on actions/checkout");
  assert.ok(!/actions\/setup-node@v\d/.test(workflow), "no mutable major-version tag on actions/setup-node");
  assert.match(workflow, /corepack enable/, "pnpm comes from corepack");
  assert.match(workflow, /pnpm install --frozen-lockfile/, "CI installs from the committed lockfile");
  assert.match(workflow, /run:\s*pnpm test/, "CI runs the offline suite");
  assert.match(workflow, /node scripts\/conformance\.mjs/, "CI runs the conformance harness");
  assert.match(workflow, /node scripts\/live-probes\.mjs --self-test/, "CI runs the live-probes self-test");
  assert.ok(!/wrangler/i.test(workflow), "no wrangler deploy in CI");
  assert.ok(!/secrets\./i.test(workflow), "no secrets in CI");
  assert.ok(!/receipts-probe/i.test(workflow), "browser probes stay out of CI (recorded limit)");
});

// --- Review closeout (odd/tasks/review-closeout.md S1-S4) -----------------------------------

test("S1 closeout: declaration-shaped text inside a plain string literal never resolves an id", async (t) => {
  const root = await withTempRoot(
    {
      "tests/unit/strings.test.mjs": [
        'import test from "node:test";',
        'const fixture = \'test("UT-STR-01 a declaration-shaped string literal", () => {})\';',
        'const tpl = `test("IT-STR-02 a declaration-shaped template literal", () => {})`;',
        'const described = "describe(\'SEC-STR-03 x\', () => {})";',
        'const nested = { text: \'it("UT-STR-04 nested in an object literal", () => {})\' };',
        'export const NOTE = "test(\'UT-STR-05 exported prose\')";',
        'export const SUITE = [{ id: "ADV-STR-06", file: "tests/unit/strings.test.mjs" }];',
        'test("a real declaration with no matrix id", () => {});',
        "",
      ].join("\n"),
    },
    t,
  );
  const index = await buildTestIndex(root);

  for (const id of ["UT-STR-01", "IT-STR-02", "SEC-STR-03", "UT-STR-04", "UT-STR-05"]) {
    assert.equal(
      index.ids.has(id),
      false,
      `${id} appears only inside string data, never in a test declaration name, and must stay unresolved`,
    );
  }
  assert.ok(index.ids.has("ADV-STR-06"), "an exported suite descriptor with an id field still resolves");
});

test("S2 closeout: UNKNOWN_UNRESOLVED_TEST_ID fails a declared id that no matrix row names", async () => {
  const matrix = await loadMatrix(MATRIX);
  const index = await buildTestIndex(ROOT);
  const result = checkMatrix(
    { ...matrix, expectedUnresolvedTestIds: [...matrix.expectedUnresolvedTestIds, "UT-ONLY-01"] },
    { index },
  );

  assert.equal(result.ok, false, "an expected unresolved id no matrix row names fails the gate");
  const hit = result.failures.find(
    (item) => item.code === "UNKNOWN_UNRESOLVED_TEST_ID" && item.rowId === "UT-ONLY-01",
  );
  assert.ok(hit, `expected UNKNOWN_UNRESOLVED_TEST_ID, got ${JSON.stringify(result.failures)}`);
  assert.match(hit.message, /no matrix row names it/);
  const text = formatReport(result);
  assert.match(text, /FAIL UT-ONLY-01 UNKNOWN_UNRESOLVED_TEST_ID/);
  assert.match(text, /^FAILED:/m);
});

test("S4 closeout: the committed matrix carries no polarity discrepancy and pins the completed map", async () => {
  const matrix = await loadMatrix(MATRIX);
  const result = checkMatrix(matrix, { index: await buildTestIndex(ROOT) });

  assert.equal(result.ok, true, `the committed matrix passes: ${JSON.stringify(result.failures)}`);
  assert.deepEqual(result.gaps.polarity, [], "§6.6.4 and §6.8.8 agree on every guarantee row");
  assert.match(formatReport(result), /Polarity discrepancies \(0\)/);

  const byId = new Map(result.guarantees.map((row) => [row.id, row]));
  assert.deepEqual(byId.get("[G3]").positive, ["UT-DEC-02", "UT-DEC-01"], "[G3] positive evidence includes UT-DEC-01");
  assert.ok(byId.get("[G3]").tests.includes("IT-MED-01"), "[G3] §6.8.8 test list includes IT-MED-01");
  for (const id of ["IT-MED-01", "IT-MED-02", "IT-MED-03", "IT-MED-04"]) {
    assert.ok(byId.get("[G8]").negative.includes(id), `[G8] negative evidence includes ${id}`);
  }
  assert.ok(byId.get("[G8]").positive.includes("IT-MED-05"), "[G8] positive evidence includes IT-MED-05");
  assert.ok(byId.get("[G9]").negative.includes("SEC-LLM-05"), "[G9] negative evidence includes SEC-LLM-05");
});

test("S2 closeout: EXPECTED_UNRESOLVED_MALFORMED fails a non-array expectedUnresolvedTestIds", async () => {
  const matrix = await loadMatrix(MATRIX);
  const index = await buildTestIndex(ROOT);
  const result = checkMatrix({ ...matrix, expectedUnresolvedTestIds: "UT-REV-06" }, { index });

  assert.equal(result.ok, false, "a non-array expectedUnresolvedTestIds fails the gate");
  const hit = result.failures.find((item) => item.code === "EXPECTED_UNRESOLVED_MALFORMED");
  assert.ok(hit, `expected EXPECTED_UNRESOLVED_MALFORMED, got ${JSON.stringify(result.failures)}`);
  assert.match(hit.message, /expectedUnresolvedTestIds must be an array of concrete test ids/);
  assert.match(formatReport(result), /^FAILED:/m);
});
