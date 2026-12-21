#!/usr/bin/env node
// Guarantee → requirement → task → test traceability matrix as an offline gate
// (task T-042, plan.md:1961-2007 §6.8.8; SEC-11 plan.md:223; NFR-08 plan.md:243).
//
// Usage:
//   node scripts/guarantee-matrix.mjs [--matrix <file>] [--root <dir>]
//
// The matrix data lives in scripts/guarantee-matrix.json. This module exports the check function
// used by tests/contract/guarantee-matrix.test.mjs (`GUARANTEE-MATRIX-01`) and prints the same
// report as a CLI. Exit code 0 when no row lacks a task or a test (and SEC-11 polarity holds),
// 1 otherwise. Unresolved test ids and the documented traceability gaps of §6.8.8 are always
// reported, never hidden and never counted as passes.
//
// The check validates the rows it is given; that the committed matrix carries exactly the nine
// [G1]-[G9] rows and the five mandatory blocks of [CONST §4] is asserted by the contract test.
// Test-id resolution: a concrete id is resolved when at least one `*.test.mjs` file under
// tests/{unit,integration,property,contract,adversarial,e2e} mentions it; a wildcard pattern
// resolves to the discovered ids matching it. Anything not resolved is reported as a gap.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_MATRIX = path.join(ROOT, "scripts", "guarantee-matrix.json");

export const GUARANTEE_IDS = Object.freeze([
  "[G1]",
  "[G2]",
  "[G3]",
  "[G4]",
  "[G5]",
  "[G6]",
  "[G7]",
  "[G8]",
  "[G9]",
]);

export const MANDATORY_BLOCK_IDS = Object.freeze([
  "CONST4-CORE",
  "CONST4-ADAPTERS",
  "CONST4-MCP",
  "CONST4-E2E",
  "CONST4-PROPERTY",
]);

const TEST_DIRS = Object.freeze(["unit", "integration", "property", "contract", "adversarial", "e2e"]);
const TEST_ID_RE = /\b[A-Z][A-Z0-9]{1,4}(?:-[A-Z0-9]{1,6}){1,2}-\d{2}\b/g;
// The gate's own contract test names every audited id (including the audited gaps), so it can
// never count as evidence that an id has a backing test: it is excluded from the index.
export const SELF_TEST_FILE = "tests/contract/guarantee-matrix.test.mjs";

const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;
const asArray = (value) => (Array.isArray(value) ? value : []);
const listIds = (value) => asArray(value).filter(isNonEmptyString);

async function walkTestFiles(dir, out) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkTestFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".test.mjs")) {
      out.push(full);
    }
  }
  return out;
}

/** Index every test id mentioned by a `*.test.mjs` file under the repository's test levels. */
export async function buildTestIndex(root = ROOT) {
  const files = [];
  for (const level of TEST_DIRS) {
    const dir = path.join(root, "tests", level);
    for (const file of await walkTestFiles(dir, [])) {
      const relative = path.relative(root, file).split(path.sep).join("/");
      if (relative === SELF_TEST_FILE) continue;
      files.push({ file, level });
    }
  }
  const ids = new Map();
  for (const { file, level } of files) {
    const text = await readFile(file, "utf8");
    const relative = path.relative(root, file).split(path.sep).join("/");
    for (const match of text.matchAll(TEST_ID_RE)) {
      const id = match[0];
      if (!ids.has(id)) ids.set(id, []);
      const entry = ids.get(id);
      if (!entry.includes(relative)) entry.push(relative);
    }
    void level;
  }
  for (const entry of ids.values()) entry.sort();
  return { ids, files: files.map(({ file }) => path.relative(root, file).split(path.sep).join("/")) };
}

/** Read and parse a matrix JSON file. */
export async function loadMatrix(file = DEFAULT_MATRIX) {
  return JSON.parse(await readFile(file, "utf8"));
}

function patternToRegExp(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

function rowFailures(row, kind, failures) {
  const id = isNonEmptyString(row?.id) ? row.id : `(${kind}#${failures.length})`;
  if (!isNonEmptyString(row?.id)) {
    failures.push({ code: "ROW_ID_MISSING", rowId: id, message: `${kind} row has no id` });
  }
  if (kind === "guarantee") {
    if (listIds(row?.requirements).length === 0) {
      failures.push({
        code: "ROW_REQUIREMENTS_MISSING",
        rowId: id,
        message: `${id} names no requirement (CORE-*/SEC-*/...)`,
      });
    }
    if (!isNonEmptyString(row?.acceptance)) {
      failures.push({
        code: "ROW_ACCEPTANCE_MISSING",
        rowId: id,
        message: `${id} carries no acceptance criterion`,
      });
    }
  } else if (!isNonEmptyString(row?.block)) {
    failures.push({
      code: "ROW_BLOCK_MISSING",
      rowId: id,
      message: `${id} does not name the mandatory test block`,
    });
  }

  if (listIds(row?.tasks).length === 0) {
    failures.push({
      code: "ROW_TASKS_MISSING",
      rowId: id,
      message: `${id} lacks a task: every guarantee and mandatory test block needs at least one associated task`,
    });
  }
  if (listIds(row?.tests).length === 0) {
    failures.push({
      code: "ROW_TESTS_MISSING",
      rowId: id,
      message: `${id} lacks a test: every guarantee and mandatory test block needs at least one test`,
    });
  }

  if (kind === "guarantee") {
    if (listIds(row?.positive).length === 0) {
      failures.push({
        code: "POLARITY_POSITIVE_MISSING",
        rowId: id,
        message: `${id} maps to no positive test id (SEC-11)`,
      });
    }
    if (listIds(row?.negative).length === 0) {
      failures.push({
        code: "POLARITY_NEGATIVE_MISSING",
        rowId: id,
        message: `${id} maps to no negative test id (SEC-11)`,
      });
    }
  }
}

function normalizeRow(row, kind) {
  return {
    id: isNonEmptyString(row?.id) ? row.id : "",
    kind,
    name: isNonEmptyString(row?.name) ? row.name : "",
    block: isNonEmptyString(row?.block) ? row.block : "",
    requirements: listIds(row?.requirements),
    tasks: listIds(row?.tasks),
    tests: listIds(row?.tests),
    positive: listIds(row?.positive),
    negative: listIds(row?.negative),
    acceptance: isNonEmptyString(row?.acceptance) ? row.acceptance : "",
    note: isNonEmptyString(row?.note) ? row.note : "",
  };
}

function validateDocumentedGaps(documentedGaps, failures) {
  const out = [];
  for (const gap of asArray(documentedGaps)) {
    const kind = isNonEmptyString(gap?.kind) ? gap.kind : "";
    const ok =
      isNonEmptyString(kind) &&
      isNonEmptyString(gap?.statement) &&
      ((kind === "manual" && listIds(gap?.ids).length > 0) ||
        (kind === "limit-not-guarantee" && listIds(gap?.limits).length > 0 && listIds(gap?.ids).length > 0) ||
        (kind === "scope-limit" && listIds(gap?.guarantees).length > 0));
    if (!ok) {
      failures.push({
        code: "DOCUMENTED_GAP_MALFORMED",
        rowId: kind || "(documentedGap)",
        message: `documented gap entry is malformed: ${JSON.stringify(gap)}`,
      });
      continue;
    }
    out.push({
      kind,
      ids: listIds(gap.ids),
      limits: listIds(gap.limits),
      guarantees: listIds(gap.guarantees),
      statement: gap.statement,
      source: isNonEmptyString(gap.source) ? gap.source : "",
    });
  }
  return out;
}

/**
 * Check a matrix object. `options.index` is the test index from buildTestIndex(); when omitted the
 * repository is scanned. Returns the normalized rows, the failures that decide `ok`, and every gap
 * (unresolved ids, polarity discrepancies, documented gaps) reported explicitly.
 */
export function checkMatrix(matrix, options = {}) {
  const index = options.index ?? { ids: new Map(), files: [] };
  const resolutionNotes = matrix?.resolutionNotes && typeof matrix.resolutionNotes === "object"
    ? matrix.resolutionNotes
    : {};
  const failures = [];

  const guarantees = asArray(matrix?.guarantees).map((row) => normalizeRow(row, "guarantee"));
  const mandatoryBlocks = asArray(matrix?.mandatoryBlocks).map((row) => normalizeRow(row, "block"));

  const seen = new Set();
  for (const row of [...guarantees, ...mandatoryBlocks]) {
    rowFailures(row, row.kind, failures);
    if (isNonEmptyString(row.id)) {
      if (seen.has(row.id)) {
        failures.push({ code: "DUPLICATE_ROW", rowId: row.id, message: `${row.id} appears more than once` });
      }
      seen.add(row.id);
    }
  }

  const documented = validateDocumentedGaps(matrix?.documentedGaps, failures);

  // --- test id resolution -------------------------------------------------------------------
  const testReferences = new Map(); // id -> Set(row ids)
  const wildcardPatterns = [];
  const resolved = new Map();
  const resolvedRows = new Map();

  const noteFor = (id) => (isNonEmptyString(resolutionNotes[id]) ? resolutionNotes[id] : null);

  for (const row of [...guarantees, ...mandatoryBlocks]) {
    for (const entry of row.tests) {
      if (entry.includes("*")) {
        const regex = patternToRegExp(entry);
        const matches = [...index.ids.keys()].filter((id) => regex.test(id)).sort();
        wildcardPatterns.push({ pattern: entry, rows: [row.id], resolved: matches });
        if (matches.length === 0) {
          if (!testReferences.has(entry)) testReferences.set(entry, new Set());
          testReferences.get(entry).add(row.id);
        }
        for (const id of matches) {
          if (!resolvedRows.has(id)) resolvedRows.set(id, new Set());
          resolvedRows.get(id).add(row.id);
        }
        continue;
      }
      if (!testReferences.has(entry)) testReferences.set(entry, new Set());
      testReferences.get(entry).add(row.id);
      const files = index.ids.get(entry);
      if (files && files.length > 0) {
        resolved.set(entry, files);
        if (!resolvedRows.has(entry)) resolvedRows.set(entry, new Set());
        resolvedRows.get(entry).add(row.id);
      }
    }
  }

  const unresolvedTests = [];
  for (const [id, rows] of [...testReferences.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (resolved.has(id)) continue;
    const pattern = id.includes("*");
    unresolvedTests.push({
      id,
      kind: pattern ? "pattern" : "id",
      rows: [...rows].sort(),
      reason: pattern
        ? "no test id in the repository matches this pattern"
        : "no test file in the repository names this test id",
      note: noteFor(id),
    });
  }

  // Resolved ids that exist only in the browser E2E suite: not run by `pnpm test` (NFR-08).
  const e2eOnly = [];
  for (const [id, files] of resolved.entries()) {
    if (files.every((file) => file.startsWith("tests/e2e/"))) {
      e2eOnly.push({ id, rows: [...(resolvedRows.get(id) ?? [])].sort(), files });
    }
  }
  e2eOnly.sort((a, b) => a.id.localeCompare(b.id));

  // --- polarity cross-check (SEC-11, plan §6.6.4) -------------------------------------------
  const polarity = [];
  for (const row of guarantees) {
    const declared = new Set([...row.positive, ...row.negative]);
    const tests = new Set(row.tests.filter((id) => !id.includes("*")));
    for (const id of [...declared].sort()) {
      if (row.tests.length > 0 && !tests.has(id)) {
        polarity.push({
          rowId: row.id,
          id,
          issue: "declared in the §6.6.4 polarity map but absent from the §6.8.8 test list",
        });
      }
    }
    for (const id of [...tests].sort()) {
      if (!declared.has(id)) {
        polarity.push({ rowId: row.id, id, issue: "listed in §6.8.8 with no positive/negative polarity in §6.6.4" });
      }
    }
  }

  return {
    ok: failures.length === 0,
    guarantees,
    mandatoryBlocks,
    failures,
    resolved,
    gaps: {
      documented,
      unresolvedTests,
      wildcardPatterns,
      polarity,
      e2eOnly,
    },
  };
}

/** Render the check result as the report printed by the CLI and asserted by the contract test. */
export function formatReport(result) {
  const lines = [];
  lines.push("GUARANTEE-MATRIX-01 — guarantee → requirement → task → test traceability (plan.md:1961-2007 §6.8.8)");
  lines.push("");
  lines.push("Guarantee rows:");
  for (const row of result.guarantees) {
    lines.push(
      `  ${row.id} ${row.name} | requirements: ${row.requirements.join(", ")} | tasks: ${row.tasks.join(", ")} | tests: ${row.tests.join(", ")} | positive: ${row.positive.join(", ")} | negative: ${row.negative.join(", ")}`,
    );
  }
  lines.push("");
  lines.push("Mandatory test blocks of [CONST §4]:");
  for (const row of result.mandatoryBlocks) {
    lines.push(
      `  ${row.id} ${row.block} | tasks: ${row.tasks.join(", ")} | tests: ${row.tests.join(", ")}`,
    );
  }
  lines.push("");
  lines.push(`Resolved test ids (${result.resolved.size}):`);
  for (const [id, files] of [...result.resolved.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push(`  ${id} → ${files.join(", ")}`);
  }
  lines.push("");
  lines.push("Wildcard patterns:");
  for (const item of result.gaps.wildcardPatterns) {
    lines.push(`  ${item.pattern} → ${item.resolved.length} id(s): ${item.resolved.join(", ")}`);
  }
  lines.push("");
  const failures = result.failures.length;
  lines.push(`Failures (${failures}):`);
  for (const failure of result.failures) {
    lines.push(`  FAIL ${failure.rowId} ${failure.code}: ${failure.message}`);
  }
  lines.push("");
  lines.push("Traceability gaps reported, not closed:");
  for (const gap of result.gaps.documented) {
    const subject =
      gap.kind === "limit-not-guarantee"
        ? `${gap.limits.join(", ")} are limits, not guarantees; tests asserting documented behaviour only: ${gap.ids.join(", ")}`
        : gap.kind === "scope-limit"
          ? `${gap.guarantees.join(", ")} evidenced only at declared sinks (${gap.limits.join(", ")})`
          : `${gap.ids.join(", ")} (manual, no automated test)`;
    lines.push(`  - [${gap.kind}] ${subject}`);
    lines.push(`      ${gap.statement}`);
    if (gap.source) lines.push(`      source: ${gap.source}`);
  }
  lines.push("");
  const unresolved = result.gaps.unresolvedTests;
  lines.push(`Unresolved test ids (${unresolved.length}) — named by the matrix, no test file in the repository:`);
  for (const item of unresolved) {
    lines.push(`  - ${item.id} (${item.rows.join(", ")}) — ${item.reason}${item.note ? `; ${item.note}` : ""}`);
  }
  lines.push("");
  const polarity = result.gaps.polarity;
  lines.push(`Polarity discrepancies (${polarity.length}) — §6.6.4 positive/negative map vs §6.8.8 test list:`);
  for (const item of polarity) {
    lines.push(`  - ${item.rowId} ${item.id}: ${item.issue}`);
  }
  lines.push("");
  lines.push(
    `Resolved only to the browser E2E suite (${result.gaps.e2eOnly.length}) — not run by \`pnpm test\` (NFR-08):`,
  );
  for (const item of result.gaps.e2eOnly) {
    lines.push(`  - ${item.id} (${item.rows.join(", ")}) → ${item.files.join(", ")}`);
  }
  lines.push("");
  const summary = `${result.guarantees.length} guarantee rows, ${result.mandatoryBlocks.length} mandatory blocks, ${failures} failures, ${unresolved.length} unresolved test ids, ${polarity.length} polarity discrepancies, ${result.gaps.documented.length} documented gaps`;
  lines.push(`${result.ok ? "OK" : "FAILED"}: ${summary}`);
  return lines.join("\n");
}

async function main(argv) {
  let matrixFile = DEFAULT_MATRIX;
  let root = ROOT;
  const args = [...argv];
  while (args.length) {
    const arg = args.shift();
    if (arg === "--matrix") {
      const value = args.shift();
      if (!value) {
        console.log("Usage: node scripts/guarantee-matrix.mjs [--matrix <file>] [--root <dir>]");
        return 2;
      }
      matrixFile = path.resolve(value);
    } else if (arg === "--root") {
      const value = args.shift();
      if (!value) {
        console.log("Usage: node scripts/guarantee-matrix.mjs [--matrix <file>] [--root <dir>]");
        return 2;
      }
      root = path.resolve(value);
    } else {
      console.log("Usage: node scripts/guarantee-matrix.mjs [--matrix <file>] [--root <dir>]");
      return 2;
    }
  }
  const matrix = await loadMatrix(matrixFile);
  const result = checkMatrix(matrix, { index: await buildTestIndex(root) });
  console.log(formatReport(result));
  return result.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
