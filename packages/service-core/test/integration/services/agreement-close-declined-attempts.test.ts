// HOS-3589 (A2.53): a declined agreement and the next signups of its customer (AC-6.10, AC-6.15).
import { billingOptions, eq, plans, planVersions, subscriptions, type users } from '@repo/db';
import type { VerticalValue } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { startManualSubscription } from '../../../src/services/billing/subscription/start-manual-subscription.service.js';
import {
    type BeforeCancelNotice,
    startSubscription,
    startTeamCardSubscription
} from '../../../src/services/billing/subscription/start-subscription.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    linkedAgreement,
    retireAgreements,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';
import { noTouristVip } from './support/tourist-vip.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

/** A public plan on sale in a vertical, payable by card and, for partners, by hand. */
async function optionFor(vertical: VerticalValue) {
    const db = getServiceTestDb();
    const slug = `declined-agreement-${crypto.randomUUID()}`;
    const [plan] = await db.insert(plans).values({ vertical, slug, name: 'On sale' }).returning();
    if (!plan) throw new Error('Plan seed failed');
    const [version] = await db
        .insert(planVersions)
        .values({
            planId: plan.id,
            vertical,
            rank: nextPlanVersionRank(),
            sellable: true,
            current: true,
            trialDays: 0,
            allowsPause: false,
            paymentMethods: vertical === 'partner' ? ['CARD', 'MANUAL'] : ['CARD']
        })
        .returning();
    if (!version) throw new Error('Version seed failed');
    const [option] = await db
        .insert(billingOptions)
        .values({ planVersionId: version.id, cycle: 'monthly', amount: 3_000_000, currency: 'ARS' })
        .returning();
    if (!option) throw new Error('Option seed failed');
    return option.id;
}

/** A customer whose agreement was declined; its preapproval is still alive unless cancelled. */
async function declinedAgreement(input: { readonly cancelled: boolean }) {
    const f = await linkedAgreement({ state: 'CHARGE_DECLINED', lines: threeLines });
    if (input.cancelled) await f.provider.cancel({ authorizationId: f.authorizationId });
    const beforeCancel = vi.fn<BeforeCancelNotice['beforeCancel']>(async () => 'SENT');
    const ports = {
        provider: f.provider,
        clock: f.clock,
        planPolicy: async () => ({
            graceDays: 10,
            allowsPause: false,
            current: true,
            sellable: true
        }),
        beforeCancelNotice: { beforeCancel },
        touristVipInheritance: noTouristVip
    };
    const signUp = async (vertical: VerticalValue, how: 'card' | 'manual' = 'card') => {
        const billingOptionId = await optionFor(vertical);
        if (how === 'manual')
            return startManualSubscription({ userId: f.userId, billingOptionId }, ports);
        // A Partner pays by card only through the team's setup (action 6).
        const start = vertical === 'partner' ? startTeamCardSubscription : startSubscription;
        return start(
            { userId: f.userId, billingOptionId, returnUrl: 'https://example.test' },
            ports
        );
    };
    return { f, beforeCancel, cancel: vi.spyOn(f.provider, 'cancel'), signUp };
}

const signupsOf = async (userId: (typeof users.$inferSelect)['id']) =>
    (
        await getServiceTestDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, userId))
    ).filter((row) => row.status === 'PENDING_AUTHORIZATION');

describe('AC-6.10 and AC-6.15 a declined agreement', () => {
    it.each([
        ['accommodation', 'card'],
        ['partner', 'card'],
        ['partner', 'manual'],
        ['tourist', 'card']
    ] as const)('once its preapproval is cancelled, %s by %s signs up', async (vertical, how) => {
        const a = await declinedAgreement({ cancelled: true });
        await a.signUp(vertical, how);
        expect(await signupsOf(a.f.userId)).toMatchObject([{ class: 'PRINCIPAL', vertical }]);
        expect(a.cancel).not.toHaveBeenCalled();
        expect(a.beforeCancel).not.toHaveBeenCalled();
    });

    it.each([
        ['accommodation', 'card'],
        ['partner', 'card'],
        ['partner', 'manual'],
        ['tourist', 'card']
    ] as const)('with its preapproval alive, %s by %s cancels it and waits', async (vertical, how) => {
        // Arrange
        const a = await declinedAgreement({ cancelled: false });

        // Act and assert
        await expect(a.signUp(vertical, how)).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'PREVIOUS_ATTEMPT_CLOSING'
        });
        expect(a.beforeCancel).toHaveBeenCalledExactlyOnceWith({
            subscriptionId: a.f.payerId,
            userId: a.f.userId,
            kind: 'FIRST_CHARGE_DECLINED'
        });
        expect(a.cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: a.f.authorizationId });
        expect(await signupsOf(a.f.userId)).toEqual([]);
        // The next try reads it cancelled and goes on.
        await a.signUp(vertical, how);
        expect(await signupsOf(a.f.userId)).toHaveLength(1);
    });
});

describe('an ordinary declined signup', () => {
    it('blocks its own vertical and no other', async () => {
        // Arrange: a declined signup whose authorization never got a provider link.
        const a = await declinedAgreement({ cancelled: true });
        const optionId = await optionFor('experience');
        const [option] = await getServiceTestDb()
            .select()
            .from(billingOptions)
            .where(eq(billingOptions.id, optionId));
        await getServiceTestDb().insert(subscriptions).values({
            userId: a.f.userId,
            vertical: 'experience',
            class: 'PRINCIPAL',
            status: 'CHARGE_DECLINED',
            paymentMethod: 'CARD',
            planVersionId: option?.planVersionId,
            billingOptionId: optionId
        });

        // Act and assert
        await expect(a.signUp('experience')).rejects.toMatchObject({
            reason: 'PREVIOUS_ATTEMPT_CLOSING'
        });
        await a.signUp('accommodation');
        expect(await signupsOf(a.f.userId)).toMatchObject([{ vertical: 'accommodation' }]);
    });
});
