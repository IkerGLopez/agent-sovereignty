// tests/helpers/d1-fake.mjs — a D1-shaped fake for the T-036 inference proxy unit and
// integration tests (spec S6, UT-PROXY-01 / UT-BUDGET-01 / IT-BUDGET-02).
//
// It models the atomic SQL semantics of the one atomic operation the budget gate performs:
// the real SQL statements of `scenario/origin-b/inference-proxy.js` are executed against a real
// in-memory SQLite database (Node 22 built-in `node:sqlite`, no dependency). Each statement
// executes synchronously and atomically once it starts, and the fake yields one macrotask before
// executing it, so a check-then-use window written as two statements in JavaScript would be
// exposed (another request's statement commits in between) while a single conditional statement
// stays atomic.
//
// The fake exposes the same call shape the Cloudflare D1 binding offers to the Function:
//   db.prepare(sql).bind(...args).first() | .all() | .run()
// plus failure injection (`failure(sql, phase, args)`) so the unreadable/unwritable counter cases
// of UT-BUDGET-01 are deterministic.

import { DatabaseSync } from "node:sqlite";

/** Yield one macrotask so concurrently started requests interleave between statements. */
export function tick(ms = 0) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Create one D1-shaped fake over an in-memory SQLite database.
 * @param {{schema?: string[], failure?: (sql: string, phase: string, args: unknown[]) => boolean, yieldMs?: number}} [options]
 */
export function createFakeD1(options = {}) {
  const db = new DatabaseSync(":memory:");
  for (const statement of options.schema || []) db.exec(statement);

  let failure = typeof options.failure === "function" ? options.failure : null;
  let yieldMs = Number.isFinite(options.yieldMs) ? options.yieldMs : 0;
  const log = [];

  function shouldFail(sql, phase, args) {
    return failure ? failure(sql, phase, args) === true : false;
  }

  function wrap(sql) {
    let args = [];
    const statement = {
      bind(...values) {
        args = values;
        return statement;
      },
      async first() {
        await tick(yieldMs);
        if (shouldFail(sql, "first", args)) throw new Error("D1_ERROR: statement failed (first)");
        log.push({ sql, args, phase: "first" });
        const row = db.prepare(sql).get(...args);
        return row === undefined ? null : { ...row };
      },
      async all() {
        await tick(yieldMs);
        if (shouldFail(sql, "all", args)) throw new Error("D1_ERROR: statement failed (all)");
        log.push({ sql, args, phase: "all" });
        return { success: true, results: db.prepare(sql).all(...args).map((row) => ({ ...row })), meta: { changes: 0 } };
      },
      async run() {
        await tick(yieldMs);
        if (shouldFail(sql, "run", args)) throw new Error("D1_ERROR: statement failed (run)");
        log.push({ sql, args, phase: "run" });
        const info = db.prepare(sql).run(...args);
        return {
          success: true,
          results: [],
          meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0) },
        };
      },
    };
    return statement;
  }

  return {
    prepare(sql) {
      if (shouldFail(sql, "prepare", [])) throw new Error("D1_ERROR: statement failed (prepare)");
      return wrap(sql);
    },
    async batch(statements) {
      await tick(yieldMs);
      const results = [];
      db.exec("BEGIN");
      try {
        for (const statement of statements) results.push(await statement.run());
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return results;
    },
    async exec(sql) {
      db.exec(sql);
    },
    /** Inject or clear a failure predicate `(sql, phase, args) => boolean`. */
    setFailure(predicate) {
      failure = typeof predicate === "function" ? predicate : null;
    },
    setYield(ms) {
      yieldMs = ms;
    },
    /** The ledger rows in insertion order (test observation only). */
    ledgerRows() {
      return db.prepare("SELECT * FROM budget_ledger ORDER BY created_at, reservation_id").all().map((row) => ({ ...row }));
    },
    /** The committed nano-USD amount currently counted by the budget gate. */
    committedNano() {
      const row = db.prepare("SELECT COALESCE(SUM(amount_nano), 0) AS total FROM budget_ledger").get();
      return Number(row.total);
    },
    statementLog() {
      return [...log];
    },
    close() {
      db.close();
    },
  };
}
