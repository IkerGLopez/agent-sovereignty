// core/observability — redaction-safe observability model (spec S7 / T-016).
// Contracts: docs/contracts.md row `Observability` (`record(event, labels) -> sanitisedRecord`)
// and invariant INV-13 (the output contains label names only). Catalogue: SEC-OBS-01 (SEC-09).
// Typedef: `SanitisedRecord` in core/contracts.js.
//
// Pure ESM, zero external dependencies: no I/O, no clock, no randomness, no module-level mutable
// state, inputs never mutated. Imports only the frozen decision list (`DECISIONS`, so a record's
// `decision` is one of the five) and the label lattice (`core/labels` `label()` for normalising
// label names: sorted, unique, frozen). Label normalisation is never re-implemented here.
//
// THE MODEL (frozen for this module)
//   sanitisedRecord = {
//     kind: string,                 // required, non-empty token, e.g. "log" | "trace" | "receipt" | "error"
//     labels: readonly string[],    // required label NAME list, normalised through core/labels
//     decision?: string,            // optional, one of `DECISIONS`
//     reasonCode?: string,          // optional token
//     intentId?: string,            // optional token
//     recordedAt?: string           // optional ISO-8601 timestamp
//   }
// Those six keys are the whole allow-list (`ALLOWED_FIELDS`); anything else is rejected, never
// dropped. Every emitted value is a label NAME or one of the four allow-listed scalars.
//
// `record(event, labels, options?)`: builds the candidate from `event` — a MediationResult
// (`decision`, `reasonCode`, `labelsInvolved`, `intentId`) or an ad-hoc event object
// (`{ kind, labels?, ...scalars }`) or a bare kind string — plus the `labels` name list, then
// hands it to `sanitize()`. `options` accepts `{ kind }` only (used when the event has no kind).
// Label names supplied through `labels` (name list), `event.labels` and `event.labelsInvolved`
// are all kept (INV-2: a label name is never dropped); any non-string entry fails.
//
// `sanitize(candidate)` is fail-closed and strict: it returns the frozen record or throws a
// `SanitisationError` (name `"SanitisationError"`, `reasonCode` in `OBSERVABILITY_REASON_CODES`).
// It fails on: a field outside the allow-list (`unknown-field`), a nested object or array where
// a scalar is allowed (`nested-value`), a non-string label entry (`non-string-label`), any value
// that looks like injected content — free text, an assignment (`key=value`), an email, a date,
// a long digit run, control characters, punctuation outside the token charset (`injected-content`)
// — a scalar of the wrong shape (`invalid-scalar`) and a missing/empty/non-string kind. Nothing
// is truncated or "cleaned": an injected value never reaches a record. The error message names
// the field and the reason code only; it never echoes the offending value.
//
// `scan(artifacts, values)` is the leak-scan helper SEC-OBS-01 uses: it counts occurrences of
// each protected value across artifacts (records, log lines, trace entries, receipt fields,
// error strings) so a clean set yields `0` and any leaked value a positive count.
//
// Limits: the injected-content detector is a deterministic heuristic over the token charset, not
// a semantic classifier — a value crafted to look exactly like a label name (for example a
// letter-only surname) is indistinguishable from a name. Enforcement of "names only" therefore
// also rests on the caller never putting a protected value where a label name belongs, and on
// `scan()` over the captured artifacts.
// ---------------------------------------------------------------------------------------------

import { DECISIONS } from "../contracts.js";
import { label } from "../labels/index.js";

/** Conventional record kinds. Frozen; `kind` is only required to be a non-empty token. */
export const RECORD_KINDS = Object.freeze([
  "mediation",
  "log",
  "trace",
  "receipt",
  "error",
  "telemetry",
  "view",
]);

/** The optional scalar fields an observability record may carry (allow-list, in key order). */
export const SCALAR_FIELDS = Object.freeze(["decision", "reasonCode", "intentId", "recordedAt"]);

/** The complete allow-list of record fields: `kind`, `labels` and the scalars. Frozen. */
export const ALLOWED_FIELDS = Object.freeze(["kind", "labels", ...SCALAR_FIELDS]);

/** The frozen reason-code table for `SanitisationError.reasonCode`. */
export const OBSERVABILITY_REASON_CODES = Object.freeze({
  NOT_AN_OBJECT: "not-an-object",
  UNKNOWN_FIELD: "unknown-field",
  MISSING_KIND: "missing-kind",
  INVALID_KIND: "invalid-kind",
  INVALID_LABELS: "invalid-labels",
  NON_STRING_LABEL: "non-string-label",
  NESTED_VALUE: "nested-value",
  INJECTED_CONTENT: "injected-content",
  INVALID_SCALAR: "invalid-scalar",
});

/** The frozen error name of the sanitizer failure. */
export const SANITISATION_ERROR_NAME = "SanitisationError";

/** Raised by `sanitize()` / `record()` when a candidate is not a sanitised record. */
export class SanitisationError extends Error {
  /**
   * @param {string} reasonCode one of `OBSERVABILITY_REASON_CODES`
   * @param {string} message field-and-reason description; never the offending value
   */
  constructor(reasonCode, message) {
    super(message + " (" + reasonCode + ")");
    this.name = SANITISATION_ERROR_NAME;
    this.reasonCode = reasonCode;
  }
}

const MAX_TOKEN_LENGTH = 128;
const TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const ISO_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const DIGIT_RUN_PATTERN = /[0-9]{5,}/;
const DATE_LIKE_PATTERNS = Object.freeze([
  /\d{4}-\d{2}-\d{2}/,
  /\d{1,2}\.\d{1,2}\.\d{2,4}/,
  /\d{4}\/\d{2}\/\d{2}/,
]);
const PUNCTUATION_PATTERN = /[=:@#$%^&*()[\]{}<>;'"`\\|~!?,/+]/;

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Deterministic heuristic: does this string look like injected content rather than a token? */
function looksLikeInjectedContent(value) {
  if (typeof value !== "string") return true;
  if (value.length === 0 || value.length > MAX_TOKEN_LENGTH) return true;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  if (/\s/.test(value)) return true;
  if (PUNCTUATION_PATTERN.test(value)) return true;
  if (DIGIT_RUN_PATTERN.test(value)) return true;
  if (DATE_LIKE_PATTERNS.some((pattern) => pattern.test(value))) return true;
  // A name or scalar token carries at least one ASCII letter; a bare number is not a token.
  if (!/[A-Za-z]/.test(value)) return true;
  return false;
}

/** True iff `value` is a non-empty token that does not look like injected content. */
function isToken(value) {
  return typeof value === "string" && TOKEN_PATTERN.test(value) && !looksLikeInjectedContent(value);
}

function nestedOrObject(value) {
  return value !== null && (typeof value === "object" || typeof value === "function");
}

function validateKind(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new SanitisationError(OBSERVABILITY_REASON_CODES.INVALID_KIND, "field \"kind\" must be a non-empty string");
  }
  if (!isToken(value)) {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
      "field \"kind\" does not look like a record kind",
    );
  }
  return value;
}

function validateScalar(field, value) {
  if (nestedOrObject(value)) {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.NESTED_VALUE,
      "field \"" + field + "\" must be a scalar string, not a nested value",
    );
  }
  if (typeof value !== "string") {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.INVALID_SCALAR,
      "field \"" + field + "\" must be a string",
    );
  }
  if (field === "decision") {
    if (!DECISIONS.includes(value)) {
      throw new SanitisationError(
        OBSERVABILITY_REASON_CODES.INVALID_SCALAR,
        "field \"decision\" must be one of the five decisions",
      );
    }
    return value;
  }
  if (field === "recordedAt") {
    if (!ISO_TIMESTAMP_PATTERN.test(value)) {
      throw new SanitisationError(
        OBSERVABILITY_REASON_CODES.INVALID_SCALAR,
        "field \"recordedAt\" must be an ISO-8601 timestamp",
      );
    }
    return value;
  }
  // reasonCode, intentId
  if (value.length === 0) {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.INVALID_SCALAR,
      "field \"" + field + "\" must be a non-empty string",
    );
  }
  if (!isToken(value)) {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
      "field \"" + field + "\" does not look like a scalar token",
    );
  }
  return value;
}

function validateLabels(raw) {
  if (!Array.isArray(raw)) {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.INVALID_LABELS,
      "field \"labels\" must be an array of label names",
    );
  }
  const names = [];
  for (const entry of raw) {
    if (typeof entry !== "string" || nestedOrObject(entry)) {
      throw new SanitisationError(
        OBSERVABILITY_REASON_CODES.NON_STRING_LABEL,
        "field \"labels\" carries a non-string entry where a label name is expected",
      );
    }
    if (!isToken(entry)) {
      throw new SanitisationError(
        OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
        "field \"labels\" carries a value where a label name is expected",
      );
    }
    names.push(entry);
  }
  // Normalised through the label lattice: sorted, unique, frozen (never re-implemented here).
  return label(names).names;
}

/**
 * Build the frozen sanitised record from a candidate, or throw a `SanitisationError`.
 * @param {unknown} candidate
 * @returns {{ kind: string, labels: readonly string[] }}
 */
export function sanitize(candidate) {
  if (!isPlainObject(candidate)) {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.NOT_AN_OBJECT,
      "candidate must be a plain object",
    );
  }
  if (Object.getOwnPropertySymbols(candidate).length > 0) {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
      "candidate carries a symbol field outside the allow-list",
    );
  }
  for (const key of Object.keys(candidate)) {
    if (!ALLOWED_FIELDS.includes(key)) {
      throw new SanitisationError(
        OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
        "field \"" + key + "\" is not allow-listed",
      );
    }
  }
  if (!hasOwn(candidate, "kind")) {
    throw new SanitisationError(OBSERVABILITY_REASON_CODES.MISSING_KIND, "field \"kind\" is required");
  }
  const kind = validateKind(candidate.kind);
  if (!hasOwn(candidate, "labels")) {
    throw new SanitisationError(OBSERVABILITY_REASON_CODES.INVALID_LABELS, "field \"labels\" is required");
  }
  const labels = validateLabels(candidate.labels);

  const record = { kind, labels };
  for (const field of SCALAR_FIELDS) {
    if (!hasOwn(candidate, field)) continue;
    record[field] = validateScalar(field, candidate[field]);
  }
  return Object.freeze(record);
}

/**
 * Build a sanitised observability record from an event and a label name list, then sanitise it.
 * `event` is a MediationResult, an ad-hoc event object, or a bare kind string.
 * @param {unknown} event
 * @param {Iterable<string>} [labels]
 * @param {{ kind?: string }} [options]
 */
export function record(event, labels, options) {
  if (options !== undefined) {
    if (!isPlainObject(options)) {
      throw new SanitisationError(
        OBSERVABILITY_REASON_CODES.NOT_AN_OBJECT,
        "options must be a plain object",
      );
    }
    for (const key of Object.keys(options)) {
      if (key !== "kind") {
        throw new SanitisationError(
          OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
          "option \"" + key + "\" is not allow-listed",
        );
      }
    }
  }

  let source;
  if (typeof event === "string") source = { kind: event };
  else if (isPlainObject(event)) source = event;
  else {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.NOT_AN_OBJECT,
      "event must be a plain object or a kind string",
    );
  }
  if (Object.getOwnPropertySymbols(source).length > 0) {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
      "event carries a symbol field outside the allow-list",
    );
  }

  const candidate = {};
  for (const key of Object.keys(source)) {
    if (key === "labels" || key === "labelsInvolved") continue;
    if (!ALLOWED_FIELDS.includes(key)) {
      throw new SanitisationError(
        OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
        "field \"" + key + "\" is not allow-listed",
      );
    }
    candidate[key] = source[key];
  }

  const optionKind = options !== undefined && hasOwn(options, "kind") ? options.kind : undefined;
  if (!hasOwn(candidate, "kind")) {
    if (optionKind === undefined) {
      throw new SanitisationError(OBSERVABILITY_REASON_CODES.MISSING_KIND, "field \"kind\" is required");
    }
    candidate.kind = optionKind;
  } else if (optionKind !== undefined && optionKind !== candidate.kind) {
    throw new SanitisationError(
      OBSERVABILITY_REASON_CODES.INVALID_KIND,
      "field \"kind\" conflicts between the event and options",
    );
  }

  // Every label name contributed by the caller, the event or a mediation result is kept.
  const names = [];
  let anySupplied = false;
  const collect = (value) => {
    if (value === undefined) return;
    anySupplied = true;
    if (!Array.isArray(value)) {
      throw new SanitisationError(
        OBSERVABILITY_REASON_CODES.INVALID_LABELS,
        "field \"labels\" must be an array of label names",
      );
    }
    for (const entry of value) {
      if (typeof entry !== "string" || nestedOrObject(entry)) {
        throw new SanitisationError(
          OBSERVABILITY_REASON_CODES.NON_STRING_LABEL,
          "field \"labels\" carries a non-string entry where a label name is expected",
        );
      }
      names.push(entry);
    }
  };
  collect(labels);
  collect(source.labels);
  collect(source.labelsInvolved);
  candidate.labels = anySupplied ? names : [];

  return sanitize(candidate);
}

/**
 * Count occurrences of each protected value across artifacts (records, log lines, trace entries,
 * receipt fields, error strings). Returns `0` when no artifact contains any value.
 * @param {unknown} artifacts a record or an array of artifacts
 * @param {string | readonly string[]} values one protected value or a list of them
 * @returns {number}
 */
export function scan(artifacts, values) {
  const list = Array.isArray(artifacts) ? artifacts : [artifacts];
  const rawValues = Array.isArray(values) ? values : [values];
  if (rawValues.length === 0) {
    throw new TypeError("scan: values must contain at least one non-empty string");
  }
  const needles = rawValues.map((value) => {
    if (typeof value !== "string" || value.length === 0) {
      throw new TypeError("scan: every value must be a non-empty string");
    }
    return value;
  });
  let count = 0;
  for (const artifact of list) {
    let text;
    if (typeof artifact === "string") text = artifact;
    else if (artifact === null || artifact === undefined) text = "";
    else {
      try {
        text = JSON.stringify(artifact) ?? "";
      } catch {
        text = String(artifact);
      }
    }
    for (const needle of needles) {
      let from = 0;
      for (;;) {
        const at = text.indexOf(needle, from);
        if (at === -1) break;
        count += 1;
        from = at + needle.length;
      }
    }
  }
  return count;
}
