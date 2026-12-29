/**
 * HOS-3058: the two reads behind `GET /api/v1/protected/referrals/me`, against
 * real Postgres.
 *
 * - `ReferralModel.listForReferrer` returns the referrer's referrals with their
 *   reward and the referee's FIRST name, and selects no email or surname.
 * - `ReferralEligibilityReader.readFacts` sees a `PRINCIPAL` subscription in a
 *   title-emitting state in any vertical, and a `TRIAL_ACTIVE` trial whose
 *   clock has not ended, and nothing else.
 * - `ReferralEligibilityReader.readCourtesyPauseFact` sees a `PAUSED`
 *   `PRINCIPAL` with an open `COURTESY` pause, and nothing else; `readFacts`
 *   (the reward engine's D2) stays blind to it.
 */
import { TrialStatusEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { ReferralEligibilityReader, ReferralModel } from '../../src/models/referral/index.ts';
import { trials } from '../../src/schemas/trial/trial.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { agreements, agreementVersions } from '../../src/schemas/vertical/agreement.dbschema.ts';
import { billingOptions } from '../../src/schemas/vertical/billing-option.dbschema.ts';
import { plans, planVersions } from '../../src/schemas/vertical/plan-catalog.dbschema.ts';
import { referralRewards, referrals } from '../../src/schemas/vertical/referral.dbschema.ts';
import { subscriptions } from '../../src/schemas/vertical/subscription.dbschema.ts';
import { subscriptionPauses } from '../../src/schemas/vertical/subscription-pause.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

const NOW = new Date('2026-12-15T12:00:00.000Z');

const DAY_MS = 86_400_000;

/** A user with a known email and surname, so an assertion that they never leak means something. */
async function insertUser(
    tx: DrizzleClient,
    firstName: string | null,
    extra: { readonly deletedAt?: Date } = {}
): Promise<{ readonly id: string; readonly email: string; readonly lastName: string }> {
    const tag = crypto.randomUUID().slice(0, 8);
    const email = `referee-${tag}@hos3058.test`;
    const lastName = `Surname${tag}`;
    const row = testData.user({ firstName, lastName, email, ...extra });
    await tx.insert(users).values(row);
    return { id: row.id, email, lastName };
}

/** A plan and its one version in a vertical. */
async function insertPlanVersion(
    tx: DrizzleClient,
    vertical: string
): Promise<{ readonly planId: string; readonly versionId: string }> {
    const [plan] = await tx
        .insert(plans)
        .values({ vertical, slug: `hos3058-${crypto.randomUUID()}`, name: 'P' })
        .returning({ id: plans.id });
    const [version] = await tx
        .insert(planVersions)
        .values({
            planId: plan?.id as string,
            vertical,
            rank: Math.floor(Math.random() * 1_000_000_000) + 1,
            sellable: true,
            current: true,
            trialDays: 14,
            allowsPause: false
        })
        .returning({ id: planVersions.id });
    return { planId: plan?.id as string, versionId: version?.id as string };
}

async function insertPrincipal(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly vertical: string;
        readonly status: string;
        readonly subscriptionClass?: string;
    }
): Promise<{ readonly subscriptionId: string }> {
    const { versionId } = await insertPlanVersion(tx, input.vertical);
    const [option] = await tx
        .insert(billingOptions)
        .values({
            planVersionId: versionId,
            cycle: 'monthly',
            amount: 100000,
            currency: 'ARS'
        })
        .returning({ id: billingOptions.id });
    const [subscription] = await tx
        .insert(subscriptions)
        .values({
            userId: input.userId,
            vertical: input.vertical,
            planVersionId: versionId,
            billingOptionId: option?.id as string,
            paymentMethod: 'CARD',
            status: input.status,
            class: input.subscriptionClass ?? 'PRINCIPAL'
        })
        .returning({ id: subscriptions.id });
    return { subscriptionId: subscription?.id as string };
}

/** A live agreement payer + child; the child is `PRINCIPAL` with `payment_method = 'AGREEMENT'`. */
async function insertAgreementChild(
    tx: DrizzleClient,
    input: { readonly userId: string; readonly vertical: string; readonly status: string }
): Promise<void> {
    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const payerId = crypto.randomUUID();
    await tx.insert(agreements).values({
        id: agreementId,
        customerUserId: input.userId,
        tradeName: 'HOS3434 agreement',
        createdBy: input.userId,
        status: 'ACTIVE'
    });
    await tx.insert(agreementVersions).values({
        id: versionId,
        agreementId,
        versionNumber: 1,
        paymentMethod: 'CARD',
        amountMinor: 1500,
        currency: 'ARS',
        cycle: 'monthly',
        graceDays: 7,
        changeKind: 'INITIAL',
        status: 'ACTIVE',
        activatedAt: NOW,
        createdBy: input.userId
    });
    await tx.insert(subscriptions).values({
        id: payerId,
        userId: input.userId,
        class: 'ACUERDO',
        agreementVersionId: versionId,
        paymentMethod: 'CARD',
        status: input.status
    });
    // The child must anchor a PRIVATE plan version (enforced by a DB trigger).
    const [origin] = await tx
        .insert(plans)
        .values({
            vertical: input.vertical,
            slug: `hos3434-origin-${crypto.randomUUID()}`,
            name: 'Origin'
        })
        .returning({ id: plans.id });
    const [privatePlan] = await tx
        .insert(plans)
        .values({
            vertical: input.vertical,
            slug: `hos3434-private-${crypto.randomUUID()}`,
            name: 'Private',
            visibility: 'PRIVATE',
            originPlanId: origin?.id
        })
        .returning({ id: plans.id });
    const [privateVersion] = await tx
        .insert(planVersions)
        .values({
            planId: privatePlan?.id as string,
            vertical: input.vertical,
            visibility: 'PRIVATE',
            rank: 0,
            current: false,
            sellable: false,
            trialDays: 0,
            allowsPause: false
        })
        .returning({ id: planVersions.id });
    await tx.insert(subscriptions).values({
        id: crypto.randomUUID(),
        userId: input.userId,
        vertical: input.vertical,
        planVersionId: privateVersion?.id as string,
        payerSubscriptionId: payerId,
        paymentMethod: 'AGREEMENT',
        status: input.status,
        class: 'PRINCIPAL'
    });
}

async function insertPause(
    tx: DrizzleClient,
    input: {
        readonly subscriptionId: string;
        readonly reason: 'CUSTOMER_REQUEST' | 'COURTESY';
        readonly actualEndAt?: Date;
    }
): Promise<void> {
    await tx.insert(subscriptionPauses).values({
        subscriptionId: input.subscriptionId,
        reason: input.reason,
        requestedMonths: 1,
        startsAt: new Date(NOW.getTime() - 5 * DAY_MS),
        expectedEndAt: new Date(NOW.getTime() + 25 * DAY_MS),
        actualEndAt: input.actualEndAt ?? null
    });
}

async function insertTrial(
    tx: DrizzleClient,
    input: { readonly userId: string; readonly status: TrialStatusEnum; readonly endsAt: Date }
): Promise<void> {
    const { planId, versionId } = await insertPlanVersion(tx, 'accommodation');
    await tx.insert(trials).values({
        userId: input.userId,
        vertical: 'accommodation',
        status: input.status,
        trialPlanId: planId,
        floorEntitlementsVersionId: versionId,
        floorLimitsVersionId: versionId,
        floorTrialPlanVersionId: versionId,
        startedAt: new Date(input.endsAt.getTime() - 30 * DAY_MS),
        endsAt: input.endsAt,
        emailPseudonym: crypto.randomUUID().replace(/-/g, '').repeat(2),
        deadlinesVersion: 1
    });
}

describe('HOS-3058 ReferralModel.listForReferrer', () => {
    it('returns each referral with its reward and the referee first name only', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const referrer = (await insertUser(tx, 'Ana')).id;
            const rewarded = await insertUser(tx, 'Lucía');
            const fresh = await insertUser(tx, null);
            const [withReward] = await tx
                .insert(referrals)
                .values({
                    referrerUserId: referrer,
                    refereeUserId: rewarded.id,
                    code: 'HOS3058A',
                    status: 'REWARDED',
                    createdAt: new Date('2026-12-01T00:00:00.000Z')
                })
                .returning({ id: referrals.id });
            await tx.insert(referrals).values({
                referrerUserId: referrer,
                refereeUserId: fresh.id,
                code: 'HOS3058A',
                status: 'SIGNED_UP',
                createdAt: new Date('2026-12-05T00:00:00.000Z')
            });
            await tx.insert(referralRewards).values({
                referralId: withReward?.id as string,
                referrerUserId: referrer,
                kind: 'COURTESY_MONTH',
                status: 'APPLIED',
                months: 1
            });

            // Act
            const { rows } = await new ReferralModel().listForReferrer({
                referrerUserId: referrer,
                tx
            });

            // Assert
            expect(rows.map((row) => [row.status, row.refereeFirstName, row.rewardStatus])).toEqual(
                [
                    ['SIGNED_UP', null, null],
                    ['REWARDED', 'Lucía', 'APPLIED']
                ]
            );
            expect(rows[1]).toMatchObject({ rewardKind: 'COURTESY_MONTH', rewardMonths: 1 });
            // The referees' real email and surname exist in `users`; neither is read.
            const serialized = JSON.stringify(rows);
            for (const referee of [rewarded, fresh]) {
                expect(serialized).not.toContain(referee.email);
                expect(serialized).not.toContain(referee.lastName);
            }
        });
    });

    it('lists a soft-deleted referee with no name', async () => {
        await withTestTransaction(async (tx) => {
            const referrer = (await insertUser(tx, 'Ana')).id;
            const deleted = await insertUser(tx, 'Lucía', { deletedAt: NOW });
            await tx.insert(referrals).values({
                referrerUserId: referrer,
                refereeUserId: deleted.id,
                code: 'HOS3058A',
                status: 'SIGNED_UP'
            });

            const { rows } = await new ReferralModel().listForReferrer({
                referrerUserId: referrer,
                tx
            });

            expect(rows).toHaveLength(1);
            expect(rows[0]?.refereeFirstName).toBeNull();
        });
    });
});

describe('HOS-3058 ReferralEligibilityReader.readFacts', () => {
    it('sees nothing for a user with no subscription and no trial', async () => {
        await withTestTransaction(async (tx) => {
            const userId = (await insertUser(tx, 'Ana')).id;

            const facts = await new ReferralEligibilityReader().readFacts({ userId, now: NOW, tx });

            expect(facts).toEqual({
                hasPayingSubscription: false,
                hasRunningTrial: false,
                hasAgreement: false
            });
        });
    });

    it.each([
        ['ACTIVE', 'accommodation', true],
        ['GRACE_PERIOD', 'venue', true],
        ['CANCEL_SCHEDULED', 'experience', true],
        ['ACTIVE', 'tourist', true],
        ['PENDING_AUTHORIZATION', 'accommodation', false],
        ['SUSPENDED', 'accommodation', false],
        ['CANCELLED', 'accommodation', false]
    ])('a %s %s principal counts as paying: %s', async (status, vertical, expected) => {
        await withTestTransaction(async (tx) => {
            const userId = (await insertUser(tx, 'Ana')).id;
            await insertPrincipal(tx, { userId, vertical, status });

            const facts = await new ReferralEligibilityReader().readFacts({ userId, now: NOW, tx });

            expect(facts.hasPayingSubscription).toBe(expected);
        });
    });

    it.each([
        ['COMPLEMENTO', 'ACTIVE'],
        ['LAPIDA', 'CANCELLED']
    ])('a %s subscription (%s) never counts as paying', async (subscriptionClass, status) => {
        await withTestTransaction(async (tx) => {
            const userId = (await insertUser(tx, 'Ana')).id;
            await tx.insert(subscriptions).values({
                userId,
                vertical: 'accommodation',
                paymentMethod: 'CARD',
                status,
                class: subscriptionClass
            });

            const facts = await new ReferralEligibilityReader().readFacts({ userId, now: NOW, tx });

            expect(facts.hasPayingSubscription).toBe(false);
        });
    });

    it.each([
        ['a running TRIAL_ACTIVE trial', TrialStatusEnum.TRIAL_ACTIVE, 1, true],
        ['a TRIAL_ACTIVE trial whose ends_at passed', TrialStatusEnum.TRIAL_ACTIVE, -1, false],
        ['a TRIAL_EXPIRED trial', TrialStatusEnum.TRIAL_EXPIRED, 1, false],
        ['a TRIAL_CONVERTED trial', TrialStatusEnum.TRIAL_CONVERTED, 1, false]
    ])('%s counts as running: %s', async (_label, status, daysFromNow, expected) => {
        await withTestTransaction(async (tx) => {
            const userId = (await insertUser(tx, 'Ana')).id;
            await insertTrial(tx, {
                userId,
                status,
                endsAt: new Date(NOW.getTime() + daysFromNow * DAY_MS)
            });

            const facts = await new ReferralEligibilityReader().readFacts({ userId, now: NOW, tx });

            expect(facts).toEqual({
                hasPayingSubscription: false,
                hasRunningTrial: expected,
                hasAgreement: false
            });
        });
    });
});

describe('HOS-3058 ReferralEligibilityReader.readCourtesyPauseFact', () => {
    it('sees a PAUSED principal with an open COURTESY pause', async () => {
        await withTestTransaction(async (tx) => {
            const userId = (await insertUser(tx, 'Ana')).id;
            const { subscriptionId } = await insertPrincipal(tx, {
                userId,
                vertical: 'accommodation',
                status: 'PAUSED'
            });
            await insertPause(tx, { subscriptionId, reason: 'COURTESY' });

            const fact = await new ReferralEligibilityReader().readCourtesyPauseFact({
                userId,
                tx
            });

            expect(fact).toEqual({ hasCourtesyPausedSubscription: true });
        });
    });

    it('leaves the engine facts (readFacts) blind to the courtesy pause (spec §7.4)', async () => {
        await withTestTransaction(async (tx) => {
            const userId = (await insertUser(tx, 'Ana')).id;
            const { subscriptionId } = await insertPrincipal(tx, {
                userId,
                vertical: 'accommodation',
                status: 'PAUSED'
            });
            await insertPause(tx, { subscriptionId, reason: 'COURTESY' });

            const facts = await new ReferralEligibilityReader().readFacts({ userId, now: NOW, tx });

            expect(facts).toEqual({
                hasPayingSubscription: false,
                hasRunningTrial: false,
                hasAgreement: false
            });
        });
    });

    it.each([
        ['PENDING_AUTHORIZATION', true],
        ['ACTIVE', true],
        ['GRACE_PERIOD', true],
        ['PAUSED', true],
        ['SUSPENDED', true],
        ['CANCEL_SCHEDULED', true],
        ['CANCELLED', false]
    ])('a %s agreement child counts as an agreement, never as paying: %s', async (status, expected) => {
        await withTestTransaction(async (tx) => {
            const userId = (await insertUser(tx, 'Ana')).id;
            await insertAgreementChild(tx, { userId, vertical: 'accommodation', status });

            const facts = await new ReferralEligibilityReader().readFacts({ userId, now: NOW, tx });

            expect(facts.hasAgreement).toBe(expected);
            expect(facts.hasPayingSubscription).toBe(false);
        });
    });

    it("does not see another user's agreement child", async () => {
        await withTestTransaction(async (tx) => {
            const owner = (await insertUser(tx, 'Ana')).id;
            const stranger = (await insertUser(tx, 'Bea')).id;
            await insertAgreementChild(tx, {
                userId: owner,
                vertical: 'accommodation',
                status: 'ACTIVE'
            });

            const facts = await new ReferralEligibilityReader().readFacts({
                userId: stranger,
                now: NOW,
                tx
            });

            expect(facts).toEqual({
                hasPayingSubscription: false,
                hasRunningTrial: false,
                hasAgreement: false
            });
        });
    });

    it.each([
        ['an open CUSTOMER_REQUEST pause', 'PAUSED', 'PRINCIPAL', 'CUSTOMER_REQUEST', false],
        ['a closed COURTESY pause', 'PAUSED', 'PRINCIPAL', 'COURTESY', true],
        ['a COURTESY pause on a non-PAUSED principal', 'ACTIVE', 'PRINCIPAL', 'COURTESY', false],
        ['a COURTESY pause on a COMPLEMENTO', 'PAUSED', 'COMPLEMENTO', 'COURTESY', false]
    ] as const)('does not see %s', async (_label, status, subscriptionClass, reason, closed) => {
        await withTestTransaction(async (tx) => {
            const userId = (await insertUser(tx, 'Ana')).id;
            const { subscriptionId } = await insertPrincipal(tx, {
                userId,
                vertical: 'accommodation',
                status,
                subscriptionClass
            });
            await insertPause(tx, {
                subscriptionId,
                reason,
                ...(closed ? { actualEndAt: new Date(NOW.getTime() - DAY_MS) } : {})
            });

            const fact = await new ReferralEligibilityReader().readCourtesyPauseFact({
                userId,
                tx
            });

            expect(fact).toEqual({ hasCourtesyPausedSubscription: false });
        });
    });

    it("does not see another user's courtesy pause", async () => {
        await withTestTransaction(async (tx) => {
            const userId = (await insertUser(tx, 'Ana')).id;
            const other = (await insertUser(tx, 'Bea')).id;
            const { subscriptionId } = await insertPrincipal(tx, {
                userId: other,
                vertical: 'accommodation',
                status: 'PAUSED'
            });
            await insertPause(tx, { subscriptionId, reason: 'COURTESY' });

            const fact = await new ReferralEligibilityReader().readCourtesyPauseFact({
                userId,
                tx
            });

            expect(fact).toEqual({ hasCourtesyPausedSubscription: false });
        });
    });
});
