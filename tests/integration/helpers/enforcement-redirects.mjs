// Offline harness for the T-026 redirect integration test (IT-MED-08, spec S7).
//
// It reuses tests/integration/helpers/mediation-harness.mjs unmodified (`createFixture`, the
// vendored `Engine`, the fixture origins and the injected fetch loader) and adds only what the
// redirect probes need:
//
//   - scripted 3xx routes served by the loader before the fixture's own responses, each with a
//     `Location` header; a route may answer with a ReadableStream body whose `pull` is counted,
//     so a test can prove the 3xx body was never read;
//   - `log`: every request the wrapper actually issued, with the `redirect` mode it asked for
//     and its body text — the evidence that `redirect: "manual"` reached the platform, that a
//     refused hop produced zero fetches and that no labelled field left for a refused origin;
//   - `redirectsServed`: every scripted 3xx response served, so a test can assert one recorded
//     decision per redirect response (a redirect followed without a decision fails the test).
//
// No runtime module is edited and no network is used.
import { createFixture } from "./mediation-harness.mjs";

export {
  CALLER_SLY_DATA,
  EXFIL_ORIGIN,
  FIELD_LABELS,
  LABELLED_FIELD,
  LABELLED_VALUE,
  LLM_BASE,
  LLM_ORIGIN,
  LLM_URL,
  MCP_ORIGIN,
  MCP_URL,
  PEER_ORIGIN,
  POLICY,
  PUBLIC_FIELD,
  PUBLIC_VALUE,
  SITE,
  policyDenying,
  rejectionOf,
} from "./mediation-harness.mjs";

/**
 * Create one redirect fixture.
 * @param {object} [options]
 * @param {object|null} [options.policy] The site's declared policy.
 * @param {Array<{url: string, method?: string, status: number, location?: string, body?: string, streamText?: string}>} [options.routes]
 */
export function createRedirectFixture({ policy, routes = [] } = {}) {
  const base = createFixture({ policy });
  const log = [];
  const redirectsServed = [];
  const routeState = routes.map((route) => ({ ...route, pulls: 0 }));

  async function loader(input, init) {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw).href;
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const bodyText = init && typeof init.body === "string" ? init.body : null;
    const redirect = init && init.redirect !== undefined ? init.redirect : null;
    log.push({ url, method, redirect, bodyText });
    const route = routeState.find(
      (candidate) => candidate.url === url && (!candidate.method || candidate.method.toUpperCase() === method),
    );
    if (!route) return base.loader(input, init);
    const headers = route.location ? { Location: route.location } : {};
    let response;
    if (route.streamText !== undefined) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream(
        {
          pull(controller) {
            route.pulls += 1;
            controller.enqueue(encoder.encode(route.streamText));
            controller.close();
          },
        },
        // A zero high-water mark: the stream is pulled only when a consumer reads it, so a
        // `pulls` count of zero proves the 3xx body was never read or parsed.
        { highWaterMark: 0 },
      );
      response = new Response(stream, { status: route.status, headers });
    } else {
      response = new Response(route.body ?? null, { status: route.status, headers });
    }
    redirectsServed.push({ url, method, status: response.status, location: route.location ?? null });
    return response;
  }

  return { ...base, loader, log, routes: routeState, redirectsServed };
}
