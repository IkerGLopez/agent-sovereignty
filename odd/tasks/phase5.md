# Phase 5 — Deployment and delivery

Source: plan.md:1663-1679 (T-050…T-055, 6.5 h); plan.md §6.12 submission checklist (S1–S15, plan.md:2454-2478) and §6.13 presentation; Phase 4 closed 2026-12-21 (`odd/tasks/phase4.md`, L6–L7); constitution.md v1.1 binds every slice; docs/decisions.md carries the owner deploy/token decisions.
Every artefact produced here is English; evidence is the observed run, not a claim.
Branch: `feat/phase5-deployment-delivery`.
Status: **in progress** — T-050 waits on Cloudflare credentials in the session environment; T-052 (public repository) committed (`2f3fd32`), native review approved, clean-clone `CT-REPRO-01` passes and advisory `R2-001` corrected in the follow-up commit.

## Specs

**S1 — T-050 deploy the three origins on three distinct HTTPS origins.** "Deploy the three origins on three distinct HTTPS origins (`[P1]` **approved**: three Cloudflare Pages projects, each served at `<project>.pages.dev`, so three distinct origins and no custom domain; the single MCP backend and the inference proxy are Cloudflare Pages Functions; host exercised early in T-007)" Expected result: "Public URLs for all three". Acceptance: "`CT-MAN-01`, `CT-SEC-01` probes pass on the live origins; origins distinct; `SUB-QUOTA-01` records the Function invocation and subrequest counts and the dashboard usage read". Clause plan.md:1667; §6.12 S1/S2/S14; T-007 evidence assigns replacing the localhost partner URLs in the origin manifests/links/network files with the deployed partner origins to T-050 (`docs/evidence/T-007-live-probes.md:96-99`).

**S2 — T-051 freeze artifacts and verify free public access through the judging window.** "Freeze artifacts and verify free public access through the judging window" Expected result: "Digest list recorded; reachability probe from a clean session". Acceptance: "`SUB-FREEZE-01`; no access barrier, no account, no payment". Clause plan.md:1668; §6.12 S9; test catalogue `SUB-FREEZE-01` (plan.md:1870).

**S3 — T-052 public repository.** "Public repository: LICENSE, NOTICE, README with reproducible setup, test commands, limitations and the limits `[L1]`–`[L23]` next to the claims" Expected result: "Public repo". Acceptance: "`CT-REPRO-01` from a clean clone; `SEC-SECRET-01` clean". Clause plan.md:1669; §6.12 S8/S10/S11/S15. Pre-existing evidence: `docs/threat-model.md` limits `[L1]`–`[L23]`; `docs/evidence/` 37 files; T-032 deferred the README degraded-path paragraph to T-052 (`docs/evidence/T-032-mcp-backend.md:225`).

**S4 — T-053 English project description and at least one screenshot.** "English project description and at least one screenshot" Expected result: "Submission text". Acceptance: "Description covers capabilities, behaviour and the limits; screenshot shows the real UI". Clause plan.md:1670; §6.12 S3/S5.

**S5 — T-054 demo video under two minutes.** "Demo video under two minutes, participant's own explanation, real browser execution" Expected result: "Public YouTube URL". Acceptance: "Duration < 2:00; own narration; shows a real cross-origin turn and a refused adversary attempt". Clause plan.md:1671; §6.12 S4; §6.13.1 beats (plan.md:2489-2502).

**S6 — T-055 execute the 6.12 checklist and submit on Devpost.** "Execute the 6.12 checklist and submit on Devpost" Expected result: "Submitted entry". Acceptance: "Submission confirmed before 2027-01-11 17:00 CET; all checklist items verified". Clause plan.md:1672; §6.12 S13; §6.13.

## Tasks

| ID | Task | Spec | Route | Commit |
| --- | --- | --- | --- | --- |
| T1 | plan T-050 — deploy the three origins on three distinct Cloudflare Pages origins (`.pages.dev`); live `CT-MAN-01`/`CT-SEC-01` probes on all three; replace localhost partner URLs in manifests/links/network files; record `SUB-QUOTA-01` counts | S1 | pending — blocked on Cloudflare credentials | — |
| T2 | plan T-051 — freeze artifacts and verify free public access through the judging window; record `SUB-FREEZE-01` digest list and clean-session reachability probe | S2 | pending (depends on T1) | — |
| T3 | plan T-052 — public repository: LICENSE, NOTICE, README (English; reproducible setup, test commands, limitations, limits `[L1]`–`[L23]` next to the claims); `CT-REPRO-01` clean-clone run; `SEC-SECRET-01` clean | S3 | inline | commit: 2f3fd32 (+ follow-up docs commit) |
| T4 | plan T-053 — English project description (capabilities, behaviour, limits) and at least one real-UI screenshot | S4 | pending | — |
| T5 | plan T-054 — demo video under two minutes, owner's own narration, real browser execution (cross-origin turn + refused adversary attempt) | S5 | pending — owner-recorded | — |
| T6 | plan T-055 — execute the 6.12 checklist and submit on Devpost before 2027-01-11 17:00 CET | S6 | pending | — |

## Log

L1 (user, 2026-12-21): Vamos con la Fase 5.
L2 (setup, 2026-12-21): Phase 5 opened on branch `feat/phase5-deployment-delivery` from `main` `697cba5` (clean tree). Explorer map: origin-a and origin-b already deployed by T-007/T-035/T-036; origin-c not shown deployed; `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are unset in the session environment, so T-050 is blocked on owner-supplied Cloudflare credentials; root README/LICENSE/NOTICE and screenshot/demo assets are absent; T-052 is independent of T-050 and started inline.
L3 (slice, 2026-12-21): T3 written inline: `LICENSE` (MIT — owner chose MIT in this session after being asked), `NOTICE` (vendored Agentic Web runtime/scripts/bridge template Apache-2.0 at `5aa9057d…`, adapted `site.js`, `@biscuit-auth/biscuit-wasm` 0.6.0, embedded bundle notices), `README.md` (English; architecture, `[G1]`–`[G9]` with test ids, degraded-path paragraph deferred by T-032, provider-retention statement deferred by T-025, verbatim `[L1]`–`[L23]`, setup/tests/local run/deployment/security/evidence). Observed after the writes: `pnpm test` 300/300 exit 0 (36.65 s), conformance 42/42 exit 0, live-probes self-test 4/4 exit 0, guarantee matrix exit 0 (2 unresolved test ids, 3 documented gaps, 0 polarity discrepancies), benchmark exit 0 `no-results-yet`. Evidence `docs/evidence/T-052-public-repository.md`.
L4 (slice/review/close, 2026-12-21): T3 committed `2f3fd32` (5 files, 357 lines, docs only). Native review `review-08b83c7fdf78c1d6` (medium, lens readability, 357 lines, one reviewer run opencode-go/deepseek-v4.1-flash 83.8 s) **approved**; authority acknowledged and burned. Advisory (non-blocking) `R2-001` readability WARNING: "The G5 guarantee row lists IT-RCP-07 as a representative test id even though README.md:57 declares it an unresolved gap, so the table overstates receipt-test coverage and hides that this negative test is not implemented." — corrected in the follow-up commit (IT-RCP-07 removed from the G5 row; the unresolved-gap sentence says those ids are not listed above). `CT-REPRO-01` clean clone at `2f3fd32` in `/tmp/tmp.vQYtry6Ks4/repo` (Node v22.23.1): `pnpm install --frozen-lockfile` exit 0 (2.8 s), `pnpm test` 300/300 exit 0 (14.40 s), conformance 42/42 exit 0, live-probes self-test 4/4 exit 0; temp clone removed. `SEC-SECRET-01` part of `pnpm test`: clean. Remaining for T-052: repository visibility on GitHub is the owner's action (remote `https://github.com/IkerGLopez/agent-sovereignty.git`).
