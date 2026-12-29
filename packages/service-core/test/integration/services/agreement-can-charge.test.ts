// HOS-2211: whether an account with an agreement can still be charged is answered by the PAYER.
// Its children never charge, so once the provider confirmed the cancellation the customer may
// close the account («the customer cancels the agreement first, then closes the account»).
import { eq, providerLinks, reconciliationMarks, subscriptions } from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createBillingCanCharge } from '../../../src/services/billing/coverage/can-charge.js';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { providerLinkCancellationSeen } from '../../../src/services/billing/subscription/provider-link-cancellation-seen.js';
import { driftChild, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    ENDED,
    endableAgreement,
    ownerActor,
    SCHEDULED,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import { creditedCharge, retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import {
    frozenClock,
    seedCoveragePlanVersion,
    seedCoverageSubscription
} from './support/coverage-fixtures.js';
import { billingDeadlineValues } from './support/payment-fixtures.js';

const DAY_MS = 86_400_000;
/** The re-read window of a cancellation decided after a rejected charge, in days. */
const WINDOW_DAYS = billingDeadlineValues['16'].days;
/** Users seeded without `linkedAgreement`: their rows are retired by this file. */
const extraUsers: string[] = [];

beforeAll(() => {
    expect(WINDOW_DAYS).toBeGreaterThan(1);
});
afterEach(async () => {
    await retireAgreements();
    for (const userId of extraUsers.splice(0))
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED', graceStartedAt: null, graceEndsAt: null })
            .where(eq(subscriptions.userId, userId));
});
afterAll(closeServiceTestPool);

/** Billing's real answer for the account, at one instant. */
async function canCharge(input: { readonly userId: string; readonly at: Date }): Promise<boolean> {
    const billing = createBillingCanCharge({
        ports: {
            clock: frozenClock(input.at),
            deadlines: { current: async () => ({ values: billingDeadlineValues }) }
        }
    });
    return (await billing.canCharge({ userId: input.userId })).canCharge;
}

/** Records that a re-read saw the payer's authorization cancelled. */
async function confirmCancellation(input: {
    readonly payerId: string;
    readonly seenAt: Date;
}): Promise<void> {
    await providerLinkCancellationSeen.annotateCancellationSeen({
        subscriptionId: input.payerId,
        seenAt: input.seenAt
    });
}

/** A paid agreement of three lines its own customer has just cancelled. */
async function cancelledByItsCustomer() {
    const { f, ports } = await endableAgreement();
    await creditedCharge(f, ports);
    f.clock.advance({ ms: 5 * DAY_MS });
    const result = await cancelActiveSubscription(
        { actor: ownerActor(f.userId), subscriptionId: f.payerId },
        ports
    );
    expect(result).toMatchObject({ outcome: 'SCHEDULED', cancelCall: 'SENT' });
    expect(await statusesOf(f)).toEqual(SCHEDULED);
    return f;
}

describe('the payer answers whether an agreement can still charge', () => {
    it('no longer charges once the cancellation is confirmed, though its children still cover', async () => {
        // Arrange
        const f = await cancelledByItsCustomer();
        await confirmCancellation({ payerId: f.payerId, seenAt: f.clock.now() });

        // Act
        const answer = await canCharge({ userId: f.userId, at: f.clock.now() });

        // Assert
        expect(await statusesOf(f)).toEqual(SCHEDULED);
        expect(answer).toBe(false);
    });

    it('still charges while no re-read has confirmed the cancellation', async () => {
        const f = await cancelledByItsCustomer();
        expect(await canCharge({ userId: f.userId, at: f.clock.now() })).toBe(true);
    });

    it('still charges while its unconfirmed-cancellation mark is open', async () => {
        const f = await cancelledByItsCustomer();
        await confirmCancellation({ payerId: f.payerId, seenAt: f.clock.now() });
        const db = getServiceTestDb();
        await db
            .insert(reconciliationMarks)
            .values({ subscriptionId: f.payerId, reason: 'CANCELACION_SIN_CONFIRMAR' });
        const open = await canCharge({ userId: f.userId, at: f.clock.now() });
        await db
            .update(reconciliationMarks)
            .set({ liftedAt: f.clock.now(), liftedBy: f.userId })
            .where(eq(reconciliationMarks.subscriptionId, f.payerId));
        const lifted = await canCharge({ userId: f.userId, at: f.clock.now() });
        expect({ open, lifted }).toEqual({ open: true, lifted: false });
    });

    // The children are ended by hand: only the payer is left to say yes.
    it.each([
        { state: 'PENDING', name: 'waiting for its authorization' },
        { state: 'ACTIVE', name: 'live' },
        { state: 'GRACE', name: 'in grace' },
        { state: 'SUSPENDED', name: 'suspended' }
    ] as const)('still charges with a payer $name, even with a cancellation seen', async ({
        state
    }) => {
        // Arrange
        const { f } = await endableAgreement({ state });
        await confirmCancellation({ payerId: f.payerId, seenAt: f.clock.now() });
        const db = getServiceTestDb();
        await db.transaction(async (tx) => {
            for (const childId of f.childIds)
                await driftChild({ tx, childId, status: 'CANCELLED' });
        });

        // Act / Assert
        expect(await canCharge({ userId: f.userId, at: f.clock.now() })).toBe(true);
    });

    it.each([
        'ACTIVE',
        'CANCEL_SCHEDULED'
    ] as const)('a MANUAL agreement %s, with installments ahead, still charges', async (state) => {
        const db = getServiceTestDb();
        const manual = await db.transaction(async (tx) => {
            const seeded = await seedAgreement({ tx, paymentMethod: 'MANUAL', state });
            for (const childId of seeded.childIds)
                await driftChild({ tx, childId, status: 'CANCELLED' });
            return seeded;
        });
        extraUsers.push(manual.userId);
        expect(await canCharge({ userId: manual.userId, at: new Date() })).toBe(true);
    });

    it('a payer declined by the provider keeps charging for the re-read window only', async () => {
        const { f } = await endableAgreement({ state: 'CHARGE_DECLINED' });
        const seenAt = f.clock.now();
        await confirmCancellation({ payerId: f.payerId, seenAt });
        const at = (days: number) => new Date(seenAt.getTime() + days * DAY_MS);
        expect([
            await canCharge({ userId: f.userId, at: at(WINDOW_DAYS - 1) }),
            await canCharge({ userId: f.userId, at: at(WINDOW_DAYS) })
        ]).toEqual([true, false]);
    });

    it('an ended payer does not charge, and a child left live by mistake does not either', async () => {
        const { f } = await endableAgreement({ state: 'CANCELLED' });
        await confirmCancellation({ payerId: f.payerId, seenAt: f.clock.now() });
        expect(await statusesOf(f)).toEqual(ENDED);
        const [childId] = f.childIds;
        if (!childId) throw new Error('Expected a child');
        const db = getServiceTestDb();
        await db.transaction((tx) => driftChild({ tx, childId, status: 'ACTIVE' }));
        expect(await canCharge({ userId: f.userId, at: f.clock.now() })).toBe(false);
    });
});

describe('a subscription outside the agreement keeps its own answer', () => {
    it.each([
        { status: 'ACTIVE', link: 'NONE', expected: true },
        { status: 'CANCEL_SCHEDULED', link: 'NONE', expected: true },
        { status: 'CANCEL_SCHEDULED', link: 'UNCONFIRMED', expected: true },
        { status: 'CANCEL_SCHEDULED', link: 'CONFIRMED', expected: false }
    ] as const)('next to an agreement that charges no more, $status with link $link answers $expected', async ({
        status,
        link,
        expected
    }) => {
        // Arrange
        const f = await cancelledByItsCustomer();
        const now = f.clock.now();
        await confirmCancellation({ payerId: f.payerId, seenAt: now });
        const db = getServiceTestDb();
        const version = await seedCoveragePlanVersion(db, 'tourist');
        const { subscriptionId } = await seedCoverageSubscription(db, {
            userId: f.userId,
            vertical: 'tourist',
            ...version,
            status,
            serviceEndsAt: status === 'CANCEL_SCHEDULED' ? new Date(now.getTime() + DAY_MS) : null
        });
        if (link !== 'NONE')
            await db.insert(providerLinks).values({
                subscriptionId,
                provider: 'MERCADO_PAGO',
                providerId: `beside-agreement-${crypto.randomUUID()}`,
                cancelledSeenAt: link === 'CONFIRMED' ? now : null
            });

        // Act / Assert
        expect(await canCharge({ userId: f.userId, at: now })).toBe(expected);
    });
});
