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

Run on 2026-12-21 from a fresh clone of commit `2f3fd32` (`git clone --branch
feat/phase5-deployment-delivery --single-branch .` into a `mktemp -d` directory outside the
worktree, `/tmp/tmp.vQYtry6Ks4/repo`), following only the README:

| Step | Exit | Observed result |
| --- | ---: | --- |
| Node | — | `v22.23.1` |
| `git rev-parse HEAD` | — | `2f3fd32fcbccc7c93dcf78e59e789b3442cbde09` |
| `pnpm install --frozen-lockfile` | 0 | lockfile up to date; `@biscuit-auth/biscuit-wasm 0.6.0` installed in 2.8 s (pnpm 12.21.0) |
| `pnpm test` | 0 | tests 300, pass 300, fail 0, cancelled 0, skipped 0, todo 0 (14.40 s) |
| `node scripts/conformance.mjs` | 0 | `OK: 42/42 checks passed` |
| `node scripts/live-probes.mjs --self-test` | 0 | `OK: self-test 4/4 cases passed` |

The clone directory was a session temp directory created for this check and is removed after
recording. `CT-REPRO-01` passes from the committed state.

## Native review

`gentle_review` inspect → start → capture on this candidate (documentation only, selected lens
`readability`): lineage `review-08b83c7fdf78c1d6`, risk tier `medium`, target
`sha256:95db35e037c763e9302cc2cdbe3ef6de037951f6f8adc903bbaa53142538df91`, 357 changed lines,
one reviewer run (`opencode-go/deepseek-v4.1-flash`, 83.8 s), outcome **approved**; authority
acknowledged and burned. One advisory (non-blocking) finding `R2-001` (`readability`, WARNING):
the `[G5]` row listed `IT-RCP-07` as a representative test id while the same README declares it
an unresolved gap. The claim is quoted in `odd/tasks/phase5.md` L4; the row is corrected in the
follow-up commit.

## Remaining, outside this slice

- Repository visibility on GitHub is an owner action: the remote is
  `https://github.com/IkerGLopez/agent-sovereignty.git`; making it public is a GitHub setting.
- T-050 deploy, live-origin probes and `SUB-QUOTA-01` remain blocked on Cloudflare credentials
  in the session environment; the README's deployment section is updated by that work.

## Public repository (closed 2026-12-21)

- The owner made the repository public and asked for merge and push with `git.exe`:
  `git.exe switch main` + `git.exe merge --ff-only feat/phase5-deployment-delivery`
  fast-forwarded `main` from `697cba5` to `4246a70`; `git.exe push origin main`
  (`697cba5..4246a70`) and `git.exe push -u origin feat/phase5-deployment-delivery` exited 0;
  `git.exe ls-remote origin` shows both refs at `4246a705433f8f9e99ed46388096cb02edca5674`.
- Anonymous verification after the push:
  `GET https://api.github.com/repos/IkerGLopez/agent-sovereignty` → 200, `private: false`,
  `default_branch: main`; raw `main` files ALL 200: `README.md`, `LICENSE`, `NOTICE`,
  `docs/submission/description.md`, `odd/tasks/phase5.md`.
- T-052 acceptance: `CT-REPRO-01` (clean clone at `2f3fd32`, 300/300) and `SEC-SECRET-01`
  (clean) recorded above; the licence register is `NOTICE` + `LICENSE` (MIT).
