/**
 * HOS-3799 (AC-F7b-5.3): `GET /api/v1/admin/users/{id}/role-history` through the mounted app.
 * The query itself runs against PostgreSQL in `packages/service-core`
 * (`test/integration/services/user-role-history.test.ts`).
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { listUserRoleHistory } = vi.hoisted(() => ({ listUserRoleHistory: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    listUserRoleHistory
}));

import { initApp } from '../../../src/app';
import type { AppOpenAPI } from '../../../src/types';

const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const PATH = `/api/v1/admin/users/${TARGET_ID}/role-history`;

const entry = (index: number, by: { id: string; name: string } | null) => ({
    id: `33333333-3333-4333-8333-33333333333${index}`,
    role: 'HOST',
    action: index === 1 ? 'revoke' : 'grant',
    at: new Date(`2026-0${4 - index}-01T12:00:00.000Z`),
    by,
    reason: by ? null : 'signup'
});

describe('GET /api/v1/admin/users/{id}/role-history', () => {
    let app: AppOpenAPI;

    const request = (input: { readonly path?: string; readonly permissions?: string[] } = {}) =>
        app.request(input.path ?? PATH, {
            headers: {
                'user-agent': 'vitest',
                ...(input.permissions
                    ? {
                          authorization: 'Bearer mock-token',
                          'x-mock-actor-id': ADMIN_ID,
                          'x-mock-actor-role': 'ADMIN',
                          'x-mock-actor-permissions': JSON.stringify([
                              'access.panelAdmin',
                              ...input.permissions
                          ])
                      }
                    : {})
            }
        });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        listUserRoleHistory.mockReset();
        listUserRoleHistory.mockResolvedValue({
            data: { items: [entry(1, { id: ADMIN_ID, name: 'Ana' }), entry(2, null)], total: 5 }
        });
    });

    it('returns the page in the order it was read, with a null author for the system', async () => {
        const response = await request({
            path: `${PATH}?page=2&pageSize=2`,
            permissions: ['user.read.all']
        });

        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(listUserRoleHistory).toHaveBeenCalledWith({
            userId: TARGET_ID,
            page: 2,
            pageSize: 2
        });
        expect(data.items).toEqual([
            {
                ...entry(1, { id: ADMIN_ID, name: 'Ana' }),
                at: '2026-03-01T12:00:00.000Z'
            },
            { ...entry(2, null), at: '2026-02-01T12:00:00.000Z' }
        ]);
        expect(data.pagination).toMatchObject({ page: 2, pageSize: 2, total: 5, totalPages: 3 });
    });

    it('answers 403 without user.read.all, even with user.update.roles', async () => {
        const response = await request({ permissions: ['user.update.roles'] });

        expect(response.status).toBe(403);
        expect(listUserRoleHistory).not.toHaveBeenCalled();
    });

    it('answers 401 to a guest and 400 to a malformed id', async () => {
        expect((await request()).status).toBe(401);
        const malformed = await request({
            path: '/api/v1/admin/users/abc/role-history',
            permissions: ['user.read.all']
        });
        expect(malformed.status).toBe(400);
        expect(listUserRoleHistory).not.toHaveBeenCalled();
    });

    it('answers 404 when the person does not exist', async () => {
        listUserRoleHistory.mockResolvedValue({
            error: { code: 'NOT_FOUND', message: 'User not found' }
        });

        const response = await request({ permissions: ['user.read.all'] });

        expect(response.status).toBe(404);
        expect((await response.json()).error.code).toBe('NOT_FOUND');
    });
});
