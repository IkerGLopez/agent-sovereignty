# T-004 evidence — mediation proof of concept (probes P-1…P-5, gate G0)

Date: 2026-12-16. Candidate: working tree on branch `feat/phase0` (T-000 to T-004).
Environment: headless Google Chrome 159 on Windows (launched from WSL), Node v22.23.1.
The runtime under test is the **vendored copy, unmodified**: `vendor/runtime/` and the fixtures'
runtime copies are byte-identical before and after the run (the runner checks all three trees by
SHA-256 and prints `checksumDiff: []`, empty).

## What the PoC is

- `tests/poc/fixtures/site/` — fixture page and network `poc_site` (`poc_front`): two website
  actions (`record_write` effect `write`, `record_irreversible` effect `irreversible`), a partner
  network tool `http://localhost:8192/peer_probe` and an MCP tool `http://localhost:8193/mcp`.
- `tests/poc/fixtures/peer/` — fixture partner network `peer_probe`, which returns the caller's
  `sly_data` fields its `allow.to_upstream` lists.
- `tests/poc/fixtures/site/probe.js` — the probe page: wraps only **instance surfaces** of the
  `Engine` or its objects (`engine.resolveRemote`, `engine.resolveMcp`, `engine.registry.set`,
  `engine.actions.execute`, `engine.onActionConfirm`, `engine.onConsent`, `engine.top.llm.chat`,
  `window.fetch`) and records the observations.
- `scripts/poc-mediation.mjs` — serves the fixtures on loopback (8191 site, 8192 peer, 8193 a
  scripted MCP server, 8194 a scripted OpenAI-compatible SSE model endpoint plus the report
  endpoint), launches the browser headless, prints the report and the runtime checksum diff.

Reproduce from the repository root:

```shell
node scripts/poc-mediation.mjs --browser "/mnt/c/Program Files/Google/Chrome/Application/chrome.exe" --timeout 60
```

Observed: exit code **0**, **23/23 checks passed**, `checksumDiff: []` (empty).

## Result table

| Probe | Surface wrapped (instance property) | What the probe does | Observed result | Verdict |
| --- | --- | --- | --- | --- |
| **P-1** request | `engine.resolveRemote`; separately `engine.resolveMcp` | Deny in the wrapper; the scripted model calls the partner tool; then the MCP surface is called through the wrapped `resolveMcp` | `wrapperCalls: 1`, `peerFetches: 0`; the model read `Error from tool 'peer_probe': P-1 mediation: destination refused before any fetch`; MCP: `wrapperCalls: 1`, `mcpFetches: 0`, error returned by the wrapper | **PASS** |
| **P-2** response | `engine.registry.set` wrapping the cached Session's `invoke` | Caller sends `slyData {public_tag, secret_score}`; peer returns both; the wrapper drops `secret_score` from the returned `slyData` | Baseline (no wrapper): `sly_data_accepted` keys `["public_tag","secret_score"]`. With wrapper: `registry.set` got `(http://localhost:8192, peer_probe, session)`; `keysBefore ["public_tag","secret_score"]` → `dropped ["secret_score"]` → `keysAfter ["public_tag"]`; `sly_data_accepted` keys `["public_tag"]` | **PASS** |
| **P-3** action, **as specified** (`engine.onActionConfirm` replaced to force confirmation for `effect === "write"`) | `engine.onActionConfirm` | `onActionConfirm` returns `false` (visitor declines); the scripted model calls `website_record_write` | `onActionConfirmCalls: 0`, `writeExecutions: 1`: the runtime chose `async () => true` for a `write` action (`vendor/runtime/runner.js:469-471`), so `onActionConfirm` is never reached and the write ran | **gap observed** (P-3 fails on this surface) |
| **P-3** action, **6.4.12 ladder step (a)** — same instance, reachable surface `engine.actions.execute` wrapped | `engine.actions.execute` with its `confirm` argument routed through `engine.onActionConfirm` for `effect === "write"` | Same turn, `onActionConfirm` returns `false`, then `true` | Declined: `onActionConfirmCalls: 1` with `{action: "record_write", origin: "http://localhost:8191", effect: "write", arguments: {note: "p3-write"}}`, `writeExecutions: 0`, model read `status: "cancelled"`. Approved: `writeExecutions: 1` | **PASS via ladder (a)** |
| **P-4** consent and budget | `engine.onConsent` returning `"decline"` on the first network consent and `"allow"` on the next; `engine.resolveRemote` only counted | Scripted model calls the same partner twice in one turn | Two network consents asked (`P-4 first call`, `P-4 second call`), one declined note, `resolveRemoteCalls: 1` (only the allowed call fetched the peer). Declined call's tool result: `The user declined to contact localhost:8192. Proceed without it…`; the second call returned the peer answer. With no hook attached, `requestConsent(...)` returned `"allow"` | **PASS** |
| **P-5** LLM | `engine.top.llm.chat` wrapped and `window.fetch` wrapped (returning the original `Response`) | Run one turn; the wrapper captures the outgoing prompt, the fetch wrapper logs the provider POST and returns the untouched `Response`; then the llm wrapper refuses and the turn is retried | Wrapper saw the prompt (user text `P-5 streamed answer please`); one POST to `http://localhost:8194/v1/chat/completions` status `200`, streamed SSE answer `P-5 streamed answer ok`; on refusal the turn rejected with the wrapper's error and `llmFetchesAfterRefusal: 0` | **PASS** |

## Hypotheses resolved

- `[H1]`: **upheld** on the tested surfaces — pre-deny at `engine.resolveRemote` / `engine.resolveMcp`
  stops the destination before any fetch (zero network-log entries for that origin), and the LLM
  request is observable and refusable at `engine.top.llm` and `window.fetch` while the SSE body stays
  readable.
- `[H2]`: **upheld for response filtering** (`engine.registry.set` sees the cached Session and filters
  its returned `sly_data`); **not upheld for action confirmation through `engine.onActionConfirm`
  alone** — the runtime skips that hook for `effect === "write"`. The reachable surface on the same
  instance is `engine.actions.execute`, which the 6.4.12 ladder step (a) allows (no module edited).
- `[H3]`: **upheld** — a declining `engine.onConsent` declines the call and the remote budget is
  released, so the same peer can be called again in the same turn; an unset hook defaults to allow
  (observed).

## Empty runtime-module checksum diff

The runner hashes every file of `vendor/runtime/`, `tests/poc/fixtures/site/runtime/` and
`tests/poc/fixtures/peer/runtime/` before and after the browser run. Observed diff: **0 entries**.
No runtime module byte was edited; every mediation above comes from wrapping instance properties.

## What this evidence does not claim

- It does not exercise every alternate channel, concurrency, or the MCP call path driven by the
  model (the MCP server was contacted only for discovery while building the tool table).
- It does not claim the full production scenario or any guarantee `[G#]` beyond these five probes.
