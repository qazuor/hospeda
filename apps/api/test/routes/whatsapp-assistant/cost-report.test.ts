/**
 * HOS-2185 T-050: `GET /api/v1/admin/whatsapp-assistant/cost-report` (spec 6.7,
 * G-6). The report loader is replaced by a spy so the route's own contract is
 * what is under test: the permission gate runs before anything is read, the
 * query is validated before it reaches the loader, and the rows are paginated
 * with `page` + `pageSize`. The loader's own suite is
 * `test/whatsapp/reporting/cost-report.test.ts`.
 *
 * @module test/routes/whatsapp-assistant/cost-report
 */
import { PermissionEnum, RoleEnum, type WhatsAppCostReportBaseRow } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { anonymousHeaders } from './harness';

const { loadMock, attachMock } = vi.hoisted(() => ({ loadMock: vi.fn(), attachMock: vi.fn() }));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));
vi.mock('../../../src/whatsapp/reporting/cost-report', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/whatsapp/reporting/cost-report')>()),
    loadWhatsAppCostReport: loadMock
}));

vi.mock('../../../src/whatsapp/reporting/cost-report-identities', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../../src/whatsapp/reporting/cost-report-identities')
    >()),
    attachWhatsAppCostReportIdentities: attachMock
}));

const { initApp } = await import('../../../src/app.js');

const URL = '/api/v1/admin/whatsapp-assistant/cost-report';
const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BETO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** Headers of an admin-panel actor holding exactly `permissions`. */
function adminHeaders(permissions: readonly PermissionEnum[]): Record<string, string> {
    return {
        'user-agent': 'vitest',
        accept: 'application/json',
        'x-mock-actor-id': ADMIN_ID,
        'x-mock-actor-role': RoleEnum.ADMIN,
        'x-mock-actor-permissions': JSON.stringify(permissions)
    };
}

const REPORT_ADMIN = adminHeaders([
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.AI_SETTINGS_MANAGE
]);

const MONTH_TOTAL = 99;

const row = (userId: string, interactions: number): WhatsAppCostReportBaseRow => ({
    userId,
    interactions,
    llmCalls: interactions * 2,
    llmCostMicroUsd: interactions * 100,
    deliveredServiceMessages: interactions,
    metaCostMicroUsd: null,
    llmCostPerInteractionMicroUsd: 200,
    totalCostPerInteractionMicroUsd: null
});

describe('GET /api/v1/admin/whatsapp-assistant/cost-report', () => {
    const app = initApp();

    beforeEach(() => {
        loadMock.mockReset();
        loadMock.mockResolvedValue({
            rows: [row(ANA, 4), row(BETO, 2)],
            totalDeliveredServiceMessages: MONTH_TOTAL
        });
        attachMock.mockReset();
        attachMock.mockImplementation(
            async ({ rows }: { rows: readonly WhatsAppCostReportBaseRow[] }) =>
                rows.map((r) => ({
                    ...r,
                    name: `Name of ${r.userId}`,
                    email: `${r.userId}@example.test`
                }))
        );
    });

    it('answers 401 without a session and reads nothing', async () => {
        // Act
        const res = await app.request(`${URL}?month=2026-11`, { headers: anonymousHeaders() });

        // Assert
        expect(res.status).toBe(401);
        expect(loadMock).not.toHaveBeenCalled();
    });

    it('answers 403 to an admin without AI_SETTINGS_MANAGE and reads nothing', async () => {
        // Arrange
        const headers = adminHeaders([PermissionEnum.ACCESS_PANEL_ADMIN]);

        // Act
        const res = await app.request(`${URL}?month=2026-11`, { headers });

        // Assert
        expect(res.status).toBe(403);
        expect(loadMock).not.toHaveBeenCalled();
    });

    it('answers 403 before 400: a forbidden actor with a bad month learns nothing about the query', async () => {
        // Arrange
        const headers = adminHeaders([PermissionEnum.ACCESS_PANEL_ADMIN]);

        // Act
        const res = await app.request(`${URL}?month=nope`, { headers });

        // Assert
        expect(res.status).toBe(403);
    });

    it.each([
        ['a missing month', ''],
        ['a malformed month', '?month=2026-13'],
        ['a negative price', '?month=2026-11&metaMessagePriceMicroUsd=-1'],
        ['a non-integer price', '?month=2026-11&metaMessagePriceMicroUsd=1.5']
    ])('answers 400 VALIDATION_ERROR for %s and reads nothing', async (_name, query) => {
        // Act
        const res = await app.request(`${URL}${query}`, { headers: REPORT_ADMIN });

        // Assert
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code).toBe('VALIDATION_ERROR');
        expect(loadMock).not.toHaveBeenCalled();
    });

    it('answers the rows of two people with pagination, passing the month and the price', async () => {
        // Act
        const res = await app.request(`${URL}?month=2026-11&metaMessagePriceMicroUsd=35000`, {
            headers: REPORT_ADMIN
        });

        // Assert
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: { items: Array<{ userId: string }>; pagination: { total: number } };
        };
        expect(body.data.items.map((r) => r.userId)).toEqual([ANA, BETO]);
        expect(body.data.pagination.total).toBe(2);
        expect(loadMock).toHaveBeenCalledWith({
            year: 2026,
            month: 11,
            metaMessagePriceMicroUsd: 35000
        });
    });

    it('slices the rows with page and pageSize', async () => {
        // Act
        const res = await app.request(`${URL}?month=2026-11&page=2&pageSize=1`, {
            headers: REPORT_ADMIN
        });

        // Assert
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: { items: Array<{ userId: string }>; pagination: { totalPages: number } };
        };
        expect(body.data.items.map((r) => r.userId)).toEqual([BETO]);
        expect(body.data.pagination.totalPages).toBe(2);
    });

    it('leaves the price out of the loader call when none is given', async () => {
        // Act
        await app.request(`${URL}?month=2026-11`, { headers: REPORT_ADMIN });

        // Assert
        expect(loadMock).toHaveBeenCalledWith({
            year: 2026,
            month: 11,
            metaMessagePriceMicroUsd: undefined
        });
    });

    it('adds the month total of delivered service messages and flags Meta cost as an upper bound', async () => {
        // Act
        const res = await app.request(`${URL}?month=2026-11`, { headers: REPORT_ADMIN });

        // Assert
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: {
                summary: {
                    month: string;
                    totalDeliveredServiceMessages: number;
                    metaCostIsUpperBound: boolean;
                    metaCostNote: string;
                };
            };
        };
        expect(body.data.summary).toMatchObject({
            month: '2026-11',
            totalDeliveredServiceMessages: MONTH_TOTAL,
            metaCostIsUpperBound: true
        });
        expect(body.data.summary.metaCostNote).toMatch(/free/i);
    });

    it('keeps the month total over every person when a page holds only some of them', async () => {
        // Act: the rows of the page deliver 2 messages, the month delivered 99
        const res = await app.request(`${URL}?month=2026-11&page=2&pageSize=1`, {
            headers: REPORT_ADMIN
        });

        // Assert
        const body = (await res.json()) as {
            data: { summary: { totalDeliveredServiceMessages: number } };
        };
        expect(body.data.summary.totalDeliveredServiceMessages).toBe(MONTH_TOTAL);
    });

    it('attaches name and email to the rows of the page only, in one call', async () => {
        // Act
        const res = await app.request(`${URL}?month=2026-11&page=2&pageSize=1`, {
            headers: REPORT_ADMIN
        });

        // Assert
        const body = (await res.json()) as {
            data: { items: Array<{ userId: string; name: string | null; email: string | null }> };
        };
        expect(attachMock).toHaveBeenCalledTimes(1);
        const attached = attachMock.mock.calls[0]?.[0] as {
            rows: readonly WhatsAppCostReportBaseRow[];
        };
        expect(attached.rows.map((r) => r.userId)).toEqual([BETO]);
        expect(body.data.items).toEqual([
            expect.objectContaining({
                userId: BETO,
                name: `Name of ${BETO}`,
                email: `${BETO}@example.test`
            })
        ]);
    });
});
