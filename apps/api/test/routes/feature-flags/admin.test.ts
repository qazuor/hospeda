import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor, FeatureFlagService } from '@repo/service-core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';

const { mockFeatureFlagService, fakeModel } = vi.hoisted(() => ({
    /** Rows under the REAL service, for the cases that exercise it. */
    fakeModel: {
        findById: vi.fn(),
        findByKey: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        createAuditLog: vi.fn(),
        findAuditLogByFlagId: vi.fn()
    },
    mockFeatureFlagService: {
        adminList: vi.fn(),
        createFlag: vi.fn(),
        getById: vi.fn(),
        updateFlag: vi.fn(),
        toggleFlag: vi.fn(),
        deleteFlag: vi.fn(),
        getAuditLog: vi.fn()
    }
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        FeatureFlagService: vi.fn().mockImplementation(function () {
            return mockFeatureFlagService;
        })
    };
});

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));

const FLAG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

const FEATURE_FLAG = {
    id: FLAG_ID,
    key: 'new-checkout',
    description: 'Enable the new checkout flow',
    enabled: true,
    isActive: true,
    forceOnUserIds: [USER_ID],
    forceOffUserIds: [],
    enabledForRoles: [RoleEnum.ADMIN],
    createdAt: new Date('2025-01-01').toISOString(),
    updatedAt: new Date('2025-01-02').toISOString(),
    createdById: USER_ID,
    updatedById: USER_ID
};

/** A history row exactly as the database returns it: a `Date`, and old values. */
const AUDIT_LOG_ROW = {
    id: '33333333-3333-4333-8333-333333333333',
    flagId: FLAG_ID,
    action: 'updated',
    previousValue: { key: 'old-secret-key', enabled: false },
    newValue: { key: 'new-secret-key', enabled: true },
    reason: 'Rollout approved',
    performedById: USER_ID,
    createdAt: new Date('2025-01-03T10:00:00.000Z')
};
const AUDIT_LOG_ENTRY = {
    id: AUDIT_LOG_ROW.id,
    action: 'updated',
    changedFields: [],
    reason: 'Rollout approved',
    performedById: USER_ID,
    createdAt: '2025-01-03T10:00:00.000Z'
};

/** The real service over {@link fakeModel}: its rules run, no database does. */
async function realService(): Promise<FeatureFlagService> {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return new actual.FeatureFlagService(fakeModel as never);
}

function buildAdminActor(permissions: PermissionEnum[]): Actor {
    return {
        id: USER_ID,
        roles: [RoleEnum.ADMIN],
        permissions: [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ACCESS_API_ADMIN,
            ...permissions
        ]
    };
}

function actorHeaders(actor: Actor): Record<string, string> {
    return {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        accept: 'application/json',
        'x-mock-actor-id': actor.id,
        'x-mock-actor-role': actor.roles.join(','),
        'x-mock-actor-permissions': JSON.stringify(actor.permissions)
    };
}

const ADMIN_SRC_DIR = join(__dirname, '../../../../admin/src');
/** Admin panel screens and components that call the feature flags admin API (HOS-1123). */
const ADMIN_SCREENS_DIRS = ['routes/_authed/plataforma/flags', 'features/feature-flags'];

/** Collects every `/api/v1/admin/<segment>` prefix the admin screens request. */
function collectAdminApiBases(): ReadonlySet<string> {
    const bases = new Set<string>();
    for (const directory of ADMIN_SCREENS_DIRS) {
        const root = join(ADMIN_SRC_DIR, directory);
        for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
            if (!/\.tsx?$/.test(file)) continue;
            const source = readFileSync(join(root, file), 'utf8');
            for (const match of source.matchAll(/\/api\/v1\/admin\/([a-z-]+)/g)) {
                bases.add(`/api/v1/admin/${match[1]}`);
            }
        }
    }
    return bases;
}

describe('Feature flags admin mount path (HOS-1123)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockFeatureFlagService.adminList.mockResolvedValue({
            items: [],
            pagination: {
                page: 1,
                pageSize: 20,
                total: 0,
                totalPages: 0,
                hasNextPage: false,
                hasPreviousPage: false
            }
        });
    });

    it('the admin screens request exactly one API base', () => {
        // Arrange + Act
        const bases = collectAdminApiBases();

        // Assert (guards against the scan silently finding nothing)
        expect([...bases]).toStrictEqual(['/api/v1/admin/feature-flags']);
    });

    it('every base the admin screens request is a mounted route, not a 404', async () => {
        // Arrange
        const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);

        for (const base of collectAdminApiBases()) {
            // Act
            const res = await app.request(base, { headers: actorHeaders(actor) });

            // Assert
            expect(res.status, base).toBe(200);
        }
    });

    it('the retired /admin/flags mount no longer exists', async () => {
        // Arrange
        const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);

        // Act
        const res = await app.request('/api/v1/admin/flags', { headers: actorHeaders(actor) });

        // Assert
        expect(res.status).toBe(404);
    });
});

describe('Admin feature flag routes (SPEC-276)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('GET /api/v1/admin/feature-flags', () => {
        it('lists feature flags and forwards admin search query', async () => {
            const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);
            mockFeatureFlagService.adminList.mockResolvedValue({
                items: [FEATURE_FLAG],
                pagination: {
                    page: 2,
                    pageSize: 5,
                    total: 1,
                    totalPages: 1,
                    hasNextPage: false,
                    hasPreviousPage: true
                }
            });

            const res = await app.request(
                '/api/v1/admin/feature-flags?page=2&pageSize=5&search=checkout&isActive=true&enabled=true',
                {
                    method: 'GET',
                    headers: actorHeaders(actor)
                }
            );

            expect(res.status).toBe(200);
            expect(mockFeatureFlagService.adminList).toHaveBeenCalledOnce();
            expect(mockFeatureFlagService.adminList).toHaveBeenCalledWith(actor, {
                page: 2,
                pageSize: 5,
                search: 'checkout',
                isActive: true,
                enabled: true,
                includeDeleted: false,
                sort: 'createdAt:desc',
                status: 'all'
            });
        });
    });

    describe('POST /api/v1/admin/feature-flags', () => {
        it('creates a feature flag with valid body', async () => {
            const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);
            mockFeatureFlagService.createFlag.mockResolvedValue(FEATURE_FLAG);

            const payload = {
                key: 'new-checkout',
                description: 'Enable the new checkout flow',
                enabled: true,
                isActive: true,
                forceOnUserIds: [USER_ID],
                forceOffUserIds: [],
                enabledForRoles: [RoleEnum.ADMIN]
            };

            const res = await app.request('/api/v1/admin/feature-flags', {
                method: 'POST',
                headers: actorHeaders(actor),
                body: JSON.stringify(payload)
            });

            expect(res.status).toBe(201);
            expect(mockFeatureFlagService.createFlag).toHaveBeenCalledWith(actor, payload);
        });
    });

    describe('GET /api/v1/admin/feature-flags/:id', () => {
        it('returns a flag by id', async () => {
            const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);
            mockFeatureFlagService.getById.mockResolvedValue(FEATURE_FLAG);

            const res = await app.request(`/api/v1/admin/feature-flags/${FLAG_ID}`, {
                method: 'GET',
                headers: actorHeaders(actor)
            });

            expect(res.status).toBe(200);
            expect(mockFeatureFlagService.getById).toHaveBeenCalledWith(actor, FLAG_ID);
        });
    });

    describe('PATCH /api/v1/admin/feature-flags/:id', () => {
        it('updates a feature flag with partial body', async () => {
            const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);
            mockFeatureFlagService.updateFlag.mockResolvedValue({
                ...FEATURE_FLAG,
                description: 'Updated description',
                enabled: false
            });

            const payload = {
                description: 'Updated description',
                enabled: false
            };

            const res = await app.request(`/api/v1/admin/feature-flags/${FLAG_ID}`, {
                method: 'PATCH',
                headers: actorHeaders(actor),
                body: JSON.stringify(payload)
            });

            expect(res.status).toBe(200);
            expect(mockFeatureFlagService.updateFlag).toHaveBeenCalledWith(actor, FLAG_ID, payload);
        });
    });

    describe('POST /api/v1/admin/feature-flags/:id/toggle', () => {
        it('toggles the kill-switch and forwards reason', async () => {
            const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);
            mockFeatureFlagService.toggleFlag.mockResolvedValue({
                ...FEATURE_FLAG,
                isActive: false
            });

            const payload = {
                isActive: false,
                reason: 'Emergency rollback'
            };

            const res = await app.request(`/api/v1/admin/feature-flags/${FLAG_ID}/toggle`, {
                method: 'POST',
                headers: actorHeaders(actor),
                body: JSON.stringify(payload)
            });

            expect(res.status).toBe(201);
            expect(mockFeatureFlagService.toggleFlag).toHaveBeenCalledWith(
                actor,
                FLAG_ID,
                false,
                'Emergency rollback'
            );
        });
    });

    describe('DELETE /api/v1/admin/feature-flags/:id', () => {
        it('deletes a feature flag', async () => {
            const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);
            mockFeatureFlagService.deleteFlag.mockResolvedValue(undefined);

            const res = await app.request(`/api/v1/admin/feature-flags/${FLAG_ID}`, {
                method: 'DELETE',
                headers: actorHeaders(actor)
            });

            expect(res.status).toBe(200);
            expect(mockFeatureFlagService.deleteFlag).toHaveBeenCalledWith(
                actor,
                FLAG_ID,
                undefined
            );
        });

        it('forwards the reason of the query, up to 500 characters', async () => {
            const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);
            mockFeatureFlagService.deleteFlag.mockReset().mockResolvedValue(undefined);
            const remove = (reason: string) =>
                app.request(
                    `/api/v1/admin/feature-flags/${FLAG_ID}?${new URLSearchParams({ reason })}`,
                    { method: 'DELETE', headers: actorHeaders(actor) }
                );

            expect((await remove('Ya no se usa')).status).toBe(200);
            expect((await remove('x'.repeat(501))).status).toBe(400);
            expect(mockFeatureFlagService.deleteFlag.mock.calls).toEqual([
                [actor, FLAG_ID, 'Ya no se usa']
            ]);
        });
    });

    describe('GET /api/v1/admin/feature-flags/:id/audit', () => {
        const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);
        const readAudit = () =>
            app.request(`/api/v1/admin/feature-flags/${FLAG_ID}/audit`, {
                method: 'GET',
                headers: actorHeaders(actor)
            });

        it('answers 200 with rows, and without the values they stored (AC-F3-6.4)', async () => {
            const service = await realService();
            fakeModel.findAuditLogByFlagId.mockResolvedValue([AUDIT_LOG_ROW]);
            mockFeatureFlagService.getAuditLog.mockImplementation(
                service.getAuditLog.bind(service)
            );

            const res = await readAudit();
            const body = await res.text();

            expect(res.status).toBe(200);
            expect(JSON.parse(body).data).toStrictEqual([AUDIT_LOG_ENTRY]);
            expect(body).not.toContain('secret-key');
        });

        it('drops the values even if the service let a raw row through', async () => {
            mockFeatureFlagService.getAuditLog.mockResolvedValue([
                { ...AUDIT_LOG_ROW, changedFields: [] }
            ]);

            const res = await readAudit();

            expect(res.status).toBe(200);
            expect((await res.json()).data).toStrictEqual([AUDIT_LOG_ENTRY]);
        });
    });

    describe('key rules (AC-F3-6.5)', () => {
        const actor = buildAdminActor([PermissionEnum.FEATURE_FLAG_MANAGE]);
        const create = () =>
            app.request('/api/v1/admin/feature-flags', {
                method: 'POST',
                headers: actorHeaders(actor),
                body: JSON.stringify({ key: 'new-checkout', description: 'Again' })
            });

        beforeEach(async () => {
            const service = await realService();
            mockFeatureFlagService.createFlag.mockImplementation(service.createFlag.bind(service));
            mockFeatureFlagService.updateFlag.mockImplementation(service.updateFlag.bind(service));
        });

        it('a key that already exists answers 409 ALREADY_EXISTS', async () => {
            fakeModel.findByKey.mockResolvedValue(FEATURE_FLAG);

            const res = await create();

            expect(res.status).toBe(409);
            expect((await res.json()).error.code).toBe('ALREADY_EXISTS');
            expect(fakeModel.create).not.toHaveBeenCalled();
        });

        it('so does losing the race on the unique index', async () => {
            fakeModel.findByKey.mockResolvedValue(null);
            fakeModel.create.mockRejectedValue(
                new Error('Failed query', {
                    cause: Object.assign(new Error('duplicate key'), { code: '23505' })
                })
            );

            const res = await create();

            expect(res.status).toBe(409);
            expect((await res.json()).error.code).toBe('ALREADY_EXISTS');
        });

        it('changing the key answers 400 and changes nothing', async () => {
            fakeModel.findById.mockResolvedValue(FEATURE_FLAG);

            const res = await app.request(`/api/v1/admin/feature-flags/${FLAG_ID}`, {
                method: 'PATCH',
                headers: actorHeaders(actor),
                body: JSON.stringify({ key: 'renamed', description: 'Updated' })
            });

            expect(res.status).toBe(400);
            expect(mockFeatureFlagService.updateFlag).not.toHaveBeenCalled();
            expect(fakeModel.update).not.toHaveBeenCalled();
        });
    });
});
