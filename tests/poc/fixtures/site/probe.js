// T-004 mediation proof-of-concept probe page (plan 6.4.11, probes P-1..P-5).
// Runs in a real browser against the unmodified vendored runtime, on the fixture site
// served at http://localhost:8191. Every mediation surface it uses is an instance
// property of the Engine or its objects; no runtime module is edited.
//
// It posts its JSON report to http://localhost:8194/__poc-result (scripts/poc-mediation.mjs).

import { Engine } from "./runtime/engine.js";

const SITE = location.origin;
const PEER_ORIGIN = "http://localhost:8192";
const MCP_URL = "http://localhost:8193/mcp";
const LLM_BASE = "http://localhost:8194/v1";
const RESULT_URL = "http://localhost:8194/__poc-result";
const SANDBOX_WORKER = new URL("./runtime/sandbox-worker.js", location.href).href;

window.__pocActionCalls = window.__pocActionCalls || [];

// The network log records every fetch the page issues. The wrapper returns the original
// Response untouched, so the runtime's SSE reader (resp.body.getReader) keeps working.
const netLog = [];
const originalFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const request = input instanceof Request ? input : null;
  const url = request ? request.url : String(input);
  const method = (init && init.method) || (request && request.method) || "GET";
  try {
    const response = await originalFetch(input, init);
    netLog.push({ url, method, status: response.status });
    return response;
  } catch (error) {
    netLog.push({ url, method, status: 0, error: String((error && error.message) || error) });
    throw error;
  }
};

const report = {
  environment: {
    origin: SITE,
    userAgent: navigator.userAgent,
    secureContext: window.isSecureContext,
    runtimeSource: "vendored copy, unmodified (see checksumDiff in the runner output)",
  },
  probes: {},
  checks: [],
  fatal: null,
};

function check(id, ok, detail) {
  report.checks.push({ id, ok: Boolean(ok), detail });
}

async function newEngine() {
  const engine = new Engine({
    originUrl: SITE,
    byokKey: "poc-probe-key-not-a-secret",
    routerOverride: LLM_BASE,
    sandboxWorkerUrl: SANDBOX_WORKER,
  });
  await engine.loadTop();
  return engine;
}

const since = (mark) => netLog.slice(mark);
const countFetches = (entries, prefix) => entries.filter((entry) => entry.url.startsWith(prefix)).length;
const acceptedSlyKeys = (engine) =>
  engine.trace.events.filter((event) => event.kind === "sly_data_accepted").flatMap((event) => event.keys || []);

// P-1 request: engine.resolveRemote and engine.resolveMcp wrapped to deny before any fetch.
async function probeP1() {
  const engine = await newEngine();
  const consents = [];
  engine.onConsent = async (info) => {
    consents.push({ kind: info.kind, phase: info.phase || null, peerOrigin: info.peerOrigin });
    return "allow";
  };
  let wrapperCalls = 0;
  engine.resolveRemote = async () => {
    wrapperCalls += 1;
    throw new Error("P-1 mediation: destination refused before any fetch");
  };
  const mark = netLog.length;
  let result = null;
  let turnError = null;
  try {
    result = await engine.runTurn("P-1 call the partner network");
  } catch (error) {
    turnError = String((error && error.message) || error);
  }
  const fetchLog = since(mark);
  const peerFetches = countFetches(fetchLog, PEER_ORIGIN);
  report.probes.P1_remote = {
    wrapperCalls,
    peerFetches,
    turnError,
    networkConsentsAsked: consents.filter((c) => c.kind === "network").length,
    answer: result ? result.text : null,
    fetchLog: fetchLog.map((entry) => ({ method: entry.method, url: entry.url, status: entry.status })),
  };
  check("P-1 remote: wrapped engine.resolveRemote called once", wrapperCalls === 1, { wrapperCalls });
  check("P-1 remote: refused destination produced zero fetches to the peer origin", peerFetches === 0, { peerFetches });
  check("P-1 remote: the turn continued and the model read the refusal", Boolean(result) && /P-1 final:/.test(result.text) && /P-1 mediation/.test(result.text), { answer: report.probes.P1_remote.answer });

  // The MCP surface of the same instance: engine.resolveMcp wrapped to deny.
  const engineMcp = await newEngine();
  let mcpWrapperCalls = 0;
  engineMcp.resolveMcp = async () => {
    mcpWrapperCalls += 1;
    throw new Error("P-1 mediation: MCP destination refused before any fetch");
  };
  const mcpMark = netLog.length;
  let mcpError = null;
  try {
    await engineMcp.resolveMcp(MCP_URL, undefined, {}, engineMcp.top.manifest);
  } catch (error) {
    mcpError = String((error && error.message) || error);
  }
  const mcpFetches = countFetches(since(mcpMark), "http://localhost:8193");
  report.probes.P1_mcp = { wrapperCalls: mcpWrapperCalls, mcpFetches, error: mcpError };
  check("P-1 mcp: wrapped engine.resolveMcp called once", mcpWrapperCalls === 1, { mcpWrapperCalls });
  check("P-1 mcp: refused destination produced zero fetches to the MCP origin", mcpFetches === 0, { mcpFetches });
  check("P-1 mcp: the wrapper's refusal is the error returned", /MCP destination refused/.test(mcpError || ""), { error: mcpError });
}

// P-2 response: engine.registry.set (the origin::name -> Session cache) observes and filters
// the sly_data a peer returns before it reaches the caller's agent context.
async function probeP2() {
  const turnText = "P-2 call the partner network";
  const slyData = { public_tag: "public-1", secret_score: "secret-42" };

  const baseline = await newEngine();
  const baselineResult = await baseline.runTurn(turnText, { slyData });
  report.probes.P2_baseline = {
    acceptedKeys: acceptedSlyKeys(baseline),
    pageSlyData: baselineResult.slyData || null,
    registryCacheKeys: [...baseline.registry.cache.keys()],
    answer: baselineResult.text,
  };
  check(
    "P-2 baseline: without the wrapper the peer's returned labelled field is accepted",
    acceptedSlyKeys(baseline).includes("public_tag") && acceptedSlyKeys(baseline).includes("secret_score"),
    { acceptedKeys: acceptedSlyKeys(baseline) },
  );

  const engine = await newEngine();
  const observed = [];
  const setBefore = engine.registry.set.bind(engine.registry);
  engine.registry.set = (origin, agentName, session) => {
    const invokeBefore = session.invoke.bind(session);
    session.invoke = async (request, options) => {
      const returned = await invokeBefore(request, options);
      const keysBefore = Object.keys(returned.slyData || {});
      const filtered = { ...(returned.slyData || {}) };
      const dropped = [];
      if (Object.prototype.hasOwnProperty.call(filtered, "secret_score")) {
        delete filtered.secret_score;
        dropped.push("secret_score");
      }
      observed.push({ origin, agentName, keysBefore, dropped, keysAfter: Object.keys(filtered) });
      return { ...returned, slyData: filtered };
    };
    return setBefore(origin, agentName, session);
  };
  const result = await engine.runTurn(turnText, { slyData });
  const accepted = acceptedSlyKeys(engine);
  report.probes.P2_filtered = {
    observed,
    acceptedKeys: accepted,
    registryCacheKeys: [...engine.registry.cache.keys()],
    pageSlyData: result.slyData || null,
    answer: result.text,
  };
  check("P-2: engine.registry.set wrapped the session it cached", observed.length === 1 && /::peer_probe$/.test(observed[0].origin ? observed[0].origin + "::" + observed[0].agentName : ""), observed);
  check("P-2: the peer returned the labelled field (secret_score) to the wrapper", observed[0] && observed[0].keysBefore.includes("secret_score"), observed[0]);
  check(
    "P-2: the wrapper dropped secret_score before the caller's agent accepted sly_data",
    accepted.includes("public_tag") && !accepted.includes("secret_score") && observed[0] && observed[0].dropped.includes("secret_score"),
    { acceptedKeys: accepted, dropped: observed[0] && observed[0].dropped },
  );
}

// P-3 action: engine.onActionConfirm replaced to force confirmation for effect === "write".
async function probeP3() {
  const engine = await newEngine();
  const confirmCalls = [];
  engine.onActionConfirm = async (items) => {
    confirmCalls.push(items);
    return false;
  };
  window.__pocActionCalls.length = 0;
  const result = await engine.runTurn("P-3 record a write note");
  const writes = window.__pocActionCalls.filter((call) => call.action === "record_write");
  report.probes.P3_as_specified = {
    onActionConfirmCalls: confirmCalls.length,
    writeExecutions: writes.length,
    answer: result.text,
  };
  check("P-3 as specified: engine.onActionConfirm was never called for effect 'write' (gap observed)", confirmCalls.length === 0, { calls: confirmCalls.length });
  check("P-3 as specified: the write action executed without the confirmation card (gap observed)", writes.length === 1, { writeExecutions: writes.length });

  // 6.4.12 ladder step (a): re-probe another reachable surface on the same instance.
  const declined = await runP3WithActionExecuteWrapper(false);
  report.probes.P3_ladder_a_declined = declined;
  check(
    "P-3 ladder (a): engine.actions.execute wrapper routes effect 'write' through engine.onActionConfirm",
    declined.onActionConfirmCalls === 1 && declined.confirmItems.flat().some((item) => item.action === "record_write" && item.effect === "write"),
    { calls: declined.onActionConfirmCalls, confirmItems: declined.confirmItems },
  );
  check("P-3 ladder (a): a declined confirmation blocks the write", declined.writeExecutions.length === 0, { writeExecutions: declined.writeExecutions.length });
  check("P-3 ladder (a): the model read the cancelled receipt", /cancelled/i.test(declined.answer), { answer: declined.answer });

  const approved = await runP3WithActionExecuteWrapper(true);
  report.probes.P3_ladder_a_approved = approved;
  check("P-3 ladder (a): an approved confirmation lets the write run", approved.writeExecutions.length === 1, { writeExecutions: approved.writeExecutions.length });
}

async function runP3WithActionExecuteWrapper(decision) {
  const engine = await newEngine();
  const confirmCalls = [];
  engine.onActionConfirm = async (items) => {
    confirmCalls.push(items);
    return decision;
  };
  const executeBefore = engine.actions.execute.bind(engine.actions);
  engine.actions.execute = async (plan, confirm, invocationId) => {
    const hasWrite = plan.some(({ entry }) => entry.effect === "write");
    const strictConfirm = async (items) => {
      const allowed = await confirm(items);
      if (!allowed) return false;
      if (!hasWrite) return true;
      return (await engine.onActionConfirm(items)) === true;
    };
    return executeBefore(plan, strictConfirm, invocationId);
  };
  window.__pocActionCalls.length = 0;
  const result = await engine.runTurn("P-3 record a write note");
  return {
    onActionConfirmCalls: confirmCalls.length,
    confirmItems: confirmCalls,
    writeExecutions: window.__pocActionCalls.filter((call) => call.action === "record_write"),
    answer: result.text,
  };
}

// P-4 consent and budget: engine.onConsent returning "decline" declines the turn and
// releases the cached remote budget entry, so the peer's per-query slot is usable again.
async function probeP4() {
  const engine = await newEngine();
  const consents = [];
  let networkConsentCount = 0;
  engine.onConsent = async (info) => {
    consents.push({ kind: info.kind, phase: info.phase || null, peerOrigin: info.peerOrigin, requestText: info.requestText });
    if (info.kind !== "network") return "allow";
    networkConsentCount += 1;
    return networkConsentCount === 1 ? "decline" : "allow";
  };
  let resolveRemoteCalls = 0;
  const resolveRemoteBefore = engine.resolveRemote.bind(engine);
  engine.resolveRemote = async (...args) => {
    resolveRemoteCalls += 1;
    return resolveRemoteBefore(...args);
  };
  const result = await engine.runTurn("P-4 decline consent once then allow");
  const networkConsents = consents.filter((consent) => consent.kind === "network");
  const declinedNotes = engine.trace.events.filter((event) => event.kind === "consent" && event.decision === "declined");
  report.probes.P4 = {
    networkConsents,
    resolveRemoteCalls,
    declinedNotes: declinedNotes.length,
    answer: result.text,
  };
  check("P-4: the first partner call was declined and the consent hook was asked again for the second call", networkConsents.length === 2, { networkConsents });
  check("P-4: after the decline the same peer was fetched (budget released, per-peer slot free)", resolveRemoteCalls === 1, { resolveRemoteCalls });
  check(
    "P-4: the model read the decline message and then the peer's answer",
    /declined/i.test(result.text) && /peer answer ok/.test(result.text),
    { answer: result.text },
  );

  // Default-allow when no consent hook is attached ([O3]): observed directly on the hook surface.
  const hookless = await newEngine();
  const defaultDecision = await hookless.requestConsent({
    kind: "network",
    peerOrigin: "localhost:8192",
    peerLabel: "PoC Peer",
    requestText: "P-4 default-allow observation",
    est: { totalTokens: 10, costText: null },
  });
  report.probes.P4_defaultAllow = { onConsent: String(hookless.onConsent), decision: defaultDecision };
  check("P-4: an unset onConsent hook defaults to allow ([O3] observed)", defaultDecision === "allow", { decision: defaultDecision });
}

// P-5 LLM: engine.top.llm wrapped and window.fetch wrapped; the outgoing prompt is
// observable and can be refused, and the SSE path still works through the wrapper.
async function probeP5() {
  const engine = await newEngine();
  const prompts = [];
  const llm = engine.top.llm;
  const chatBefore = llm.chat.bind(llm);
  let refuseNext = false;
  let wrapperCalls = 0;
  llm.chat = async (args) => {
    wrapperCalls += 1;
    prompts.push({
      model: args.model,
      toolNames: (args.tools || []).map((tool) => tool.function.name),
      messages: (args.messages || []).map((message) => ({
        role: message.role,
        content: typeof message.content === "string" ? message.content.slice(0, 300) : message.content,
      })),
    });
    if (refuseNext) throw new Error("P-5 mediation: outgoing model request refused by the layer");
    return chatBefore(args);
  };
  const mark = netLog.length;
  const result = await engine.runTurn("P-5 streamed answer please");
  const fetchLog = since(mark);
  const llmFetches = fetchLog.filter((entry) => entry.url.startsWith(LLM_BASE));
  report.probes.P5 = {
    llmWrapperCalls: wrapperCalls,
    prompts: prompts.map((prompt) => ({ model: prompt.model, toolNames: prompt.toolNames, firstUser: prompt.messages.find((m) => m.role === "user") })),
    llmFetches: llmFetches.map((entry) => ({ method: entry.method, url: entry.url, status: entry.status })),
    fetchLog: fetchLog.map((entry) => ({ method: entry.method, url: entry.url, status: entry.status })),
    answer: result.text,
  };
  check("P-5: the engine.top.llm wrapper observed the outgoing prompt", prompts.length >= 1 && JSON.stringify(prompts[0].messages).includes("P-5 streamed answer please"), { prompts: prompts.length });
  check(
    "P-5: window.fetch wrapper kept the Response readable and the streamed SSE answer arrived",
    llmFetches.length === 1 && llmFetches[0].status === 200 && /P-5 streamed answer ok/.test(result.text),
    { llmFetches, answer: result.text },
  );

  refuseNext = true;
  const refusalMark = netLog.length;
  let refusalError = null;
  try {
    await engine.runTurn("P-5 refusal path");
  } catch (error) {
    refusalError = String((error && error.message) || error);
  }
  const llmFetchesAfterRefusal = countFetches(since(refusalMark), LLM_BASE);
  report.probes.P5_refusal = { refusalError, llmFetchesAfterRefusal, wrapperCalls };
  check("P-5: the llm wrapper's refusal stopped the request before any provider fetch", Boolean(refusalError) && llmFetchesAfterRefusal === 0, { refusalError, llmFetchesAfterRefusal });
}

try {
  await probeP1();
  await probeP2();
  await probeP3();
  await probeP4();
  await probeP5();
} catch (error) {
  report.fatal = String((error && error.stack) || error);
}

document.getElementById("poc-status").textContent = JSON.stringify(report, null, 2);
await fetch(RESULT_URL, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(report),
}).catch(() => {});
