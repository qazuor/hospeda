import {
    billingDeadlineVersions,
    billingOptions,
    plans,
    planVersions,
    subscriptionModel,
    users
} from '@repo/db';
import {
    type LogEntry,
    registerCaptureHook,
    registerHook,
    unregisterCaptureHook,
    unregisterHook
} from '@repo/logger';
import { PaymentProviderError } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import type { BillingDeadlineValues } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { startSubscription } from '../../../src/services/billing/subscription/start-subscription.service';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    exposed,
    LEAK_PROBE_EMAIL,
    LEAK_PROBE_FRAGMENTS,
    leakyKeyWriteError
} from './support/leaky-write-error';
import { namespaceFake } from './support/payment-provider';
import { nextPlanVersionRank } from './support/plan-version-rank.js';
import { noTouristVip } from './support/tourist-vip';

const clock = { now: () => new Date('2026-10-08T20:00:00.000Z') };
const deadlines = {
    '10': { cardHours: 72, manualDays: 7 },
    '11': { noticeDays: 60, contactDays: [30, 7] },
    '12': { noticeDays: 60, contactDays: [30, 7] },
    '13': { daysBefore: [5, 1] },
    '14': { daysBefore: 7 },
    '15': { hoursRemaining: 24 },
    '16': { days: 7 },
    '17': { days: 7 },
    '18': { days: 180 },
    '19': { minutes: 60 }
} satisfies BillingDeadlineValues;

beforeAll(async () => {
    await getServiceTestDb()
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: deadlines })
        .onConflictDoNothing();
});
afterAll(closeServiceTestPool);
afterEach(unregisterCaptureHook);

async function attempt(error: PaymentProviderError, payerEmail?: string) {
    const db = getServiceTestDb();
    const [user] = await db
        .insert(users)
        .values({
            email: `provider-rejection-${crypto.randomUUID()}@example.test`,
            displayName: 'Provider rejection',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    const [plan] = await db
        .insert(plans)
        .values({
            vertical: 'accommodation',
            family: 'SINGLE',
            slug: `provider-rejection-${crypto.randomUUID()}`,
            name: 'Basic'
        })
        .returning();
    const [version] = await db
        .insert(planVersions)
        .values({
            planId: plan!.id,
            vertical: 'accommodation',
            rank: nextPlanVersionRank(),
            sellable: true,
            current: true,
            trialDays: 0,
            allowsPause: false
        })
        .returning();
    const [option] = await db
        .insert(billingOptions)
        .values({
            planVersionId: version!.id,
            cycle: 'monthly',
            amount: 100000,
            currency: 'ARS'
        })
        .returning();
    const fake = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
    vi.spyOn(fake, 'authorize').mockRejectedValueOnce(error);
    const captured: { error: unknown; extra: Record<string, unknown> }[] = [];
    registerCaptureHook((caught, extra) => captured.push({ error: caught, extra }));
    const promise = startSubscription(
        {
            userId: user!.id,
            billingOptionId: option!.id,
            returnUrl: 'https://example.test',
            payerEmail: payerEmail ?? user!.email
        },
        {
            provider: namespaceFake(fake),
            clock,
            planPolicy: async () => ({
                graceDays: 10,
                allowsPause: false,
                current: true,
                sellable: true
            }),
            beforeCancelNotice: { beforeCancel: async () => 'SENT' },
            touristVipInheritance: noTouristVip
        }
    );
    return { promise, captured, user: user! };
}

describe('TEST:1746:3 authorize rejection logging', () => {
    it.each([
        new PaymentProviderError({
            code: 'REJECTED',
            capability: 'authorize',
            message: 'Mercado Pago request failed (400)',
            cause: { status: 400, body: { message: 'invalid payer_email', error: 'bad_request' } }
        }),
        new PaymentProviderError({
            code: 'UNAVAILABLE',
            capability: 'authorize',
            message: 'Mercado Pago request failed (503)',
            cause: { status: 503, body: '' }
        })
    ])('captures the provider error and its cause', async (error) => {
        const { promise, captured, user } = await attempt(error);
        await expect(promise).rejects.toBe(error);
        const row = await subscriptionModel.findLiveCommitment({
            userId: user.id,
            vertical: 'accommodation'
        });
        expect(captured).toHaveLength(1);
        expect(captured[0]?.error).toBe(error);
        if (error.code === 'REJECTED')
            expect(error.cause).toMatchObject({ body: { message: 'invalid payer_email' } });
        expect(captured[0]?.extra.label).toContain(row?.subscription.id);
    });
});

describe('TEST:1968 transient authorize failures', () => {
    const throttled = () =>
        new PaymentProviderError({
            code: 'UNAVAILABLE',
            capability: 'authorize',
            message: 'Mercado Pago request failed (429)',
            cause: { status: 429, body: { message: 'local_rate_limited' } },
            transient: { kind: 'RATE_LIMITED' }
        });
    const outage = () =>
        new PaymentProviderError({
            code: 'UNAVAILABLE',
            capability: 'authorize',
            message: 'Mercado Pago request failed (502)',
            cause: { status: 502, body: '' },
            transient: { kind: 'UNAVAILABLE' }
        });

    it.each([
        ['429', throttled],
        ['5xx', outage]
    ])('captures a %s to Sentry so a sustained outage is visible', async (_label, build) => {
        const error = build();
        const { promise, captured } = await attempt(error);
        await expect(promise).rejects.toBe(error);
        expect(captured).toHaveLength(1);
        expect(captured[0]?.error).toBe(error);
    });

    it('completes the creation key after a 429 so the next attempt can recreate', async () => {
        const { promise, user } = await attempt(throttled());
        await expect(promise).rejects.toBeInstanceOf(PaymentProviderError);
        const row = await subscriptionModel.findLiveCommitment({
            userId: user.id,
            vertical: 'accommodation'
        });
        expect(row?.subscription.status).toBe('PENDING_AUTHORIZATION');
        expect(row?.providerLink).toBeNull();
        expect(row?.idempotencyKey?.completedAt).not.toBeNull();
        // HOS-1976: a throttle is recorded distinctly from a real provider rejection.
        expect(row?.idempotencyKey?.result).toEqual({
            outcome: 'THROTTLED_BY_PROVIDER',
            code: 'RATE_LIMITED',
            // HOS-2728: the email it was sent with, a lookup input for the creations sweep
            payerEmail: user.email
        });
    });

    it('still records a real 4xx rejection as REJECTED_BY_PROVIDER', async () => {
        const rejection = new PaymentProviderError({
            code: 'REJECTED',
            capability: 'authorize',
            message: 'Mercado Pago request failed (400)',
            cause: { status: 400, body: { message: 'invalid payer_email' } }
        });
        const { promise, user } = await attempt(rejection);
        await expect(promise).rejects.toBe(rejection);
        const row = await subscriptionModel.findLiveCommitment({
            userId: user.id,
            vertical: 'accommodation'
        });
        expect(row?.idempotencyKey?.result).toEqual({
            outcome: 'REJECTED_BY_PROVIDER',
            code: 'REJECTED',
            payerEmail: user.email
        });
    });

    it('keeps the creation key open after a 5xx because the outcome is unknown', async () => {
        const { promise, user } = await attempt(outage());
        await expect(promise).rejects.toBeInstanceOf(PaymentProviderError);
        const row = await subscriptionModel.findLiveCommitment({
            userId: user.id,
            vertical: 'accommodation'
        });
        expect(row?.subscription.status).toBe('PENDING_AUTHORIZATION');
        expect(row?.idempotencyKey?.completedAt).toBeNull();
    });
});

describe('TEST:2728:3 a measured refusal keeps its cause on the creation key', () => {
    it('stores PAYER_EMAIL_NOT_ACCEPTED next to the rejection, still recreatable by S1', async () => {
        // Arrange: the adapter classified the measured RP21 message
        const rejection = new PaymentProviderError({
            code: 'REJECTED',
            capability: 'authorize',
            message: 'Mercado Pago request failed (400)',
            cause: {
                status: 400,
                body: { message: 'Both payer and collector must be real or test users' }
            },
            authorizationRefusal: 'PAYER_EMAIL_NOT_ACCEPTED'
        });

        // Act
        const { promise, user } = await attempt(rejection);
        await expect(promise).rejects.toBe(rejection);

        // Assert
        const row = await subscriptionModel.findLiveCommitment({
            userId: user.id,
            vertical: 'accommodation'
        });
        expect(row?.providerLink).toBeNull();
        expect(row?.idempotencyKey?.completedAt).not.toBeNull();
        expect(row?.idempotencyKey?.result).toEqual({
            outcome: 'REJECTED_BY_PROVIDER',
            code: 'REJECTED',
            refusal: 'PAYER_EMAIL_NOT_ACCEPTED',
            payerEmail: user.email
        });
    });
});

describe('HOS-2728 a failed key-result write never exposes the payer email', () => {
    afterEach(() => unregisterHook('hos-2728-key-write-leak'));

    it('rethrows a sanitized error and no log or capture carries any part of the email', async () => {
        // Arrange: the refusal is recorded, but the key update times out
        const entries: LogEntry[] = [];
        registerHook('hos-2728-key-write-leak', (entry) => {
            entries.push(entry);
        });
        vi.spyOn(subscriptionModel, 'recordCreationRejected').mockRejectedValueOnce(
            leakyKeyWriteError({ payerEmail: LEAK_PROBE_EMAIL })
        );
        const rejection = new PaymentProviderError({
            code: 'REJECTED',
            capability: 'authorize',
            message: 'Mercado Pago request failed (400)',
            authorizationRefusal: 'PAYER_EMAIL_NOT_ACCEPTED'
        });

        // Act
        const { promise, captured } = await attempt(rejection, LEAK_PROBE_EMAIL);
        const thrown = await promise.then(
            () => null,
            (error: unknown) => error
        );

        // Assert: the operation and SQLSTATE survive, nothing of the address does
        expect(thrown).toMatchObject({
            reason: 'CREATION_KEY_WRITE_FAILED',
            message:
                'Creation key write failed (operation: recordCreationRejected, sqlstate: 57014)'
        });
        const seen = exposed({ thrown, entries, captured });
        for (const fragment of LEAK_PROBE_FRAGMENTS) expect(seen).not.toContain(fragment);
    });
});
