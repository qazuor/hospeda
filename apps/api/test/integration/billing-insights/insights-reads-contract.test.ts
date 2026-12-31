import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import { seedInsightsPrincipal } from '../../../../../packages/service-core/test/integration/services/support/insights-fixtures';
import { createErrorHandler } from '../../../src/middlewares/response';
import { adminBillingInsightsRoutes } from '../../../src/routes/billing-insights/admin';
import { auditInsightsRead } from '../../../src/routes/billing-insights/admin/insights-read-audit';
import { adminSubscriptionOverviewRoute } from '../../../src/routes/billing-subscription/admin/subscription-browse';
import { createGuestActor, getActorFromContext } from '../../../src/utils/actor';
import { AuditEventType, auditLog } from '../../../src/utils/audit-logger';
import { createRouter } from '../../../src/utils/create-app';
import { createAdminRoute } from '../../../src/utils/route-factory';
import { z } from '../../../src/utils/zod';
import { setupInsightsRouteDb, withInsightsRows } from './insights-route-fixture';

setupInsightsRouteDb();

vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/audit-logger')>()),
    auditLog: vi.fn()
}));

// The shared contract starts with a fixture. Each production read adds a case.
it.each([
    { path: '/fixture', resourceType: 'billingInsightsFixture', query: 'month=2026-12' },
    { path: '/mrr', resourceType: 'billingInsightsMrr', query: '' },
    { path: '/movement', resourceType: 'billingInsightsMovement', query: 'month=2026-12' },
    { path: '/trials', resourceType: 'billingInsightsTrials', query: 'window=7d' },
    { path: '/trials/conversion', resourceType: 'billingInsightsTrialConversion', query: '' },
    { path: '/collected', resourceType: 'billingInsightsCollected', query: 'month=2025-12' },
    { path: '/expected', resourceType: 'billingInsightsExpected', query: '' },
    { path: '/projection', resourceType: 'billingInsightsProjection', query: '' },
    { path: '/unpaid', resourceType: 'billingInsightsUnpaid', query: 'state=overdue' },
    {
        path: '/subscribers',
        resourceType: 'billingInsightsSubscribers',
        query: 'includeInternal=false'
    },
    { path: '/subscribers/summary', resourceType: 'billingInsightsSubscribersSummary', query: '' },
    {
        path: '/charges',
        resourceType: 'billingInsightsCharges',
        query: 'pageSize=1&q=contract-fixture'
    }
])('$path authenticates, validates, and audits only successful reads', async ({
    path,
    resourceType,
    query
}) => {
    const app = createRouter();
    app.onError(createErrorHandler());
    const actorId = 'a3f1d2c4-5e6a-4b7c-8d9e-0f1a2b3c4d5e';
    app.use('*', async (ctx, next) => {
        const mode = ctx.req.header('x-fixture-actor');
        ctx.set(
            'actor',
            mode
                ? {
                      id: actorId,
                      roles: [RoleEnum.ADMIN],
                      permissions:
                          mode === 'allowed'
                              ? [
                                    PermissionEnum.ACCESS_API_ADMIN,
                                    PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
                                ]
                              : [PermissionEnum.ACCESS_API_ADMIN]
                  }
                : createGuestActor()
        );
        await next();
    });
    app.route('/', adminBillingInsightsRoutes);
    if (path === '/fixture')
        app.route(
            '/',
            createAdminRoute({
                method: 'get',
                path,
                summary: 'Contract fixture',
                description: 'Exercises the shared insights read contract.',
                tags: ['Billing'],
                requiredPermissions: [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
                rejectUnknownQuery: true,
                requestQuery: { month: z.literal('2026-12') },
                responseSchema: z.object({ ok: z.boolean() }),
                handler: async (ctx) => {
                    auditInsightsRead({ actor: getActorFromContext(ctx), resourceType });
                    return { ok: true };
                }
            })
        );
    const reads = vi.mocked(auditLog);
    reads.mockClear();
    for (const [mode, search, status] of [
        ['', 'typo=x', 401],
        ['denied', 'typo=x', 403],
        ['allowed', 'month=bad', 400],
        ['allowed', query ? `${query}&typo=x` : 'typo=x', 400],
        ['allowed', query, 200]
    ] as const) {
        const response = await app.request(`${path}?${search}`, {
            headers: { 'x-fixture-actor': mode }
        });
        expect(response.status).toBe(status);
        if (status === 400 || status === 403) {
            expect(await response.json()).toMatchObject({
                error: { code: status === 400 ? 'VALIDATION_ERROR' : 'FORBIDDEN' }
            });
        }
    }
    const billingReads = reads.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.auditEvent === AuditEventType.BILLING_READ);
    expect(billingReads).toEqual([
        {
            auditEvent: AuditEventType.BILLING_READ,
            actorId,
            resourceType,
            resourceId: 'list',
            metadata: { subjectId: null }
        }
    ]);
});

it('validates overview query after authorization and audits the successful read', async () => {
    await withInsightsRows(async (tx) => {
        const subscription = await seedInsightsPrincipal(tx);
        const app = createRouter();
        app.onError(createErrorHandler());
        app.use('*', async (ctx, next) => {
            const mode = ctx.req.header('x-fixture-actor');
            ctx.set(
                'actor',
                mode
                    ? {
                          id: subscription.userId,
                          roles: [RoleEnum.ADMIN],
                          permissions:
                              mode === 'allowed'
                                  ? [
                                        PermissionEnum.ACCESS_API_ADMIN,
                                        PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
                                    ]
                                  : [PermissionEnum.ACCESS_API_ADMIN]
                      }
                    : createGuestActor()
            );
            await next();
        });
        app.route('/', adminSubscriptionOverviewRoute);
        const path = `/${subscription.id}/overview`;
        vi.mocked(auditLog).mockClear();
        for (const [mode, status] of [
            ['', 401],
            ['denied', 403],
            ['allowed', 400]
        ] as const) {
            const response = await app.request(`${path}?typo=x`, {
                headers: { 'x-fixture-actor': mode }
            });
            expect(response.status).toBe(status);
        }
        expect(auditLog).not.toHaveBeenCalledWith(
            expect.objectContaining({ auditEvent: AuditEventType.BILLING_READ })
        );
        expect(
            (await app.request(path, { headers: { 'x-fixture-actor': 'allowed' } })).status
        ).toBe(200);
        expect(auditLog).toHaveBeenCalledWith(
            expect.objectContaining({
                auditEvent: AuditEventType.BILLING_READ,
                actorId: subscription.userId,
                resourceId: subscription.id
            })
        );
    });
});
