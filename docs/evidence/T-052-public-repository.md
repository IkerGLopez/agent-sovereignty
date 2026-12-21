# T-052 — public repository: README, LICENSE, NOTICE

Task: plan T-052 (S3 of `odd/tasks/phase5.md`). Date: 2026-12-21. Branch:
`feat/phase5-deployment-delivery`.
Surface: repository-root documentation only (`README.md`, `LICENSE`, `NOTICE`). No code,
test, runtime, scenario or workflow file changed.

## What was written

- **`LICENSE`** — MIT License, `Copyright (c) 2026 IkerGLopez`. The owner chose MIT in this
  session after being asked (the licence had been recorded as an owner decision pending in
  `hackathon.md:172`; no earlier licence record existed in the repository).
- **`NOTICE`** — third-party components and their licences:
  - Agentic Web reference runtime, website scripts and bridge template — `cognizant-ai-labs/agentic-web`
    commit `5aa9057dbef821083660eedae26ed507f7c16784` (2026-12-15), Apache-2.0
    (`vendor/runtime/LICENSE.txt`), copied unchanged (`vendor/runtime/`, the three per-site
    runtime copies and the `tests/poc/fixtures/` copies, `vendor/scripts/`, `vendor/templates/`);
  - `site.js` adaptation from `skills/agentify-website/templates/site.js` (Apache-2.0) in the
    three origins;
  - `@biscuit-auth/biscuit-wasm` 0.6.0 (Apache-2.0), dependency in `package.json`/`pnpm-lock.yaml`
    and byte-identical copies under `scenario/origin-a/biscuit/`;
  - embedded libraries in `vendor/runtime/generated/agent-runner.bundle.js` — per the notices
    preserved in the file.
- **`README.md`** — English; architecture (`core/`, `adapters/`, three origins, `functions/`,
  `scripts/`, `tests/`, `docs/`, `vendor/`, `odd/tasks/`); guarantees `[G1]`–`[G9]` with
  representative positive/negative test ids pointing to `scripts/guarantee-matrix.json` and
  `docs/threat-model.md` §7; the session-certificate no-permission rule (`CRY-10`, `INV-26`);
  the **degraded-path paragraph** deferred to T-052 by T-032 (S-p: declarative read path through
  the mediated runtime `fetch`, no second MCP tool, no read tool, non-idempotent writes denied);
  the **model-context and provider-retention statement** deferred by T-025 (`[L12]`, `LLM-05`,
  `PROVIDER_RECIPIENT`); the **limits `[L1]`–`[L23]` verbatim** (`docs/threat-model.md:317-339`);
  requirements; setup; test commands; local static-origin commands; deployment summary
  (`[P1]`/`[P2]`, session-env credentials per D-T008-2); secrets and synthetic-data rules;
  evidence/traceability pointers; MIT licence section.
- No `.env` file, private key or token value was written. The README names
  `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` by variable name only, read from the session
  environment, and carries no account id.

## Observed offline verification (Node v22.23.1, 2026-12-21)

Run from the repository root after writing the three files:

| Command | Exit | Observed result |
| --- | ---: | --- |
| `pnpm test` | 0 | tests 300, pass 300, fail 0, cancelled 0, skipped 0, todo 0 (36.65 s) |
| `node scripts/conformance.mjs` | 0 | `OK: 42/42 checks passed` |
| `node scripts/live-probes.mjs --self-test` | 0 | `OK: self-test 4/4 cases passed` |
| `node scripts/guarantee-matrix.mjs` | 0 | `OK: 9 guarantee rows, 5 mandatory blocks, 0 failures, 2 unresolved test ids, 0 polarity discrepancies, 3 documented gaps` |
| `node scripts/benchmark.mjs` | 0 | report `status: "no-results-yet"` (T-041 report unchanged) |

`pnpm test` includes `SEC-SECRET-01` (`tests/unit/t-035-sec-secret-01.test.mjs`), which scans
the repository text files — including the three new root files — for `.env` files,
private-key shapes, provider-key shapes and Cloudflare token assignments; it passed.

## Clean-clone reproduction (`CT-REPRO-01`)

Pending: run after the slice commit, from a fresh clone in the OS temp directory, following
only the README (install, then the offline checks).

## Remaining, outside this slice

- Repository visibility on GitHub is an owner action: the remote is
  `https://github.com/IkerGLopez/agent-sovereignty.git`; making it public is a GitHub setting.
- T-050 deploy, live-origin probes and `SUB-QUOTA-01` remain blocked on Cloudflare credentials
  in the session environment; the README's deployment section is updated by that work.
