import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import type { AppOpenAPI } from '../../../src/types';
import { injectClock } from '../../../src/utils/clock';

const config = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock('../../../src/utils/env', async (original) => {
    const actual = await original<typeof import('../../../src/utils/env')>();
    return {
        ...actual,
        env: new Proxy(
            {},
            {
                get(_target, key) {
                    if (key === 'HOSPEDA_SENTRY_API_TOKEN') return config.token;
                    if (key === 'HOSPEDA_SENTRY_ORG_SLUG') return 'test-org';
                    if (key === 'HOSPEDA_SENTRY_PROJECT_SLUGS') return ['api', 'web', 'admin'];
                    return Reflect.get(actual.env ?? {}, key);
                }
            }
        )
    };
});

const headers = { 'user-agent': 'vitest', accept: 'application/json' };
const operator = {
    ...headers,
    'x-mock-actor-id': '11111111-1111-4111-8111-111111111111',
    'x-mock-actor-role': 'ADMIN',
    'x-mock-actor-permissions': JSON.stringify([
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.SYSTEM_MAINTENANCE_MODE
    ])
};
const path = '/api/v1/admin/system/sentry-issues';
const fetchMock = vi.fn<typeof fetch>();
let app: AppOpenAPI;
let time = Date.parse('2026-11-01T10:00:00Z');
const clock = { now: () => new Date(time) };

beforeAll(() => {
    vi.stubGlobal('fetch', fetchMock);
    app = initApp();
    injectClock({ clock });
});
afterAll(() => vi.unstubAllGlobals());

const request = () => app.request(path, { headers: operator });

it('rejects unauthenticated and unauthorized reads before contacting Sentry', async () => {
    const guest = await app.request(path, { headers });
    const denied = await app.request(path, {
        headers: {
            ...operator,
            'x-mock-actor-permissions': JSON.stringify([PermissionEnum.ACCESS_PANEL_ADMIN])
        }
    });
    expect(guest.status).toBe(401);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(fetchMock).not.toHaveBeenCalled();
});

it('returns an unconfigured state, coalesces refreshes, and preserves the last good result on failure', async () => {
    const missing = await request();
    expect(missing.status).toBe(200);
    expect(await missing.json()).toMatchObject({
        data: { state: 'unavailable', reason: 'not_configured', lastGood: null }
    });
    expect(fetchMock).not.toHaveBeenCalled();

    config.token = `test-fixture-${crypto.randomUUID()}`;
    time += 30_000;
    const issues = Array.from({ length: 50 }, (_, index) => ({
        id: String(index),
        shortId: `ISSUE-${index}`,
        title: `Failure ${index}`,
        level: 'error',
        count: '7',
        userCount: '3',
        firstSeen: clock.now().toISOString(),
        lastSeen: new Date(time + index * 1000).toISOString(),
        permalink: `https://test-org.sentry.io/issues/${index}`,
        project: { slug: index % 2 ? 'api' : 'web' },
        rawProviderField: config.token
    }));
    let release: ((response: Response) => void) | undefined;
    const pending = new Promise<Response>((resolve) => {
        release = resolve;
    });
    fetchMock.mockReturnValueOnce(pending);
    const simultaneous = Promise.all([request(), request()]);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const goodAt = clock.now().toISOString();
    release?.(
        Response.json(issues, {
            headers: { link: '<https://test-org.sentry.io>; rel="next"; results="true"' }
        })
    );
    for (const response of await simultaneous) {
        expect(response.status).toBe(200);
        const text = await response.text();
        expect(text).not.toContain(config.token);
        const { data } = JSON.parse(text);
        expect(data).toMatchObject({
            state: 'ok',
            fetchedAt: goodAt,
            hasMore: true,
            totals: [
                { project: 'api', open: 25 },
                { project: 'web', open: 25 },
                { project: 'admin', open: 0 }
            ]
        });
        expect(data.issues[0]).toMatchObject({
            id: '49',
            title: 'Failure 49',
            count: 7,
            userCount: 3,
            project: { slug: 'api' },
            permalink: issues[49]?.permalink
        });
        expect(data.issues[49].id).toBe('0');
    }
    time += 59_999;
    expect((await request()).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    time += 1;
    for (const [providerResponse, reason] of [
        [new Response(config.token, { status: 401 }), 'unauthorized'],
        [new Response(config.token, { status: 429 }), 'rate_limited'],
        [Response.json({ surprise: true }), 'invalid_response'],
        [Response.json([{ ...issues[0], title: config.token }]), 'invalid_response']
    ] as const) {
        fetchMock.mockResolvedValueOnce(providerResponse);
        const failure = await request();
        expect(failure.status).toBe(200);
        const text = await failure.text();
        expect(text).not.toContain(config.token);
        expect(JSON.parse(text)).toMatchObject({
            data: {
                state: 'unavailable',
                reason,
                issues: [],
                lastGood: {
                    fetchedAt: goodAt,
                    issues: expect.arrayContaining([expect.objectContaining({ id: '49' })])
                }
            }
        });
        const calls = fetchMock.mock.calls.length;
        time += 29_999;
        expect((await request()).status).toBe(200);
        expect(fetchMock).toHaveBeenCalledTimes(calls);
        time += 1;
    }
    expect(fetchMock).toHaveBeenCalledTimes(5);

    fetchMock.mockResolvedValueOnce(
        Response.json([
            { ...issues[0], lastSeen: clock.now().toISOString() },
            { ...issues[1], lastSeen: new Date(time - 7 * 86_400_000 - 1).toISOString() }
        ])
    );
    const recent = await request();
    expect(await recent.json()).toMatchObject({ data: { issues: [{ id: '0' }], hasMore: false } });
});
