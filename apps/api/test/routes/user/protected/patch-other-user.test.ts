import { UserModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterEach, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app';
import { validateApiEnv } from '../../../../src/utils/env';

vi.mock('@repo/service-core', () => vi.importActual('@repo/service-core'));

afterEach(() => vi.restoreAllMocks());

it('rejects a read-only operator at the service without persisting the patch', async () => {
    validateApiEnv();
    const app = initApp();
    const id = 'b3f1d2c4-5e6a-4b7c-8d9e-0f1a2b3c4d5e';
    const find = vi.spyOn(UserModel.prototype, 'findById').mockImplementation(async () => {
        return { id } as Awaited<ReturnType<UserModel['findById']>>;
    });
    const update = vi.spyOn(UserModel.prototype, 'update');
    const response = await app.request(`/api/v1/protected/users/${id}`, {
        method: 'PATCH',
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            'x-mock-actor-id': 'a3f1d2c4-5e6a-4b7c-8d9e-0f1a2b3c4d5e',
            'x-mock-actor-role': RoleEnum.ADMIN,
            'x-mock-actor-permissions': JSON.stringify([
                PermissionEnum.ACCESS_API_PRIVATE,
                PermissionEnum.USER_READ_ALL
            ])
        },
        body: JSON.stringify({ displayName: 'Updated Name' })
    });
    expect(find).toHaveBeenCalled();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(update).not.toHaveBeenCalled();
});
