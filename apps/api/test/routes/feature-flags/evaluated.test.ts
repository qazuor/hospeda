/**
 * The flags the admin panel asks for (HOS-3696, AC-F3-6.10). The real service runs
 * over a fake model, through the real app, its permission gate and its envelope.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { clearFeatureFlagCache } from '@repo/service-core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';

const { model } = vi.hoisted(() => ({
    model: { findAllForEvaluation: vi.fn(), findById: vi.fn() }
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        FeatureFlagService: vi.fn().mockImplementation(function () {
            return new actual.FeatureFlagService(model as never);
        })
    };
});

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));

const PATH = '/api/v1/admin/feature-flags/evaluated';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_USER_ID = '33333333-3333-4333-8333-333333333333';
const PANEL = [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.ACCESS_PANEL_ADMIN];

const row = (key: string, overrides: Record<string, unknown> = {}) => ({
    key,
    enabled: false,
    isActive: true,
    forceOnUserIds: [],
    forceOffUserIds: [],
    enabledForRoles: [],
    ...overrides
});

const ROWS = [
    row('feedback-widget', { enabled: true, isActive: false }),
    row('for-user', { forceOnUserIds: [USER_ID] }),
    row('for-role', { enabledForRoles: [RoleEnum.EDITOR] })
];

describe('GET /api/v1/admin/feature-flags/evaluated', () => {
    let app: AppOpenAPI;

    const get = (actor?: { id: string; role: RoleEnum; permissions: PermissionEnum[] }) =>
        app.request(PATH, {
            headers: {
                'user-agent': 'vitest',
                accept: 'application/json',
                ...(actor && {
                    'x-mock-actor-id': actor.id,
                    'x-mock-actor-role': actor.role,
                    'x-mock-actor-permissions': JSON.stringify(actor.permissions)
                })
            }
        });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearFeatureFlagCache();
        model.findAllForEvaluation.mockReset().mockResolvedValue(ROWS);
        model.findById.mockReset();
    });

    it('should answer whoever opens the panel, without FEATURE_FLAG_MANAGE', async () => {
        const mine = await get({ id: USER_ID, role: RoleEnum.EDITOR, permissions: PANEL });
        const theirs = await get({ id: OTHER_USER_ID, role: RoleEnum.ADMIN, permissions: PANEL });

        expect(mine.status).toBe(200);
        expect((await mine.json()).data).toStrictEqual({
            'feedback-widget': false,
            'accommodation-families': false,
            'for-user': true,
            'for-role': true
        });
        expect((await theirs.json()).data).toStrictEqual({
            'feedback-widget': false,
            'accommodation-families': false,
            'for-user': false,
            'for-role': false
        });
    });

    it('should never be read as the id of a flag', async () => {
        await get({ id: USER_ID, role: RoleEnum.ADMIN, permissions: PANEL });

        expect(model.findAllForEvaluation).toHaveBeenCalledOnce();
        expect(model.findById).not.toHaveBeenCalled();
    });

    it('should expose neither the users nor the roles of a flag, and forbid storing it', async () => {
        const res = await get({ id: OTHER_USER_ID, role: RoleEnum.ADMIN, permissions: PANEL });
        const body = await res.text();

        expect(body).not.toContain(USER_ID);
        expect(body).not.toContain(RoleEnum.EDITOR);
        expect(res.headers.get('Cache-Control')).toContain('no-store');
    });

    it('should answer 403 to somebody with API access who cannot open the panel', async () => {
        const res = await get({
            id: USER_ID,
            role: RoleEnum.ADMIN,
            permissions: [PermissionEnum.ACCESS_API_ADMIN]
        });

        expect(res.status).toBe(403);
        expect(model.findAllForEvaluation).not.toHaveBeenCalled();
    });

    it('should answer 401 without a session', async () => {
        expect((await get()).status).toBe(401);
    });
});
