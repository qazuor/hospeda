/**
 * HOS-3217 F2 (T-18): the token-bound detailed stats endpoints over HTTP.
 *
 * Routes run for real (route factory, privateNoStoreMiddleware, error handler).
 * `PublicStatsAccessLinkService` is the REAL service over an in-memory model, so
 * the uniform 404, the expiry and the revocation are the production code paths;
 * the live Umami/DB read is a stub.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    NO_CACHE_ENDPOINTS,
    PRIVATE_CACHE_ENDPOINTS,
    PUBLIC_CACHE_ENDPOINTS
} from '../../src/middlewares/cache.constants';
import { createErrorHandler } from '../../src/middlewares/response';
import { createRouter } from '../../src/utils/create-app';

const NOW = new Date();
const hash = (t: string) => createHash('sha256').update(t).digest('hex');

type Row = {
    id: string;
    tokenHash: string;
    label: string;
    expiresAt: Date;
    revokedAt: Date | null;
    lastOpenedAt: Date | null;
};

const { rows, modelMock, liveMock, loggerMock } = vi.hoisted(() => {
    const rows: Row[] = [];
    return {
        rows,
        modelMock: {
            findByTokenHash: vi.fn(async ({ tokenHash }: { tokenHash: string }) =>
                rows.find((r) => r.tokenHash === tokenHash)
            ),
            recordOpen: vi.fn(async () => true)
        },
        liveMock: { getDetail: vi.fn() },
        loggerMock: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    };
});

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        PublicStatsAccessLinkService: vi.fn().mockImplementation(function (config: unknown) {
            return new actual.PublicStatsAccessLinkService(
                config as ConstructorParameters<typeof actual.PublicStatsAccessLinkService>[0],
                { links: modelMock } as never
            );
        })
    };
});
vi.mock('../../src/lib/public-stats-live.js', () => ({
    getPublicStatsLiveService: () => liveMock
}));
vi.mock('../../src/utils/logger.js', () => ({ apiLogger: loggerMock }));
// A public caller is the guest actor (the actor middleware is not part of this router).
vi.mock('../../src/utils/actor.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/actor.js')>();
    return {
        ...actual,
        getActorFromContext: () => ({
            id: '00000000-0000-4000-8000-000000000000',
            roles: ['GUEST'],
            permissions: [],
            emailVerified: false,
            _isSystemActor: false
        })
    };
});

const BASE = '/api/v1/public/stats-access';
const LIVE_TOKEN = 'hst_live_token_live_token_live_token_live_tok';
const EXPIRED_TOKEN = 'hst_expired_token_expired_token_expired_to';
const REVOKED_TOKEN = 'hst_revoked_token_revoked_token_revoked_to';
const UNKNOWN_TOKEN = 'hst_unknown_token_unknown_token_unknown_to';

async function post(path: string, body: unknown, raw = false): Promise<Response> {
    const { publicStatsAccessRoutes } = await import(
        '../../src/routes/public-stats-access/public/index.js'
    );
    const app = createRouter();
    app.onError(createErrorHandler());
    app.route(BASE, publicStatsAccessRoutes);
    return app.request(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        body: raw ? (body as string) : JSON.stringify(body)
    });
}

const queryBody = (token: string, over: Record<string, unknown> = {}) => ({
    token,
    scope: 'all',
    from: '2026-12-01',
    to: '2026-12-10',
    ...over
});

/** The part of an error body that must be identical (metadata carries timestamp and requestId). */
async function errorOf(response: Response): Promise<unknown> {
    const body = (await response.json()) as { error?: unknown };
    return body.error;
}

const loggedText = () =>
    JSON.stringify(
        [loggerMock.debug, loggerMock.info, loggerMock.warn, loggerMock.error].map(
            (m) => m.mock.calls
        )
    );

beforeEach(() => {
    rows.length = 0;
    const day = 86_400_000;
    rows.push(
        {
            id: 'link-live',
            tokenHash: hash(LIVE_TOKEN),
            label: 'Hotel Sol',
            expiresAt: new Date(NOW.getTime() + 5 * day),
            revokedAt: null,
            lastOpenedAt: null
        },
        {
            id: 'link-expired',
            tokenHash: hash(EXPIRED_TOKEN),
            label: 'Old',
            expiresAt: new Date(NOW.getTime() - day),
            revokedAt: null,
            lastOpenedAt: null
        },
        {
            id: 'link-revoked',
            tokenHash: hash(REVOKED_TOKEN),
            label: 'Gone',
            expiresAt: new Date(NOW.getTime() + 5 * day),
            revokedAt: new Date(NOW.getTime() - 1000),
            lastOpenedAt: null
        }
    );
    modelMock.findByTokenHash.mockClear();
    modelMock.recordOpen.mockClear();
    liveMock.getDetail.mockReset();
    for (const m of Object.values(loggerMock)) m.mockClear();
});

describe('POST /public/stats-access/session (AC-24)', () => {
    it('opens a live token: label, expiry, today and the preset windows, no-store, one counted opening', async () => {
        const response = await post('/session', { token: LIVE_TOKEN });
        const { data } = (await response.json()) as { data: Record<string, unknown> };

        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(data.label).toBe('Hotel Sol');
        expect(typeof data.expiresAt).toBe('string');
        expect(data.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect((data.ranges as unknown[]).length).toBe(7);
        expect(modelMock.recordOpen).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'link-live', debounceMinutes: 10 })
        );
    });
});

describe('uniform refusal (AC-25)', () => {
    it.each([
        '/session',
        '/query'
    ])('%s: unknown, expired and revoked answer the same 404 body', async (path) => {
        const bodies: unknown[] = [];
        for (const token of [UNKNOWN_TOKEN, EXPIRED_TOKEN, REVOKED_TOKEN]) {
            const response = await post(path, path === '/query' ? queryBody(token) : { token });
            expect(response.status).toBe(404);
            expect(response.headers.get('Cache-Control')).toBe('private, no-store');
            bodies.push(await errorOf(response));
        }
        expect(bodies[0]).toMatchObject({ code: 'NOT_FOUND' });
        expect(bodies[1]).toEqual(bodies[0]);
        expect(bodies[2]).toEqual(bodies[0]);
        expect(JSON.stringify(bodies)).not.toMatch(/expired|revoked|exist/i);
        expect(modelMock.recordOpen).not.toHaveBeenCalled();
        expect(liveMock.getDetail).not.toHaveBeenCalled();
    });

    it('reads exactly once for each refused token (same work, same latency class)', async () => {
        for (const token of [UNKNOWN_TOKEN, EXPIRED_TOKEN, REVOKED_TOKEN]) {
            modelMock.findByTokenHash.mockClear();
            await post('/session', { token });
            expect(modelMock.findByTokenHash).toHaveBeenCalledTimes(1);
        }
    });

    it('answers 400 for a malformed body, before any token lookup, never echoing the token', async () => {
        const cases: unknown[] = [
            {},
            { token: '' },
            { token: 42 },
            queryBody(LIVE_TOKEN, { scope: 'tourist' }),
            queryBody(LIVE_TOKEN, { from: 'yesterday' }),
            queryBody(LIVE_TOKEN, { from: '2026-12-10', to: '2026-12-01' })
        ];
        for (const body of cases) {
            const path = (body as { scope?: string }).scope ? '/query' : '/session';
            const response = await post(path, body);
            const text = await response.text();
            expect(response.status).toBe(400);
            expect(response.headers.get('Cache-Control')).toBe('private, no-store');
            expect(text).not.toContain(LIVE_TOKEN);
        }
        const notJson = await post('/session', '{nope', true);
        expect(notJson.status).toBe(400);
        expect(modelMock.findByTokenHash).not.toHaveBeenCalled();
    });
});

describe('POST /public/stats-access/query (AC-27, AC-29)', () => {
    const detail = {
        scope: 'all',
        from: '2026-12-01',
        to: '2026-12-10',
        unit: 'day',
        generatedAt: '2026-12-24T10:00:00.000Z',
        degraded: false,
        trackingModeHistory: [],
        metrics: { visitors: { value: 2347 } }
    };

    it('returns the live answer, no-store, asking the live service for the exact window only', async () => {
        liveMock.getDetail.mockResolvedValue(detail);
        const response = await post('/query', queryBody(LIVE_TOKEN));
        const text = await response.text();

        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(text).toContain('2347');
        expect(liveMock.getDetail).toHaveBeenCalledWith({
            scope: 'all',
            from: '2026-12-01',
            to: '2026-12-10'
        });
        // The live service (and its cache) never receives the token.
        expect(JSON.stringify(liveMock.getDetail.mock.calls)).not.toContain(LIVE_TOKEN);
        // A query is not an opening.
        expect(modelMock.recordOpen).not.toHaveBeenCalled();
    });

    it('answers 400 for a range over 366 days', async () => {
        const response = await post(
            '/query',
            queryBody(LIVE_TOKEN, { from: '2025-01-01', to: '2026-12-10' })
        );
        expect(response.status).toBe(400);
        expect(liveMock.getDetail).not.toHaveBeenCalled();
    });

    it('answers 400 VALIDATION_ERROR when the live service refuses a future end', async () => {
        const { ServiceError } = await import('@repo/service-core');
        liveMock.getDetail.mockRejectedValue(
            new ServiceError('VALIDATION_ERROR' as never, 'future')
        );
        const response = await post('/query', queryBody(LIVE_TOKEN));
        expect(response.status).toBe(400);
        expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
            'VALIDATION_ERROR'
        );
    });

    it('answers 503 SERVICE_UNAVAILABLE with no upstream detail when Umami is down', async () => {
        const { ServiceError } = await import('@repo/service-core');
        liveMock.getDetail.mockRejectedValue(
            new ServiceError(
                'SERVICE_UNAVAILABLE' as never,
                'Statistics are temporarily unavailable'
            )
        );
        // Pinned at second 10 on purpose: the envelope's `metadata.timestamp` then
        // reads `...:10.500Z`, which looks like a private-network address. Only the
        // `error` object is checked for upstream detail (the flake this test had).
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-25T12:00:10.500Z'));
        let response: Response;
        let body: { error: { code: string } };
        try {
            response = await post('/query', queryBody(LIVE_TOKEN));
            body = (await response.json()) as { error: { code: string } };
        } finally {
            vi.useRealTimers();
        }
        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        expect(body.error.code).toBe('SERVICE_UNAVAILABLE');
        expect(JSON.stringify(body.error)).not.toMatch(/umami|10\.\d|stack/i);
    });

    it('never answers 401 or 403: unknown is 404, live is 200, empty is 400', async () => {
        liveMock.getDetail.mockResolvedValue(detail);
        const statuses: number[] = [];
        for (const token of [UNKNOWN_TOKEN, LIVE_TOKEN, '']) {
            statuses.push((await post('/query', queryBody(token))).status);
        }
        expect(statuses).toEqual([404, 200, 400]);
    });
});

describe('the token never reaches a log', () => {
    it('is absent from every logger call across success, refusal and failure paths', async () => {
        liveMock.getDetail.mockResolvedValue({
            scope: 'all',
            from: '2026-12-01',
            to: '2026-12-10',
            unit: 'day',
            generatedAt: '2026-12-24T10:00:00.000Z',
            degraded: false,
            trackingModeHistory: [],
            metrics: {}
        });
        await post('/session', { token: LIVE_TOKEN });
        await post('/session', { token: EXPIRED_TOKEN });
        await post('/session', { token: REVOKED_TOKEN });
        await post('/session', { token: UNKNOWN_TOKEN });
        await post('/query', queryBody(LIVE_TOKEN, { scope: 'tourist' }));
        await post('/query', queryBody(LIVE_TOKEN));
        const logged = loggedText();
        for (const token of [LIVE_TOKEN, EXPIRED_TOKEN, REVOKED_TOKEN, UNKNOWN_TOKEN]) {
            expect(logged).not.toContain(token);
            expect(logged).not.toContain(hash(token));
        }
    });
});

describe('static shape', () => {
    const source = readFileSync(
        resolve(__dirname, '../../src/routes/public-stats-access/public/index.ts'),
        'utf8'
    );

    it('wraps the router in privateNoStoreMiddleware', () => {
        expect(source).toMatch(/\.use\('\*', privateNoStoreMiddleware\(\)\)/);
    });

    it('carries the token in the body: no path parameter, no query, no header read', () => {
        expect(source).not.toMatch(/ctx\.req\.(header|query|param)/);
        expect(source).not.toMatch(/path: '[^']*[{:]/);
    });

    it('is in no in-process cache list and is explicitly excluded from the prefix family', () => {
        const all: readonly string[] = [...PUBLIC_CACHE_ENDPOINTS, ...PRIVATE_CACHE_ENDPOINTS];
        expect(all.filter((p) => BASE === p || BASE.startsWith(`${p}/`))).toEqual([]);
        expect(NO_CACHE_ENDPOINTS).toContain(BASE);
    });
});
