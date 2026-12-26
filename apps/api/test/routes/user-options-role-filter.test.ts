import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { UserService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../src/app';
import { actorHeaders, UA_HEADERS } from './conversations/conversation-route-fixtures';

describe('GET /api/v1/admin/users/options', () => {
    let app: ReturnType<typeof initApp>;
    const path = '/api/v1/admin/users/options';
    const headers = {
        ...UA_HEADERS,
        ...actorHeaders({ role: 'EDITOR', permissions: [PermissionEnum.ACCESS_PANEL_ADMIN] })
    };

    beforeAll(() => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('rejects an invalid role in the CSV with 400 VALIDATION_ERROR', async () => {
        const findOptions = vi.spyOn(UserService.prototype, 'findOptions');

        const response = await app.request(`${path}?roles=HOST,NOT_A_ROLE`, { headers });

        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
        expect(findOptions).not.toHaveBeenCalled();
    });

    it('passes the parsed roles and the existing lookup parameters to the service', async () => {
        const findOptions = vi.spyOn(UserService.prototype, 'findOptions').mockResolvedValue({
            data: { items: [] }
        });

        const response = await app.request(`${path}?roles=HOST,EDITOR&q=ada&limit=5`, { headers });

        expect(response.status).toBe(200);
        expect(findOptions).toHaveBeenCalledWith(expect.anything(), {
            q: 'ada',
            limit: 5,
            roles: [RoleEnum.HOST, RoleEnum.EDITOR]
        });
    });
});
