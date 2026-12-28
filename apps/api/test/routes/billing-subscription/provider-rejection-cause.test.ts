/**
 * HOS-2728: the API tells why the provider refused to create a signup's authorization.
 *
 * - `POST /protected/billing/subscriptions` keeps its `422 PROVIDER_REJECTED` and adds
 *   `details.cause`: `PAYER_EMAIL_NOT_ACCEPTED` only for the measured refusal (RP21), else
 *   `CREATION_FAILED`.
 * - `GET /protected/billing-subscription/` carries `pendingAuthorization.rejection` through the
 *   response schema, which would otherwise strip it.
 *
 * @module test/routes/billing-subscription/provider-rejection-cause
 */

import { PaymentProviderError } from '@repo/payments';
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { Hono } from 'hono';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    protectedBillingSubscriptionReadRoutes,
    protectedBillingSubscriptionRoutes
} from '../../../src/routes/billing-subscription/index';
import type { AppBindings } from '../../../src/types';
import { injectClock } from '../../../src/utils/clock';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const SUBSCRIPTION_ID = '33333333-3333-4333-8333-333333333333';
const OPTION_ID = '77777777-7777-4777-8777-777777777777';

const mocks = vi.hoisted(() => ({
    startSubscription: vi.fn(),
    readOwnPlanState: vi.fn(),
    readOwnDeclinedSignups: vi.fn(),
    readLiveGrantAnchors: vi.fn(),
    readOwnEndedSubscriptions: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    startSubscription: mocks.startSubscription,
    readOwnPlanState: mocks.readOwnPlanState,
    readLiveGrantAnchors: mocks.readLiveGrantAnchors,
    readOwnEndedSubscriptions: mocks.readOwnEndedSubscriptions
}));
vi.mock('../../../src/routes/billing-subscription/read-own-declined-signups', () => ({
    readOwnDeclinedSignups: mocks.readOwnDeclinedSignups
}));
vi.mock('../../../src/utils/payment-provider', () => ({
    getPaymentProvider: () => ({})
}));

/** Both billing routers behind a fixed, permitted owner. */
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
    result.route('/api/v1/protected/billing-subscription', protectedBillingSubscriptionReadRoutes);
    return result;
}

function refusal(authorizationRefusal?: 'PAYER_EMAIL_NOT_ACCEPTED' | 'PAYER_SITE_MISMATCH') {
    return new PaymentProviderError({
        code: 'REJECTED',
        capability: 'authorize',
        message: 'Mercado Pago request failed (400)',
        ...(authorizationRefusal ? { authorizationRefusal } : {})
    });
}

async function startSignup() {
    const response = await app().request('/api/v1/protected/billing/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'user-agent': 'vitest' },
        body: JSON.stringify({ billingOptionId: OPTION_ID, payerEmail: 'payer@example.test' })
    });
    return {
        status: response.status,
        body: (await response.json()) as { error?: Record<string, unknown> }
    };
}

describe('TEST:2728:5 the signup 422 says why the provider refused', () => {
    beforeAll(() => {
        injectClock({ clock: { now: () => new Date('2026-12-06T12:00:00.000Z') } });
    });
    afterEach(() => {
        vi.clearAllMocks();
    });

    it('answers PAYER_EMAIL_NOT_ACCEPTED for the measured refusal', async () => {
        // Arrange
        mocks.startSubscription.mockRejectedValue(refusal('PAYER_EMAIL_NOT_ACCEPTED'));

        // Act
        const { status, body } = await startSignup();

        // Assert
        expect(status).toBe(422);
        expect(body.error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'PROVIDER_REJECTED',
            details: { cause: 'PAYER_EMAIL_NOT_ACCEPTED' }
        });
    });

    it('HOS-3021: answers PAYER_SITE_MISMATCH for an email of another country', async () => {
        // Arrange
        mocks.startSubscription.mockRejectedValue(refusal('PAYER_SITE_MISMATCH'));

        // Act
        const { status, body } = await startSignup();

        // Assert
        expect(status).toBe(422);
        expect(body.error).toMatchObject({
            reason: 'PROVIDER_REJECTED',
            details: { cause: 'PAYER_SITE_MISMATCH' }
        });
    });

    it('answers CREATION_FAILED for an unmeasured refusal, never the email', async () => {
        // Arrange
        mocks.startSubscription.mockRejectedValue(refusal());

        // Act
        const { status, body } = await startSignup();

        // Assert
        expect(status).toBe(422);
        expect(body.error).toMatchObject({
            reason: 'PROVIDER_REJECTED',
            details: { cause: 'CREATION_FAILED' }
        });
    });
});

describe('TEST:2728:6 Mi suscripcion carries the refused creation to the card', () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it('keeps pendingAuthorization.rejection through the response schema', async () => {
        // Arrange
        const rejection = {
            cause: 'PAYER_EMAIL_NOT_ACCEPTED',
            payerEmail: 'payer@example.test',
            billingOptionId: OPTION_ID
        };
        mocks.readOwnPlanState.mockResolvedValue({
            subscriptions: [
                {
                    id: SUBSCRIPTION_ID,
                    predecessorId: null,
                    vertical: 'accommodation',
                    status: 'PENDING_AUTHORIZATION',
                    paymentMethod: 'CARD',
                    serviceEndsAt: null,
                    graceEndsAt: null,
                    createdAt: new Date('2026-12-06T10:00:00.000Z'),
                    planVersionId: '66666666-6666-4666-8666-666666666666',
                    plan: {
                        slug: 'owner-pro',
                        name: 'owner-pro',
                        amount: 1000,
                        currency: 'ARS',
                        cycle: 'monthly'
                    },
                    nextCharge: null,
                    paidAfterCancellation: null,
                    pause: null,
                    promo: null,
                    liveCourtesyMonths: 0,
                    scheduledChange: null,
                    pendingAuthorization: {
                        state: 'unavailable',
                        cancellable: true,
                        checkoutUrl: null,
                        windowEndsAt: '2026-12-09T10:00:00.000Z',
                        rejection
                    },
                    succession: null
                }
            ],
            deferredCourtesies: []
        });
        mocks.readOwnDeclinedSignups.mockResolvedValue({ retry: [], expired: [] });
        mocks.readLiveGrantAnchors.mockResolvedValue([]);
        mocks.readOwnEndedSubscriptions.mockResolvedValue([]);

        // Act
        const response = await app().request('/api/v1/protected/billing-subscription', {
            headers: { 'Content-Type': 'application/json', 'user-agent': 'vitest' }
        });
        const body = (await response.json()) as {
            data: { subscriptions: { pendingAuthorization: { rejection?: unknown } }[] };
        };

        // Assert
        expect(response.status).toBe(200);
        expect(body.data.subscriptions[0]?.pendingAuthorization.rejection).toEqual(rejection);
    });
});

describe('HOS-3587 the signup says why an agreement refuses it', () => {
    beforeAll(() => {
        injectClock({ clock: { now: () => new Date('2026-12-26T12:00:00.000Z') } });
    });
    afterEach(() => {
        vi.clearAllMocks();
    });

    it.each([
        ['VERTICAL_IN_AGREEMENT', ServiceErrorCode.ALREADY_EXISTS, 409],
        ['AGREEMENT_TOURIST_VIP_REDUNDANT', ServiceErrorCode.VALIDATION_ERROR, 422]
    ] as const)('answers %s as %s %i', async (reason, code, expectedStatus) => {
        mocks.startSubscription.mockRejectedValue(
            new ServiceError(code, reason, undefined, reason)
        );

        const { status, body } = await startSignup();

        expect(status).toBe(expectedStatus);
        expect(body.error).toMatchObject({ code, reason });
    });
});
