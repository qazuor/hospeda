/**
 * P-017 — `POST /protected/billing-subscription/:id/cancellation` tells whether the provider
 * confirmed that the old charge is cut, so the web never opens a new signup on top of it.
 */
import { RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { protectedCancelSubscriptionRoute } from '../../../src/routes/billing-subscription/cancellation';
import type { AppBindings } from '../../../src/types';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const SUBSCRIPTION_ID = '33333333-3333-4333-8333-333333333333';
const ENDED = new Date('2026-12-27T12:00:00.000Z');

const mocks = vi.hoisted(() => ({ cancelDirectSubscription: vi.fn(), readSubscription: vi.fn() }));

// The global database mock does not carry the status vocabulary the route dispatches on.
vi.mock('@repo/db', async () => {
    const { createDbMock } = await import('../../helpers/mocks/db-mock');
    return { ...createDbMock(), SUBSCRIPTION_STATUSES: ['SUSPENDED'] };
});
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    cancelDirectSubscription: mocks.cancelDirectSubscription
}));
vi.mock('../../../src/routes/billing-subscription/read-subscription', () => ({
    readSubscription: mocks.readSubscription
}));
vi.mock('../../../src/routes/billing-subscription/cancellation-ports', () => ({
    buildSelfCancellationPorts: () => ({})
}));

const cancel = async () => {
    const app = new Hono<AppBindings>();
    app.use('*', (c, next) => {
        c.set('actor', {
            id: OWNER_ID,
            roles: [RoleEnum.USER],
            permissions: [],
            emailVerified: true
        });
        return next();
    });
    app.route('/', protectedCancelSubscriptionRoute);
    const response = await app.request(`/${SUBSCRIPTION_ID}/cancellation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'user-agent': 'vitest' }
    });
    return { status: response.status, body: (await response.json()) as { data: unknown } };
};

describe('POST /protected/billing-subscription/:id/cancellation', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.readSubscription.mockResolvedValue({
            subjectId: OWNER_ID,
            row: { status: 'SUSPENDED' }
        });
    });

    it.each([
        true,
        false
    ])('answers chargesStopped %s as the service resolved it', async (value) => {
        mocks.cancelDirectSubscription.mockResolvedValue({
            outcome: 'CANCELLED',
            serviceEndedAt: ENDED,
            chargesStopped: value
        });

        const { status, body } = await cancel();

        expect(status).toBe(200);
        expect(body.data).toEqual({
            subscriptionId: SUBSCRIPTION_ID,
            outcome: 'CANCELLED',
            serviceEndsAt: ENDED.toISOString(),
            chargesStopped: value
        });
    });

    it('claims nothing about the charge when it was already cancelled', async () => {
        mocks.cancelDirectSubscription.mockResolvedValue({
            outcome: 'ALREADY_CANCELLED',
            serviceEndedAt: ENDED
        });

        expect((await cancel()).body.data).not.toHaveProperty('chargesStopped');
    });
});
