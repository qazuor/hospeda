/**
 * The ops service token on the real app (HOS-4504): it opens the cron routes and
 * no other admin route, and it changes nothing when it is not configured.
 */

import { CronRunService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAuditLog, mockHandler, mockRecordCronRun } = vi.hoisted(() => ({
    mockAuditLog: vi.fn(),
    mockHandler: vi.fn(),
    mockRecordCronRun: vi.fn()
}));

vi.mock('../../../src/cron/record-run', () => ({ recordCronRun: mockRecordCronRun }));
vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    auditLog: mockAuditLog
}));
vi.mock('../../../src/cron/registry', () => {
    const job = {
        name: 'demo',
        enabled: true,
        schedule: '* * * * *',
        description: 'demo',
        handler: mockHandler
    };
    return {
        cronJobs: [job],
        getCronJob: (name: string) => (name === job.name ? job : undefined)
    };
});

import { initApp } from '../../../src/app';
import type { AppOpenAPI } from '../../../src/types';
import { env } from '../../../src/utils/env';

const TOKEN = 'ops-token-for-tests-with-more-than-32-characters';
const CRON = '/api/v1/admin/cron';
const ID = '123e4567-e89b-12d3-a456-426614174000';

/** A session that may trigger crons on its own. */
const ADMIN_SESSION = {
    'x-mock-actor-id': '11111111-1111-4111-8111-111111111111',
    'x-mock-actor-role': 'ADMIN',
    'x-mock-actor-permissions': JSON.stringify(['access.panelAdmin', 'system.maintenanceMode'])
};

let app: AppOpenAPI;
let originalToken: string;

const call = (input: {
    readonly path: string;
    readonly method?: string;
    readonly authorization?: string;
    readonly headers?: Readonly<Record<string, string>>;
}) =>
    app.request(input.path, {
        method: input.method ?? 'GET',
        headers: {
            'user-agent': 'vitest',
            accept: 'application/json',
            ...(input.authorization === undefined ? {} : { authorization: input.authorization }),
            ...input.headers
        }
    });

const errorCode = async (res: Response): Promise<string | undefined> =>
    ((await res.json()) as { error?: { code?: string } }).error?.code;

beforeAll(() => {
    // The mock session turns ANY bearer into a signed-in user, which would hide
    // what a real API answers to the token. Read once, when the app is built.
    const mockAuth = env.HOSPEDA_DISABLE_AUTH;
    env.HOSPEDA_DISABLE_AUTH = false;
    app = initApp();
    env.HOSPEDA_DISABLE_AUTH = mockAuth;
});

beforeEach(() => {
    vi.clearAllMocks();
    originalToken = env.HOSPEDA_OPS_API_TOKEN;
    env.HOSPEDA_OPS_API_TOKEN = TOKEN;
    mockHandler.mockResolvedValue({
        success: true,
        message: 'ok',
        processed: 0,
        errors: 0,
        durationMs: 1
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    env.HOSPEDA_OPS_API_TOKEN = originalToken;
});

describe('valid ops token', () => {
    it('lists the crons', async () => {
        const res = await call({ path: CRON, authorization: `Bearer ${TOKEN}` });

        expect(res.status).toBe(200);
    });

    it('triggers a cron and records that the token started it', async () => {
        const res = await call({
            path: `${CRON}/demo`,
            method: 'POST',
            authorization: `Bearer ${TOKEN}`
        });

        expect(res.status).toBe(201);
        expect(mockHandler).toHaveBeenCalledOnce();
        const recorded = mockRecordCronRun.mock.calls[0]?.[0];
        expect(recorded.executionMode).toBe('manual');
        expect(recorded.result.details.triggeredBy).toBe('ops-token');
    });

    it.each(['/runs', '/runs/summary', `/runs/${ID}`])('reads %s', async (path) => {
        const at = new Date();
        vi.spyOn(CronRunService.prototype, 'listRuns').mockResolvedValue({
            data: { items: [], total: 0 }
        });
        vi.spyOn(CronRunService.prototype, 'getSummary').mockResolvedValue({
            data: { lastRuns: [], recentFailures: [], failingJobsCount: 0, generatedAt: new Date() }
        });
        vi.spyOn(CronRunService.prototype, 'getById').mockResolvedValue({
            data: {
                id: ID,
                jobName: 'demo',
                status: 'success',
                startedAt: at,
                finishedAt: at,
                durationMs: 0,
                processed: 0,
                errors: 0,
                executionMode: 'manual',
                dryRun: false,
                errorMessage: null,
                details: {},
                createdAt: at
            }
        });

        const res = await call({ path: `${CRON}${path}`, authorization: `Bearer ${TOKEN}` });

        expect(res.status).toBe(200);
    });
});

describe('rejected credentials', () => {
    it.each([
        ['a wrong token', `Bearer ${TOKEN}x`],
        ['a prefix of the token', `Bearer ${TOKEN.slice(0, -1)}`]
    ])('answers 401 UNAUTHORIZED to %s and runs nothing', async (_name, authorization) => {
        const res = await call({ path: `${CRON}/demo`, method: 'POST', authorization });

        expect(res.status).toBe(401);
        expect(await errorCode(res)).toBe('UNAUTHORIZED');
        expect(mockHandler).not.toHaveBeenCalled();
    });

    // Without the session this could not tell a rejection from a fall-through to
    // the guest actor, which also answers 401.
    it('rejects a wrong token even next to a valid admin session, and audits it', async () => {
        const res = await call({
            path: `${CRON}/demo`,
            method: 'POST',
            authorization: `Bearer ${TOKEN}x`,
            headers: ADMIN_SESSION
        });

        expect(res.status).toBe(401);
        expect(mockHandler).not.toHaveBeenCalled();
        expect(mockAuditLog).toHaveBeenCalledWith(
            expect.objectContaining({ reason: 'invalid_ops_token', statusCode: 401 })
        );
    });

    it('answers 401 with no credential at all', async () => {
        const res = await call({ path: CRON });

        expect(res.status).toBe(401);
        expect(await errorCode(res)).toBe('UNAUTHORIZED');
    });
});

describe('admin session', () => {
    it.each([
        ['configured', TOKEN],
        ['absent', '']
    ])('still triggers with no ops mark when the token is %s', async (_name, token) => {
        env.HOSPEDA_OPS_API_TOKEN = token;

        const res = await call({ path: `${CRON}/demo`, method: 'POST', headers: ADMIN_SESSION });

        expect(res.status).toBe(201);
        expect(mockRecordCronRun.mock.calls[0]?.[0].result.details).not.toHaveProperty(
            'triggeredBy'
        );
    });
});

describe('token absent from the API env', () => {
    it('a bearer opens nothing', async () => {
        env.HOSPEDA_OPS_API_TOKEN = '';

        const res = await call({ path: CRON, authorization: `Bearer ${TOKEN}` });

        expect(res.status).toBe(401);
    });
});

describe('every other admin route', () => {
    it('answers 401 to the valid token', async () => {
        const routes = new Map<string, { method: string; path: string }>();
        for (const { method, path } of app.routes) {
            if (method === 'ALL' || !path.startsWith('/api/v1/admin/') || path.includes('*'))
                continue;
            if (path === CRON || path.startsWith(`${CRON}/`)) continue;
            const concrete = path.replace(/:[^/]+/g, ID);
            routes.set(`${method} ${concrete}`, { method, path: concrete });
        }
        // A broken enumeration must not pass as "nothing leaked".
        expect(routes.size).toBeGreaterThan(200);

        const leaks: string[] = [];
        for (const [key, route] of routes) {
            const res = await call({ ...route, authorization: `Bearer ${TOKEN}` });
            if (res.status !== 401) leaks.push(`${key} -> ${res.status}`);
        }

        expect(leaks).toEqual([]);
    }, 60_000);
});
