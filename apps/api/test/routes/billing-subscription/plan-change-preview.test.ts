/**
 * P-133 / P-134 — `GET /protected/billing-subscription/:id/plan-change-preview` tells the owner
 * the path, amount and date of a change, and answers 404 for somebody else's subscription.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { protectedBillingSubscriptionReadRoutes } from '../../../src/routes/billing-subscription/index';
import type { AppBindings } from '../../../src/types';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const SUBSCRIPTION_ID = '33333333-3333-4333-8333-333333333333';
const OPTION_ID = '77777777-7777-4777-8777-777777777777';

const mocks = vi.hoisted(() => ({ previewPlanChange: vi.fn(), readSubscription: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    previewPlanChange: mocks.previewPlanChange
}));
vi.mock('../../../src/routes/billing-subscription/read-subscription', () => ({
    readSubscription: mocks.readSubscription
}));
vi.mock('../../../src/utils/clock', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/clock')>()),
    getClock: () => ({ clock: { now: () => new Date('2026-12-27T12:00:00.000Z') } })
}));

const request = (query = `?billingOptionId=${OPTION_ID}`) => {
    const app = new Hono<AppBindings>();
    app.use('*', (c, next) => {
        c.set('actor', {
            id: OWNER_ID,
            roles: [RoleEnum.USER],
            permissions: [PermissionEnum.BILLING_VIEW_OWN],
            emailVerified: true
        });
        return next();
    });
    app.route('/api/v1/protected/billing-subscription', protectedBillingSubscriptionReadRoutes);
    return app.request(
        `/api/v1/protected/billing-subscription/${SUBSCRIPTION_ID}/plan-change-preview${query}`,
        { headers: { 'Content-Type': 'application/json', 'user-agent': 'vitest' } }
    );
};

describe('GET /protected/billing-subscription/:id/plan-change-preview', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.readSubscription.mockResolvedValue({ subjectId: OWNER_ID });
    });

    it.each([
        [
            {
                outcome: 'SUCCESSION',
                amountMinor: 6500000,
                firstChargeAt: new Date('2027-01-20T10:00:00.000Z')
            },
            {
                outcome: 'SUCCESSION',
                amountMinor: 6500000,
                firstChargeAt: '2027-01-20T10:00:00.000Z'
            }
        ],
        [
            {
                outcome: 'DOWNGRADE',
                amountMinor: 1800000,
                effectiveAt: new Date('2027-01-13T10:00:00.000Z'),
                listingsToUnpublish: 2
            },
            {
                outcome: 'DOWNGRADE',
                amountMinor: 1800000,
                effectiveAt: '2027-01-13T10:00:00.000Z',
                listingsToUnpublish: 2
            }
        ],
        [{ outcome: 'UNAVAILABLE' }, { outcome: 'UNAVAILABLE' }],
        [
            {
                outcome: 'UNAVAILABLE',
                fromCommonPlan: true,
                availableFrom: new Date('2027-01-13T10:00:00.000Z')
            },
            {
                outcome: 'UNAVAILABLE',
                fromCommonPlan: true,
                availableFrom: '2027-01-13T10:00:00.000Z'
            }
        ]
    ])('answers the owner the $outcome preview', async (preview, expected) => {
        mocks.previewPlanChange.mockResolvedValue(preview);

        const response = await request();
        const body = (await response.json()) as { data: unknown };

        expect(response.status).toBe(200);
        expect(body.data).toEqual(expected);
        expect(mocks.previewPlanChange).toHaveBeenCalledWith(
            { userId: OWNER_ID, subscriptionId: SUBSCRIPTION_ID, billingOptionId: OPTION_ID },
            {
                clock: expect.anything(),
                changeDirection: expect.any(Function),
                limitAfterPlanChange: expect.any(Function)
            }
        );
    });

    it('answers 404 for a subscription of somebody else, before previewing', async () => {
        mocks.readSubscription.mockResolvedValue({
            subjectId: '99999999-9999-4999-8999-999999999999'
        });

        expect((await request()).status).toBe(404);
        expect(mocks.previewPlanChange).not.toHaveBeenCalled();
    });

    it('refuses a request without a destination', async () => {
        expect((await request('')).status).toBe(400);
        expect(mocks.previewPlanChange).not.toHaveBeenCalled();
    });
});
