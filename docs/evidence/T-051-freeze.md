# T-051 — freeze deployed artifacts and verify free public access

Task: plan T-051 (S2 of `odd/tasks/phase5.md`). Date: 2026-12-21. Branch:
`feat/phase5-deployment-delivery`. Test: `SUB-FREEZE-01` (manual/probe); NFR-06; §6.12 S9.

## Frozen state

The deployed static artifacts of the three origins as deployed from clean commit `da09f88`
(the same bytes verified by the T-050 live probes; production aliases
`https://agent-sovereignty-origin-a.pages.dev`, `https://agent-sovereignty-origin-b.pages.dev`,
`https://agent-sovereignty-origin-c.pages.dev`; last deployments `fad8f0d5…`, `162b912c…`,
`74c25685…`).

`scripts/freeze-probe.mjs` was added for `SUB-FREEZE-01`: it walks the three shipped
`scenario/origin-*` directories, computes SHA-256 per file, fetches the same path from the live
`*.pages.dev` origin with an anonymous Node fetch (no cookies, no authorization header),
requires status 200 plus equal SHA-256 and byte length, checks root/manifest reachability with
no authentication challenge, and records or re-checks the digest list. `--help` documents the
three modes; `--self-test` covers the digest helpers offline; `--check` exits non-zero on any
digest change, missing artifact or lost reachability.

## Digest list

`docs/evidence/T-051-freeze-digests.json` (`schema: agent-sovereignty-freeze/v1`), recorded
`2026-12-21T19:11:00.026Z`:

| Origin | Origin URL | Files | Tree SHA-256 |
| --- | --- | ---: | --- |
| origin-a | https://agent-sovereignty-origin-a.pages.dev | 97 | `cbe3323a7e49bf1aeed3c7992778fabd01d81b9cc27ee2d0f021e886f4cede49` |
| origin-b | https://agent-sovereignty-origin-b.pages.dev | 52 | `cf6e875c79f317845d0a9ab85a0afcb63ee1d668429575330d8d02155e3009c2` |
| origin-c | https://agent-sovereignty-origin-c.pages.dev | 89 | `5179fb8249482d43de1dc59b601d2f4547cd6d365d5783922fb5f9f5b79033f0` |

Total: **238 artifacts**; every live byte matched the shipped scenario bytes at record time.

## Observed commands

```
$ node scripts/freeze-probe.mjs --self-test
OK: self-test 4/4 cases passed                                   exit 0

$ node scripts/freeze-probe.mjs --record
PASS [SUB-FREEZE-01] origin-a: 97/97 live artifacts match shipped bytes (tree sha256:cbe3323a…)
PASS [SUB-FREEZE-01] origin-a reachability: root-answers-200=ok, no-authentication-challenge=ok, html-document=ok, same-origin-no-login-redirect=ok, manifest-answers-200=ok, manifest-parses-json=ok, manifest-cors-wildcard=ok
PASS [SUB-FREEZE-01] origin-b: 52/52 live artifacts match shipped bytes (tree sha256:cf6e875c…)
PASS [SUB-FREEZE-01] origin-b reachability: …
PASS [SUB-FREEZE-01] origin-c: 89/89 live artifacts match shipped bytes (tree sha256:5179fb82…)
PASS [SUB-FREEZE-01] origin-c reachability: …
RECORDED docs/evidence/T-051-freeze-digests.json (238 artifacts)
OK: SUB-FREEZE-01 digest list recorded                          exit 0

$ node scripts/freeze-probe.mjs --check
PASS [SUB-FREEZE-01] origin-a: 97/97 live artifacts match the recorded digests (tree sha256:cbe3323a…); reachable=true
PASS [SUB-FREEZE-01] origin-b: 52/52 live artifacts match the recorded digests (tree sha256:cf6e875c…); reachable=true
PASS [SUB-FREEZE-01] origin-c: 89/89 live artifacts match the recorded digests (tree sha256:5179fb82…); reachable=true
OK: SUB-FREEZE-01 check passed (238 artifacts match the digest list, 3/3 origins reachable; recorded 2026-12-21T19:11:00.026Z)   exit 0

$ pnpm test
# tests 300 / # pass 300 / # fail 0                             exit 0 (29.59 s)
```

`pnpm test` includes `SEC-SECRET-01` over the new files (script, README edit, digest JSON):
clean.

## Clean-session reachability (no account, no payment, no cookie)

Anonymous Node `fetch` with no cookies and no `Authorization` header:
- each origin `/` answers **200** HTML at the same origin (no redirect to a login) with no
  `WWW-Authenticate` header;
- each `/agent-manifest.json` answers **200**, parses as JSON with `networks`, and carries
  `Access-Control-Allow-Origin: *`.

Observed **3/3 origins**. The full artifact set (manifest, links, network, runtime, page) was
also probed anonymously in T-050: 33/33 live checks passed.

## Freeze rule and judging-window re-check

NFR-06 / S9: no substantive change to the deployed artifacts or the repository after the
submission deadline; only narrowly authorised corrections.

- Submission deadline: **2027-01-11 17:00 CET**.
- Judging window: **2027-01-11 10:00 PST → 2027-01-18 17:00 PST** (2027-01-11 19:00 CET →
  2027-01-19 02:00 CET).
- On the submission day and during the judging window, re-run
  `node scripts/freeze-probe.mjs --check`: it exits 0 only if all 238 recorded artifacts still
  match their digests and the three origins stay reachable with no barrier. Any authorised
  correction must be recorded with its reason in the task log and the digest list re-recorded.

## Limits of this probe

- Reachability was measured from one network vantage point (the session network in ES);
  geo-blocking from other regions is not measured here — repeat `--check` during the window.
- The probe fetches served static artifacts only; the Functions endpoints are covered by the
  live Function probes recorded in `docs/evidence/T-050-live-deployment.md`.
- The judging-window re-check is a scheduled manual command, not a continuous monitor.
