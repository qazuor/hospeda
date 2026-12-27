/** HOS-3355 (A3.18): whether the customer could authorize now, without touching anything. */
import {
    agreementModel,
    agreements,
    agreementVersions,
    billingOptions,
    type DrizzleClient,
    eq,
    plans,
    planVersions,
    platformSettings,
    providerLinks,
    sql,
    subscriptionModel,
    subscriptions
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { AgreementAuthorizeBlockReasonSchema, type VerticalValue } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    checkAgreementAuthorizable,
    evaluateAgreementAuthorize
} from '../../../src/services/billing/agreement/evaluate-agreement-authorize.js';
import {
    type AgreementFixtureState,
    agreementFixtureNow,
    seedAgreement
} from './agreement-fixtures.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';
import { seedPrivatePlanVersion } from './support/agreement-offer-fixtures.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';

afterEach(() => vi.restoreAllMocks());
afterAll(closeServiceTestPool);

const FROZEN = 'billing.paidSignupsFreeze';
const DEFAULTS = 'billing.agreementDefaults';

/** An `OFFERED` CARD agreement nobody has pressed yet: it has no payer and no child. */
async function offered(
    tx: DrizzleClient,
    input: {
        readonly userId?: string;
        readonly verticals?: readonly VerticalValue[];
        readonly paymentMethod?: 'CARD' | 'MANUAL';
        readonly current?: boolean;
    } = {}
) {
    const { verticals = ['venue'], paymentMethod = 'CARD', current } = input;
    const userId = input.userId ?? (await seedCoverageUser(tx)).userId;
    const lines = [];
    for (const vertical of verticals)
        lines.push({
            vertical,
            planVersionId: await seedPrivatePlanVersion(tx, { vertical, current })
        });
    const ids = await agreementModel.insertOffer({
        tx,
        customerUserId: userId,
        tradeName: 'Costa Group',
        internalNotes: null,
        createdBy: userId,
        now: agreementFixtureNow,
        terms: {
            paymentMethod,
            cycle: 'monthly',
            amountMinor: 50_000,
            graceDays: paymentMethod === 'CARD' ? 5 : null,
            lines,
            items: ['Photo session']
        }
    });
    return { userId, ...ids };
}

/** The dry run inside a READ ONLY savepoint: Postgres itself refuses any write or row lock. */
function dryRun(
    tx: DrizzleClient,
    ids: { readonly agreementId: string; readonly versionId: string }
) {
    return tx.transaction(async (readOnly) => {
        await readOnly.execute(sql`SET TRANSACTION READ ONLY`);
        return evaluateAgreementAuthorize({
            tx: readOnly as unknown as DrizzleClient,
            agreementId: ids.agreementId,
            versionId: ids.versionId
        });
    });
}

async function setting(tx: DrizzleClient, userId: string, key: string, value: object) {
    await tx
        .insert(platformSettings)
        .values({ key, value, updatedBy: userId } as typeof platformSettings.$inferInsert)
        .onConflictDoUpdate({ target: platformSettings.key, set: { value } as never });
}

const capAt = (tx: DrizzleClient, userId: string, maxChargeMinor: number) =>
    setting(tx, userId, DEFAULTS, {
        defaultGraceDays: 10,
        maxChargeMinor,
        linkExpiryDays: 14,
        applyingStaleHours: 24
    });

async function ordinary(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly vertical: VerticalValue;
        readonly status?: string;
        readonly inheritsTouristVip?: boolean;
    }
) {
    const plan = await seedCoveragePlanVersion(tx, input.vertical);
    let { planVersionId, billingOptionId } = plan;
    if (input.inheritsTouristVip) {
        const vip = await seedVipPlan(tx, input.vertical);
        planVersionId = vip.planVersionId;
        billingOptionId = vip.billingOptionId;
    }
    return seedCoverageSubscription(tx, {
        userId: input.userId,
        vertical: input.vertical,
        planVersionId,
        billingOptionId,
        status: input.status ?? 'ACTIVE'
    });
}

/** A public plan whose version inherits Tourist VIP. */
async function seedVipPlan(tx: DrizzleClient, vertical: VerticalValue) {
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    const billingOptionId = crypto.randomUUID();
    await tx.insert(plans).values({ id: planId, vertical, slug: planId, name: 'VIP plan' });
    await tx.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical,
        rank: nextPlanVersionRank(),
        sellable: true,
        current: true,
        trialDays: 0,
        allowsPause: false,
        inheritsTouristVip: true
    });
    await tx.insert(billingOptions).values({
        id: billingOptionId,
        planVersionId,
        cycle: 'monthly',
        amount: 100_000,
        currency: 'ARS'
    });
    return { planVersionId, billingOptionId };
}

describe('the dry run allows', () => {
    it('an offer nobody pressed, although its plan version stopped being current', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx, { current: false });

            expect(await dryRun(tx, offer)).toEqual({ allowed: true });
        });
    });

    it('an offer whose own payer and children are pending from an earlier press', async () => {
        await withServiceTestTransaction(async (tx) => {
            const pending = await seedAgreement({
                tx,
                state: 'PENDING',
                lines: [{ vertical: 'venue' }, { vertical: 'partner' }]
            });

            expect(await dryRun(tx, pending)).toEqual({ allowed: true });
        });
    });

    it('AC-3.15: a customer with historical declined attempts, already cancelled', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const declinedAgreement = await seedAgreement({
                tx,
                userId,
                state: 'CHARGE_DECLINED',
                lines: [{ vertical: 'venue' }]
            });
            const declinedSignup = await ordinary(tx, {
                userId,
                vertical: 'venue',
                status: 'CHARGE_DECLINED'
            });
            for (const subscriptionId of [declinedAgreement.payerId, declinedSignup.subscriptionId])
                await tx.insert(providerLinks).values({
                    subscriptionId,
                    provider: 'MERCADO_PAGO',
                    providerId: `cancelled-${subscriptionId}`
                });
            const offer = await offered(tx, { userId });
            // The trap: the declined re-read of the real authorize still returns both rows.
            const declined = await subscriptionModel.findDeclinedWithProviderLinks({
                userId,
                verticals: ['venue'],
                tx
            });
            expect(declined).toHaveLength(2);

            expect(await dryRun(tx, offer)).toEqual({ allowed: true });
        });
    });

    it('a customer whose ordinary subscription is in another vertical, left as it was', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            const { subscriptionId } = await ordinary(tx, {
                userId: offer.userId,
                vertical: 'experience'
            });
            const read = () =>
                tx.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId));
            const before = await read();

            expect(await dryRun(tx, offer)).toEqual({ allowed: true });
            expect(await read()).toEqual(before);
        });
    });
});

describe('the dry run refuses', () => {
    it('AC-3.9: while the previous agreement is ending, even over other verticals', async () => {
        await withServiceTestTransaction(async (tx) => {
            const previous = await seedAgreement({
                tx,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: 'partner' }]
            });
            const offer = await offered(tx, { userId: previous.userId });

            expect(await dryRun(tx, offer)).toEqual({
                allowed: false,
                reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                previousAgreementId: previous.agreementId,
                availableAfter: new Date(agreementFixtureNow.getTime() + 86_400_000).toISOString()
            });
        });
    });

    it('AC-3.9: names no date when the previous agreement has no end', async () => {
        await withServiceTestTransaction(async (tx) => {
            const previous = await seedAgreement({ tx, state: 'ACTIVE' });
            const offer = await offered(tx, { userId: previous.userId, verticals: ['partner'] });

            expect(await dryRun(tx, offer)).toEqual({
                allowed: false,
                reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                previousAgreementId: previous.agreementId
            });
        });
    });

    it.each<AgreementFixtureState>([
        'CANCELLED',
        'ABANDONED'
    ])('never because of an agreement whose payer is %s', async (state) => {
        await withServiceTestTransaction(async (tx) => {
            const closed = await seedAgreement({ tx, state });
            const offer = await offered(tx, { userId: closed.userId });

            expect(await dryRun(tx, offer)).toEqual({ allowed: true });
        });
    });

    it('AC-3.5: while new paid signups are frozen, and not after', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            await setting(tx, offer.userId, FROZEN, { frozen: true });

            expect(await dryRun(tx, offer)).toEqual({
                allowed: false,
                reason: 'NEW_PAID_SIGNUPS_FROZEN'
            });

            await setting(tx, offer.userId, FROZEN, { frozen: false });
            expect(await dryRun(tx, offer)).toEqual({ allowed: true });
        });
    });

    it('AC-3.12: an amount above a cap lowered after the offer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            await capAt(tx, offer.userId, 49_999);

            expect(await dryRun(tx, offer)).toEqual({
                allowed: false,
                reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
            });

            await capAt(tx, offer.userId, 50_000);
            expect(await dryRun(tx, offer)).toEqual({ allowed: true });
        });
    });

    it('AC-3.12: a tourist line next to an outside plan that inherits Tourist VIP', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx, { verticals: ['tourist'] });
            await ordinary(tx, {
                userId: offer.userId,
                vertical: 'accommodation',
                inheritsTouristVip: true
            });

            expect(await dryRun(tx, offer)).toEqual({
                allowed: false,
                reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT'
            });
        });
    });

    it('a permanent grant in a line vertical', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            const { grantId } = await seedPermanentGrant(tx, {
                beneficiaryUserId: offer.userId,
                grantedBy: offer.userId,
                anchors: [{ vertical: 'venue' }]
            });

            expect(await dryRun(tx, offer)).toEqual({
                allowed: false,
                reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
                blockingVerticals: ['venue'],
                blocking: [
                    {
                        kind: 'PERMANENT_GRANT',
                        id: grantId,
                        vertical: 'venue',
                        status: 'ACTIVE',
                        paymentMethod: null
                    }
                ]
            });
        });
    });

    it('a live subscription first, naming only the verticals that have one', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx, { verticals: ['venue', 'accommodation'] });
            await seedPermanentGrant(tx, {
                beneficiaryUserId: offer.userId,
                grantedBy: offer.userId,
                anchors: [{ vertical: 'accommodation' }]
            });
            await ordinary(tx, { userId: offer.userId, vertical: 'venue' });

            const verdict = await dryRun(tx, offer);

            expect(verdict).toMatchObject({
                allowed: false,
                reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                blockingVerticals: ['venue']
            });
            expect(verdict).toHaveProperty('blocking.length', 2);
        });
    });

    it('with the first reason of a fixed order, one at a time', async () => {
        await withServiceTestTransaction(async (tx) => {
            const previous = await seedAgreement({
                tx,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: 'partner' }]
            });
            const { userId } = previous;
            const offer = await offered(tx, { userId, verticals: ['tourist', 'venue'] });
            await setting(tx, userId, FROZEN, { frozen: true });
            await capAt(tx, userId, 40_000);
            const vip = await ordinary(tx, {
                userId,
                vertical: 'accommodation',
                inheritsTouristVip: true
            });
            await ordinary(tx, { userId, vertical: 'venue' });
            const reasons: unknown[] = [];
            const next = async () => {
                const verdict = await dryRun(tx, offer);
                reasons.push(verdict.allowed ? null : verdict.reason);
            };

            await next();
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED', serviceEndsAt: null })
                .where(eq(subscriptions.payerSubscriptionId, previous.payerId));
            await tx
                .update(agreements)
                .set({
                    status: 'ENDED',
                    endReason: 'STAFF_CANCELLED',
                    endedAt: agreementFixtureNow
                })
                .where(eq(agreements.id, previous.agreementId));
            await next();
            await setting(tx, userId, FROZEN, { frozen: false });
            await next();
            await capAt(tx, userId, 200_000_000);
            await next();
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, vip.subscriptionId));
            await next();

            expect(reasons).toEqual([
                'AGREEMENT_PREVIOUS_NOT_ENDED',
                'NEW_PAID_SIGNUPS_FROZEN',
                'AGREEMENT_AMOUNT_OUT_OF_RANGE',
                'AGREEMENT_TOURIST_VIP_REDUNDANT',
                'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
            ]);
            for (const reason of reasons)
                expect(AgreementAuthorizeBlockReasonSchema.options).toContain(reason);
        });
    });
});

describe('what is not an open CARD offer is an error, not a reason', () => {
    it('answers 404 for an unknown version and for the version of another agreement', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            const other = await offered(tx);

            await expect(
                dryRun(tx, { agreementId: offer.agreementId, versionId: crypto.randomUUID() })
            ).rejects.toMatchObject({ code: 'NOT_FOUND' });
            await expect(
                dryRun(tx, { agreementId: offer.agreementId, versionId: other.versionId })
            ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        });
    });

    it('answers 409 for a live agreement, a closed version and a MANUAL one', async () => {
        await withServiceTestTransaction(async (tx) => {
            const live = await seedAgreement({ tx, state: 'ACTIVE' });
            const manual = await offered(tx, { paymentMethod: 'MANUAL' });
            const closed = await offered(tx);
            await tx
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: agreementFixtureNow })
                .where(eq(agreementVersions.id, closed.versionId));

            await expect(dryRun(tx, live)).rejects.toMatchObject({ reason: 'AGREEMENT_NOT_LIVE' });
            await expect(dryRun(tx, manual)).rejects.toMatchObject({
                reason: 'AGREEMENT_NOT_CARD'
            });
            await expect(dryRun(tx, closed)).rejects.toMatchObject({
                reason: 'AGREEMENT_VERSION_NOT_OFFERED'
            });
        });
    });
});

describe('no side effects', () => {
    it('calls neither the provider nor the network', async () => {
        await withServiceTestTransaction(async (tx) => {
            const calls: string[] = [];
            for (const name of Object.getOwnPropertyNames(FakePaymentProvider.prototype)) {
                const descriptor = Object.getOwnPropertyDescriptor(
                    FakePaymentProvider.prototype,
                    name
                );
                if (name === 'constructor' || typeof descriptor?.value !== 'function') continue;
                vi.spyOn(
                    FakePaymentProvider.prototype as unknown as Record<string, () => unknown>,
                    name
                ).mockImplementation(() => calls.push(name));
            }
            const network = vi.spyOn(globalThis, 'fetch');
            const pending = await seedAgreement({ tx, state: 'PENDING' });
            calls.length = 0;

            await dryRun(tx, pending);

            expect(calls).toEqual([]);
            expect(network).not.toHaveBeenCalled();
        });
    });

    it('reads the freeze on the connection of its caller', async () => {
        await withServiceTestTransaction(async (tx) => {
            const offer = await offered(tx);
            const isFrozen = vi.fn(async () => true);

            const verdict = await checkAgreementAuthorizable({
                tx,
                ...offer,
                freeze: { isFrozen }
            });

            expect(verdict).toEqual({ allowed: false, reason: 'NEW_PAID_SIGNUPS_FROZEN' });
            expect(isFrozen).toHaveBeenCalledWith({ tx });
        });
    });
});
