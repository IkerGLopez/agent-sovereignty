# T-007 — early public deployment proof (live `CT-MAN-01` / `CT-SEC-01`)

Date: 2026-12-16. Task: plan T-007, spec S9 of `odd/tasks/phase0.md`. Gate: `[P1]` host choice
exercised with the owner, one origin publicly reachable over HTTPS with CORS headers, before any
core work.

## What was deployed

| Item | Observed value |
| --- | --- |
| Host | Cloudflare Pages, free plan (`[P1]`), no custom domain |
| Account id | `bbc9d0d0fbc1247fd3e3f4aa27c60834` |
| Pages project | `agent-sovereignty-origin-a` (production branch `main`) |
| Source directory | `scenario/origin-a` (49 files uploaded) |
| Production origin | https://agent-sovereignty-origin-a.pages.dev |
| Deployment URL | https://97af0478.agent-sovereignty-origin-a.pages.dev |
| Tool | `npx wrangler` 4.174.0 (authorised by D-T008-2, not a project dependency) |
| Credentials | `CLOUDFLARE_API_TOKEN` (Account · Cloudflare Pages · Edit, Account · Account Settings · Read) and `CLOUDFLARE_ACCOUNT_ID`, read from the session environment; never written to the repository |

Commands run (from the repository root, Windows PowerShell environment):

```
npx wrangler pages project create agent-sovereignty-origin-a --production-branch main --force
npx wrangler pages deploy scenario/origin-a --project-name agent-sovereignty-origin-a --branch main
```

The `--force` flag was required once, on `pages project create`: wrangler 4.174.0 delegates new
Pages projects to Cloudflare Workers and the delegated create failed with "Could not detect a
directory containing static files" (the repository root is not a static directory). wrangler
confirmed that `--force` bypasses delegation only for project creation; the deploy itself ran
without it, against Cloudflare Pages, and succeeded.

## Observed probe run

Probe: `scripts/live-probes.mjs`, the script added in T-008 for `CT-MAN-01` (manifest reachable
over HTTPS, 200, parses as JSON, carries `Access-Control-Allow-Origin`) and `CT-SEC-01` (every
public artifact over HTTPS with CORS, no mixed content).

First run against the live origin, before any probe change:

```
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev: origin scheme is https
PASS [CT-MAN-01] https://agent-sovereignty-origin-a.pages.dev/agent-manifest.json answers 200 (got 200)
PASS [CT-MAN-01] https://agent-sovereignty-origin-a.pages.dev/agent-manifest.json has Access-Control-Allow-Origin (*)
FAIL [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/agent-manifest.json has no http:// artifact URLs
PASS [CT-MAN-01] https://agent-sovereignty-origin-a.pages.dev/agent-manifest.json parses as JSON
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/links.json answers 200 with CORS (status 200, CORS *)
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/runtime/index.js answers 200 with CORS (status 200, CORS *)
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/sovereign_wallet.network.json answers 200 with CORS (status 200, CORS *)
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/sovereign_wallet.network.json validateNetwork() errors=0
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/links.json version === 1
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/ answers 200
FAILED: 10/11 live checks passed   (exit 1)
```

Cause: the probe scanned every `http(s)://` string in the manifest text, so the two declared
development peers in `allowed_peers` (`http://localhost:8082`, `http://localhost:8083`) counted as
mixed content. Those are not public artifacts of this origin: the page never loads them as
subresources, and a loopback peer cannot be a mixed-content violation on a public page. The
manifest values themselves were left unchanged — inventing public partner URLs before T-050 would
point at origins that do not exist.

Fix applied to `scripts/live-probes.mjs` (only the classifier; every check id and the pass/fail
rule are unchanged): the manifest is parsed first, the URL-valued strings are collected from the
parsed JSON, loopback hosts (`localhost`, `127.0.0.1`, `::1`, `0.0.0.0`) are reported on an `INFO`
line instead of failing the mixed-content check, and any other `http://` URL still fails it. The
classifier is pinned by `node scripts/live-probes.mjs --self-test`: 4/4 cases pass, exit 0.

Second run, same origin, after the classifier change:

```
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev: origin scheme is https
PASS [CT-MAN-01] https://agent-sovereignty-origin-a.pages.dev/agent-manifest.json answers 200 (got 200)
PASS [CT-MAN-01] https://agent-sovereignty-origin-a.pages.dev/agent-manifest.json has Access-Control-Allow-Origin (*)
PASS [CT-MAN-01] https://agent-sovereignty-origin-a.pages.dev/agent-manifest.json parses as JSON
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/agent-manifest.json has no http:// artifact URLs
INFO  [CT-SEC-01] 2 loopback URL(s) in the manifest ignored as non-public peers (http://localhost:8082, http://localhost:8083)
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/links.json answers 200 with CORS (status 200, CORS *)
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/runtime/index.js answers 200 with CORS (status 200, CORS *)
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/sovereign_wallet.network.json answers 200 with CORS (status 200, CORS *)
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/sovereign_wallet.network.json validateNetwork() errors=0
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/links.json version === 1
PASS [CT-SEC-01] https://agent-sovereignty-origin-a.pages.dev/ answers 200
OK: 11/11 live checks passed   (exit 0)
```

## What this proves, and what it does not

Proven live: `CT-MAN-01` and `CT-SEC-01` on one public origin (`origin-a`), over HTTPS, with
`Access-Control-Allow-Origin: *` supplied by Cloudflare Pages for every static artifact — no custom
`_headers` file was needed. `[P1]` host choice exercised end to end: a Pages project at
`<project>.pages.dev` is a distinct origin with no custom domain, the deploy fits the free plan,
and the uploaded tree validates in the runtime's own `validateNetwork()`.

Not proven here, by design: the other two origins (`origin-b`, `origin-c`) and their distinctness
belong to T-050. `scenario/origin-a/agent-manifest.json` `allowed_peers` and
`scenario/origin-a/links.json` still name the localhost development peers; T-050 replaces them
with the deployed partner origins. The probe was run from this machine, not from a clean browser
profile; the reachability probe over the judging window is `SUB-FREEZE-01` (T-050/T-056).
