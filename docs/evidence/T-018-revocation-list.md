# T-018 — signed revocation list and its authenticated update (spec S9)

Task T-018 (plan.md T-018, spec S9 of `odd/tasks/phase1.md`): sign the list with the issuer key
over the RFC 8785 canonical form, publish it at
`/.well-known/agent-sovereignty-revocation.json` on the issuing origin, revalidate with
`ETag`/`If-None-Match`, honour the document's `ttl`/`next_update` before HTTP cache headers,
reject an error body as a list, reject a rollback (`serial` older) and a stale list; entries are
digests of random capability identifiers (`REV-07`, `REV-08`). Simplification S-l: one issuing
origin, one static file.

## Files

| File | What |
| --- | --- |
| `core/revocation/list.js` | `LIST_REASON_CODES`, `revocationEntryDigest`, `signRevocationList`, `verifyRevocationList`, `fetchRevocationList` |
| `core/revocation/index.js` | re-exports the list API beside `MAX_STALENESS_SECONDS` so the browser verifier and the MCP backend import one module |
| `tests/unit/revocation-list.test.mjs` | `UT-REV-07`, `UT-REV-08`, incomplete-input contract |
| `tests/integration/rev-08.test.mjs` | `IT-REV-08`, offline with a browser-shaped and a Worker-shaped injected fetch |

Platform-neutral: no `node:` import, no I/O, no implicit clock; Ed25519 and SHA-256 through
`globalThis.crypto.subtle`; the network arrives as an injected `fetchImpl` defaulting to
`globalThis.fetch`. `MAX_STALENESS_SECONDS` (3600, D-T014-1) and `canonicalize`
(`core/receipts`) are reused, not restated.

## The signed document

Frozen fields (`REVOCATION_LIST_FIELDS`): `issuer, kid, serial, issued_at, next_update, ttl,
entries, signature`. `signature` is the base64url-unpadded Ed25519 signature over the UTF-8
bytes of the RFC 8785 canonical form of the document WITHOUT `signature`. `entries` are SHA-256
digests of random capability identifiers, never a subject or postcode.

Reason codes (`LIST_REASON_CODES`, frozen, distinct): `list-rollback`, `list-stale`,
`list-ttl-missing`, `list-signature-invalid`, `list-malformed`, `list-issuer-mismatch`,
`list-unreachable`, `unknown-kid`.

## Fetcher rules

- `origin + WELL_KNOWN_REVOCATION_LIST_PATH`, sending `If-None-Match: etag` only when an `etag`
  and a cached list both exist.
- a 304 reuses the cached list and downloads nothing, yet the cached document is still verified
  (signature, issuer, freshness) at `now`: the document's `ttl`/`next_update` come before any
  HTTP cache header, and a stale cached list is refused `list-stale`.
- the response URL's origin and the document's `issuer` must both equal the expected origin
  (`list-issuer-mismatch`).
- a non-2xx status is `list-unreachable` and its body is never parsed; a non-JSON body or a JSON
  body missing the frozen fields is `list-malformed`; a network failure or timeout rejection is
  `list-unreachable`.

## Observed

| Command | Exit | Result |
| --- | --- | --- |
| `node --test tests/unit/revocation-list.test.mjs tests/integration/rev-08.test.mjs` | 0 | `# tests 4 / # pass 4 / # fail 0` |
| `node --test tests/property/*.test.mjs tests/unit/*.test.mjs tests/integration/*.test.mjs` | 0 | `# tests 60 / # pass 60 / # fail 0` |

The delegated worker wrote the module and both suites and was then cut off by a provider outage
(HTTP 503) before writing this evidence file; the parent ran the two commands above and wrote
the file from the observed results, so no RED transcript exists for T-018.

## Coverage

- `UT-REV-07` a list verifies only under the pinned issuer key resolved by `kid`; another key
  or an unpinned `kid` (`unknown-kid`) is refused; entries are digests of random capability
  identifiers and an enumeration over a subject/postcode space recovers no entry; a third-party
  origin or an error body is never accepted as a list.
- `UT-REV-08` rollback (`serial` older), past `ttl`/`next_update` beyond the declared bound,
  missing `ttl`, invalid signature and unreachable each yield a refusal with its own distinct
  reason code; a replayed older list is refused even when its signature verifies.
- `IT-REV-08` offline: a matching `ETag` re-downloads nothing (the fake fetch counts calls); an
  expired entry refetches and re-validates; a list past the document's `ttl` refetches even when
  HTTP cache headers would still consider it fresh; a browser-shaped and a Worker-shaped fetch
  reach the same decision.

## Limits

- The real browser and backend executions of `IT-REV-08` (a live `ETag` round trip from the
  page and from the Pages Function) land with T-032/T-035/T-050; here both sides are exercised
  against injected fetches over the one shared module.
- One issuing origin, one static file (S-l): no multi-origin revocation aggregation.
- A disconnected verifier cannot learn of a revocation it never sees (`[L8]`/`[L15]`).
