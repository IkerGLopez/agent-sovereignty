#!/usr/bin/env node
// Guarantee → requirement → task → test traceability matrix as an offline gate
// (task T-042, plan.md:1961-2007 §6.8.8; SEC-11 plan.md:223; NFR-08 plan.md:243).
//
// Usage:
//   node scripts/guarantee-matrix.mjs [--matrix <file>] [--root <dir>]
//
// The matrix data lives in scripts/guarantee-matrix.json. This module exports the check function
// used by tests/contract/guarantee-matrix.test.mjs (`GUARANTEE-MATRIX-01`) and prints the same
// report as a CLI. Exit code 0 when no row lacks a task or a test, SEC-11 polarity holds and
// test-id resolution matches the matrix's declared gaps; 1 when the check fails; 2 when the
// invocation or its inputs cannot be read (usage error, missing or invalid matrix file, missing
// root, unreadable test directory, zero test files). Unresolved test ids and the documented
// traceability gaps of §6.8.8 are always reported, never hidden and never counted as passes.
//
// The check validates the rows it is given; that the committed matrix carries exactly the nine
// [G1]-[G9] rows and the five mandatory blocks of [CONST §4] is asserted by the contract test.
// Test-id resolution: a concrete id is resolved only when it appears inside a test declaration
// name of a `*.test.mjs` file under tests/{unit,integration,property,contract,adversarial,e2e} —
// the name literal of a `test(...)`/`it(...)`/`describe(...)` declaration or an exported
// suite/test declaration — never on a comment-only, prose-only or string-literal-only mention.
// A wildcard pattern
// resolves to the discovered ids matching it. Anything not resolved is reported as a gap, and the
// matrix declares the unresolved concrete ids it expects (`expectedUnresolvedTestIds`): an
// undeclared unresolved id and a declared id that now resolves are both failures.

import { readdir, readFile, stat } from "node:fs/promises";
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

/** An unreadable or malformed gate input: the CLI reports it cleanly and exits 2. */
export class MatrixInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "MatrixInputError";
  }
}

const USAGE = "Usage: node scripts/guarantee-matrix.mjs [--matrix <file>] [--root <dir>]";

/**
 * Tokenize JavaScript source far enough to tell a test declaration name from text that only
 * looks like one: whitespace and comments are dropped, a string or template literal becomes a
 * single token carrying its raw content (a template with a substitution is marked dynamic and
 * never a static name), and every other identifier, number or punctuator is its own token.
 */
function tokenizeSource(source) {
  const tokens = [];
  const n = source.length;
  const isIdentStart = (ch) => /[A-Za-z_$]/.test(ch);
  const isIdentPart = (ch) => /[A-Za-z0-9_$]/.test(ch);
  const readQuoted = (quote, start) => {
    let j = start + 1;
    let value = "";
    while (j < n) {
      const c = source[j];
      if (c === "\\") {
        value += c + (source[j + 1] ?? "");
        j += 2;
        continue;
      }
      if (c === quote) return { end: j + 1, value };
      if (c === "\n") return { end: j, value };
      value += c;
      j++;
    }
    return { end: n, value };
  };
  const readTemplate = (start) => {
    let j = start + 1;
    let value = "";
    let dynamic = false;
    while (j < n) {
      const c = source[j];
      if (c === "\\") {
        value += c + (source[j + 1] ?? "");
        j += 2;
        continue;
      }
      if (c === "`") return { end: j + 1, value, dynamic };
      if (c === "$" && source[j + 1] === "{") {
        dynamic = true;
        j += 2;
        let depth = 1;
        while (j < n && depth > 0) {
          const d = source[j];
          if (d === '"' || d === "'") {
            j = readQuoted(d, j).end;
            continue;
          }
          if (d === "`") {
            j = readTemplate(j).end;
            continue;
          }
          if (d === "{") depth++;
          else if (d === "}") depth--;
          j++;
        }
        continue;
      }
      value += c;
      j++;
    }
    return { end: n, value, dynamic };
  };
  let i = 0;
  while (i < n) {
    const ch = source[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "/") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const { end, value } = readQuoted(ch, i);
      tokens.push({ type: "string", value, dynamic: false });
      i = end;
      continue;
    }
    if (ch === "`") {
      const { end, value, dynamic } = readTemplate(i);
      tokens.push({ type: "string", value, dynamic });
      i = end;
      continue;
    }
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(source[j])) j++;
      tokens.push({ type: "ident", value: source.slice(i, j) });
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[0-9A-Za-z_.]/.test(source[j])) j++;
      tokens.push({ type: "number", value: source.slice(i, j) });
      i = j;
      continue;
    }
    tokens.push({ type: "punct", value: ch });
    i++;
  }
  return tokens;
}

const TEST_DECLARATION_CALLEES = new Set(["test", "it", "describe"]);

/** Names of real `test(...)`/`it(...)`/`describe(...)` declarations (any `.<variant>`). */
function declaredCallNames(tokens) {
  const names = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type !== "ident" || !TEST_DECLARATION_CALLEES.has(token.value)) continue;
    if (tokens[i - 1]?.value === ".") continue; // a property call such as `obj.test(...)`
    let j = i + 1;
    if (tokens[j]?.value === ".") {
      if (tokens[j + 1]?.type !== "ident") continue;
      j += 2;
    }
    if (tokens[j]?.value !== "(") continue;
    const argument = tokens[j + 1];
    if (argument?.type === "string" && !argument.dynamic) names.push(argument.value);
  }
  return names;
}

/**
 * Names of exported suite/test declarations: `export const X = [...]` or `= {...}` whose literal
 * carries `id:`/`name:` string fields. A bare exported string or arbitrary exported data is not
 * a test declaration and names nothing.
 */
function exportedDeclarationNames(tokens) {
  const names = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== "ident" || tokens[i].value !== "export") continue;
    let j = i + 1;
    if (tokens[j]?.type !== "ident" || !["const", "let", "var"].includes(tokens[j].value)) continue;
    j++;
    if (tokens[j]?.type !== "ident") continue;
    j++;
    if (tokens[j]?.value !== "=") continue;
    j++;
    const first = tokens[j];
    if (!first || (first.value !== "{" && first.value !== "[")) continue;
    let depth = 0;
    for (; j < tokens.length; j++) {
      const token = tokens[j];
      if (token.value === "{" || token.value === "[" || token.value === "(") {
        depth++;
        continue;
      }
      if (token.value === "}" || token.value === "]" || token.value === ")") {
        depth--;
        if (depth <= 0) break;
        continue;
      }
      if (
        token.type === "ident" &&
        (token.value === "id" || token.value === "name") &&
        tokens[j + 1]?.value === ":" &&
        tokens[j + 2]?.type === "string" &&
        !tokens[j + 2].dynamic &&
        isNonEmptyString(tokens[j + 2].value)
      ) {
        names.push(tokens[j + 2].value);
      }
    }
  }
  return names;
}

/**
 * Every declared test or suite name in a test file's source: the name literal of each real
 * `test(...)`/`it(...)`/`describe(...)` declaration and of each exported suite/test declaration.
 * A comment, a plain string literal that merely contains declaration-shaped text, and any other
 * string data name nothing.
 */
export function extractDeclaredTestNames(source) {
  const tokens = tokenizeSource(source);
  return [...declaredCallNames(tokens), ...exportedDeclarationNames(tokens)];
}

async function walkTestFiles(dir, out) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return out; // a test level this repository does not carry
    throw new MatrixInputError(`cannot read test directory ${dir}: ${error?.code ?? error?.message ?? error}`);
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

/**
 * Index every test id declared by a `*.test.mjs` file under the repository's test levels: an id
 * is indexed only when it appears in a test declaration name (see extractDeclaredTestNames).
 * A missing root, an unreadable test directory or a root with zero test files throws
 * MatrixInputError instead of yielding an empty index that would turn the gate green.
 */
export async function buildTestIndex(root = ROOT) {
  let rootStat;
  try {
    rootStat = await stat(root);
  } catch (error) {
    throw new MatrixInputError(
      `root directory is missing or unreadable: ${root} (${error?.code ?? error?.message ?? error})`,
    );
  }
  if (!rootStat.isDirectory()) {
    throw new MatrixInputError(`root is not a directory: ${root}`);
  }
  const files = [];
  for (const level of TEST_DIRS) {
    const dir = path.join(root, "tests", level);
    for (const file of await walkTestFiles(dir, [])) {
      const relative = path.relative(root, file).split(path.sep).join("/");
      if (relative === SELF_TEST_FILE) continue;
      files.push(file);
    }
  }
  if (files.length === 0) {
    throw new MatrixInputError(
      `no *.test.mjs files under ${path.join(root, "tests")} for the levels ${TEST_DIRS.join(", ")}`,
    );
  }
  const ids = new Map();
  for (const file of files) {
    const relative = path.relative(root, file).split(path.sep).join("/");
    let text;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      throw new MatrixInputError(`cannot read test file ${file}: ${error?.code ?? error?.message ?? error}`);
    }
    for (const name of extractDeclaredTestNames(text)) {
      for (const match of name.matchAll(TEST_ID_RE)) {
        const id = match[0];
        if (!ids.has(id)) ids.set(id, []);
        const entry = ids.get(id);
        if (!entry.includes(relative)) entry.push(relative);
      }
    }
  }
  for (const entry of ids.values()) entry.sort();
  return { ids, files: files.map((file) => path.relative(root, file).split(path.sep).join("/")) };
}

/** Read and parse a matrix JSON file; an unreadable or invalid file throws MatrixInputError. */
export async function loadMatrix(file = DEFAULT_MATRIX) {
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    throw new MatrixInputError(`cannot read matrix file ${file}: ${error?.code ?? error?.message ?? error}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new MatrixInputError(`matrix file ${file} is not valid JSON: ${error?.message ?? error}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new MatrixInputError(`matrix file ${file} must contain a JSON object`);
  }
  return parsed;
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

/** Return a usable test index or record INDEX_MISSING; never scan the repository implicitly. */
function requireTestIndex(index, failures) {
  const valid =
    index &&
    typeof index === "object" &&
    index.ids instanceof Map &&
    Array.isArray(index.files);
  if (valid) return index;
  failures.push({
    code: "INDEX_MISSING",
    rowId: "(index)",
    message:
      "checkMatrix requires options.index from buildTestIndex(root): the repository is not scanned implicitly and a missing index cannot pass the gate",
  });
  return { ids: new Map(), files: [] };
}

/**
 * Check a matrix object. `options.index` — the test index returned by buildTestIndex(root) — is
 * required: the check never scans the repository itself, and a missing or malformed index yields
 * the INDEX_MISSING failure instead of a vacuous `ok: true`. Returns the normalized rows, the
 * failures that decide `ok`, and every gap (unresolved ids, polarity discrepancies, documented
 * gaps) reported explicitly. Unresolved concrete ids must be declared in the matrix's
 * `expectedUnresolvedTestIds`: an undeclared unresolved id fails (UNEXPECTED_UNRESOLVED_TEST_ID)
 * and a declared id that now resolves fails as stale (STALE_UNRESOLVED_TEST_ID).
 */
export function checkMatrix(matrix, options = {}) {
  const failures = [];
  const index = requireTestIndex(options.index, failures);
  const resolutionNotes = matrix?.resolutionNotes && typeof matrix.resolutionNotes === "object"
    ? matrix.resolutionNotes
    : {};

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
        : "no test declaration in the repository names this test id",
      note: noteFor(id),
    });
  }

  // --- resolution regression gate -------------------------------------------------------------
  // The matrix declares the unresolved concrete ids it expects (`expectedUnresolvedTestIds`).
  // An undeclared unresolved id fails the gate, and a declared id that now resolves is stale.
  const expectedUnresolvedList = listIds(matrix?.expectedUnresolvedTestIds);
  if (matrix?.expectedUnresolvedTestIds !== undefined && !Array.isArray(matrix.expectedUnresolvedTestIds)) {
    failures.push({
      code: "EXPECTED_UNRESOLVED_MALFORMED",
      rowId: "(expectedUnresolvedTestIds)",
      message: "expectedUnresolvedTestIds must be an array of concrete test ids",
    });
  }
  const expectedUnresolved = new Set(expectedUnresolvedList);
  for (const item of unresolvedTests) {
    if (item.kind !== "id") continue;
    if (expectedUnresolved.has(item.id)) continue;
    failures.push({
      code: "UNEXPECTED_UNRESOLVED_TEST_ID",
      rowId: item.rows.join(", "),
      message: `${item.id} is unresolved and not declared in expectedUnresolvedTestIds: add a test declaration that names it or declare the gap explicitly`,
    });
  }
  for (const id of [...expectedUnresolved].sort()) {
    const files = resolved.get(id);
    if (files && files.length > 0) {
      failures.push({
        code: "STALE_UNRESOLVED_TEST_ID",
        rowId: id,
        message: `${id} is declared in expectedUnresolvedTestIds but now resolves to ${files.join(", ")}: remove the stale declaration`,
      });
    } else if (!testReferences.has(id)) {
      failures.push({
        code: "UNKNOWN_UNRESOLVED_TEST_ID",
        rowId: id,
        message: `${id} is declared in expectedUnresolvedTestIds but no matrix row names it`,
      });
    }
  }
  const sortedExpectedUnresolved = [...expectedUnresolved].sort();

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
      expectedUnresolved: sortedExpectedUnresolved,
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
  const expectedUnresolved = result.gaps.expectedUnresolved ?? [];
  lines.push(
    `Unresolved test ids (${unresolved.length}) — named by the matrix, no test declaration in the repository names them:`,
  );
  for (const item of unresolved) {
    const declared =
      item.kind === "id"
        ? expectedUnresolved.includes(item.id)
          ? " (declared in expectedUnresolvedTestIds)"
          : " (UNDECLARED)"
        : "";
    lines.push(
      `  - ${item.id} (${item.rows.join(", ")}) — ${item.reason}${item.note ? `; ${item.note}` : ""}${declared}`,
    );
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
        console.log(USAGE);
        return 2;
      }
      matrixFile = path.resolve(value);
    } else if (arg === "--root") {
      const value = args.shift();
      if (!value) {
        console.log(USAGE);
        return 2;
      }
      root = path.resolve(value);
    } else {
      console.log(USAGE);
      return 2;
    }
  }
  let matrix;
  let index;
  try {
    matrix = await loadMatrix(matrixFile);
    index = await buildTestIndex(root);
  } catch (error) {
    // A missing/invalid matrix file, a missing root, an unreadable test directory or a root with
    // zero test files: a clean diagnostic and exit 2, never a stack trace and never a green gate.
    console.error(`guarantee-matrix: ${error?.message ?? error}`);
    console.error(USAGE);
    return 2;
  }
  const result = checkMatrix(matrix, { index });
  console.log(formatReport(result));
  return result.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
