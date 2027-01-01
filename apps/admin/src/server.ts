import { createStartHandler, defaultStreamHandler } from '@tanstack/react-start/server';
import { createServerEntry } from '@tanstack/react-start/server-entry';
import { reportInternalBypassSelfCheck } from './lib/internal-bypass-report';
import { applySecurityHeaders } from './lib/security-headers';

/**
 * HOS-1153 startup self-check, the admin twin of the one `apps/web`'s
 * `src/middleware.ts` runs (HOS-155).
 *
 * Runs once at server-entry module load — this file is the SSR entry, so this
 * is the admin's earliest server-side hook. Deliberately at module scope and
 * not per-request: the config cannot change between requests, and an alert per
 * request would be noise.
 *
 * Reads `process.env` directly rather than the lazy `env` proxy, so the READ
 * does not depend on `validateAdminEnv()` succeeding. That is a narrower claim
 * than "the diagnostic always runs", and the difference matters: it reorders
 * nothing. If another module dereferences the proxy earlier in the bundle's
 * module graph and validation throws, the process dies before this line is
 * reached — measured with an invalid `VITE_SENTRY_ENVIRONMENT` baked into a
 * build, where the uncaught exception fires ~251 lines ahead of this check in
 * `index.mjs` and the alert never prints. That case is loud on its own (a fatal
 * boot error naming the offending var), so it is not the silent failure this
 * check exists for.
 *
 * What the direct read does buy: the check can report a config whose vars are
 * each individually VALID — both are `.optional()` — yet jointly incoherent,
 * which is exactly the shape validation cannot flag.
 *
 * Wrapped in try/catch as belt-and-suspenders: nothing here may ever prevent
 * the server from booting.
 */
try {
    reportInternalBypassSelfCheck({
        internalApiUrl: process.env.HOSPEDA_INTERNAL_API_URL,
        internalRequestSecret: process.env.HOSPEDA_INTERNAL_REQUEST_SECRET,
        isProd: process.env.NODE_ENV === 'production'
    });
} catch (error) {
    console.error('[admin] internal-bypass self-check threw at startup:', error);
}

/**
 * The container probe bypasses Start so it does not load the router or SSR
 * tree per request. It applies baseline headers itself because the request
 * middleware is not involved (SPEC-209, H-170).
 */

const HEALTHCHECK_PATH = '/healthz';

/**
 * Returns a 200 JSON `{"status":"ok"}` Response when the request targets
 * `/healthz`, or `null` for every other path so the caller can fall through
 * to the SSR handler.
 *
 * Extracted as a pure named export so unit tests can exercise the healthcheck
 * logic without spinning up the Nitro/H3 server or the TanStack router
 * (SPEC-209 T-005).
 *
 * @param request - The Web API Request to inspect.
 * @returns A Response for `/healthz` probes, or `null` otherwise.
 */
export function healthcheckResponse(request: Request): Response | null {
    const { pathname } = new URL(request.url);

    if (pathname !== HEALTHCHECK_PATH) {
        return null;
    }

    const response = new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
    });
    applySecurityHeaders({ headers: response.headers });
    return response;
}

/** Hashed build files; Nitro serves the ones that exist before this entry runs. */
const ASSETS_PREFIX = '/assets/';

/**
 * Answers a build file this container does not have, or `null` for any other path.
 *
 * During a rollout the old and the new container share the traffic, so a file
 * of the new build can be asked to the old one. Without a cache header
 * Cloudflare tells the browser to keep that 404 for four hours, and the panel
 * stays without styles or scripts until a hard reload (HOS-4536).
 *
 * @param request - The Web API Request to inspect.
 * @returns An uncacheable 404 for a missing build file, or `null` otherwise.
 */
export function missingAssetResponse(request: Request): Response | null {
    if (!new URL(request.url).pathname.startsWith(ASSETS_PREFIX)) {
        return null;
    }

    const response = new Response('Not found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }
    });
    applySecurityHeaders({ headers: response.headers });
    return response;
}

/**
 * Reuse Start's streaming handler and the router instance Start loads for
 * the request rather than creating a second router here.
 */
const startHandler = createStartHandler(defaultStreamHandler);

/**
 * Nitro dispatches through the default entry's `fetch` method, so keep the
 * entry object even though the wrapped Start handler is a function.
 */
export default createServerEntry({
    async fetch(request: Request): Promise<Response> {
        const hc = healthcheckResponse(request);
        if (hc) return hc;

        const missingAsset = missingAssetResponse(request);
        if (missingAsset) return missingAsset;

        return startHandler(request);
    }
});
