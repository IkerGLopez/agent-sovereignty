// The label lattice (spec S1 / T-010). Contracts: docs/contracts.md rows `Label`, INV-1 and INV-2;
// typedefs `Label` / `LabelOperations` in core/contracts.js.
//
// Pure ESM, zero imports: no I/O, no clock, no randomness, no mutation of inputs.
// A `Label` is `{ names: readonly string[] }` — names unique, sorted, frozen. Label names are
// opaque strings: this module gives them no semantics beyond the lattice order.

/** The empty label: no name involved. Frozen. */
export const EMPTY = Object.freeze({ names: Object.freeze([]) });

/** Deterministic code-unit order, independent of locale. */
function compareNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Normalise an iterable of label name strings into a frozen label (dedupe, sort).
 * @param {Iterable<string>} names
 * @returns {{ names: readonly string[] }}
 */
export function label(names) {
  if (names === null || names === undefined) {
    throw new TypeError("label: names must be an iterable of strings, got " + String(names));
  }
  if (typeof names === "string") {
    throw new TypeError("label: names must be an iterable of strings, not a single string");
  }
  if (typeof names[Symbol.iterator] !== "function") {
    throw new TypeError("label: names must be an iterable of strings");
  }
  const unique = new Set();
  for (const name of names) {
    if (typeof name !== "string") {
      throw new TypeError("label: every name must be a string, got " + typeof name);
    }
    unique.add(name);
  }
  return Object.freeze({ names: Object.freeze([...unique].sort(compareNames)) });
}

/** Read the name list of an existing label; rejects anything that is not a `Label`. */
function namesOf(value) {
  if (value === null || typeof value !== "object" || !Array.isArray(value.names)) {
    throw new TypeError("labels: expected a Label ({ names: string[] })");
  }
  return value.names;
}

/**
 * Lattice join: union of names — the more restrictive combination (the least upper bound).
 * @param {{ names: readonly string[] }} a
 * @param {{ names: readonly string[] }} b
 */
export function join(a, b) {
  return label([...namesOf(a), ...namesOf(b)]);
}

/**
 * Lattice meet: intersection of names (the greatest lower bound).
 * @param {{ names: readonly string[] }} a
 * @param {{ names: readonly string[] }} b
 */
export function meet(a, b) {
  const bNames = new Set(namesOf(b));
  return label(namesOf(a).filter((name) => bNames.has(name)));
}

/**
 * Order: true iff every name of `a` is also in `b`, i.e. `a` is no more restrictive than `b`.
 * @param {{ names: readonly string[] }} a
 * @param {{ names: readonly string[] }} b
 */
export function leq(a, b) {
  const bNames = new Set(namesOf(b));
  return namesOf(a).every((name) => bNames.has(name));
}

/**
 * True iff both labels carry the same name set.
 * @param {{ names: readonly string[] }} a
 * @param {{ names: readonly string[] }} b
 */
export function equals(a, b) {
  const aNames = namesOf(a);
  const bNames = namesOf(b);
  return aNames.length === bNames.length && leq(a, b);
}

/**
 * Four-valued comparison of two labels from `leq`/`equals`.
 * @param {{ names: readonly string[] }} a
 * @param {{ names: readonly string[] }} b
 * @returns {"less" | "equal" | "greater" | "incomparable"}
 */
export function compare(a, b) {
  if (equals(a, b)) return "equal";
  if (leq(a, b)) return "less";
  if (leq(b, a)) return "greater";
  return "incomparable";
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

/**
 * Conservative derivation of a derived value's label: the join of the labels of every contributor
 * found in `value` (INV-2). Walks arrays and plain-object values; an entry that is itself a label,
 * or that carries `names`/`labels` as a string array, contributes its label. A value with no
 * labelled contributor yields `EMPTY`. `fieldName` is the declaring field context and never drops a
 * contributor's label. Cyclic structures are safe: each object is visited once.
 * @param {unknown} value
 * @param {string} fieldName
 */
export function labelOf(value, fieldName) {
  const collected = new Set();
  const seen = new Set();

  const visit = (node) => {
    if (node === null || typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }

    // `fieldName` is context only: it never removes a contributor below.
    void fieldName;
    if (isStringArray(node.names)) for (const name of node.names) collected.add(name);
    if (isStringArray(node.labels)) for (const name of node.labels) collected.add(name);

    for (const key of Object.keys(node)) visit(node[key]);
  };

  visit(value);
  return label(collected);
}
