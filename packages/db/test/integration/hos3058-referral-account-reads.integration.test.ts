/**
 * HOS-3058: the two reads behind `GET /api/v1/protected/referrals/me`, against
 * real Postgres.
 *
 * - `ReferralModel.listForReferrer` returns the referrer's referrals with their
 *   reward and the referee's FIRST name, and selects no email or surname.
 * - `ReferralEligibilityReader.readFacts` sees a `PRINCIPAL` subscription in a
 *   title-emitting state in any vertical, and nothing else.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { ReferralEligibilityReader, ReferralModel } from '../../src/models/referral/index.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { billingOptions } from '../../src/schemas/vertical/billing-option.dbschema.ts';
import { plans, planVersions } from '../../src/schemas/vertical/plan-catalog.dbschema.ts';
import { referralRewards, referrals } from '../../src/schemas/vertical/referral.dbschema.ts';
import { subscriptions } from '../../src/schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

const NOW = new Date('2026-12-15T12:00:00.000Z');

async function insertUser(tx: DrizzleClient, firstName: string | null): Promise<string> {
    const row = testData.user({ firstName, lastName: 'Secretlastname' });
    await tx.insert(users).values(row);
    return row.id;
}

async function insertPrincipal(
    tx: DrizzleClient,
    input: { readonly userId: string; readonly vertical: string; readonly status: string }
): Promise<void> {
    const [plan] = await tx
        .insert(plans)
        .values({ vertical: input.vertical, slug: `hos3058-${crypto.randomUUID()}`, name: 'P' })
        .returning({ id: plans.id });
    const [version] = await tx
        .insert(planVersions)
        .values({
            planId: plan?.id as string,
            vertical: input.vertical,
            rank: Math.floor(Math.random() * 1_000_000_000) + 1,
            sellable: true,
            current: true,
            trialDays: 14,
            allowsPause: false
        })
        .returning({ id: planVersions.id });
    const [option] = await tx
        .insert(billingOptions)
        .values({
            planVersionId: version?.id as string,
            cycle: 'monthly',
            amount: 100000,
            currency: 'ARS'
        })
        .returning({ id: billingOptions.id });
    await tx.insert(subscriptions).values({
        userId: input.userId,
        vertical: input.vertical,
        planVersionId: version?.id as string,
        billingOptionId: option?.id as string,
        paymentMethod: 'CARD',
        status: input.status,
        class: 'PRINCIPAL'
    });
}

describe('HOS-3058 ReferralModel.listForReferrer', () => {
    it('returns each referral with its reward and the referee first name only', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const referrer = await insertUser(tx, 'Ana');
            const rewarded = await insertUser(tx, 'Lucía');
            const fresh = await insertUser(tx, null);
            const [withReward] = await tx
                .insert(referrals)
                .values({
                    referrerUserId: referrer,
                    refereeUserId: rewarded,
                    code: 'HOS3058A',
                    status: 'REWARDED',
                    createdAt: new Date('2026-12-01T00:00:00.000Z')
                })
                .returning({ id: referrals.id });
            await tx.insert(referrals).values({
                referrerUserId: referrer,
                refereeUserId: fresh,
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
            const serialized = JSON.stringify(rows);
            expect(serialized).not.toContain('@example.com');
            expect(serialized).not.toContain('Secretlastname');
        });
    });
});

describe('HOS-3058 ReferralEligibilityReader.readFacts', () => {
    it('sees nothing for a user with no subscription and no trial', async () => {
        await withTestTransaction(async (tx) => {
            const userId = await insertUser(tx, 'Ana');

            const facts = await new ReferralEligibilityReader().readFacts({ userId, now: NOW, tx });

            expect(facts).toEqual({ hasPayingSubscription: false, hasRunningTrial: false });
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
            const userId = await insertUser(tx, 'Ana');
            await insertPrincipal(tx, { userId, vertical, status });

            const facts = await new ReferralEligibilityReader().readFacts({ userId, now: NOW, tx });

            expect(facts.hasPayingSubscription).toBe(expected);
        });
    });
});
