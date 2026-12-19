#!/usr/bin/env node
// T-036 live probe (and optional provisioning) for the publisher-funded inference proxy on origin
// B's existing Cloudflare Pages project (spec S6 / plan T-036; `[P2]`, NFR-11, NFR-13, INV-27,
// `[D7]`, D-T008-1, D-T008-2).
//
// Usage:
//   node scripts/t-036-live-probe.mjs [--origin https://agent-sovereignty-origin-b.pages.dev]
//   node scripts/t-036-live-probe.mjs --provision
//   node scripts/t-036-live-probe.mjs --kill-switch-cycle
//   node scripts/t-036-live-probe.mjs --budget-cycle --account-id <id> --database-id <uuid>
//
// `--provision` uploads the encrypted bindings (`OPENCODE_API_KEY` from the inherited
// environment, a freshly generated `INFERENCE_SESSION_SIGNING_KEY`, `INFERENCE_KILL_SWITCH=0`)
// through `npx wrangler pages secret put` on stdin and deploys `scenario/origin-b` with the
// repository-root `functions/` as the Pages Function bundle. No secret value is written to a
// file, a log, this script's output or any evidence document; every child output is redacted.
//
// The probe exercises the deployed proxy:
//   - published artifacts carry no provider key material;
//   - `GET /api/inference` metadata and the signed short-lived session token on page load;
//   - each hard cap refuses before any provider call with a reason code;
//   - a valid request is admitted by the atomic budget gate (or reports the exact blocker);
//   - a refused request makes zero provider calls;
//   - the kill-switch refusal (with `--kill-switch-cycle`);
//   - the daily cap / reservation under concurrency (with `--budget-cycle` and a D1 binding);
//   - the T-035 session-certificate endpoint still answers.
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

import {
  FALLBACK_MODEL,
  INFERENCE_PROXY_PATHS,
  INFERENCE_REASON_CODES,
  MAX_INPUT_TOKENS,
  MAX_OUTPUT_TOKENS,
  MAX_TOOL_CALLS_PER_SESSION,
  MAX_TURNS_PER_SESSION,
  PRIMARY_MODEL,
  WORST_CASE_RESERVATION_NANO,
} from "../scenario/origin-b/inference-proxy.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT = "agent-sovereignty-origin-b";
const DEFAULT_ORIGIN = "https://agent-sovereignty-origin-b.pages.dev";

function usage() {
  console.log(
    "Usage: node scripts/t-036-live-probe.mjs [--origin <origin>] [--provision] [--kill-switch-cycle] [--budget-cycle --account-id <id> --database-id <uuid>]",
  );
}

function parseArgs(argv) {
  const options = {
    origin: DEFAULT_ORIGIN,
    provision: false,
    killSwitchCycle: false,
    budgetCycle: false,
    accountId: null,
    databaseId: null,
  };
  while (argv.length) {
    const arg = argv.shift();
    if (arg === "--origin") options.origin = (argv.shift() || "").replace(/\/$/, "");
    else if (arg === "--provision") options.provision = true;
    else if (arg === "--kill-switch-cycle") options.killSwitchCycle = true;
    else if (arg === "--budget-cycle") options.budgetCycle = true;
    else if (arg === "--account-id") options.accountId = argv.shift() || null;
    else if (arg === "--database-id") options.databaseId = argv.shift() || null;
    else {
      usage();
      process.exit(2);
    }
  }
  return options;
}

const secretsToRedact = [];
function redact(text) {
  let out = typeof text === "string" ? text : "";
  for (const secret of secretsToRedact) {
    if (typeof secret === "string" && secret.length >= 8) out = out.split(secret).join("[redacted]");
  }
  return out;
}

function run(command, args, { input, allowFailure = false } = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    encoding: "utf8",
    input,
    env: process.env,
    maxBuffer: 32 * 1024 * 1024,
  });
  const stdout = redact(result.stdout || "");
  const stderr = redact(result.stderr || "");
  if (result.status !== 0 && !allowFailure) {
    throw new Error(`${command} ${args.join(" ")} exited ${result.status}: ${stderr.slice(0, 400)}`);
  }
  return { status: result.status ?? 1, stdout, stderr };
}

const checks = [];
function record(ok, name, detail) {
  checks.push({ ok, name, detail });
  console.log(`${ok ? "PASS" : "FAIL"} [${name}] ${detail}`);
}
function blocked(name, detail) {
  checks.push({ ok: null, name, detail });
  console.log(`BLOCKED [${name}] ${detail}`);
}

async function jsonOf(response) {
  const text = await response.text();
  try {
    return { status: response.status, body: JSON.parse(text), text };
  } catch {
    return { status: response.status, body: null, text };
  }
}

async function postJson(url, body, headers = {}) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return jsonOf(response);
}

function chatBody(extra = {}) {
  return {
    model: PRIMARY_MODEL,
    messages: [{ role: "user", content: "hello" }],
    max_tokens: 400,
    ...extra,
  };
}

async function issueSession(origin) {
  const issued = await postJson(origin + INFERENCE_PROXY_PATHS.session, {});
  return { issued, token: issued.body && issued.body.token };
}

async function chat(origin, token, body) {
  const headers = token ? { "x-inference-session": token } : {};
  return postJson(origin + INFERENCE_PROXY_PATHS.chat, body, headers);
}

async function putSecret(name, value) {
  const result = run("npx", ["wrangler", "pages", "secret", "put", name, "--project-name", PROJECT], { input: value });
  if (result.status !== 0) throw new Error(`secret put failed for ${name}`);
  console.log(`INFO  [secret] uploaded encrypted binding ${name} (value not shown)`);
}

async function deploy() {
  const result = run("npx", [
    "wrangler",
    "pages",
    "deploy",
    "scenario/origin-b",
    "--project-name",
    PROJECT,
    "--branch",
    "main",
  ]);
  const line = result.stdout
    .split("\n")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith("✨ Deployment complete!") || entry.includes("Deployment complete"))
    .pop();
  console.log(`INFO  [deploy] ${line || "deployment complete (url redacted)"}`);
}

async function waitFor(predicate, timeoutMs = 300000) {
  const started = Date.now();
  for (;;) {
    try {
      if (await predicate()) return true;
    } catch {
      /* retry */
    }
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
}

/**
 * Confirm a predicate on consecutive requests with a pause: a Pages deployment rolls out across
 * edge isolates, so one answer can still come from the previous deployment.
 */
async function confirm(predicate, times = 3, pauseMs = 3000) {
  for (let index = 0; index < times; index += 1) {
    if (!(await predicate())) return false;
    if (index < times - 1) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  return true;
}

async function waitForLive(origin) {
  return waitFor(() =>
    confirm(async () => {
      const response = await fetch(origin + INFERENCE_PROXY_PATHS.base);
      if (response.status !== 200) return false;
      const body = await response.json();
      return body?.endpoint === INFERENCE_PROXY_PATHS.base && body?.provider_key_in_client === false;
    }),
  );
}

async function provision() {
  const providerKey = process.env.OPENCODE_API_KEY;
  if (typeof providerKey !== "string" || providerKey.trim().length === 0) {
    throw new Error("OPENCODE_API_KEY is not set in the environment (export it without printing it)");
  }
  secretsToRedact.push(providerKey.trim());
  const signingKey = process.env.INFERENCE_SESSION_SIGNING_KEY || randomBytes(48).toString("base64url");
  secretsToRedact.push(signingKey);
  await putSecret("OPENCODE_API_KEY", providerKey.trim());
  await putSecret("INFERENCE_SESSION_SIGNING_KEY", signingKey);
  await putSecret("INFERENCE_KILL_SWITCH", "0");
  await deploy();
  await waitForLive(DEFAULT_ORIGIN);
}

async function d1Query(accountId, databaseId, sql) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is not set");
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ sql }),
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep null */
  }
  return { status: response.status, body };
}

async function probe(options) {
  const origin = options.origin;

  // 1. Published artifacts: no provider key material in anything the origin serves.
  const providerKey = typeof process.env.OPENCODE_API_KEY === "string" ? process.env.OPENCODE_API_KEY.trim() : "";
  if (providerKey) secretsToRedact.push(providerKey);
  const publishedPaths = [
    "/",
    "/index.html",
    "/site.js",
    "/app.js",
    "/agent-manifest.json",
    "/runtime/llm.js",
    "/runtime/engine.js",
    "/inference-proxy.js",
    "/mcp-backend.js",
    "/session-certificate-endpoint.js",
  ];
  const publishedFindings = [];
  const served = [];
  for (const publishedPath of publishedPaths) {
    const response = await fetch(origin + publishedPath);
    served.push(`${publishedPath}:${response.status}`);
    if (!response.ok) continue;
    const text = await response.text();
    if (/\boc_sk_[A-Za-z0-9_-]{12,}/.test(text)) publishedFindings.push(`${publishedPath}:provider-key-pattern`);
    if (providerKey && text.includes(providerKey)) publishedFindings.push(`${publishedPath}:provider-key-value`);
    if (/Authorization["']?\s*:\s*["'`]Bearer\s+oc_sk_/.test(text)) publishedFindings.push(`${publishedPath}:bearer-key`);
  }
  record(
    publishedFindings.length === 0,
    "published-no-key",
    publishedFindings.length === 0
      ? `no provider key material in ${publishedPaths.length} published artifacts (${served.join(" ")})`
      : publishedFindings.join(", "),
  );

  // 2. Public metadata: no binding, no key, the declared caps and model ids.
  const metadata = await jsonOf(await fetch(origin + INFERENCE_PROXY_PATHS.base));
  const metadataOk =
    metadata.status === 200 &&
    metadata.body?.provider_key_in_client === false &&
    metadata.body?.caps?.max_output_tokens === MAX_OUTPUT_TOKENS &&
    metadata.body?.caps?.max_input_tokens === MAX_INPUT_TOKENS &&
    metadata.body?.caps?.max_turns === MAX_TURNS_PER_SESSION &&
    metadata.body?.caps?.max_tool_calls === MAX_TOOL_CALLS_PER_SESSION &&
    metadata.body?.models?.primary === PRIMARY_MODEL &&
    metadata.body?.models?.fallback === FALLBACK_MODEL &&
    metadata.text.includes("OPENCODE_API_KEY") === false &&
    (providerKey ? metadata.text.includes(providerKey) === false : true);
  record(
    metadataOk,
    "metadata",
    `GET ${INFERENCE_PROXY_PATHS.base} -> ${metadata.status} caps=${JSON.stringify(metadata.body?.caps)} models=${JSON.stringify(metadata.body?.models)}`,
  );

  // 3. Session token issued on page load: signed, short-lived, caps declared.
  const { issued, token } = await issueSession(origin);
  const sessionOk =
    issued.status === 200 &&
    typeof token === "string" &&
    token.split(".").length === 3 &&
    issued.body?.ttl_seconds === 900 &&
    issued.body?.caps?.max_turns === MAX_TURNS_PER_SESSION &&
    issued.body?.caps?.max_tool_calls === MAX_TOOL_CALLS_PER_SESSION &&
    issued.text.includes("OPENCODE_API_KEY") === false;
  record(sessionOk, "session-issued", `POST ${INFERENCE_PROXY_PATHS.session} -> ${issued.status} ttl=${issued.body?.ttl_seconds} expires_at=${issued.body?.expires_at}`);

  // 4. Refusals before any provider call, each with a reason code.
  const noToken = await chat(origin, null, chatBody());
  record(
    noToken.status === 401 && noToken.body?.reasonCode === INFERENCE_REASON_CODES.SESSION_TOKEN_MISSING,
    "refusal-no-token",
    `${noToken.status} ${JSON.stringify(noToken.body)}`,
  );

  const outputCap = await chat(origin, token, chatBody({ max_tokens: MAX_OUTPUT_TOKENS + 1 }));
  record(
    outputCap.status === 400 && outputCap.body?.reasonCode === INFERENCE_REASON_CODES.OUTPUT_CAP_EXCEEDED,
    "refusal-output-cap",
    `${outputCap.status} ${JSON.stringify(outputCap.body)}`,
  );

  const inputCap = await chat(origin, token, chatBody({ messages: [{ role: "user", content: "a".repeat(MAX_INPUT_TOKENS * 4 + 400) }] }));
  record(
    inputCap.status === 400 && inputCap.body?.reasonCode === INFERENCE_REASON_CODES.INPUT_CAP_EXCEEDED,
    "refusal-input-cap",
    `${inputCap.status} ${JSON.stringify(inputCap.body)}`,
  );

  const tooManyTools = [
    { role: "user", content: "go" },
    ...Array.from({ length: MAX_TOOL_CALLS_PER_SESSION + 1 }, (_, index) => ({
      role: "tool",
      tool_call_id: "call-" + index,
      content: "ok",
    })),
  ];
  const toolCap = await chat(origin, token, chatBody({ messages: tooManyTools }));
  record(
    toolCap.status === 400 && toolCap.body?.reasonCode === INFERENCE_REASON_CODES.TOOL_CALL_CAP_EXCEEDED,
    "refusal-tool-cap",
    `${toolCap.status} ${JSON.stringify(toolCap.body)}`,
  );

  const unknownModel = await chat(origin, token, chatBody({ model: "alibaba/qwen3.8-flash" }));
  record(
    unknownModel.status === 400 && unknownModel.body?.reasonCode === INFERENCE_REASON_CODES.MODEL_NOT_ALLOWED,
    "refusal-unknown-model",
    `${unknownModel.status} ${JSON.stringify(unknownModel.body)}`,
  );

  // Every refusal is the fixed three-field shape: no usage, no provider reply, no account data.
  const refusalShapeOk = [noToken, outputCap, inputCap, toolCap, unknownModel].every(
    (entry) => entry.body && Object.keys(entry.body).sort().join(",") === "decision,ok,reasonCode" && entry.text.includes("usage") === false,
  );
  record(refusalShapeOk, "refusal-sanitised-shape", "every refusal carries exactly {ok, decision, reasonCode} and no provider data");

  // 5. A valid request: admitted by the atomic budget gate and answered by the provider. Without
  //    the D1 binding the proxy fails closed (`budget-unavailable`) and the probe reports it.
  const valid = await chat(origin, token, chatBody());
  if (valid.status === 200 && valid.body?.choices?.length > 0 && valid.body?.usage) {
    const noLeak = valid.text.includes("OPENCODE_API_KEY") === false && (providerKey ? valid.text.includes(providerKey) === false : true);
    record(
      noLeak,
      "valid-request-admitted",
      `POST ${INFERENCE_PROXY_PATHS.chat} -> 200 model=${valid.body.model} usage=${JSON.stringify(valid.body.usage)}`,
    );
  } else if (valid.status === 503 && valid.body?.reasonCode === INFERENCE_REASON_CODES.BUDGET_UNAVAILABLE) {
    blocked(
      "valid-request-admitted",
      `${valid.status} ${JSON.stringify(valid.body)} — the atomic D1 budget gate is unbound or unreadable; the proxy refuses fail-closed and makes zero provider calls`,
    );
  } else {
    record(false, "valid-request-admitted", `${valid.status} ${JSON.stringify(valid.body)}`);
  }

  // 6. A refused request makes zero provider calls: proven live by the gate ordering — the
  //    pre-call refusals above never reached the provider (no usage, exact refusal shape) — and,
  //    when the D1 API is reachable, by the unchanged ledger row count.
  if (options.accountId && options.databaseId) {
    try {
      const before = await d1Query(options.accountId, options.databaseId, "SELECT COUNT(*) AS rows, COALESCE(SUM(amount_nano), 0) AS committed FROM budget_ledger");
      await chat(origin, token, chatBody({ max_tokens: MAX_OUTPUT_TOKENS + 1 }));
      const after = await d1Query(options.accountId, options.databaseId, "SELECT COUNT(*) AS rows, COALESCE(SUM(amount_nano), 0) AS committed FROM budget_ledger");
      const beforeRow = before.body?.result?.[0]?.results?.[0];
      const afterRow = after.body?.result?.[0]?.results?.[0];
      record(
        before.status === 200 && after.status === 200 && beforeRow && afterRow && beforeRow.rows === afterRow.rows && beforeRow.committed === afterRow.committed,
        "refusal-zero-provider-calls",
        `ledger rows ${beforeRow?.rows} -> ${afterRow?.rows}, committed ${beforeRow?.committed} -> ${afterRow?.committed} nano-USD across a refused request`,
      );
    } catch (error) {
      blocked("refusal-zero-provider-calls", `D1 observation unavailable: ${redact(String(error))}`);
    }
  } else {
    blocked(
      "refusal-zero-provider-calls",
      "no --account-id/--database-id given: the D1 ledger observation needs the Cloudflare D1 API (offline tests prove zero provider calls with a counting provider fetch)",
    );
  }

  // 7. The T-035 session-certificate endpoint still answers (PRESERVE).
  const certificate = await jsonOf(await fetch(origin + "/api/session-certificate"));
  record(
    certificate.status === 200 && certificate.body?.authenticated === false,
    "preserve-t035-session-certificate",
    `GET /api/session-certificate -> ${certificate.status} authenticated=${certificate.body?.authenticated}`,
  );
}

async function killSwitchCycle(options) {
  const origin = options.origin;
  const offNow = await waitFor(() =>
    confirm(async () => {
      const issued = await issueSession(origin);
      return issued.issued.status === 200;
    }),
  );
  const before = await issueSession(origin);
  record(offNow && before.issued.status === 200, "kill-switch-off-before", `session before: ${before.issued.status}`);
  const probeToken = before.token || "v1.bogus.token";

  await putSecret("INFERENCE_KILL_SWITCH", "1");
  await deploy();
  // A Pages deployment rolls out across edge isolates, so both refusals are polled until each
  // has been observed live from the new deployment.
  let sessionRefusal = null;
  let chatRefusal = null;
  await waitFor(
    async () => {
      if (!sessionRefusal) {
        const issued = await issueSession(origin);
        if (issued.issued.status === 503 && issued.issued.body?.reasonCode === INFERENCE_REASON_CODES.KILL_SWITCH_ON) {
          sessionRefusal = issued.issued;
        }
      }
      if (!chatRefusal) {
        const killed = await chat(origin, probeToken, chatBody());
        if (killed.status === 503 && killed.body?.reasonCode === INFERENCE_REASON_CODES.KILL_SWITCH_ON) {
          chatRefusal = killed;
        }
      }
      return Boolean(sessionRefusal && chatRefusal);
    },
    240000,
  );
  record(
    Boolean(sessionRefusal),
    "kill-switch-on-session",
    `POST ${INFERENCE_PROXY_PATHS.session} -> ${sessionRefusal ? sessionRefusal.status : "not observed"} ${JSON.stringify(sessionRefusal ? sessionRefusal.body : null)}`,
  );
  record(
    Boolean(chatRefusal),
    "kill-switch-on-chat",
    `POST ${INFERENCE_PROXY_PATHS.chat} -> ${chatRefusal ? chatRefusal.status : "not observed"} ${JSON.stringify(chatRefusal ? chatRefusal.body : null)}`,
  );

  await putSecret("INFERENCE_KILL_SWITCH", "0");
  await deploy();
  const restoredOk = await waitFor(
    () =>
      confirm(async () => {
        const again = await issueSession(origin);
        return again.issued.status === 200;
      }),
  );
  record(restoredOk, "kill-switch-restored", `session after restore: ${restoredOk ? 200 : "not observed"}`);
}

async function budgetCycle(options) {
  const origin = options.origin;
  const { issued, token } = await issueSession(origin);
  if (issued.status !== 200) {
    blocked("daily-cap-concurrency", `session refused: ${issued.status} ${JSON.stringify(issued.body)}`);
    return;
  }

  const cap = 2 * WORST_CASE_RESERVATION_NANO;
  await putSecret("INFERENCE_DAILY_BUDGET_NANO", String(cap));
  await deploy();

  const noProviderCallObserved = [];
  const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => chat(origin, token, chatBody({ messages: [{ role: "user", content: "parallel " + index }] }))));
  const admitted = responses.filter((entry) => entry.status === 200);
  const refused = responses.filter((entry) => entry.status !== 200);
  const refusalReasons = [...new Set(refused.map((entry) => entry.body?.reasonCode))];
  record(
    refused.every((entry) => entry.body?.reasonCode === INFERENCE_REASON_CODES.DAILY_BUDGET_REACHED) && admitted.length + refused.length === 8,
    "daily-cap-concurrency-refusals",
    `parallel=8 admitted=${admitted.length} refused=${refused.length} reasons=${JSON.stringify(refusalReasons)} cap_nano=${cap}`,
  );

  if (options.accountId && options.databaseId) {
    const ledger = await d1Query(
      options.accountId,
      options.databaseId,
      "SELECT COUNT(*) AS rows, COALESCE(SUM(amount_nano), 0) AS committed FROM budget_ledger",
    );
    const row = ledger.body?.result?.[0]?.results?.[0];
    record(
      ledger.status === 200 && row && Number(row.committed) <= cap,
      "daily-cap-never-exceeded",
      `ledger rows=${row?.rows} committed=${row?.committed} nano-USD <= cap ${cap}`,
    );
  } else {
    blocked("daily-cap-never-exceeded", "no --account-id/--database-id given for the D1 ledger observation");
  }
  console.log(`INFO  [budget-cycle] refused responses carry no provider data: ${noProviderCallObserved.length === 0 && refused.every((entry) => entry.text.includes("usage") === false)}`);

  await putSecret("INFERENCE_DAILY_BUDGET_NANO", String(2 * 1_000_000_000));
  await deploy();
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (token) secretsToRedact.push(token);
  const providerKey = process.env.OPENCODE_API_KEY;
  if (providerKey) secretsToRedact.push(providerKey.trim());

  if (options.provision) await provision();
  await waitForLive(options.origin);
  await probe(options);
  if (options.killSwitchCycle) await killSwitchCycle(options);
  if (options.budgetCycle) await budgetCycle(options);

  const failed = checks.filter((entry) => entry.ok === false);
  const pending = checks.filter((entry) => entry.ok === null);
  const passed = checks.filter((entry) => entry.ok === true);
  if (failed.length === 0 && pending.length === 0) {
    console.log(`OK: ${passed.length}/${checks.length} live T-036 checks passed`);
    process.exit(0);
  }
  console.log(
    `${failed.length > 0 ? "FAILED" : "INCOMPLETE"}: ${passed.length}/${checks.length} passed, ${failed.length} failed, ${pending.length} blocked`,
  );
  process.exit(failed.length > 0 ? 1 : 2);
}

main().catch((error) => {
  console.error(`ERROR: ${redact(error && error.message ? error.message : String(error))}`);
  process.exit(1);
});
