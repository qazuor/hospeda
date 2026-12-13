/**
 * HOS-2952: GET /admin/system/cloudinary-usage answers 401 to an anonymous caller,
 * 403 without SYSTEM_MAINTENANCE_MODE, and 200 with the latest good reading read from
 * the watcher's cron runs (error contract: auth before permission before data).
 */
import { PermissionEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockListRuns } = vi.hoisted(() => ({ mockListRuns: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...original,
        CronRunService: vi.fn().mockImplementation(function () {
            return { listRuns: mockListRuns };
        })
    };
});

import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const PATH = '/api/v1/admin/system/cloudinary-usage';
const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
/** `user-agent` is required by the validation middleware: without it every request is 400. */
const BASE_HEADERS = { 'user-agent': 'vitest', accept: 'application/json' } as const;

/** Mock-actor headers understood by the test actor middleware. */
function actorHeaders(permissions: readonly string[]): Record<string, string> {
    return {
        ...BASE_HEADERS,
        'x-mock-actor-id': ACTOR_ID,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify(permissions)
    };
}

const OPERATOR_HEADERS = actorHeaders([
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.SYSTEM_MAINTENANCE_MODE
]);

let app: AppOpenAPI;

const READING = {
    creditsUsed: 4.24,
    creditsLimit: 25,
    usedPercent: 16.96,
    plan: 'Free',
    providerUpdatedAt: '2026-12-08',
    cloudName: 'hospeda'
};

describe('GET /admin/system/cloudinary-usage (HOS-2952)', () => {
    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('answers 401 UNAUTHORIZED to the guest actor, without reading runs', async () => {
        const res = await app.request(PATH, { headers: BASE_HEADERS });
        const body = await res.json();

        expect(res.status).toBe(401);
        expect(body.error.code).toBe('UNAUTHORIZED');
        expect(mockListRuns).not.toHaveBeenCalled();
    });

    it('answers 403 FORBIDDEN without SYSTEM_MAINTENANCE_MODE', async () => {
        const res = await app.request(PATH, {
            headers: actorHeaders([PermissionEnum.ACCESS_PANEL_ADMIN])
        });
        const body = await res.json();

        expect(res.status).toBe(403);
        expect(body.error.code).toBe('FORBIDDEN');
        expect(mockListRuns).not.toHaveBeenCalled();
    });

    it('answers 200 with the latest good reading and a newer failed run as lastRun', async () => {
        // Arrange: newest first — a failure, a dry run, then the good reading.
        mockListRuns.mockResolvedValueOnce({
            data: {
                total: 3,
                items: [
                    {
                        status: 'failed',
                        dryRun: false,
                        startedAt: new Date('2026-12-10T12:17:00Z'),
                        errorMessage: 'Cloudinary usage check failed: boom',
                        details: { thresholdPercent: 10, error: 'boom' }
                    },
                    {
                        status: 'success',
                        dryRun: true,
                        startedAt: new Date('2026-12-10T11:30:00Z'),
                        errorMessage: null,
                        details: { dryRun: true, reading: READING }
                    },
                    {
                        status: 'success',
                        dryRun: false,
                        startedAt: new Date('2026-12-10T11:17:00Z'),
                        errorMessage: null,
                        details: {
                            reading: READING,
                            thresholdPercent: 10,
                            alertState: 'alert',
                            lastAlertEmailAt: '2026-12-10T11:17:05.000Z'
                        }
                    }
                ]
            }
        });

        // Act
        const res = await app.request(PATH, { headers: OPERATOR_HEADERS });
        const body = await res.json();

        // Assert
        expect(res.status).toBe(200);
        expect(mockListRuns).toHaveBeenCalledWith(
            expect.objectContaining({
                filter: expect.objectContaining({ jobName: 'cloudinary-usage-watch' })
            })
        );
        expect(body.data).toStrictEqual({
            thresholdPercent: 80,
            evaluatedThresholdPercent: 10,
            alertState: 'alert',
            reading: READING,
            checkedAt: '2026-12-10T11:17:00.000Z',
            lastAlertEmailAt: '2026-12-10T11:17:05.000Z',
            lastRun: {
                status: 'failed',
                startedAt: '2026-12-10T12:17:00.000Z',
                errorMessage: 'Cloudinary usage check failed: boom'
            }
        });
    });

    it('passes over a lock-skipped run so it does not hide a newer partial run', async () => {
        mockListRuns.mockResolvedValueOnce({
            data: {
                total: 2,
                items: [
                    {
                        status: 'success',
                        dryRun: false,
                        startedAt: new Date('2026-12-10T12:17:30Z'),
                        errorMessage: null,
                        details: { skipped: true, reason: 'lock_not_acquired', holderRunId: 'x' }
                    },
                    {
                        status: 'partial',
                        dryRun: false,
                        startedAt: new Date('2026-12-10T12:17:00Z'),
                        errorMessage: null,
                        details: {
                            reading: READING,
                            thresholdPercent: 10,
                            alertState: 'alert',
                            lastAlertEmailAt: null
                        }
                    }
                ]
            }
        });

        const res = await app.request(PATH, { headers: OPERATOR_HEADERS });
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.data.lastRun).toStrictEqual({
            status: 'partial',
            startedAt: '2026-12-10T12:17:00.000Z',
            errorMessage: null
        });
    });

    it('answers 200 with alertState unknown before the first reading', async () => {
        mockListRuns.mockResolvedValueOnce({ data: { total: 0, items: [] } });

        const res = await app.request(PATH, { headers: OPERATOR_HEADERS });
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.data).toMatchObject({ alertState: 'unknown', reading: null, lastRun: null });
    });
});
