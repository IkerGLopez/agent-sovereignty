// Property tests for the label lattice (core/labels), spec S1 / T-010.
// Catalogue: PT-LABEL-01..04 (plan.md:1888). Contracts: docs/contracts.md INV-1, INV-2.
// Runner: node --test tests/property/labels.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { EMPTY, label, join, meet, leq, equals, compare, labelOf } from "../../core/labels/index.js";

// --- deterministic generator (xorshift32 seeded, no dependency, no Math.random) ---

function makeRng(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

const ALPHABET = Object.freeze(["pii", "secret", "public", "internal", "restricted", "audit"]);
const CASES = 200;
const SEED = 0x1abe1101;
const FIELD_NAMES = Object.freeze(["email", "ssn", "note", "payload", "record", "value"]);

function pick(rng, list) {
  return list[Math.floor(rng() * list.length) % list.length];
}

function intBetween(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Random label drawn from the small alphabet; duplicates are deliberate (dedupe is under test). */
function randomLabel(rng) {
  const count = intBetween(rng, 0, 4);
  const names = [];
  for (let i = 0; i < count; i += 1) names.push(pick(rng, ALPHABET));
  return label(names);
}

/** Random field-shaped value plus the list of contributor labels embedded in it. */
function randomValueWithContributors(rng) {
  const contributors = [];

  function build(depth) {
    const kind = depth >= 3 ? intBetween(rng, 0, 2) : intBetween(rng, 0, 4);
    if (kind === 0) {
      // plain scalar leaf: contributes nothing
      return pick(rng, ["text", 42, true, null]);
    }
    if (kind === 1) {
      // a label object itself
      const l = randomLabel(rng);
      contributors.push(l);
      return l;
    }
    if (kind === 2) {
      // an entry carrying `names`
      const l = randomLabel(rng);
      contributors.push(l);
      return { names: l.names };
    }
    if (kind === 3) {
      // an entry carrying `labels`
      const l = randomLabel(rng);
      contributors.push(l);
      return { labels: l.names };
    }
    if (kind === 4) {
      const length = intBetween(rng, 0, 3);
      const items = [];
      for (let i = 0; i < length; i += 1) items.push(build(depth + 1));
      return items;
    }
    const size = intBetween(rng, 0, 3);
    const obj = {};
    for (let i = 0; i < size; i += 1) obj[`f${i}`] = build(depth + 1);
    return obj;
  }

  const value = build(0);
  return { value, contributors };
}

// --- PT-LABEL-01: associativity ---

test("PT-LABEL-01 join and meet are associative", () => {
  const rng = makeRng(SEED);
  for (let i = 0; i < CASES; i += 1) {
    const a = randomLabel(rng);
    const b = randomLabel(rng);
    const c = randomLabel(rng);
    assert.deepEqual(join(join(a, b), c), join(a, join(b, c)));
    assert.deepEqual(meet(meet(a, b), c), meet(a, meet(b, c)));
  }
});

// --- PT-LABEL-02: commutativity ---

test("PT-LABEL-02 join and meet are commutative", () => {
  const rng = makeRng(SEED + 1);
  for (let i = 0; i < CASES; i += 1) {
    const a = randomLabel(rng);
    const b = randomLabel(rng);
    assert.deepEqual(join(a, b), join(b, a));
    assert.deepEqual(meet(a, b), meet(b, a));
  }
});

// --- PT-LABEL-03: idempotence and lattice coherence ---

test("PT-LABEL-03 join and meet are idempotent", () => {
  const rng = makeRng(SEED + 2);
  for (let i = 0; i < CASES; i += 1) {
    const a = randomLabel(rng);
    assert.deepEqual(join(a, a), a);
    assert.deepEqual(meet(a, a), a);
  }
});

test("PT-LABEL-03 lattice coherence: order, bounds and least upper bound", () => {
  const rng = makeRng(SEED + 3);
  const generated = [];
  for (let i = 0; i < CASES; i += 1) {
    const a = randomLabel(rng);
    const b = randomLabel(rng);
    const c = randomLabel(rng);
    generated.push(a, b, c);

    // reflexive and antisymmetric order
    assert.ok(leq(a, a));
    assert.ok(leq(a, b) && leq(b, a) ? equals(a, b) : true);

    // bounds: a <= join(a, b), meet(a, b) <= a
    assert.ok(leq(a, join(a, b)));
    assert.ok(leq(b, join(a, b)));
    assert.ok(leq(meet(a, b), a));
    assert.ok(leq(meet(a, b), b));

    // join is the least upper bound in the generated order: any upper bound of a and b
    // that is <= join(a, b) must equal it
    if (leq(a, c) && leq(b, c)) assert.ok(leq(join(a, b), c));
  }
  // every generated pair stays inside the generated order through join
  for (let i = 0; i + 1 < generated.length; i += 1) {
    assert.ok(leq(generated[i], join(generated[i], generated[i + 1])));
  }
});

// --- PT-LABEL-04: a derived label is >= the join of its contributors (INV-2) ---

test("PT-LABEL-04 a derived label is >= the join of its contributors", () => {
  const rng = makeRng(SEED + 4);
  for (let i = 0; i < CASES; i += 1) {
    const { value, contributors } = randomValueWithContributors(rng);
    const fieldName = pick(rng, FIELD_NAMES);

    let joinOfContributors = EMPTY;
    for (const contributor of contributors) joinOfContributors = join(joinOfContributors, contributor);

    const derived = labelOf(value, fieldName);
    assert.ok(
      leq(joinOfContributors, derived),
      `derived ${JSON.stringify(derived.names)} must be >= ${JSON.stringify(joinOfContributors.names)}`,
    );
    for (const contributor of contributors) {
      for (const name of contributor.names) {
        assert.ok(
          derived.names.includes(name),
          `contributor name ${name} missing from derived ${JSON.stringify(derived.names)}`,
        );
      }
    }
  }
});

// --- error contract and comparison ---

test("label() rejects non-string names, null/undefined input and non-iterable input", () => {
  assert.throws(() => label([1]), TypeError);
  assert.throws(() => label(["a", null]), TypeError);
  assert.throws(() => label(null), TypeError);
  assert.throws(() => label(undefined), TypeError);
  assert.throws(() => label(42), TypeError);
  assert.throws(() => label({}), TypeError);
});

test("label() normalises: dedupe, sort, frozen, no input mutation", () => {
  const input = ["zeta", "alpha", "alpha"];
  const l = label(input);
  assert.deepEqual(l.names, ["alpha", "zeta"]);
  assert.ok(Object.isFrozen(l));
  assert.ok(Object.isFrozen(l.names));
  assert.deepEqual(input, ["zeta", "alpha", "alpha"]);

  assert.deepEqual(EMPTY.names, []);
  assert.ok(Object.isFrozen(EMPTY));
  assert.ok(Object.isFrozen(EMPTY.names));

  const a = label(["x"]);
  const b = label(["y"]);
  join(a, b);
  meet(a, b);
  assert.deepEqual(a.names, ["x"]);
  assert.deepEqual(b.names, ["y"]);
});

test("compare reports less, greater, equal and incomparable", () => {
  const one = label(["pii"]);
  const two = label(["pii", "secret"]);
  const other = label(["audit"]);

  assert.equal(compare(one, two), "less");
  assert.equal(compare(two, one), "greater");
  assert.equal(compare(one, label(["pii"])), "equal");
  assert.equal(compare(one, other), "incomparable");
});

test("labelOf of a value with no labelled contributor is EMPTY, and walks arrays and plain objects", () => {
  assert.deepEqual(labelOf({ a: 1, b: "text", c: null }, "note"), EMPTY);
  assert.deepEqual(labelOf([1, "x", false], "note"), EMPTY);
  assert.deepEqual(labelOf(null, "note"), EMPTY);

  // nested array and plain object contributors, both names and labels carriers
  const nested = { a: [{ names: ["pii"] }, { b: { labels: ["secret"] } }] };
  assert.deepEqual(labelOf(nested, "email"), label(["pii", "secret"]));

  // fieldName never drops a contributor
  assert.deepEqual(labelOf(nested, "payload"), labelOf(nested, "email"));
});
