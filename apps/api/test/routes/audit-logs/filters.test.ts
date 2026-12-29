/**
 * HOS-3791 through the real app and the real service, over model doubles: the filters reach
 * the model, a row names who did it, and the permission rules. The SQL runs for real in
 * `test/integration/admin-audit/admin-mutation-audit.test.ts`.
 */
import { PermissionEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { listEntries, listFacets, findUsers } = vi.hoisted(() => ({
    listEntries: vi.fn(),
    listFacets: vi.fn(),
    findUsers: vi.fn()
}));

// The global setup swaps `ServiceError` for a double the error handler does not recognise.
vi.mock('@repo/service-core', async () => vi.importActual('@repo/service-core'));
vi.mock('@repo/db', async () => {
    const { createDbMock } = await import('../../helpers/mocks/db-mock');
    return {
        ...createDbMock(),
        auditLogEntryModel: {},
        mcpActivityModel: { findUsers },
        AuditLogEntryModel: class {
            listEntries = listEntries;
            listFacets = listFacets;
        }
    };
});

import { initApp } from '../../../src/app';
import type { AppOpenAPI } from '../../../src/types';

const BASE = '/api/v1/admin/audit-logs';
const ANA = '2f6e1c3a-8b9d-4a7e-b5c4-d3e2f1a0b9c8';
const GONE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const row = (overrides: Record<string, unknown> = {}) => ({
    id: crypto.randomUUID(),
    logType: 'audit',
    eventType: 'admin.mutation',
    severity: 'info',
    actorId: ANA,
    entity: 'venues',
    action: 'update',
    changedFields: ['name'],
    statusCode: 200,
    message: 'PATCH /api/v1/admin/venues/:id',
    data: null,
    loggedAt: new Date('2026-12-01T10:00:00.000Z'),
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    ...overrides
});

describe('GET /api/v1/admin/audit-logs', () => {
    let app: AppOpenAPI;
    const read = (path = '', permissions: string[] = [PermissionEnum.AUDIT_LOG_VIEW]) =>
        app.request(`${BASE}${path}`, {
            headers: {
                'user-agent': 'vitest',
                'x-mock-actor-id': ANA,
                'x-mock-actor-role': 'ADMIN',
                'x-mock-actor-permissions': JSON.stringify([
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    ...permissions
                ])
            }
        });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        listEntries.mockResolvedValue({ items: [], total: 0 });
        findUsers.mockResolvedValue([{ id: ANA, displayName: 'Ana', email: 'ana@local.test' }]);
    });

    it.each([
        ['entity', { entity: 'venues' }],
        ['action', { action: 'restore' }],
        ['id touched', { targetId: 'addon:featured' }],
        ['person', { actorId: ANA }],
        ['account', { subjectId: GONE }],
        ['all together', { entity: 'venues', action: 'update', targetId: 'x', actorId: ANA }]
    ])('filters by %s', async (_name, filter) => {
        const response = await read(`?${new URLSearchParams(filter)}`);

        expect(response.status).toBe(200);
        expect(listEntries).toHaveBeenCalledTimes(1);
        const { page, pageSize, sort, ...sent } = listEntries.mock.calls[0]?.[0] ?? {};
        expect(sent).toEqual({ logType: 'audit', ...filter });
    });

    it.each(['logType=security', 'actorId=ana', 'entity='])('refuses %s', async (query) => {
        expect((await read(`?${query}`)).status).toBe(400);
        expect(listEntries).not.toHaveBeenCalled();
    });

    it('names who did each change with one query, and nobody when the account is gone', async () => {
        listEntries.mockResolvedValue({
            items: [row(), row(), row({ actorId: GONE }), row({ actorId: null })],
            total: 4
        });

        const { data } = await (await read()).json();

        expect(findUsers).toHaveBeenCalledTimes(1);
        expect(findUsers.mock.calls[0]?.[0]).toEqual({ ids: [ANA, GONE] });
        const people = data.items.map(
            (item: { actorName: unknown; actorEmail: unknown }) =>
                [item.actorName, item.actorEmail] as const
        );
        expect(people).toEqual([
            ['Ana', 'ana@local.test'],
            ['Ana', 'ana@local.test'],
            [null, null],
            [null, null]
        ]);
    });

    it('marks as not confirmed only an admin change without a result', async () => {
        listEntries.mockResolvedValue({
            items: [
                row(),
                row({ statusCode: 500 }),
                row({ statusCode: null }),
                row({ eventType: 'billing.mutation', statusCode: null })
            ],
            total: 4
        });

        const { data } = await (await read()).json();

        expect(data.items.map((item: { confirmed: boolean }) => item.confirmed)).toEqual([
            true,
            true,
            false,
            true
        ]);
    });

    it('does not name anybody in the security list', async () => {
        listEntries.mockResolvedValue({ items: [row({ logType: 'security' })], total: 1 });

        const response = await app.request('/api/v1/admin/security-logs', {
            headers: {
                'user-agent': 'vitest',
                'x-mock-actor-id': ANA,
                'x-mock-actor-role': 'ADMIN',
                'x-mock-actor-permissions': JSON.stringify([
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.SECURITY_LOG_VIEW
                ])
            }
        });

        const { data } = await response.json();
        expect(data.items).toHaveLength(1);
        expect(data.items[0]).not.toHaveProperty('actorEmail');
        expect(findUsers).not.toHaveBeenCalled();
    });

    it('answers the values in use of the last 90 days', async () => {
        listFacets.mockResolvedValue({ entities: ['events', 'venues'], actions: ['update'] });

        const response = await read('/facets');

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({
            entities: ['events', 'venues'],
            actions: ['update']
        });
        const { logType, since } = listFacets.mock.calls[0]?.[0] ?? {};
        expect(logType).toBe('audit');
        const days = (Date.now() - since.getTime()) / 86_400_000;
        expect(days).toBeCloseTo(90, 2);
    });

    it.each(['', '/facets'])('answers 403 on "%s" without AUDIT_LOG_VIEW', async (path) => {
        expect((await read(path, [PermissionEnum.SECURITY_LOG_VIEW])).status).toBe(403);
        expect(listEntries).not.toHaveBeenCalled();
        expect(listFacets).not.toHaveBeenCalled();
    });

    it.each(['', '/facets'])('answers 401 on "%s" without a session', async (path) => {
        const response = await app.request(`${BASE}${path}`, {
            headers: { 'user-agent': 'vitest' }
        });
        expect(response.status).toBe(401);
    });
});
