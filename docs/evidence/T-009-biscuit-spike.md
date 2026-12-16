# T-009 — Biscuit delegation-token viability spike ([P6])

Date: 2026-12-16. Task: plan T-009, spec S11 of `odd/tasks/phase0.md`. Gate: `[P6]` (Biscuit for
attenuated delegation) is approved **conditional on this spike, on both sides of the boundary** —
browser bundle size, WebAssembly instantiation in a browser, and verification inside the
Cloudflare Worker/Pages Function.

**Verdict: PASS, with three integration caveats stated below.** `[P6]`'s condition on the technical
side is satisfied; whether T-013 adopts Biscuit instead of the Ed25519 statement chain is the
owner's confirmation under S-x (`[P6]`), recorded as pending at the end of this file.

## Licence and `[D5]` authorisation record

| Item | Recorded value |
| --- | --- |
| Package | `@biscuit-auth/biscuit-wasm` |
| Version installed | **0.6.0** (the version named in `[P6]`; npm `latest` is 0.7.0, not used) |
| Licence | **Apache-2.0** (`license` field of the package, `LICENSE` file present, "Copyright 2021 Geoffroy Couprie") |
| Source | npm registry, repository `https://github.com/eclipse-biscuit/biscuit-wasm` |
| Unpacked size | 2,485,308 bytes |
| Authorisation | `[D5]` / `[CONST §3]` / `[P6]` as recorded in plan.md rev 5 and risk R22: the owner authorised this dependency and deferred its installation to this task. The owner confirmed proceeding with T-009 in this session ("Dale", 2026-12-16), which is the recorded go-ahead for the install below. |
| Install command | `pnpm add @biscuit-auth/biscuit-wasm@0.6.0` (pnpm 12.21.0) |
| Files added to the repository | `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` |

`pnpm-workspace.yaml` carries `nodeLinker: hoisted`. Reason: with pnpm's default symlinked layout
(on this Windows drive a junction under `node_modules/@biscuit-auth/`) wrangler's esbuild cannot
read the package directory ("El sistema no tiene acceso al archivo", deployment failed); hoisted
node_modules puts the real directory there. No other dependency was installed: the spike does not
add a bundler, a test runner or a browser driver.

## Browser side

Runner: `scripts/biscuit-probe.mjs`, page: `tests/browser/biscuit-probe.html` (the same harness
shape as the T-003 probe). The page loads the installed package served on a loopback origin.
`@biscuit-auth/biscuit-wasm` 0.6.0 is published for bundlers — its entry does
`import * as wasm from "./biscuit_bg.wasm"` — so the runner serves a generated loader that fetches
the same `.wasm` bytes, instantiates them with the package's own glue module as the import object
and calls `__wbindgen_start`, which is what bundler glue does. No bundler was installed to measure
this; the package is measured as published.

### Bundle size (observed, `packageSizes` of the probe report)

| File | Raw bytes | gzip -9 bytes |
| --- | ---: | ---: |
| `module/biscuit_bg.wasm` | 2,353,828 | 859,221 |
| `module/biscuit_bg.js` | 96,113 | 9,647 |
| `module/biscuit.js` | 7,351 | 1,711 |
| **Runtime payload (the three above)** | **2,457,292** | **870,579** |
| `module/biscuit.d.ts` (types, not shipped) | 13,533 | 2,671 |

The browser cost is the 2.3 MB wasm: ~859 KB gzipped, ~850 KB as part of a page bundle.

### Instantiation and full delegation cycle, in a real browser

Chrome 159.0.0.0 headless (`--browser "<Chrome>/chrome.exe"`): **8/8 checks pass, exit 0**.
Fetch 186.8 ms over loopback, `WebAssembly.instantiate` 9.5 ms for the 2,353,828 bytes.

Firefox 162.0 headless: **8/8 checks pass, exit 0**. Fetch 92 ms, instantiate 28 ms.

Checks, on both browsers:

| Check | Observed |
| --- | --- |
| `wasm-instantiated` | 2,353,828 bytes instantiated, 9.5 ms (Chrome) / 28 ms (Firefox) |
| `mint-token-with-root-key` | Ed25519 `KeyPair`, token from `BiscuitBuilder` with `right("resource","read")`: 1 block, base64 length 216 |
| `attenuate-token-offline` | `appendBlock` with `check if operation("read")`: 2 blocks |
| `authorize-allow-on-read` | `authorize()` returned 0 for ambient `operation("read")` |
| `authorize-deny-on-write` | refused, `FailedLogic` / `Unauthorized` |
| `authorize-deny-without-policy` | refused, `FailedLogic` / `NoMatchingPolicy` |
| `reject-token-from-another-root` | `Biscuit.fromBase64` with another root key refused |
| `accept-token-with-root-public-key` | token parsed with the right root key, 2 blocks |

## Function side

Endpoint: `functions/api/biscuit-verify.js`, `POST /api/biscuit-verify` on
https://agent-sovereignty-t009-spike.pages.dev (Pages project `agent-sovereignty-t009-spike`,
account `bbc9d0d0fbc1247fd3e3f4aa27c60834`, free plan, deployed with `npx wrangler pages deploy
scenario/origin-a --project-name agent-sovereignty-t009-spike --branch main`; the Function is
bundled by wrangler from `functions/` at the repository root). A throwaway project was used so the
origin proven in T-007 stays untouched. The endpoint verifies a token supplied in the request body
against a root public key supplied in the request body; it is a spike endpoint and not the `[P7]`
MCP backend.

Probe: `node scripts/biscuit-function-probe.mjs --origin https://agent-sovereignty-t009-spike.pages.dev`
— mints a fresh fixture with `scripts/biscuit-token.mjs` and posts it. **6/6 checks pass, exit 0**:

| Check | Observed |
| --- | --- |
| `endpoint-answers` | `GET /api/biscuit-verify` → 200 |
| `authorize-read-allowed` | `{"allowed":true,"kind":"Allow","blocks":2}` for `operation:"read"` |
| `authorize-write-denied` | `{"allowed":false,"kind":"Unauthorized","blocks":2}` for `operation:"write"` |
| `wrong-root-rejected` | `{"allowed":false,"kind":"InvalidToken"}` — "signature error: Verification equation was not satisfied" |
| `malformed-token-rejected` | `{"allowed":false,"kind":"InvalidToken"}` — Base64 error |
| `unknown-operation-rejected` | 400 for `operation:"delete-everything"` |

### CPU cost on the Free plan (10 ms CPU per invocation, `[O11]`)

`performance.now()` does not advance during synchronous execution inside a Worker (every reading,
one verification or 200, came back as 0 ms), so the endpoint takes a bounded `repeat` and verifies
the same token that many times in one invocation:

| `repeat` | Response | Client wall time |
| ---: | --- | ---: |
| 1 | 200, allowed | 47–110 ms (network round trip included) |
| 10 | 200, allowed | — |
| 50 | 200, allowed | — |
| 100 | 200, allowed | 517 ms |
| 200 | 200, allowed | 293 ms |

200 signature verifications plus 200 Datalog authorizations fit inside one invocation on the Free
plan without hitting the 10 ms CPU limit: **well under 0.05 ms of CPU per verification**. The
per-isolate wasm instantiation is paid once, not per request. This supports `[H8]`: a Function on
the Free plan can afford "verify one signature". It does not measure the D1 counter, the provider
call or the 50-subrequest budget, which are `SUB-QUOTA-01` (T-050).

## Caveats — what a real integration has to absorb

1. **The published package entry does not load inside a Pages Function.** `module/biscuit.js`
   imports the `.wasm` as if bundler glue had already instantiated it and calls
   `wasm.__wbindgen_start()` at module scope. Under wrangler's bundler a `.wasm` import is a
   `WebAssembly.Module`, not instance exports, so the deploy failed with
   `Uncaught TypeError: wasm2.__wbindgen_start is not a function`. The spike instantiates the same
   published `.wasm` with the same published glue module by hand (`functions/api/biscuit-verify.js`),
   and handles `WebAssembly.instantiate(Module, imports)` resolving to the `Instance` itself in
   Workers instead of `{ module, instance }`. Any production use needs that loader (about 10 lines,
   already written here) or an upstream fix; the package subpath imports are also blocked by its
   `exports` map, so the loader reaches into `node_modules/.../module/` by relative path.
2. **The browser cannot use the entry without a bundler either.** Webpack with
   `experiments.asyncWebAssembly` is what the package documents; the spike verified the same
   hand-written loader in Chrome and Firefox instead of installing a bundler. A production page
   will need either a bundler (a new dependency, `[D5]`) or that loader.
3. **`PublicKey.fromString` takes the bare 64-character hex**, not the `ed25519/<hex>` string
   `PublicKey.toString()` prints; passing the printed form threw "Invalid character '/' at
   position 7" until the prefix was stripped. The root public key is supplied by the caller in this
   spike; the `[P7]` backend pins it.

## Owner decision (resolved)

`[P6]` and S-x: if the spike passes, Biscuit is adopted as `[P6]` proposes, and T-013 keeps the
Ed25519 statement chain **unless the spike passes and the owner confirms**. The spike passed and the
owner confirmed: **T-013 adopts Biscuit** (D-T009-2 of `docs/decisions.md`, 2026-12-16), accepting
the ~859 KB gzipped browser payload and the loader above. The Ed25519 statement chain remains the
documented fallback only.

## Reproduce

```
pnpm install
node scripts/biscuit-probe.mjs --browser "<path-to-chrome-or-firefox>" --label Chrome
node --experimental-wasm-modules scripts/biscuit-token.mjs
node scripts/biscuit-function-probe.mjs --origin https://agent-sovereignty-t009-spike.pages.dev
```

(`--experimental-wasm-modules` is Node's requirement for a package that imports its `.wasm`; the
browsers need no flag.)
