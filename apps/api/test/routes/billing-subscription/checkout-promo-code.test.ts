/**
 * HOS-3104: the checkout takes a promo code and answers its refusals like the
 * redeem route.
 *
 * - `promoCode` in the body reaches `startSubscription`; an absent one is not sent.
 * - A refused code answers the promo status and `reason` (404 not found, 409 not
 *   combinable, 422 below the provider floor), never a 500.
 */
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { PromoRedemptionReason, ServiceError } from '@repo/service-core';
import { Hono } from 'hono';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { protectedBillingSubscriptionRoutes } from '../../../src/routes/billing-subscription/index';
import type { AppBindings } from '../../../src/types';
import { injectClock } from '../../../src/utils/clock';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const OPTION_ID = '77777777-7777-4777-8777-777777777777';

const mocks = vi.hoisted(() => ({ startSubscription: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    startSubscription: mocks.startSubscription
}));
vi.mock('../../../src/utils/payment-provider', () => ({
    getPaymentProvider: () => ({})
}));

function app() {
    const result = new Hono<AppBindings>();
    result.use('*', (c, next) => {
        c.set('actor', {
            id: OWNER_ID,
            roles: [RoleEnum.USER],
            permissions: [PermissionEnum.BILLING_VIEW_OWN],
            emailVerified: true
        });
        return next();
    });
    result.route('/api/v1/protected/billing/subscriptions', protectedBillingSubscriptionRoutes);
    return result;
}

async function checkout(body: Record<string, unknown>) {
    const response = await app().request('/api/v1/protected/billing/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'user-agent': 'vitest' },
        body: JSON.stringify({
            billingOptionId: OPTION_ID,
            payerEmail: 'payer@example.test',
            ...body
        })
    });
    return {
        status: response.status,
        body: (await response.json()) as { error?: Record<string, unknown> }
    };
}

describe('HOS-3104 promo code at checkout', () => {
    beforeAll(() => {
        injectClock({ clock: { now: () => new Date('2026-12-16T12:00:00.000Z') } });
    });
    afterEach(() => {
        vi.clearAllMocks();
    });

    it('passes the typed code to startSubscription', async () => {
        // Arrange
        mocks.startSubscription.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'stop', undefined, 'PROMO_CODE_NOT_FOUND')
        );

        // Act
        await checkout({ promoCode: '  VERANO20  ' });

        // Assert
        expect(mocks.startSubscription.mock.calls[0]?.[0]).toMatchObject({
            userId: OWNER_ID,
            billingOptionId: OPTION_ID,
            promoCode: 'VERANO20'
        });
    });

    it('sends no promoCode key when none was typed', async () => {
        // Arrange
        mocks.startSubscription.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'stop', undefined, 'PROMO_CODE_NOT_FOUND')
        );

        // Act
        await checkout({});

        // Assert
        expect(Object.hasOwn(mocks.startSubscription.mock.calls[0]?.[0] ?? {}, 'promoCode')).toBe(
            false
        );
    });

    it.each([
        [PromoRedemptionReason.PROMO_CODE_NOT_FOUND, ServiceErrorCode.NOT_FOUND, 404],
        [PromoRedemptionReason.PROMO_NOT_COMBINABLE, ServiceErrorCode.ALREADY_EXISTS, 409],
        [PromoRedemptionReason.PROMO_BELOW_PROVIDER_MINIMUM, ServiceErrorCode.VALIDATION_ERROR, 422]
    ] as const)('answers %s with %s %i', async (reason, code, status) => {
        // Arrange
        mocks.startSubscription.mockRejectedValue(
            new ServiceError(code, 'refused', undefined, reason)
        );

        // Act
        const result = await checkout({ promoCode: 'X1' });

        // Assert
        expect(result.status).toBe(status);
        expect(result.body.error?.code).toBe(code);
        expect(result.body.error?.reason).toBe(reason);
    });
});
