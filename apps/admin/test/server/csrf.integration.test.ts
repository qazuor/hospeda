import { afterEach, describe, expect, it, vi } from 'vitest';
import server from '../../src/server';

const { readSession } = vi.hoisted(() => ({
    readSession: vi.fn(() => Response.json({ isAuthenticated: false }))
}));

// The framework's Vite-generated dispatch entries are not available in the
// unit config. Keep the real server entry and middleware; stub the dispatch
// boundary and observe whether it ever reaches the session reader.
vi.mock('@tanstack/react-start/server', () => ({
    defaultStreamHandler: vi.fn(),
    createStartHandler: () => async (request: Request) => {
        const { startInstance } = await import('../../src/start');
        const options = await startInstance.getOptions();
        const pathname = new URL(request.url).pathname;
        const handlerType = pathname.startsWith('/_serverFn/') ? 'serverFn' : 'router';
        const chain = options.requestMiddleware ?? [];

        async function run(index: number, context: Record<string, unknown>): Promise<Response> {
            const middleware = chain[index]?.options.server;
            if (!middleware) {
                return handlerType === 'serverFn' ? readSession() : new Response('Sign in');
            }

            const dispatchContext = {
                request,
                pathname,
                handlerType,
                context,
                next: async (options?: { context?: Record<string, unknown> }) => {
                    const nextContext = { ...context, ...options?.context };
                    return { context: nextContext, response: await run(index + 1, nextContext) };
                }
            };
            // Start's erased middleware list does not retain the types of each
            // preceding context. This adapter supplies the runtime contract.
            const result = await middleware(
                dispatchContext as unknown as Parameters<typeof middleware>[0]
            );
            if (result instanceof Response) return result;
            if (result) return result.response;
            throw new Error('Expected request middleware to return a response');
        }

        return run(0, {});
    }
}));

const publicOrigin = 'https://admin.example.test';
const internalUrl = 'http://coolify-admin:8080';
const serverFn = '/_serverFn/session';
const untrustedHeaders: HeadersInit[] = [
    { origin: 'https://other.example.test' },
    { origin: internalUrl },
    { origin: 'null' },
    { origin: 'https://other.example.test', 'sec-fetch-site': 'same-origin' },
    { 'sec-fetch-site': 'cross-site' },
    {}
];
const trustedRequests: { adminUrl?: string; headers: HeadersInit }[] = [
    { adminUrl: publicOrigin, headers: { origin: publicOrigin } },
    { adminUrl: `${publicOrigin}/`, headers: { origin: publicOrigin } },
    { adminUrl: publicOrigin, headers: { referer: `${publicOrigin}/auth/signin` } },
    { adminUrl: publicOrigin, headers: { 'sec-fetch-site': 'same-origin' } },
    { headers: { 'sec-fetch-site': 'same-origin' } }
];

function expectSecurityHeaders({
    response,
    hasCsp = true
}: {
    response: Response;
    hasCsp?: boolean;
}) {
    expect(response.headers.get('strict-transport-security')).toContain('max-age=');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    if (hasCsp) {
        expect(response.headers.get('content-security-policy-report-only')).toContain("'nonce-");
    }
}

describe('admin server entry and CSRF middleware', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
        readSession.mockClear();
    });

    it.each(untrustedHeaders)('rejects untrusted server function requests: %j', async (headers) => {
        vi.stubEnv('VITE_ADMIN_URL', publicOrigin);
        const response = await server.fetch(new Request(internalUrl + serverFn, { headers }));

        expect(response.status).toBe(403);
        expect(readSession).not.toHaveBeenCalled();
        expectSecurityHeaders({ response });
    });

    it.each(trustedRequests)('serves legitimate requests through an internal host: %j', async ({
        adminUrl,
        headers
    }) => {
        vi.stubEnv('VITE_ADMIN_URL', adminUrl);
        const response = await server.fetch(new Request(internalUrl + serverFn, { headers }));

        expect(response.status).toBe(200);
        expect(readSession).toHaveBeenCalledOnce();
        expectSecurityHeaders({ response });
    });

    it('lets cross-site links navigate and keeps the health probe independent', async () => {
        const headers = { 'sec-fetch-site': 'cross-site' };
        const page = await server.fetch(new Request(`${internalUrl}/auth/signin`, { headers }));
        const health = await server.fetch(new Request(`${internalUrl}/healthz`, { headers }));

        expect(page.status).toBe(200);
        expectSecurityHeaders({ response: page });
        expect(health.status).toBe(200);
        expect(await health.json()).toEqual({ status: 'ok' });
        expectSecurityHeaders({ response: health, hasCsp: false });
        expect(readSession).not.toHaveBeenCalled();
    });
});
