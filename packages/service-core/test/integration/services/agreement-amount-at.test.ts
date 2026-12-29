// HOS-3392 (A4b.3): a manual installment stores no amount; it is the one of the version in force on
// the day it started.
import { agreements, agreementVersions, eq, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
    readAgreementAmount,
    readAgreementAmountAt
} from '../../../src/services/billing/agreement/read-agreement-amount.js';
import { createCutExpectedAmountPolicy } from '../../../src/services/billing/reconciliation/sweep/comparisons/expected-amount.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { seedSubscription } from './reconciliation-sweep-fixtures.js';
import { seedDecrease } from './support/agreement-version-fixtures.js';

const payers: string[] = [];
afterEach(async () => {
    for (const id of payers.splice(0))
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED', graceStartedAt: null, graceEndsAt: null })
            .where(eq(subscriptions.id, id));
});
afterAll(closeServiceTestPool);

const FIRST = 90_000;
const SECOND = 60_000;
const THIRD = 45_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const dayOf = (days: number) => new Date(agreementFixtureNow.getTime() + days * DAY_MS);
const justBefore = (instant: Date) => new Date(instant.getTime() - 1);
const firstDecreaseAt = dayOf(40);
const secondDecreaseAt = dayOf(80);

async function agreement(
    input: Omit<Parameters<typeof seedAgreement>[0], 'tx' | 'amountMinor'> = {}
) {
    const seeded = await getServiceTestDb().transaction((tx) =>
        seedAgreement({ tx, paymentMethod: 'MANUAL', amountMinor: FIRST, ...input })
    );
    payers.push(seeded.payerId);
    return seeded;
}
type Seeded = Awaited<ReturnType<typeof agreement>>;

const decreaseOnce = (f: Seeded) =>
    seedDecrease({
        agreement: f,
        amountMinor: SECOND,
        status: 'ACTIVE',
        createdAt: firstDecreaseAt
    });

const amountOf = async (f: Seeded, at: Date) =>
    readAgreementAmountAt({ agreementId: f.agreementId, at });

/** What the installment mail and the reconciliation get, through the policy both ask. */
const policyAmount = async (f: Seeded, periodStart: Date) => {
    const expected = await createCutExpectedAmountPolicy().expectedAmount({
        subscription: {
            id: f.payerId,
            class: 'ACUERDO',
            planVersionId: null,
            billingOptionId: null
        },
        purpose: { kind: 'PERIOD', chargeCreatedAt: periodStart }
    });
    return expected.kind === 'COMPARABLE' ? expected.amountMinor : expected.reason;
};

describe('AC-12.29 AC-12.31 the amount of an installment', () => {
    it('changes exactly at the decrease and never for an earlier installment', async () => {
        const f = await agreement();
        const decreaseId = await decreaseOnce(f);
        const old = { versionId: f.versionId, amountMinor: FIRST, currency: 'ARS' };
        const lower = { versionId: decreaseId, amountMinor: SECOND, currency: 'ARS' };
        for (const [at, expected] of [
            [dayOf(1), old],
            [justBefore(firstDecreaseAt), old],
            [firstDecreaseAt, lower],
            [dayOf(70), lower]
        ] as const) {
            expect(await amountOf(f, at)).toEqual(expected);
            expect(await policyAmount(f, at)).toBe(expected.amountMinor);
        }
    });

    it('follows two decreases, each from its own instant', async () => {
        const f = await agreement();
        const firstDecrease = await decreaseOnce(f);
        const secondDecrease = await seedDecrease({
            agreement: f,
            amountMinor: THIRD,
            status: 'ACTIVE',
            createdAt: secondDecreaseAt,
            replaces: firstDecrease,
            versionNumber: 3
        });
        for (const [at, versionId, amountMinor] of [
            [justBefore(firstDecreaseAt), f.versionId, FIRST],
            [firstDecreaseAt, firstDecrease, SECOND],
            [justBefore(secondDecreaseAt), firstDecrease, SECOND],
            [secondDecreaseAt, secondDecrease, THIRD]
        ] as const) {
            expect(await amountOf(f, at)).toMatchObject({ versionId, amountMinor });
            expect(await policyAmount(f, at)).toBe(amountMinor);
        }
    });

    it('is the first version before its own activation: the installment is born with the offer', async () => {
        const f = await agreement();
        const beforeEverything = dayOf(-10);
        expect(await amountOf(f, beforeEverything)).toMatchObject({ versionId: f.versionId });
        expect(await policyAmount(f, beforeEverything)).toBe(FIRST);
    });

    it('is the offer itself while nobody accepted it', async () => {
        const f = await agreement({ state: 'PENDING' });
        expect(await amountOf(f, agreementFixtureNow)).toMatchObject({ amountMinor: FIRST });
    });

    it('ignores a decrease that failed', async () => {
        const f = await agreement();
        await seedDecrease({
            agreement: f,
            amountMinor: SECOND,
            status: 'FAILED',
            createdAt: firstDecreaseAt,
            settledAt: dayOf(41)
        });
        for (const at of [firstDecreaseAt, dayOf(41), dayOf(70)]) {
            expect(await amountOf(f, at)).toMatchObject({ amountMinor: FIRST });
            expect(await policyAmount(f, at)).toBe(FIRST);
        }
    });

    it('keeps the amounts of an agreement that ended', async () => {
        const f = await agreement();
        const decreaseId = await decreaseOnce(f);
        await getServiceTestDb()
            .update(agreementVersions)
            .set({ status: 'ENDED', closedAt: secondDecreaseAt })
            .where(eq(agreementVersions.id, decreaseId));
        expect(await amountOf(f, dayOf(1))).toMatchObject({ amountMinor: FIRST });
        expect(await amountOf(f, dayOf(70))).toMatchObject({ amountMinor: SECOND });
        expect(await amountOf(f, secondDecreaseAt)).toBeNull();
    });
});

describe('an offer that was replaced', () => {
    /** The first offer withdrawn an hour after it was made, and another one in its place. */
    async function replacedOffer() {
        const f = await agreement({ state: 'PENDING' });
        const replacedAt = new Date(agreementFixtureNow.getTime() + HOUR_MS);
        const replacementId = crypto.randomUUID();
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: replacedAt })
                .where(eq(agreementVersions.id, f.versionId));
            await tx.insert(agreementVersions).values({
                id: replacementId,
                agreementId: f.agreementId,
                versionNumber: 2,
                paymentMethod: 'MANUAL',
                amountMinor: SECOND,
                cycle: 'monthly',
                changeKind: 'INITIAL',
                status: 'OFFERED',
                createdBy: f.userId,
                createdAt: replacedAt
            });
        });
        return { f, replacementId };
    }

    it('the agreement answers the offer in force, at any instant', async () => {
        const { f, replacementId } = await replacedOffer();
        for (const at of [agreementFixtureNow, dayOf(1)])
            expect(await amountOf(f, at)).toEqual({
                versionId: replacementId,
                amountMinor: SECOND,
                currency: 'ARS'
            });
    });

    it('the payer of the withdrawn offer keeps its own amount', async () => {
        const { f } = await replacedOffer();
        expect(await policyAmount(f, agreementFixtureNow)).toBe(FIRST);
    });

    it('an agreement with every offer withdrawn has no amount of its own', async () => {
        const f = await agreement({ state: 'ABANDONED' });
        expect(await amountOf(f, dayOf(-1))).toBeNull();
    });
});

describe('other readers', () => {
    it('reads inside the transaction it is given', async () => {
        const f = await agreement();
        const rollback = new Error('rollback');
        await expect(
            getServiceTestDb().transaction(async (tx) => {
                await tx
                    .update(agreementVersions)
                    .set({ status: 'ENDED', closedAt: firstDecreaseAt })
                    .where(eq(agreementVersions.id, f.versionId));
                await tx
                    .update(agreements)
                    .set({ status: 'ENDED', endedAt: firstDecreaseAt, endReason: 'ARREARS' })
                    .where(eq(agreements.id, f.agreementId));
                const at = dayOf(70);
                expect(
                    await readAgreementAmountAt({ tx, agreementId: f.agreementId, at })
                ).toBeNull();
                throw rollback;
            })
        ).rejects.toBe(rollback);
        expect(await amountOf(f, dayOf(70))).toMatchObject({ amountMinor: FIRST });
    });

    it('a card decrease being applied leaves its interval without a single amount', async () => {
        const f = await agreement({ paymentMethod: 'CARD' });
        await seedDecrease({
            agreement: f,
            amountMinor: SECOND,
            status: 'APPLYING',
            createdAt: firstDecreaseAt
        });
        expect(await amountOf(f, justBefore(firstDecreaseAt))).toMatchObject({
            amountMinor: FIRST
        });
        expect(await amountOf(f, firstDecreaseAt)).toBeNull();
        expect(
            await readAgreementAmount({
                tx: getServiceTestDb(),
                payerSubscriptionId: f.payerId,
                purpose: { kind: 'PERIOD', chargeCreatedAt: firstDecreaseAt }
            })
        ).toEqual({ kind: 'NOT_COMPARABLE', reason: 'VERSION_APPLYING' });
    });

    it('an ordinary manual subscription is still priced by its billing option', async () => {
        const { subscription } = await seedSubscription({
            status: 'ACTIVE',
            paymentMethod: 'MANUAL'
        });
        payers.push(subscription.id);
        expect(
            await createCutExpectedAmountPolicy().expectedAmount({
                subscription,
                purpose: { kind: 'PERIOD', chargeCreatedAt: agreementFixtureNow }
            })
        ).toEqual({
            kind: 'COMPARABLE',
            amountMinor: 250_000,
            currency: 'ARS',
            source: 'ANCHORED'
        });
    });
});
