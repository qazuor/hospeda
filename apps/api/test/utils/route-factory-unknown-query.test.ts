import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import { createGuestActor } from '../../src/utils/actor';
import { createRouter } from '../../src/utils/create-app';
import { createAdminRoute } from '../../src/utils/route-factory';
import { z } from '../../src/utils/zod';

it.each([
    { strict: true, grants: null, query: 'typo=x', status: 401 },
    { strict: true, grants: [], query: 'month=bad', status: 403 },
    { strict: true, grants: [], query: 'typo=x', status: 403 },
    {
        strict: true,
        grants: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
        query: 'typo=x',
        status: 400
    },
    {
        strict: true,
        grants: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
        query: 'month=bad',
        status: 400
    },
    {
        strict: true,
        grants: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
        query: 'month=2026-12',
        status: 200
    },
    {
        strict: false,
        grants: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
        query: 'typo=x',
        status: 200
    }
])('strict=$strict grants=$grants query=$query returns $status', async ({
    strict,
    grants,
    query,
    status
}) => {
    const app = createRouter();
    app.use('*', async (ctx, next) => {
        if (grants)
            ctx.set('actor', {
                id: 'b3f1d2c4-5e6a-4b7c-8d9e-0f1a2b3c4d5e',
                roles: [RoleEnum.ADMIN],
                permissions: [PermissionEnum.ACCESS_API_ADMIN, ...grants]
            });
        if (!grants) ctx.set('actor', createGuestActor());
        await next();
    });
    app.route(
        '/',
        createAdminRoute({
            method: 'get',
            path: '/insights',
            summary: 'Insights test',
            description: 'Exercises optional strict query validation.',
            tags: ['Billing'],
            requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
            rejectUnknownQuery: strict || undefined,
            requestQuery: { month: z.literal('2026-12').optional() },
            responseSchema: z.object({ ok: z.boolean() }),
            handler: async () => ({ ok: true })
        })
    );
    const response = await app.request(`/insights?${query}`);
    expect(response.status).toBe(status);
    if (status === 400)
        expect(await response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
});
