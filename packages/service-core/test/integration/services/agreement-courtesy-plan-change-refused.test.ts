import { billingOptions, plans, planVersions } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { ServiceErrorCode } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { selectReferralRewardTarget } from '../../../src/services/billing/referral/referral-reward-resume.js';
import { requestPlanChange } from '../../../src/services/billing/subscription/request-plan-change.service.js';
import { preflightTemporaryCourtesy } from '../../../src/services/billing/subscription/temporary-courtesy-preflight.js';
import { previewTemporaryCourtesyGrant } from '../../../src/services/billing/subscription/temporary-courtesy-preview.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb } from './helpers.ts';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';
import { pausePlanPolicy } from './support/pause-fixtures.js';
import { planOnlyLimit } from './support/plan-change-fixtures.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';

afterAll(closeServiceTestPool);

const now = agreementFixtureNow;
const clock = { now: () => now };

async function seedActiveAgreement() {
    return getServiceTestDb().transaction(async (tx) =>
        seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'venue' }] })
    );
}

async function seedTargetBillingOption(): Promise<string> {
    const [plan] = await getServiceTestDb()
        .insert(plans)
        .values({ vertical: 'venue', slug: crypto.randomUUID(), name: 'Plan change target' })
        .returning({ id: plans.id });
    if (!plan) throw new Error('Target plan missing');
    const [version] = await getServiceTestDb()
        .insert(planVersions)
        .values({
            planId: plan.id,
            vertical: 'venue',
            rank: nextPlanVersionRank(),
            sellable: false,
            current: false,
            trialDays: 0,
            allowsPause: false
        })
        .returning({ id: planVersions.id });
    if (!version) throw new Error('Target plan version missing');
    const [option] = await getServiceTestDb()
        .insert(billingOptions)
        .values({ planVersionId: version.id, cycle: 'monthly', amount: 10000, currency: 'ARS' })
        .returning({ id: billingOptions.id });
    if (!option) throw new Error('Target billing option missing');
    return option.id;
}

function planChangePorts(fake: FakePaymentProvider) {
    return {
        provider: fake,
        clock,
        planPolicy: pausePlanPolicy(false),
        beforeCancelNotice: outboxBeforeCancelNotice(),
        touristVipInheritance: { inherits: async () => false },
        changeDirection: async () => ({ direction: 'UP' as const }),
        limitAfterPlanChange: planOnlyLimit
    };
}

describe('agreement courtesy and plan-change refusals (AC-7.3, AC-7.4)', () => {
    it('courtesy preflight refuses the child and the payer', async () => {
        const f = await seedActiveAgreement();
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        for (const id of [childId, f.payerId]) {
            await expect(
                preflightTemporaryCourtesy({ db: getServiceTestDb(), subscriptionId: id, now })
            ).resolves.toMatchObject({ ok: false, reason: 'AGREEMENT_COURTESY_NOT_AVAILABLE' });
        }
    });

    it('courtesy preview refuses the child and the payer', async () => {
        const f = await seedActiveAgreement();
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        for (const id of [childId, f.payerId]) {
            await expect(
                previewTemporaryCourtesyGrant({ subscriptionId: id, months: 1 }, { clock })
            ).resolves.toMatchObject({
                offered: false,
                reason: 'AGREEMENT_COURTESY_NOT_AVAILABLE'
            });
        }
    });

    it('plan change on the child and on the payer answers AGREEMENT_MANAGED', async () => {
        const f = await seedActiveAgreement();
        const childId = f.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        for (const id of [childId, f.payerId]) {
            const fake = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
            const target = await seedTargetBillingOption();
            await expect(
                requestPlanChange(
                    {
                        actor: { id: f.userId },
                        subscriptionId: id,
                        billingOptionId: target,
                        returnUrl: 'https://example.test/return'
                    },
                    planChangePorts(fake)
                )
            ).rejects.toMatchObject({
                code: ServiceErrorCode.ALREADY_EXISTS,
                reason: 'AGREEMENT_MANAGED'
            });
        }
    });

    it('the referral reward engine receives the courtesy refusal as a durable no', async () => {
        const f = await seedActiveAgreement();
        const result = await selectReferralRewardTarget({
            tx: getServiceTestDb(),
            userId: f.userId,
            now
        });
        expect(result).toEqual({
            kind: 'NONE',
            reason: 'COURTESY_REFUSED:AGREEMENT_COURTESY_NOT_AVAILABLE'
        });
    });
});
