/**
 * HOS-2728: S40 abandons an attempt whose newest creation the provider refused. Nothing exists
 * at the provider after a 4xx (or a 429), so S40 must neither read nor cancel anything there,
 * and a retry that minted a new key first keeps the row.
 */
import {
    billingDeadlineVersions,
    domainEvent,
    eq,
    getDb,
    reconciliationInventoryModel,
    subscriptionModel,
    subscriptions,
    users
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import type { BillingDeadlineValues } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cancelPendingAttempt } from '../../../src/services/billing/subscription/cancel-pending-attempt.service';
import { startSubscription } from '../../../src/services/billing/subscription/start-subscription.service';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers';
import { namespaceFake } from './support/payment-provider';
import { nextPlanVersionRank } from './support/plan-version-rank.js';
import { noTouristVip } from './support/tourist-vip.ts';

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

/** A user with a sellable monthly option of a fresh accommodation plan. */
async function seedChoice() {
    const [user] = await getServiceTestDb()
        .insert(users)
        .values({
            email: `hos-2728-${crypto.randomUUID()}@example.test`,
            displayName: 'HOS-2728 user',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    if (!user) throw new Error('No user');
    const pool = getServiceTestPool();
    const planId = (
        await pool.query<{ id: string }>(
            'INSERT INTO plan (vertical, slug, name, family) VALUES ($1, $2, $3, $4) RETURNING id',
            ['accommodation', `hos-2728-${crypto.randomUUID()}`, 'Basic', 'SINGLE']
        )
    ).rows[0]?.id;
    const versionId = (
        await pool.query<{ id: string }>(
            "INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, 'accommodation', $2, true, true, 0, false) RETURNING id",
            [planId, nextPlanVersionRank()]
        )
    ).rows[0]?.id;
    const optionId = (
        await pool.query<{ id: string }>(
            "INSERT INTO billing_option (plan_version_id, cycle, amount, currency) VALUES ($1, 'monthly', 250000, 'ARS') RETURNING id",
            [versionId]
        )
    ).rows[0]?.id;
    if (!optionId) throw new Error('No option');
    return { user, optionId };
}

function portsFor(fake: FakePaymentProvider) {
    return {
        provider: namespaceFake(fake),
        clock,
        beforeCancelNotice: { beforeCancel: vi.fn(async () => 'SENT' as const) },
        planPolicy: async () => ({
            graceDays: 10,
            allowsPause: false,
            current: true,
            sellable: true
        }),
        touristVipInheritance: noTouristVip
    };
}

/**
 * Starts a signup the provider refuses. By default with the measured payer-email answer (RP21);
 * `measured: false` is an ambiguous refusal (e.g. a 409) that carries no measured meaning.
 */
async function refusedSignup(options: { readonly measured?: boolean } = {}) {
    const choice = await seedChoice();
    const fake = new FakePaymentProvider({
        idNamespace: crypto.randomUUID(),
        clock,
        honestAbout: [{ lie: 'M1', why: 'a later retry needs an applied authorization' }]
    });
    const ports = portsFor(fake);
    vi.spyOn(ports.provider, 'authorize').mockRejectedValueOnce(
        options.measured === false
            ? new PaymentProviderError({
                  code: 'REJECTED',
                  capability: 'authorize',
                  message: 'Mercado Pago request failed (409)',
                  cause: { status: 409, body: { message: 'conflict' } }
              })
            : new PaymentProviderError({
                  code: 'REJECTED',
                  capability: 'authorize',
                  message: 'Mercado Pago request failed (400)',
                  authorizationRefusal: 'PAYER_EMAIL_NOT_ACCEPTED'
              })
    );
    await expect(
        startSubscription(
            {
                userId: choice.user.id,
                billingOptionId: choice.optionId,
                returnUrl: 'https://hospeda.example/account',
                payerEmail: 'not-accepted@example.test'
            },
            ports
        )
    ).rejects.toBeInstanceOf(PaymentProviderError);
    const commitment = await subscriptionModel.findLiveCommitment({
        userId: choice.user.id,
        vertical: 'accommodation'
    });
    if (!commitment) throw new Error('No pending row');
    return { choice, ports, commitment };
}

describe('TEST:2728:4 S40 abandons a refused creation without touching the provider', () => {
    it('closes the row, records S40, frees the vertical and calls nothing at the provider', async () => {
        // Arrange
        const { choice, ports, commitment } = await refusedSignup();
        const read = vi.spyOn(ports.provider, 'readAuthorization');
        const cancel = vi.spyOn(ports.provider, 'cancel');

        // Act
        const result = await cancelPendingAttempt(
            { subscriptionId: commitment.subscription.id, userId: choice.user.id },
            ports
        );

        // Assert
        expect(result).toEqual({
            subscriptionId: commitment.subscription.id,
            outcome: 'ABANDONED'
        });
        expect(read).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
        expect(ports.beforeCancelNotice.beforeCancel).not.toHaveBeenCalled();
        const [row] = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, commitment.subscription.id));
        expect(row?.status).toBe('ABANDONED');
        const events = await getDb()
            .select()
            .from(domainEvent)
            .where(eq(domainEvent.entityId, commitment.subscription.id));
        expect(events).toEqual(
            expect.arrayContaining([expect.objectContaining({ reason: 'S40' })])
        );
        expect(
            await subscriptionModel.findLiveCommitment({
                userId: choice.user.id,
                vertical: 'accommodation'
            })
        ).toBeNull();
    });

    it('answers ALREADY_ABANDONED on a repeated cancellation', async () => {
        // Arrange
        const { choice, ports, commitment } = await refusedSignup();
        const input = { subscriptionId: commitment.subscription.id, userId: choice.user.id };
        await cancelPendingAttempt(input, ports);

        // Act + Assert
        expect(await cancelPendingAttempt(input, ports)).toEqual({
            subscriptionId: commitment.subscription.id,
            outcome: 'ALREADY_ABANDONED'
        });
    });

    it('loses to a retry that mints its key between the gate and the row lock', async () => {
        // Arrange: S1's retry gets in right before S40 takes the row lock
        const { choice, ports, commitment } = await refusedSignup();
        const lock = reconciliationInventoryModel.lockSubscriptionForLink.bind(
            reconciliationInventoryModel
        );
        vi.spyOn(reconciliationInventoryModel, 'lockSubscriptionForLink').mockImplementationOnce(
            async (input) => {
                await subscriptionModel.mintKeyAfterRejectedCreation({
                    subscriptionId: commitment.subscription.id,
                    rejectedKey: commitment.idempotencyKey?.key ?? '',
                    declaredPayerEmail: 'accepted@example.test',
                    createdAt: clock.now()
                });
                return lock(input);
            }
        );

        // Act + Assert
        await expect(
            cancelPendingAttempt(
                { subscriptionId: commitment.subscription.id, userId: choice.user.id },
                ports
            )
        ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        const [row] = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, commitment.subscription.id));
        expect(row?.status).toBe('PENDING_AUTHORIZATION');
    });

    it('loses to a retry that finished, link attached, between the gate and the row lock', async () => {
        // Arrange: S1's retry runs to the end (new key completed, provider link attached)
        const { choice, ports, commitment } = await refusedSignup();
        const lock = reconciliationInventoryModel.lockSubscriptionForLink.bind(
            reconciliationInventoryModel
        );
        vi.spyOn(reconciliationInventoryModel, 'lockSubscriptionForLink').mockImplementationOnce(
            async (input) => {
                await startSubscription(
                    {
                        userId: choice.user.id,
                        billingOptionId: choice.optionId,
                        returnUrl: 'https://hospeda.example/account',
                        payerEmail: 'accepted@example.test'
                    },
                    ports
                );
                return lock(input);
            }
        );

        // Act + Assert: a retry in progress for the person, never COMMITMENT_TAKEN
        await expect(
            cancelPendingAttempt(
                { subscriptionId: commitment.subscription.id, userId: choice.user.id },
                ports
            )
        ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        const live = await subscriptionModel.findLiveCommitment({
            userId: choice.user.id,
            vertical: 'accommodation'
        });
        expect(live?.subscription.id).toBe(commitment.subscription.id);
        expect(live?.subscription.status).toBe('PENDING_AUTHORIZATION');
        expect(live?.providerLink).not.toBeNull();
    });

    it('keeps the row when a retry already minted a newer key', async () => {
        // Arrange: S1's retry (HOS-1732) locked the row and minted its key, not completed yet
        const { choice, ports, commitment } = await refusedSignup();
        const minted = await subscriptionModel.mintKeyAfterRejectedCreation({
            subscriptionId: commitment.subscription.id,
            rejectedKey: commitment.idempotencyKey?.key ?? '',
            declaredPayerEmail: 'accepted@example.test',
            createdAt: clock.now()
        });
        expect(minted).not.toBeNull();

        // Act + Assert
        await expect(
            cancelPendingAttempt(
                { subscriptionId: commitment.subscription.id, userId: choice.user.id },
                ports
            )
        ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        const [row] = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, commitment.subscription.id));
        expect(row?.status).toBe('PENDING_AUTHORIZATION');
    });
});

describe('TEST:2728:13 S40 does not abandon an ambiguous refusal without the provider', () => {
    it('refuses with PREVIOUS_ATTEMPT_IN_PROGRESS, calls nothing at the provider and keeps the row', async () => {
        // Arrange: an unmeasured refusal (409) may have created something under our reference
        const { choice, ports, commitment } = await refusedSignup({ measured: false });
        const read = vi.spyOn(ports.provider, 'readAuthorization');
        const cancel = vi.spyOn(ports.provider, 'cancel');

        // Act + Assert
        await expect(
            cancelPendingAttempt(
                { subscriptionId: commitment.subscription.id, userId: choice.user.id },
                ports
            )
        ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect(read).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
        const [row] = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, commitment.subscription.id));
        expect(row?.status).toBe('PENDING_AUTHORIZATION');
    });
});

describe('TEST:2728:14 an earlier ambiguous refusal survives a later measured one', () => {
    it('409 then RP21 on the same row: S40 still refuses without the provider', async () => {
        // Arrange: the first creation answers 409 (unknown outcome), the retry on the same row
        // answers the measured RP21
        const { choice, ports, commitment } = await refusedSignup({ measured: false });
        vi.spyOn(ports.provider, 'authorize').mockRejectedValueOnce(
            new PaymentProviderError({
                code: 'REJECTED',
                capability: 'authorize',
                message: 'Mercado Pago request failed (400)',
                authorizationRefusal: 'PAYER_EMAIL_NOT_ACCEPTED'
            })
        );
        await expect(
            startSubscription(
                {
                    userId: choice.user.id,
                    billingOptionId: choice.optionId,
                    returnUrl: 'https://hospeda.example/account',
                    payerEmail: 'not-accepted@example.test'
                },
                ports
            )
        ).rejects.toBeInstanceOf(PaymentProviderError);
        const retried = await subscriptionModel.findLiveCommitment({
            userId: choice.user.id,
            vertical: 'accommodation'
        });
        expect(retried?.subscription.id).toBe(commitment.subscription.id);
        expect(retried?.idempotencyKey?.key).not.toBe(commitment.idempotencyKey?.key);
        expect(retried?.idempotencyKey?.result).toEqual({
            outcome: 'REJECTED_BY_PROVIDER',
            code: 'REJECTED',
            refusal: 'PAYER_EMAIL_NOT_ACCEPTED',
            ambiguousEarlier: true,
            payerEmail: 'not-accepted@example.test'
        });
        const read = vi.spyOn(ports.provider, 'readAuthorization');
        const cancel = vi.spyOn(ports.provider, 'cancel');

        // Act + Assert
        await expect(
            cancelPendingAttempt(
                { subscriptionId: commitment.subscription.id, userId: choice.user.id },
                ports
            )
        ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect(read).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
        const [row] = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, commitment.subscription.id));
        expect(row?.status).toBe('PENDING_AUTHORIZATION');
    });
});
