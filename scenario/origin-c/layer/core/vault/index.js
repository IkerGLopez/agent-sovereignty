// core/vault — opaque-reference vault and conservative label propagation for the model context
// (spec S8 / T-017). Requirements: LLM-01...LLM-04, LLM-06 (plan.md:431-436). Contracts:
// docs/contracts.md rows `Label` (INV-1, INV-2) and `MediationResult` (INV-3...INV-7).
//
// Pure ESM. The only imports are `core/labels` (the lattice, never re-implemented) and
// `core/policy` (`mediate`, never re-implemented): the sink check calls `mediate(policy,
// request, context)` and only an `allow` decision substitutes a value. Randomness comes from the
// host WebCrypto global (`globalThis.crypto.getRandomValues`), not from an import; no I/O, no
// clock, no module-level mutable state, inputs are never mutated.
//
// ---------------------------------------------------------------------------------------------
// API on the vault object returned by `createVault(options?)` — all state is closure-private
// (a Map in the closure); nothing on the frozen vault object exposes a stored value:
//
//   store(value, labels, fieldName?) -> ref token
//     `labels` is a Label or an iterable of label-name strings (absent -> EMPTY). The stored
//     label is `join(declared, labelOf(value, fieldName))` — never less than its contributors
//     (INV-2). The token is `ref:<base64url-unpadded 128-bit>` from 16 random bytes.
//
//   valueOf(ref) -> { ref, value, label, fieldName }        (runtime-side only, frozen)
//     Unknown or non-string ref -> throws Error with `code = UNKNOWN_REFERENCE`.
//
//   serialiseContext(refs|entries) -> [{ ref, field, type, shape }]   (frozen array)
//     The model-facing context. `refs|entries` is an array whose items are a ref token string or
//     `{ ref, field? }`. `type` and `shape` are derived from the stored value, never taken from
//     the caller, and hold type names and field (schema) names only: no stored value, nested ones
//     included (LLM-02, UT-LLM-02). Unknown ref -> throws `UNKNOWN_REFERENCE`.
//
//   minimise(entries, predicate|spec) -> [{ field, op, value|range?, result, ref?, label }]
//     Context minimisation: a field is presented to the model as a predicate or a range instead
//     of its value (LLM-04, UT-LLM-04). `entries` items are a ref token, `{ field, ref }` or
//     `{ field, value, labels? }`. `spec` is `{ field, op, value|range }`, an array of such
//     specs, or a predicate function `(storedValue, entry) => boolean`; omitted -> `() => true`.
//     Supported ops: `lt`, `lte`, `gt`, `gte`, `between` (inclusive `[low, high]`), `eq`, `neq`.
//     `eq`/`neq` refuse an operand strictly equal to the stored value (it would present the
//     value) and both operands must be two numbers or two strings; anything else, an unknown op
//     or a spec naming an absent entry throws `INVALID_ENTRY`. Entries not named by a spec are
//     omitted from the output (minimised away). A function predicate produces `op: "predicate"`.
//
//   render(ref, sinkPolicy, sinkRequest, context) -> substituted result | refusal (frozen)
//     Render-time substitution AFTER a policy check at the sink: it runs
//     `mediate(sinkPolicy, request, context)` from core/policy. The request it mediates is the
//     caller's `sinkRequest` with the stored value's label names joined into `labels`
//     (conservative label propagation; a malformed `labels` is left malformed so `mediate`
//     denies it, and the caller's object is never mutated). Only `decision === "allow"`
//     substitutes:
//       allow  -> { substituted: true, ref, value, valueLabel, decision, mediation }
//       other  -> { substituted: false, ref, reasonCode: SINK_REFUSED, decision, mediation }
//     The refusal carries the mediation decision in `decision` and the whole frozen
//     `MediationResult` in `mediation`; it never carries the value. An unknown ref is refused
//     with `reasonCode = UNKNOWN_REFERENCE` and `decision: "deny"`. Any internal failure fails
//     closed (refusal, never a substitution).
//
//   redactHistory(history, options?) -> new history (input never mutated)
//     Redaction pass over a chat history (LLM-03). Any literal of a labelled stored value or of
//     a labelled literal declared in `options.literals` (`[{ value, labels }]`, labels non-empty)
//     found in a string of the history is replaced: by the stored value's reference token
//     (`mode: "reference"`, default) or by the redaction marker (`mode: "marker"`). Declared
//     literals always use the marker. String literals match anywhere (conservative over-
//     redaction); numbers match on digit boundaries only. Unlabelled text is untouched. The
//     default marker is `DEFAULT_REDACTION_MARKER` or `options.marker` / `createVault({marker})`.
//
//   inheritLabel(contextEntries, output) -> Label
//     Conservative propagation (LLM-03): the label of the model output is the join of the
//     context labels and `labelOf(output, "output")`, hence >= the join of the context labels
//     (INV-2 direction). Context entries are ref tokens, `{ ref }`, Labels or `{ labels }`.
//
// Limits: labels do not track free text ([L7], LLM-06); only declared sinks (this render step
// and the history pass) are enforced; inference from the predicate operand or field names, and
// covert signalling by placeholder choice, are the named residual attacks ([L13]). The vault
// stores the caller's value by reference and does not clone or freeze it. Booleans and null are
// not redacted in history; numbers are matched as digit tokens. History must be plain data
// (plain objects/arrays/strings/primitives). `valueOf` is runtime-side; the model context path
// (`serialiseContext`, `minimise`) never reads the value.
// ---------------------------------------------------------------------------------------------

import { EMPTY, join, label, labelOf } from "../labels/index.js";
import { mediate } from "../policy/index.js";

/** The refusal reason codes this module returns itself (frozen, distinct, stable). */
export const VAULT_REASON_CODES = Object.freeze({
  UNKNOWN_REFERENCE: "vault-unknown-reference",
  INVALID_ENTRY: "vault-invalid-entry",
  SINK_REFUSED: "vault-sink-refused",
});

/** The default redaction marker for `redactHistory` (frozen). */
export const DEFAULT_REDACTION_MARKER = "[redacted]";

const REF_PREFIX = "ref:";
const REF_RANDOM_BYTES = 16;
const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const MINIMISE_OPS = Object.freeze(["eq", "neq", "lt", "lte", "gt", "gte", "between"]);
const MINIMISE_SPEC_KEYS = Object.freeze(["field", "op", "value", "range"]);
const REDACT_MODES = Object.freeze(["reference", "marker"]);
const MAX_SCHEMA_DEPTH = 4;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function vaultError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function unknownReference(ref) {
  return vaultError(
    VAULT_REASON_CODES.UNKNOWN_REFERENCE,
    "vault: unknown reference token: " + String(ref),
  );
}

function invalidEntry(message) {
  return vaultError(VAULT_REASON_CODES.INVALID_ENTRY, "vault: " + message);
}

/** Normalise declared labels: a Label, an iterable of name strings, or absent -> EMPTY. */
function toLabel(input) {
  if (input === undefined) return EMPTY;
  if (input !== null && typeof input === "object" && Array.isArray(input.names)) {
    return label(input.names);
  }
  return label(input);
}

/** Base64url without padding (RFC 4648 §5), browser-safe: no Buffer, no import. */
function base64url(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += BASE64URL_ALPHABET[b0 >> 2];
    out += BASE64URL_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += BASE64URL_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)];
    if (i + 2 < bytes.length) out += BASE64URL_ALPHABET[b2 & 63];
  }
  return out;
}

/** 16 random bytes from the host WebCrypto global; fail-closed when it is unavailable. */
function randomBytes(length) {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi === undefined || typeof cryptoApi.getRandomValues !== "function") {
    throw new Error("vault: WebCrypto getRandomValues is unavailable; refusing to mint a ref");
  }
  const bytes = new Uint8Array(length);
  cryptoApi.getRandomValues(bytes);
  return bytes;
}

function typeNameOf(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/**
 * Schema of a value: type names and field (schema) names only, never a value. Depth-capped;
 * a cycle is reported as "cyclic".
 */
function shapeOf(value, seen, depth) {
  const type = typeNameOf(value);
  if (type !== "object" && type !== "array") return null;
  if (seen.has(value)) return "cyclic";
  if (depth >= MAX_SCHEMA_DEPTH) return type;

  seen.add(value);
  let shape;
  if (type === "array") {
    const items = new Set();
    for (const item of value) items.add(schemaNodeOf(item, seen, depth + 1));
    shape = Object.freeze({
      length: value.length,
      items: Object.freeze([...items].sort(compareStrings)),
    });
  } else {
    const keys = {};
    for (const key of Object.keys(value).sort(compareStrings)) {
      keys[key] = schemaNodeOf(value[key], seen, depth + 1);
    }
    shape = Object.freeze({ keys: Object.freeze(keys) });
  }
  seen.delete(value);
  return shape;
}

function schemaNodeOf(value, seen, depth) {
  const type = typeNameOf(value);
  if (type !== "object" && type !== "array") return type;
  if (seen.has(value)) return "cyclic";
  if (depth >= MAX_SCHEMA_DEPTH) return type;
  return shapeOf(value, seen, depth);
}

function isComparable(a, b) {
  return (typeof a === "number" && typeof b === "number") ||
    (typeof a === "string" && typeof b === "string");
}

/**
 * Create a vault. `options` accepts `{ marker? }` (the default redaction marker) only.
 * All stored state lives in this closure; the returned object is frozen and exposes methods only.
 */
export function createVault(options) {
  if (options !== undefined) {
    if (!isPlainObject(options)) {
      throw new TypeError("createVault: options must be a plain object");
    }
    for (const key of Object.keys(options)) {
      if (key !== "marker") throw new TypeError("createVault: unknown option: " + key);
    }
  }
  const defaultMarker = options?.marker === undefined ? DEFAULT_REDACTION_MARKER : options.marker;
  if (typeof defaultMarker !== "string" || defaultMarker.length === 0) {
    throw new TypeError("createVault: marker must be a non-empty string");
  }

  /** ref token -> frozen record { ref, value, label, fieldName }. The only value store. */
  const records = new Map();

  function store(value, labels, fieldName) {
    const declared = toLabel(labels);
    if (fieldName !== undefined && typeof fieldName !== "string") {
      throw new TypeError("vault.store: fieldName must be a string");
    }
    const derived = labelOf(value, fieldName ?? "");
    const storedLabel = join(declared, derived);

    let ref;
    do {
      ref = REF_PREFIX + base64url(randomBytes(REF_RANDOM_BYTES));
    } while (records.has(ref));

    records.set(
      ref,
      Object.freeze({ ref, value, label: storedLabel, fieldName: fieldName ?? null }),
    );
    return ref;
  }

  function recordOrThrow(ref) {
    const record = typeof ref === "string" ? records.get(ref) : undefined;
    if (record === undefined) throw unknownReference(ref);
    return record;
  }

  function valueOf(ref) {
    const record = recordOrThrow(ref);
    return Object.freeze({
      ref: record.ref,
      value: record.value,
      label: record.label,
      fieldName: record.fieldName,
    });
  }

  function serialiseEntry(entry) {
    let ref;
    let fieldOverride;
    if (typeof entry === "string") {
      ref = entry;
    } else if (isPlainObject(entry) && typeof entry.ref === "string") {
      ref = entry.ref;
      if (entry.field !== undefined) {
        if (typeof entry.field !== "string" || entry.field.length === 0) {
          throw invalidEntry("serialiseContext: field must be a non-empty string");
        }
        fieldOverride = entry.field;
      }
    } else {
      throw invalidEntry("serialiseContext: entry must be a reference token or { ref, field? }");
    }
    const record = recordOrThrow(ref);
    return Object.freeze({
      ref: record.ref,
      field: fieldOverride !== undefined ? fieldOverride : record.fieldName,
      type: typeNameOf(record.value),
      shape: shapeOf(record.value, new Set(), 0),
    });
  }

  function serialiseContext(refs) {
    if (!Array.isArray(refs)) {
      throw invalidEntry("serialiseContext: expected an array of reference tokens or entries");
    }
    return Object.freeze(refs.map(serialiseEntry));
  }

  function resolveEntry(entry) {
    if (typeof entry === "string") {
      const record = recordOrThrow(entry);
      return { field: record.fieldName, ref: record.ref, value: record.value, label: record.label };
    }
    if (!isPlainObject(entry)) {
      throw invalidEntry("minimise: entry must be a reference token, { field, ref } or { field, value }");
    }
    if (typeof entry.field !== "string" || entry.field.length === 0) {
      throw invalidEntry("minimise: entry.field must be a non-empty string");
    }
    if (entry.ref !== undefined) {
      const record = recordOrThrow(entry.ref);
      return { field: entry.field, ref: record.ref, value: record.value, label: record.label };
    }
    if (!("value" in entry)) {
      throw invalidEntry("minimise: entry needs a ref or a value");
    }
    return {
      field: entry.field,
      ref: undefined,
      value: entry.value,
      label: toLabel(entry.labels),
    };
  }

  function predicateRecord(resolved, base) {
    const record = { ...base };
    if (resolved.ref !== undefined) record.ref = resolved.ref;
    record.label = resolved.label.names;
    return Object.freeze(record);
  }

  function applySpec(resolved, spec) {
    if (!isPlainObject(spec)) throw invalidEntry("minimise: a spec must be a plain object");
    for (const key of Object.keys(spec)) {
      if (!MINIMISE_SPEC_KEYS.includes(key)) {
        throw invalidEntry("minimise: unknown spec key: " + key);
      }
    }
    if (typeof spec.field !== "string" || spec.field.length === 0) {
      throw invalidEntry("minimise: spec.field must be a non-empty string");
    }
    if (typeof spec.op !== "string" || !MINIMISE_OPS.includes(spec.op)) {
      throw invalidEntry("minimise: unsupported op: " + String(spec.op));
    }
    const stored = resolved.value;

    if (spec.op === "between") {
      const range = spec.range;
      if (!Array.isArray(range) || range.length !== 2) {
        throw invalidEntry("minimise: 'between' needs a two-element range");
      }
      const [low, high] = range;
      if (!isComparable(stored, low) || !isComparable(stored, high)) {
        throw invalidEntry("minimise: range operand type does not match the stored value");
      }
      return predicateRecord(resolved, {
        field: spec.field,
        op: "between",
        range: [low, high],
        result: stored >= low && stored <= high,
      });
    }

    if (!("value" in spec)) {
      throw invalidEntry("minimise: op '" + spec.op + "' needs a value operand");
    }
    const operand = spec.value;
    if (!isComparable(stored, operand)) {
      throw invalidEntry("minimise: operand type does not match the stored value");
    }
    if ((spec.op === "eq" || spec.op === "neq") && stored === operand) {
      throw invalidEntry("minimise: refusing a predicate whose operand equals the stored value");
    }
    let result;
    switch (spec.op) {
      case "eq":
        result = stored === operand;
        break;
      case "neq":
        result = stored !== operand;
        break;
      case "lt":
        result = stored < operand;
        break;
      case "lte":
        result = stored <= operand;
        break;
      case "gt":
        result = stored > operand;
        break;
      default:
        result = stored >= operand;
        break;
    }
    return predicateRecord(resolved, { field: spec.field, op: spec.op, value: operand, result });
  }

  function minimise(entries, spec) {
    if (!Array.isArray(entries)) {
      throw invalidEntry("minimise: entries must be an array");
    }
    const resolved = entries.map(resolveEntry);

    if (spec === undefined || typeof spec === "function") {
      const predicate = spec === undefined ? () => true : spec;
      if (typeof predicate !== "function") throw invalidEntry("minimise: invalid predicate");
      return Object.freeze(
        resolved.map((entry) =>
          predicateRecord(entry, {
            field: entry.field,
            op: "predicate",
            result: Boolean(predicate(entry.value, { field: entry.field, label: entry.label })),
          }),
        ),
      );
    }

    const specs = Array.isArray(spec) ? spec : [spec];
    return Object.freeze(
      specs.map((oneSpec) => {
        if (!isPlainObject(oneSpec) || typeof oneSpec.field !== "string") {
          throw invalidEntry("minimise: every spec needs a field name");
        }
        const entry = resolved.find((candidate) => candidate.field === oneSpec.field);
        if (entry === undefined) {
          throw invalidEntry("minimise: spec names a field that is not in the entries");
        }
        return applySpec(entry, oneSpec);
      }),
    );
  }

  /** The mediation request: the caller's request with the value label names joined into labels. */
  function mediationRequestFor(sinkRequest, valueLabel) {
    if (!isPlainObject(sinkRequest)) return sinkRequest;
    const request = { ...sinkRequest };
    const existing = sinkRequest.labels;
    if (existing === undefined) {
      request.labels = [...valueLabel.names];
    } else if (isStringArray(existing)) {
      request.labels = [...existing, ...valueLabel.names];
    }
    // Any other `labels` is left as it is so mediate denies the request (INV-5).
    return request;
  }

  function render(ref, sinkPolicy, sinkRequest, context) {
    let record;
    try {
      record = typeof ref === "string" ? records.get(ref) : undefined;
    } catch {
      record = undefined;
    }

    let request = sinkRequest;
    let augmentationFailed = false;
    if (record !== undefined) {
      try {
        request = mediationRequestFor(sinkRequest, record.label);
      } catch {
        request = sinkRequest;
        augmentationFailed = true;
      }
    }

    // The sink check reuses core/policy mediate(); policy is never re-implemented here.
    const mediation = mediate(sinkPolicy, request, context);
    const refToken = typeof ref === "string" ? ref : null;

    if (record === undefined) {
      return Object.freeze({
        substituted: false,
        ref: refToken,
        reasonCode: VAULT_REASON_CODES.UNKNOWN_REFERENCE,
        decision: "deny",
        mediation,
      });
    }
    if (augmentationFailed || mediation.decision !== "allow") {
      return Object.freeze({
        substituted: false,
        ref: refToken,
        reasonCode: VAULT_REASON_CODES.SINK_REFUSED,
        decision: augmentationFailed ? "deny" : mediation.decision,
        mediation,
      });
    }
    return Object.freeze({
      substituted: true,
      ref: refToken,
      value: record.value,
      valueLabel: record.label.names,
      decision: mediation.decision,
      mediation,
    });
  }

  /** Leaves of a stored value that can appear as literals in text: strings and finite numbers. */
  function collectLeafLiterals(value, out, seen) {
    if (typeof value === "string") {
      if (value.length > 0) out.push({ text: value, kind: "string" });
      return;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      out.push({ text: String(value), kind: "number" });
      return;
    }
    if (value === null || typeof value !== "object") return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) collectLeafLiterals(item, out, seen);
    } else {
      for (const key of Object.keys(value)) collectLeafLiterals(value[key], out, seen);
    }
    seen.delete(value);
  }

  function redactionLiterals(options, marker, mode) {
    const collected = new Map(); // literal text -> { text, kind, replacement }
    const add = (text, kind, replacement) => {
      if (!collected.has(text)) collected.set(text, { text, kind, replacement });
    };

    for (const record of records.values()) {
      if (record.label.names.length === 0) continue; // unlabelled values are not redacted
      const leaves = [];
      collectLeafLiterals(record.value, leaves, new Set());
      const replacement = mode === "marker" ? marker : record.ref;
      for (const leaf of leaves) add(leaf.text, leaf.kind, replacement);
    }

    const declared = options.literals;
    if (declared !== undefined) {
      if (!Array.isArray(declared)) {
        throw invalidEntry("redactHistory: literals must be an array of { value, labels }");
      }
      for (const literal of declared) {
        if (!isPlainObject(literal) || !("value" in literal) || literal.labels === undefined) {
          throw invalidEntry("redactHistory: a literal needs a value and declared labels");
        }
        if (toLabel(literal.labels).names.length === 0) {
          throw invalidEntry("redactHistory: a declared literal needs at least one label name");
        }
        if (typeof literal.value === "string") {
          if (literal.value.length === 0) {
            throw invalidEntry("redactHistory: a declared literal cannot be empty");
          }
          add(literal.value, "string", marker);
        } else if (typeof literal.value === "number" && Number.isFinite(literal.value)) {
          add(String(literal.value), "number", marker);
        } else {
          throw invalidEntry("redactHistory: a declared literal must be a string or a number");
        }
      }
    }

    // Longest literals first so a shorter literal cannot split a longer one.
    return [...collected.values()].sort((a, b) => b.text.length - a.text.length);
  }

  function redactString(text, literals) {
    let out = text;
    for (const literal of literals) {
      if (literal.kind === "string") {
        if (out.includes(literal.text)) {
          out = out.split(literal.text).join(literal.replacement);
        }
      } else {
        const escaped = literal.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pattern = new RegExp("(?<![0-9])" + escaped + "(?![0-9])", "g");
        out = out.replace(pattern, () => literal.replacement);
      }
    }
    return out;
  }

  function redactNode(node, literals, seen) {
    if (typeof node === "string") return redactString(node, literals);
    if (node === null || typeof node !== "object") return node;
    if (seen.has(node)) return node;
    seen.add(node);
    let result;
    if (Array.isArray(node)) {
      result = node.map((item) => redactNode(item, literals, seen));
    } else {
      result = {};
      for (const key of Object.keys(node)) result[key] = redactNode(node[key], literals, seen);
    }
    seen.delete(node);
    return result;
  }

  function redactHistory(history, redactOptions) {
    if (!Array.isArray(history)) {
      throw invalidEntry("redactHistory: history must be an array");
    }
    const opts = redactOptions === undefined ? {} : redactOptions;
    if (!isPlainObject(opts)) {
      throw invalidEntry("redactHistory: options must be a plain object");
    }
    for (const key of Object.keys(opts)) {
      if (!["marker", "mode", "literals"].includes(key)) {
        throw invalidEntry("redactHistory: unknown option: " + key);
      }
    }
    const marker = opts.marker === undefined ? defaultMarker : opts.marker;
    if (typeof marker !== "string" || marker.length === 0) {
      throw invalidEntry("redactHistory: marker must be a non-empty string");
    }
    const mode = opts.mode === undefined ? "reference" : opts.mode;
    if (!REDACT_MODES.includes(mode)) {
      throw invalidEntry("redactHistory: mode must be one of " + REDACT_MODES.join(", "));
    }

    const literals = redactionLiterals(opts, marker, mode);
    return history.map((entry) => redactNode(entry, literals, new Set()));
  }

  function contextLabelOf(entry) {
    if (typeof entry === "string") return recordOrThrow(entry).label;
    if (isPlainObject(entry) && Array.isArray(entry.names) && isStringArray(entry.names)) {
      return label(entry.names);
    }
    if (isPlainObject(entry) && typeof entry.ref === "string") {
      return recordOrThrow(entry.ref).label;
    }
    if (isPlainObject(entry) && "labels" in entry) {
      return toLabel(entry.labels);
    }
    throw invalidEntry(
      "inheritLabel: a context entry must be a ref token, { ref }, a Label or { labels }",
    );
  }

  function inheritLabel(contextEntries, output) {
    if (!Array.isArray(contextEntries)) {
      throw invalidEntry("inheritLabel: contextEntries must be an array");
    }
    let joined = EMPTY;
    for (const entry of contextEntries) {
      joined = join(joined, contextLabelOf(entry));
    }
    // Conservative propagation: the output is never treated as unlabelled.
    return join(joined, labelOf(output, "output"));
  }

  return Object.freeze({
    store,
    valueOf,
    serialiseContext,
    minimise,
    render,
    redactHistory,
    inheritLabel,
  });
}
