// scenario/origin-b/inference-proxy.js — the publisher-funded inference proxy controller
// (spec S6 / plan T-036; `[P2]` publisher-funded, no API key in the client, ever; NFR-11,
// NFR-13, INV-27, `[D7]`, `[O12]`, D-T008-1, S-w).
//
// One Cloudflare Pages Function (`functions/api/inference/[[path]].js`) is the ONLY holder of the
// provider key and the ONLY caller of the provider. The key arrives as an encrypted platform
// binding read only from `context.env` (`OPENCODE_API_KEY`); it never reaches the browser, a
// response, a refusal, an error or a D1 row.
//
// Endpoints (one catch-all route module on origin B's existing Pages project):
//   POST /api/inference/session            issues a signed short-lived session token (page load)
//   POST /api/inference/chat/completions   the proxy (the runtime's LlmClient posts here)
//   GET  /api/inference                    public contract metadata (no binding, no key)
//
// Abuse-control stack of `NFR-11` (all refusals happen BEFORE any provider call):
//   - a signed short-lived session token (HMAC-SHA256 with a key from `context.env`,
//     `INFERENCE_SESSION_SIGNING_KEY`; bound to a keyed hash of the client address);
//   - hard caps: max output 400 tokens, max input 16,000 tokens, max 8 turns and max 6 tool calls
//     per session;
//   - a per-IP application counter keyed by a hash of the client address (an HMAC with the same
//     signing key — the raw address is never stored or returned);
//   - an ATOMIC global daily counter in D1, checked before every provider call (`[O12]`: KV cannot
//     hold an atomic counter);
//   - a kill-switch flag (`INFERENCE_KILL_SWITCH` binding, initial value 0);
//   - the provider-side prepaid budget as the last backstop.
//
// Budget enforcement (`NFR-13`, `INV-27`, `[D7]`): the check and the worst-case reservation are
// ONE atomic conditional SQL statement on the D1 binding, executed BEFORE the provider call:
//
//   INSERT INTO budget_ledger (...) SELECT ...
//   WHERE (day committed + reservation) <= daily cap
//     AND (week committed + reservation) <= weekly cap
//     AND (project committed + reservation) <= project cap
//     AND (per-IP rows today) < per-IP limit
//     AND (session rows, i.e. turns) < 8
//
// The ledger rows ARE the counters: the sum of `amount_nano` per day/week/project is the
// committed budget and the row counts are the per-IP and per-session counters. A reconciled row
// carries the provider's reported usage cost, so the unused part of the reservation is released
// back to the budget by the reconciliation UPDATE. If D1 cannot be read or written the statement
// fails and the provider call is refused (`budget-unavailable`), never attempted.
//
// The reservation is the worst-case cost of the request: the maximum admitted input
// (16,000 tokens) at $0.10/M plus the output cap (400 tokens) at $0.50/M = $0.0018 per admitted
// request (1,800,000 nano-USD; integers, no floating point in the budget arithmetic).
//
// `[D7]` scope of the D1 binding: counters and the budget reservation ledger ONLY — never
// personal data, authorizations, credentials or conversations. The schema below stores a
// reservation id, the day/week keys, keyed hashes of the client address and the session id, the
// reserved and reconciled nano-USD amounts, the state and two timestamps. No message, prompt,
// token, credential or raw address is ever stored.
//
// Declared limits: `[L22]` (application-level abuse control, not a hard platform limiter), `[L12]`
// (a value in a prompt is disclosed to the provider), `[L23]` (Free-plan CPU and quota).
// ---------------------------------------------------------------------------------------------

/** Public contract paths of the one proxy route module. */
export const INFERENCE_PROXY_PATHS = Object.freeze({
  base: "/api/inference",
  session: "/api/inference/session",
  chat: "/api/inference/chat/completions",
});

/** OpenCode Go (Console gateway), OpenAI-compatible Chat Completions (D-T008-1). */
export const PROVIDER_CHAT_URL = "https://opencode.ai/inference/go/openai/v1/chat/completions";
/** Go requires this header on every request; the proxy adds it (D-T008-1). */
export const PROVIDER_SESSION_HEADER = "x-opencode-session";

/** Model ids accepted by the gateway, confirmed live at T-036 (D-T008-1). */
export const PRIMARY_MODEL = "claude-haiku-5-5";
export const FALLBACK_MODEL = "gpt-6-luna";

/** Hard caps of `NFR-11` (never configurable upward). */
export const MAX_OUTPUT_TOKENS = 400;
export const MAX_INPUT_TOKENS = 16000;
export const MAX_TURNS_PER_SESSION = 8;
export const MAX_TOOL_CALLS_PER_SESSION = 6;

/** List price per million tokens, in nano-USD per token: $0.10/M input, $0.50/M output. */
export const INPUT_PRICE_NANO_PER_TOKEN = 100;
export const OUTPUT_PRICE_NANO_PER_TOKEN = 500;
export const NANO_USD_PER_USD = 1_000_000_000;

/** Worst-case cost of one admitted request: 16,000 in + 400 out = $0.0018 (1,800,000 nano-USD). */
export const WORST_CASE_RESERVATION_NANO =
  MAX_INPUT_TOKENS * INPUT_PRICE_NANO_PER_TOKEN + MAX_OUTPUT_TOKENS * OUTPUT_PRICE_NANO_PER_TOKEN;

/** Budget caps of D-T008-1: $10 judging week, $2 per day, $25 project (overridable downward only). */
export const DEFAULT_DAILY_BUDGET_NANO = 2 * NANO_USD_PER_USD;
export const DEFAULT_WEEKLY_BUDGET_NANO = 10 * NANO_USD_PER_USD;
export const DEFAULT_PROJECT_BUDGET_NANO = 25 * NANO_USD_PER_USD;
export const DEFAULT_PER_IP_DAILY_LIMIT = 60;
export const DEFAULT_SESSION_TTL_SECONDS = 900;
export const MAX_SESSION_TTL_SECONDS = 900;
export const SESSION_TOKEN_VERSION = "v1";
export const MAX_REQUEST_BYTES = 256 * 1024;
export const CLOCK_SKEW_SECONDS = 120;

/** Frozen reason codes of the proxy's sanitised refusals. */
export const INFERENCE_REASON_CODES = Object.freeze({
  MALFORMED_INPUT: "malformed-input",
  NOT_FOUND: "not-found",
  METHOD_NOT_ALLOWED: "method-not-allowed",
  CONFIG_MISSING: "config-missing",
  KILL_SWITCH_ON: "kill-switch-on",
  SESSION_TOKEN_MISSING: "session-token-missing",
  SESSION_TOKEN_INVALID: "session-token-invalid",
  SESSION_TOKEN_EXPIRED: "session-token-expired",
  SESSION_IP_MISMATCH: "session-ip-mismatch",
  MODEL_NOT_ALLOWED: "model-not-allowed",
  OUTPUT_CAP_EXCEEDED: "output-cap-exceeded",
  INPUT_CAP_EXCEEDED: "input-cap-exceeded",
  TOOL_CALL_CAP_EXCEEDED: "tool-call-cap-exceeded",
  SESSION_TURN_CAP: "session-turn-cap",
  PER_IP_LIMIT_REACHED: "per-ip-limit-reached",
  DAILY_BUDGET_REACHED: "daily-budget-reached",
  WEEKLY_BUDGET_REACHED: "weekly-budget-reached",
  PROJECT_BUDGET_REACHED: "project-budget-reached",
  BUDGET_UNAVAILABLE: "budget-unavailable",
  PROVIDER_ERROR: "provider-error",
  PROVIDER_UNAVAILABLE: "provider-unavailable",
});

const REASONS = INFERENCE_REASON_CODES;

/**
 * The minimal D1 schema (`[D7]`): counters and the budget reservation ledger ONLY.
 * `budget_ledger` rows are the counters: SUM(amount_nano) per day/week/project is the committed
 * budget, the per-IP row count is the per-IP application counter, the per-session row count is the
 * session turn counter and SUM(tool_calls) per session is the session tool-call counter. No
 * personal data, authorization, credential or conversation column exists.
 */
export const INFERENCE_D1_SCHEMA = Object.freeze([
  `CREATE TABLE IF NOT EXISTS budget_ledger (
  reservation_id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  week TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  reserved_nano INTEGER NOT NULL,
  amount_nano INTEGER NOT NULL,
  state TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`,
  "CREATE INDEX IF NOT EXISTS budget_ledger_day_idx ON budget_ledger (day)",
  "CREATE INDEX IF NOT EXISTS budget_ledger_week_idx ON budget_ledger (week)",
  "CREATE INDEX IF NOT EXISTS budget_ledger_ip_day_idx ON budget_ledger (ip_hash, day)",
  "CREATE INDEX IF NOT EXISTS budget_ledger_session_idx ON budget_ledger (session_hash)",
]);

/**
 * Migration for a `budget_ledger` table created before the session tool-call counter existed
 * (`INFERENCE_D1_SCHEMA` only creates a missing table). Apply once to an existing database:
 * `wrangler d1 execute <database> --remote --command "ALTER TABLE budget_ledger ADD COLUMN tool_calls INTEGER NOT NULL DEFAULT 0"`.
 * The column is a counter only (`[D7]`); existing rows start at zero.
 */
export const INFERENCE_D1_MIGRATIONS = Object.freeze([
  "ALTER TABLE budget_ledger ADD COLUMN tool_calls INTEGER NOT NULL DEFAULT 0",
]);

/**
 * The ONE atomic budget-gate statement: the check and the worst-case reservation are a single
 * conditional INSERT ... SELECT ... WHERE on the D1 binding. It runs before the provider call;
 * `meta.changes === 1` means the reservation exists, `0` means the request would breach a cap.
 */
export const RESERVE_SQL = `INSERT INTO budget_ledger
  (reservation_id, day, week, ip_hash, session_hash, reserved_nano, amount_nano, state, created_at, updated_at, tool_calls)
SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?6, 'reserved', ?7, ?7, ?13
WHERE (SELECT COALESCE(SUM(amount_nano), 0) FROM budget_ledger WHERE day = ?2) + ?6 <= ?8
  AND (SELECT COALESCE(SUM(amount_nano), 0) FROM budget_ledger WHERE week = ?3) + ?6 <= ?9
  AND (SELECT COALESCE(SUM(amount_nano), 0) FROM budget_ledger) + ?6 <= ?10
  AND (SELECT COUNT(*) FROM budget_ledger WHERE ip_hash = ?4 AND day = ?2) < ?11
  AND (SELECT COUNT(*) FROM budget_ledger WHERE session_hash = ?5) < ?12
  AND (SELECT COALESCE(SUM(tool_calls), 0) FROM budget_ledger WHERE session_hash = ?5) + ?13 <= ?14`;

/** Read-only diagnostic run AFTER a refusal was already decided, to choose the reason code. */
export const DIAGNOSE_SQL = `SELECT
  (SELECT COALESCE(SUM(amount_nano), 0) FROM budget_ledger WHERE day = ?1) AS day_used,
  (SELECT COALESCE(SUM(amount_nano), 0) FROM budget_ledger WHERE week = ?2) AS week_used,
  (SELECT COALESCE(SUM(amount_nano), 0) FROM budget_ledger) AS project_used,
  (SELECT COUNT(*) FROM budget_ledger WHERE ip_hash = ?3 AND day = ?1) AS ip_count,
  (SELECT COUNT(*) FROM budget_ledger WHERE session_hash = ?4) AS session_turns,
  (SELECT COALESCE(SUM(tool_calls), 0) FROM budget_ledger WHERE session_hash = ?4) AS session_tool_calls`;

/** Reconciliation: replace the reservation with the cost of the provider's reported usage. */
export const RECONCILE_SQL =
  "UPDATE budget_ledger SET amount_nano = ?1, state = 'reconciled', updated_at = ?2 WHERE reservation_id = ?3 AND state = 'reserved'";

const CORS_HEADERS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, authorization, x-inference-session",
  "Access-Control-Max-Age": "600",
  "Cache-Control": "no-store",
});

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function trimmedText(value) {
  return typeof value === "string" ? value.trim() : value;
}

function nonEmptyText(value, fallback) {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function boundedPositiveInteger(value, fallback, maximum = Number.MAX_SAFE_INTEGER) {
  const number = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (!Number.isInteger(number) || number <= 0) return fallback;
  return Math.min(number, maximum);
}

/** An explicit instant as epoch milliseconds; `Date.now()` when unset; null when unparseable. */
export function instantMs(value) {
  if (value === undefined || value === null) return Date.now();
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** The kill switch is on for the recorded truthy values and off otherwise (initial value "0"). */
export function killSwitchOn(value) {
  if (value === true || value === 1) return true;
  if (typeof value !== "string") return false;
  return ["1", "on", "true", "yes"].includes(value.trim().toLowerCase());
}

/** The UTC day key of the global daily counter (YYYY-MM-DD). */
export function dayKey(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

/** The ISO week key of the judging-week counter (YYYY-Www). */
export function weekKey(nowMs) {
  const date = new Date(nowMs);
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNumber = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((target - yearStart) / 86400000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** The worst-case reservation of one admitted request, in nano-USD (1,800,000 = $0.0018). */
export function worstCaseReservationNano() {
  return WORST_CASE_RESERVATION_NANO;
}

/** The cost of the provider's reported usage at the declared list price, in nano-USD. */
export function actualCostNano(usage) {
  const prompt = Number.isInteger(usage?.prompt_tokens) && usage.prompt_tokens > 0 ? usage.prompt_tokens : 0;
  const completion = Number.isInteger(usage?.completion_tokens) && usage.completion_tokens > 0 ? usage.completion_tokens : 0;
  return prompt * INPUT_PRICE_NANO_PER_TOKEN + completion * OUTPUT_PRICE_NANO_PER_TOKEN;
}

/**
 * Deterministic estimate of the input tokens of a request: serialised UTF-8 bytes / 4 rounded up,
 * plus 4 tokens per message and 8 tokens of framing. The worst-case reservation always assumes
 * the full 16,000 admitted input tokens regardless of this estimate, so the budget never depends
 * on it; the estimate only enforces the 16,000-token input cap of `NFR-11`.
 */
export function estimateInputTokens(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const tools = Array.isArray(body?.tools) ? body.tools : null;
  const bytes = new TextEncoder().encode(JSON.stringify({ messages, tools })).length;
  return Math.ceil(bytes / 4) + messages.length * 4 + 8;
}

/**
 * Count the tool calls a request carries, each call once: every completed call (a `role:"tool"`
 * message) and every assistant `tool_calls` entry that has no matching result message yet.
 */
export function countToolCalls(messages) {
  if (!Array.isArray(messages)) return 0;
  const resultIds = new Set(
    messages.filter((message) => message?.role === "tool" && typeof message.tool_call_id === "string").map((message) => message.tool_call_id),
  );
  let calls = messages.filter((message) => message?.role === "tool").length;
  for (const message of messages) {
    if (!Array.isArray(message?.tool_calls)) continue;
    for (const call of message.tool_calls) {
      if (!call || typeof call.id !== "string" || !resultIds.has(call.id)) calls += 1;
    }
  }
  return calls;
}

function hasReportedUsage(usage) {
  return (
    isPlainObject(usage) &&
    Number.isInteger(usage.prompt_tokens) &&
    usage.prompt_tokens >= 0 &&
    Number.isInteger(usage.completion_tokens) &&
    usage.completion_tokens >= 0
  );
}

// ---------------------------------------------------------------------------------------------
// Crypto helpers (Web Crypto, available in workerd and in Node 22)
// ---------------------------------------------------------------------------------------------

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToHex(bytes) {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

function bytesToB64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlToBytes(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("malformed base64url");
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function constantTimeEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function hmacBytes(secret, message) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(signature);
}

async function hmacHex(secret, message) {
  return bytesToHex(await hmacBytes(secret, message));
}

async function sha256Hex(text) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text))));
}

function randomHex(bytes) {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

// ---------------------------------------------------------------------------------------------
// Session token: signed short-lived token issued on page load
// ---------------------------------------------------------------------------------------------

async function mintSessionToken({ signingKey, sid, ipHash, nowMs, ttlSeconds }) {
  const iat = Math.floor(nowMs / 1000);
  const payload = { v: SESSION_TOKEN_VERSION, sid, iph: ipHash, iat, exp: iat + ttlSeconds };
  const body = bytesToB64url(encoder.encode(JSON.stringify(payload)));
  const signature = bytesToB64url(await hmacBytes(signingKey, `${SESSION_TOKEN_VERSION}.${body}`));
  return { token: `${SESSION_TOKEN_VERSION}.${body}.${signature}`, payload };
}

async function verifySessionToken({ signingKey, token, nowMs }) {
  if (typeof token !== "string" || token.length === 0) {
    return { ok: false, reasonCode: REASONS.SESSION_TOKEN_MISSING };
  }
  if (token.length > 2048) return { ok: false, reasonCode: REASONS.SESSION_TOKEN_INVALID };
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== SESSION_TOKEN_VERSION) {
    return { ok: false, reasonCode: REASONS.SESSION_TOKEN_INVALID };
  }
  const expected = await hmacBytes(signingKey, `${parts[0]}.${parts[1]}`);
  let given;
  try {
    given = b64urlToBytes(parts[2]);
  } catch {
    return { ok: false, reasonCode: REASONS.SESSION_TOKEN_INVALID };
  }
  if (!constantTimeEqual(expected, given)) return { ok: false, reasonCode: REASONS.SESSION_TOKEN_INVALID };
  let payload;
  try {
    payload = JSON.parse(decoder.decode(b64urlToBytes(parts[1])));
  } catch {
    return { ok: false, reasonCode: REASONS.SESSION_TOKEN_INVALID };
  }
  if (
    !isPlainObject(payload) ||
    payload.v !== SESSION_TOKEN_VERSION ||
    typeof payload.sid !== "string" ||
    payload.sid.length < 16 ||
    typeof payload.iph !== "string" ||
    payload.iph.length < 32 ||
    !Number.isInteger(payload.iat) ||
    !Number.isInteger(payload.exp)
  ) {
    return { ok: false, reasonCode: REASONS.SESSION_TOKEN_INVALID };
  }
  const nowSeconds = Math.floor(nowMs / 1000);
  if (payload.exp <= nowSeconds) return { ok: false, reasonCode: REASONS.SESSION_TOKEN_EXPIRED };
  if (payload.iat > nowSeconds + CLOCK_SKEW_SECONDS) return { ok: false, reasonCode: REASONS.SESSION_TOKEN_INVALID };
  return { ok: true, payload };
}

function sessionTokenOf(request) {
  const explicit = request.headers.get("x-inference-session");
  if (typeof explicit === "string" && explicit.trim().length > 0) return explicit.trim();
  const authorization = request.headers.get("authorization");
  if (typeof authorization === "string" && /^Bearer\s+/i.test(authorization.trim())) {
    return authorization.trim().replace(/^Bearer\s+/i, "");
  }
  return "";
}

/**
 * The client address for the per-IP application counter. Cloudflare sets `CF-Connecting-IP` on
 * every request reaching a Pages Function; `x-forwarded-for` is the fallback for local runs.
 */
function clientIpOf(request) {
  const direct = request.headers.get("cf-connecting-ip");
  if (typeof direct === "string" && direct.trim().length > 0) return direct.trim();
  const forwarded = request.headers.get("x-forwarded-for");
  if (typeof forwarded === "string" && forwarded.split(",")[0].trim().length > 0) return forwarded.split(",")[0].trim();
  return "unknown";
}

// ---------------------------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------------------------

/**
 * Map one Pages Function `env` binding object to the proxy configuration. The provider key is
 * an encrypted binding read only from `context.env`; it is never returned in a response.
 * @param {unknown} env
 */
export function configFromEnv(env) {
  const source = env && typeof env === "object" ? env : {};
  return {
    providerApiKey: trimmedText(source.OPENCODE_API_KEY),
    sessionSigningKey: trimmedText(source.INFERENCE_SESSION_SIGNING_KEY),
    killSwitch: trimmedText(source.INFERENCE_KILL_SWITCH),
    dailyBudgetNano: trimmedText(source.INFERENCE_DAILY_BUDGET_NANO),
    weeklyBudgetNano: trimmedText(source.INFERENCE_WEEKLY_BUDGET_NANO),
    projectBudgetNano: trimmedText(source.INFERENCE_PROJECT_BUDGET_NANO),
    perIpDailyLimit: trimmedText(source.INFERENCE_PER_IP_DAILY_LIMIT),
    sessionTtlSeconds: trimmedText(source.INFERENCE_SESSION_TTL_SECONDS),
    providerUrl: trimmedText(source.OPENCODE_GATEWAY_URL),
    primaryModel: trimmedText(source.INFERENCE_PRIMARY_MODEL),
    fallbackModel: trimmedText(source.INFERENCE_FALLBACK_MODEL),
    now: trimmedText(source.INFERENCE_NOW),
    db: source.INFERENCE_DB,
  };
}

function normalizeConfig(base) {
  const source = isPlainObject(base) ? base : {};
  return {
    providerApiKey: typeof source.providerApiKey === "string" ? source.providerApiKey.trim() : "",
    sessionSigningKey: typeof source.sessionSigningKey === "string" ? source.sessionSigningKey.trim() : "",
    killSwitchOn: killSwitchOn(source.killSwitch),
    dailyBudgetNano: boundedPositiveInteger(source.dailyBudgetNano, DEFAULT_DAILY_BUDGET_NANO, DEFAULT_DAILY_BUDGET_NANO),
    weeklyBudgetNano: boundedPositiveInteger(source.weeklyBudgetNano, DEFAULT_WEEKLY_BUDGET_NANO, DEFAULT_WEEKLY_BUDGET_NANO),
    projectBudgetNano: boundedPositiveInteger(source.projectBudgetNano, DEFAULT_PROJECT_BUDGET_NANO, DEFAULT_PROJECT_BUDGET_NANO),
    perIpDailyLimit: boundedPositiveInteger(source.perIpDailyLimit, DEFAULT_PER_IP_DAILY_LIMIT),
    sessionTtlSeconds: boundedPositiveInteger(source.sessionTtlSeconds, DEFAULT_SESSION_TTL_SECONDS, MAX_SESSION_TTL_SECONDS),
    providerUrl: nonEmptyText(source.providerUrl, PROVIDER_CHAT_URL),
    primaryModel: nonEmptyText(source.primaryModel, PRIMARY_MODEL),
    fallbackModel: nonEmptyText(source.fallbackModel, FALLBACK_MODEL),
    nowMs: instantMs(source.now),
    db: source.db,
  };
}

function signingKeyUsable(config) {
  return typeof config.sessionSigningKey === "string" && config.sessionSigningKey.length >= 16;
}

function capsBody() {
  return {
    max_input_tokens: MAX_INPUT_TOKENS,
    max_output_tokens: MAX_OUTPUT_TOKENS,
    max_turns: MAX_TURNS_PER_SESSION,
    max_tool_calls: MAX_TOOL_CALLS_PER_SESSION,
  };
}

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

/**
 * A sanitised, fixed-shape refusal: three fields and nothing else (constitution §2.VI). No
 * binding name, provider reply, key material, stack or internal state ever reaches the caller.
 */
function refusal(reasonCode, status) {
  const code = typeof reasonCode === "string" && reasonCode.length > 0 ? reasonCode : REASONS.MALFORMED_INPUT;
  return jsonResponse({ ok: false, decision: "deny", reasonCode: code }, status);
}

function statusForReason(reasonCode) {
  switch (reasonCode) {
    case REASONS.SESSION_TURN_CAP:
    case REASONS.PER_IP_LIMIT_REACHED:
    case REASONS.DAILY_BUDGET_REACHED:
    case REASONS.WEEKLY_BUDGET_REACHED:
    case REASONS.PROJECT_BUDGET_REACHED:
      return 429;
    case REASONS.BUDGET_UNAVAILABLE:
    case REASONS.KILL_SWITCH_ON:
    case REASONS.CONFIG_MISSING:
      return 503;
    case REASONS.SESSION_TOKEN_MISSING:
    case REASONS.SESSION_TOKEN_INVALID:
    case REASONS.SESSION_TOKEN_EXPIRED:
      return 401;
    case REASONS.SESSION_IP_MISMATCH:
      return 403;
    default:
      return 400;
  }
}

function metadataBody(config) {
  return {
    endpoint: INFERENCE_PROXY_PATHS.base,
    session_path: INFERENCE_PROXY_PATHS.session,
    chat_path: INFERENCE_PROXY_PATHS.chat,
    funded_by: "publisher",
    provider_key_in_client: false,
    caps: capsBody(),
    models: { primary: config.primaryModel, fallback: config.fallbackModel },
    notice:
      "Publisher-funded inference: the provider key stays in the Function. The caps are consumption control, not a permission (NFR-11, NFR-13, [L22]).",
  };
}

/** Only the completion fields the client uses are returned: no provider account metadata. */
function sanitizeCompletion(payload) {
  const choice = Array.isArray(payload?.choices) ? payload.choices[0] : null;
  const message = isPlainObject(choice?.message) ? choice.message : {};
  const sanitizedMessage = {
    role: "assistant",
    content: typeof message.content === "string" ? message.content : "",
  };
  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
    sanitizedMessage.tool_calls = message.tool_calls;
  }
  const prompt = Number.isInteger(payload?.usage?.prompt_tokens) && payload.usage.prompt_tokens > 0 ? payload.usage.prompt_tokens : 0;
  const completion = Number.isInteger(payload?.usage?.completion_tokens) && payload.usage.completion_tokens > 0 ? payload.usage.completion_tokens : 0;
  return {
    id: typeof payload?.id === "string" ? payload.id : "chatcmpl",
    object: "chat.completion",
    created: Number.isInteger(payload?.created) ? payload.created : Math.floor(Date.now() / 1000),
    model: typeof payload?.model === "string" ? payload.model : null,
    choices: [
      {
        index: 0,
        message: sanitizedMessage,
        finish_reason: typeof choice?.finish_reason === "string" ? choice.finish_reason : "stop",
      },
    ],
    usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
  };
}

/** The runtime's LlmClient reads SSE; a non-streaming completion is framed as an SSE stream. */
function sseBodyOf(completion) {
  const choice = completion.choices[0];
  const delta = {};
  if (choice.message.content) delta.content = choice.message.content;
  if (Array.isArray(choice.message.tool_calls) && choice.message.tool_calls.length > 0) {
    delta.tool_calls = choice.message.tool_calls.map((call, index) => ({
      index,
      id: call.id,
      type: "function",
      function: { name: call.function?.name ?? "", arguments: call.function?.arguments ?? "" },
    }));
  }
  const chunk = (fields) => `data: ${JSON.stringify({ id: completion.id, object: "chat.completion.chunk", created: completion.created, model: completion.model, ...fields })}\n\n`;
  return (
    chunk({ choices: [{ index: 0, delta, finish_reason: null }] }) +
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: choice.finish_reason || "stop" }], usage: completion.usage }) +
    "data: [DONE]\n\n"
  );
}

// ---------------------------------------------------------------------------------------------
// Budget gate (one atomic statement on the D1 binding)
// ---------------------------------------------------------------------------------------------

async function reserveBudget(config, entry) {
  const db = config.db;
  if (!db || typeof db.prepare !== "function") return { ok: false, reasonCode: REASONS.BUDGET_UNAVAILABLE };

  let changes = 0;
  try {
    const result = await db
      .prepare(RESERVE_SQL)
      .bind(
        entry.reservationId,
        entry.day,
        entry.week,
        entry.ipHash,
        entry.sessionHash,
        WORST_CASE_RESERVATION_NANO,
        entry.nowMs,
        config.dailyBudgetNano,
        config.weeklyBudgetNano,
        config.projectBudgetNano,
        config.perIpDailyLimit,
        MAX_TURNS_PER_SESSION,
        entry.toolCalls,
        MAX_TOOL_CALLS_PER_SESSION,
      )
      .run();
    changes = Number(result?.meta?.changes ?? 0);
  } catch {
    // Fail-closed: the counter could not be read or written, so the provider call is refused.
    return { ok: false, reasonCode: REASONS.BUDGET_UNAVAILABLE };
  }
  if (changes > 0) return { ok: true, reservationId: entry.reservationId };

  // The refusal is already decided; a read-only diagnostic picks the reason code.
  let usage;
  try {
    usage = await db.prepare(DIAGNOSE_SQL).bind(entry.day, entry.week, entry.ipHash, entry.sessionHash).first();
  } catch {
    return { ok: false, reasonCode: REASONS.BUDGET_UNAVAILABLE };
  }
  if (!usage) return { ok: false, reasonCode: REASONS.BUDGET_UNAVAILABLE };
  if (Number(usage.day_used) + WORST_CASE_RESERVATION_NANO > config.dailyBudgetNano) {
    return { ok: false, reasonCode: REASONS.DAILY_BUDGET_REACHED };
  }
  if (Number(usage.week_used) + WORST_CASE_RESERVATION_NANO > config.weeklyBudgetNano) {
    return { ok: false, reasonCode: REASONS.WEEKLY_BUDGET_REACHED };
  }
  if (Number(usage.project_used) + WORST_CASE_RESERVATION_NANO > config.projectBudgetNano) {
    return { ok: false, reasonCode: REASONS.PROJECT_BUDGET_REACHED };
  }
  if (Number(usage.ip_count) >= config.perIpDailyLimit) {
    return { ok: false, reasonCode: REASONS.PER_IP_LIMIT_REACHED };
  }
  if (Number(usage.session_tool_calls) + entry.toolCalls > MAX_TOOL_CALLS_PER_SESSION) {
    return { ok: false, reasonCode: REASONS.TOOL_CALL_CAP_EXCEEDED };
  }
  if (Number(usage.session_turns) >= MAX_TURNS_PER_SESSION) {
    return { ok: false, reasonCode: REASONS.SESSION_TURN_CAP };
  }
  return { ok: false, reasonCode: REASONS.BUDGET_UNAVAILABLE };
}

/**
 * Reconcile the reservation against the provider's reported usage. The difference between the
 * worst-case reservation and the reported cost is released back to the budget by replacing
 * `amount_nano`. A reconciliation failure leaves the worst-case reservation in place, never less.
 */
async function reconcileBudget(config, { reservationId, actualNano, nowMs }) {
  try {
    await config.db.prepare(RECONCILE_SQL).bind(actualNano, nowMs, reservationId).run();
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

// ---------------------------------------------------------------------------------------------
// The controller
// ---------------------------------------------------------------------------------------------

/**
 * Create one inference-proxy controller. The same handler runs offline in Node tests and inside
 * the deployable Cloudflare Pages Function `functions/api/inference/[[path]].js`.
 * @param {object} [options] `{resolveConfig(context), fetchImpl, now}` or direct config fields.
 */
export function createInferenceProxy(options = {}) {
  const settings = isPlainObject(options) ? options : {};
  const fetchImpl = typeof settings.fetchImpl === "function" ? settings.fetchImpl : (...args) => fetch(...args);

  function resolveConfig(context) {
    try {
      return normalizeConfig(typeof settings.resolveConfig === "function" ? settings.resolveConfig(context) : settings);
    } catch {
      return normalizeConfig({});
    }
  }

  function routeOf(request) {
    let pathname;
    try {
      pathname = new URL(request.url).pathname.replace(/\/+$/, "") || "/";
    } catch {
      return "unknown";
    }
    if (pathname === INFERENCE_PROXY_PATHS.base) return "base";
    if (pathname === INFERENCE_PROXY_PATHS.session) return "session";
    if (pathname === INFERENCE_PROXY_PATHS.chat) return "chat";
    return "unknown";
  }

  async function handleSession(request, context) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    const config = resolveConfig(context);
    if (request.method === "GET") return jsonResponse(metadataBody(config), 200);
    if (request.method !== "POST") return refusal(REASONS.METHOD_NOT_ALLOWED, 405);
    if (config.killSwitchOn) return refusal(REASONS.KILL_SWITCH_ON, 503);
    if (!signingKeyUsable(config) || config.nowMs === null) return refusal(REASONS.CONFIG_MISSING, 503);

    const ipHash = await hmacHex(config.sessionSigningKey, "ip:" + clientIpOf(request));
    const sid = randomHex(16);
    const minted = await mintSessionToken({
      signingKey: config.sessionSigningKey,
      sid,
      ipHash,
      nowMs: config.nowMs,
      ttlSeconds: config.sessionTtlSeconds,
    });
    return jsonResponse(
      {
        ok: true,
        token: minted.token,
        expires_at: new Date(minted.payload.exp * 1000).toISOString(),
        ttl_seconds: config.sessionTtlSeconds,
        caps: capsBody(),
        models: { primary: config.primaryModel, fallback: config.fallbackModel },
      },
      200,
    );
  }

  async function handleChat(request, context) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
    if (request.method !== "POST") return refusal(REASONS.METHOD_NOT_ALLOWED, 405);

    const config = resolveConfig(context);
    if (config.killSwitchOn) return refusal(REASONS.KILL_SWITCH_ON, 503);
    if (!signingKeyUsable(config) || config.nowMs === null) return refusal(REASONS.CONFIG_MISSING, 503);
    if (typeof config.providerApiKey !== "string" || config.providerApiKey.length === 0) {
      return refusal(REASONS.CONFIG_MISSING, 503);
    }

    let text;
    try {
      text = await request.text();
    } catch {
      return refusal(REASONS.MALFORMED_INPUT, 400);
    }
    if (typeof text !== "string" || text.length === 0 || text.length > MAX_REQUEST_BYTES) {
      return refusal(REASONS.MALFORMED_INPUT, 400);
    }
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return refusal(REASONS.MALFORMED_INPUT, 400);
    }
    if (!isPlainObject(body) || !Array.isArray(body.messages) || body.messages.length === 0) {
      return refusal(REASONS.MALFORMED_INPUT, 400);
    }
    if (!body.messages.every((message) => isPlainObject(message) && typeof message.role === "string")) {
      return refusal(REASONS.MALFORMED_INPUT, 400);
    }
    if (body.tools !== undefined && !Array.isArray(body.tools)) return refusal(REASONS.MALFORMED_INPUT, 400);

    const requestedModel = typeof body.model === "string" ? body.model.trim() : "";
    const allowedModels = [config.primaryModel, config.fallbackModel];
    if (!allowedModels.includes(requestedModel)) return refusal(REASONS.MODEL_NOT_ALLOWED, 400);

    const rawMaxTokens = body.max_tokens ?? body.max_completion_tokens ?? MAX_OUTPUT_TOKENS;
    if (!Number.isInteger(rawMaxTokens) || rawMaxTokens < 1) return refusal(REASONS.MALFORMED_INPUT, 400);
    if (rawMaxTokens > MAX_OUTPUT_TOKENS) return refusal(REASONS.OUTPUT_CAP_EXCEEDED, 400);
    const maxTokens = Math.min(rawMaxTokens, MAX_OUTPUT_TOKENS);

    const verified = await verifySessionToken({
      signingKey: config.sessionSigningKey,
      token: sessionTokenOf(request),
      nowMs: config.nowMs,
    });
    if (!verified.ok) return refusal(verified.reasonCode, statusForReason(verified.reasonCode));

    const ipHash = await hmacHex(config.sessionSigningKey, "ip:" + clientIpOf(request));
    if (!constantTimeEqual(encoder.encode(verified.payload.iph), encoder.encode(ipHash))) {
      return refusal(REASONS.SESSION_IP_MISMATCH, 403);
    }

    if (estimateInputTokens(body) > MAX_INPUT_TOKENS) return refusal(REASONS.INPUT_CAP_EXCEEDED, 400);
    const toolCalls = countToolCalls(body.messages);
    if (toolCalls > MAX_TOOL_CALLS_PER_SESSION) {
      return refusal(REASONS.TOOL_CALL_CAP_EXCEEDED, 400);
    }

    const sessionHash = await sha256Hex("session:" + verified.payload.sid);
    const opencodeSession = "ses_" + (await hmacHex(config.sessionSigningKey, "opencode-session:" + verified.payload.sid)).slice(0, 24);
    const day = dayKey(config.nowMs);
    const week = weekKey(config.nowMs);
    const attempts =
      requestedModel === config.primaryModel && config.fallbackModel !== config.primaryModel
        ? [config.primaryModel, config.fallbackModel]
        : [requestedModel];

    let lastFailure = REASONS.PROVIDER_ERROR;
    for (const model of attempts) {
      const reservationId = randomHex(16);
      const gate = await reserveBudget(config, { reservationId, day, week, ipHash, sessionHash, nowMs: config.nowMs, toolCalls });
      if (!gate.ok) return refusal(gate.reasonCode, statusForReason(gate.reasonCode));

      const providerPayload = { model, messages: body.messages, max_tokens: maxTokens, stream: false };
      if (Array.isArray(body.tools) && body.tools.length > 0) {
        providerPayload.tools = body.tools;
        providerPayload.tool_choice = "auto";
      }

      let providerResponse;
      try {
        providerResponse = await fetchImpl(config.providerUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.providerApiKey}`,
            [PROVIDER_SESSION_HEADER]: opencodeSession,
          },
          body: JSON.stringify(providerPayload),
        });
      } catch {
        // The request may have reached the provider: the worst-case reservation is kept.
        lastFailure = REASONS.PROVIDER_UNAVAILABLE;
        continue;
      }
      if (!providerResponse || providerResponse.ok !== true) {
        lastFailure = REASONS.PROVIDER_ERROR;
        continue;
      }
      let payload;
      try {
        payload = await providerResponse.json();
      } catch {
        lastFailure = REASONS.PROVIDER_ERROR;
        continue;
      }
      if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
        lastFailure = REASONS.PROVIDER_ERROR;
        continue;
      }

      const completion = sanitizeCompletion(payload);
      // Reconcile only against usage the provider actually reported; without it the worst-case
      // reservation stays in place (conservative, never under-counted).
      if (hasReportedUsage(payload.usage)) {
        await reconcileBudget(config, {
          reservationId,
          actualNano: actualCostNano(payload.usage),
          nowMs: config.nowMs,
        });
      }
      if (body.stream === true) {
        return new Response(sseBodyOf(completion), {
          status: 200,
          headers: { ...CORS_HEADERS, "Content-Type": "text/event-stream; charset=utf-8" },
        });
      }
      return jsonResponse(completion, 200);
    }
    return refusal(lastFailure, 502);
  }

  async function handleRequest(request, context) {
    if (!request || typeof request.method !== "string") return refusal(REASONS.MALFORMED_INPUT, 400);
    const route = routeOf(request);
    if (route === "session") return handleSession(request, context);
    if (route === "chat") return handleChat(request, context);
    if (route === "base") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
      if (request.method === "GET") return jsonResponse(metadataBody(resolveConfig(context)), 200);
      return refusal(REASONS.METHOD_NOT_ALLOWED, 405);
    }
    return refusal(REASONS.NOT_FOUND, 404);
  }

  return {
    handleRequest,
    onRequestGet(context) {
      return handleRequest(
        (context && context.request) || new Request("https://localhost" + INFERENCE_PROXY_PATHS.base, { method: "GET" }),
        context,
      );
    },
    onRequestPost(context) {
      return handleRequest(context && context.request, context);
    },
    onRequestOptions(context) {
      return handleRequest(
        (context && context.request) || new Request("https://localhost" + INFERENCE_PROXY_PATHS.base, { method: "OPTIONS" }),
        context,
      );
    },
  };
}
